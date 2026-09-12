import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readdir, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { terminateChildProcess } from "../processRunner.mjs";

/**
 * 挂机跨段连播的"连续流"：把队列里每一段先按 `-ss/-t -c copy` 切出来，
 * 再用 concat 解复用器串成一条 MPEG-TS 交给电视。
 *
 * 这样电视端全程只 SetAVTransportURI 一次：换段发生在服务端拼接好的流内部，
 * 电视的缓冲不会被清掉，也就没有"换段重新缓冲"这一步。
 *
 * 切段文件按 影片+时间窗 缓存并复用（同一段第二次挂机不再重切）；
 * 输出用 `-c copy`，不做编码，CPU 成本近似为零。
 */

/** 切段缓存上限：按字节兜底（默认 6 GB），避免长时间挂机把磁盘吃满。 */
const defaultMaxCacheBytes = 6 * 1024 * 1024 * 1024;
/** 同时限制文件数，防止大量小文件把文件系统塞满。 */
const defaultMaxCacheFiles = 2500;

export function createCastSegmentCacheId(videoId, startTime, endTime) {
  const digest = createHash("sha1").update(`${videoId}|${startTime}|${endTime}`).digest("hex").slice(0, 12);
  return `${digest}-${Math.round(startTime * 1000)}-${Math.round(endTime * 1000)}.ts`;
}

export function createCastSegmentCutArgs({ filePath, startTime, endTime, outputPath }) {
  const duration = Math.max(0.1, endTime - startTime);
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    "-ss", String(Math.max(0, startTime)),
    "-t", duration.toFixed(3),
    "-i", filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c", "copy",
    "-avoid_negative_ts", "make_zero",
    "-muxdelay", "0",
    "-muxpreload", "0",
    "-f", "mpegts",
    outputPath,
  ];
}

export function createCastConcatStreamArgs({ listPath }) {
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-f", "concat",
    "-safe", "0",
    "-i", listPath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c", "copy",
    "-fflags", "+genpts",
    "-muxdelay", "0",
    "-muxpreload", "0",
    "-f", "mpegts",
    "pipe:1",
  ];
}

const concatQuote = (value) => String(value).replaceAll("'", "'\\''");

export function renderConcatList(paths) {
  return `${["ffconcat version 1.0", ...paths.map((file) => `file '${concatQuote(file)}'`)].join("\n")}\n`;
}

/**
 * 连续流。`plan(items)` 登记队列顺序；`run({ index })` 从第 index 段开始起一条流。
 *
 * 未切好的段在 concat 列表里对应空文件（ffmpeg 视为无内容），因此切段必须跑在解码前面；
 * 真的切失败时由调用方重启流跳过该段（`run` 的返回里会说明从哪一段重来）。
 */
export function createContinuousCastStream(options) {
  const spawnImpl = options.spawnImpl ?? spawn;
  const ffmpegPath = options.ffmpegPath ?? "ffmpeg";
  const now = options.now ?? Date.now;
  const createId = options.createSegmentId ?? createCastSegmentCacheId;
  const readyTimeoutMs = options.readyTimeoutMs ?? 120000;
  const maxCacheBytes = options.maxCacheBytes ?? defaultMaxCacheBytes;
  const maxCacheFiles = options.maxCacheFiles ?? defaultMaxCacheFiles;
  const segmentCacheRoot = options.segmentCacheRoot ?? path.join(tmpdir(), "web-player-cast-segments");
  const segments = [];
  let preparing = false;
  let closed = false;
  let activeStop = null;

  const segmentPath = (item) => path.join(segmentCacheRoot, createId(item.videoId, item.startTime, item.endTime));

  const cutSegment = (segment) => new Promise((resolve) => {
    const args = createCastSegmentCutArgs({
      filePath: segment.item.filePath,
      startTime: segment.item.startTime,
      endTime: segment.item.endTime,
      outputPath: segment.filePath,
    });
    const child = spawnImpl(ffmpegPath, args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
    let detail = "";
    child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-400); });
    child.once("error", (error) => { detail = error.message; });
    child.once("close", (code) => {
      if (code === 0) { segment.state = "ready"; segment.detail = ""; }
      else {
        segment.state = "failed";
        segment.detail = detail.trim() || `ffmpeg exited with ${code}.`;
        // 半截文件会被 concat 当有效输入读进去，必须删掉，下次重切。
        void unlink(segment.filePath).catch(() => undefined);
      }
      resolve();
    });
  });

  /** 串行切段：一次一个 ffmpeg，避免和播放心跳、缩略图任务抢 CPU。 */
  const prepareNext = async () => {
    if (preparing || closed) return;
    preparing = true;
    try {
      while (!closed) {
        const pending = segments.find((segment) => segment.state === "pending" && !segment.started);
        if (!pending) return;
        pending.started = true;
        pending.readyAt = now();
        await cutSegment(pending);
        // 每切好一段就看一眼缓存上限：长时间挂机会一路切新段，只在开头清一次不够。
        void pruneCache();
      }
    } finally {
      preparing = false;
    }
  };

  const trim = () => {
    if (segments.length <= maxCacheFiles) return;
    const removable = segments.splice(0, segments.length - maxCacheFiles);
    for (const segment of removable) removeFile(segment.filePath);
  };

  /** 正在播放的那条流用到哪一段为止：清理缓存时不能删它已经写进 concat 列表的文件。 */
  let runStartIndex = null;
  const isInActiveRun = (filePath) => {
    if (runStartIndex === null) return false;
    for (let index = runStartIndex; index < segments.length; index += 1) {
      if (segments[index].filePath === filePath) return true;
    }
    return false;
  };
  const removeFile = (filePath) => {
    if (isInActiveRun(filePath)) return;
    void unlink(filePath).catch(() => undefined);
  };

  /**
   * 切段缓存会随挂机场次一直堆积（每次挂机的片段都不一样），
   * 这里按「总字节数 + 文件数」双上限清理最旧的段，避免临时目录无限涨。
   * 只删缓存文件、不动源片；被删的段下次挂机重新切一次即可。
   */
  const pruneCache = async () => {
    try {
      const names = (await readdir(segmentCacheRoot)).filter((name) => name.endsWith(".ts"));
      if (!names.length) return;
      const entries = [];
      let totalBytes = 0;
      for (const name of names) {
        const target = path.join(segmentCacheRoot, name);
        const info = await stat(target).catch(() => null);
        if (!info) continue;
        entries.push({ target, at: info.mtimeMs, size: info.size });
        totalBytes += info.size;
      }
      if (totalBytes <= maxCacheBytes && entries.length <= maxCacheFiles) return;
      entries.sort((left, right) => left.at - right.at);
      let removeCount = Math.max(0, entries.length - maxCacheFiles);
      let remainingBytes = totalBytes;
      while (removeCount < entries.length && remainingBytes > maxCacheBytes) {
        remainingBytes -= entries[removeCount].size;
        removeCount += 1;
      }
      for (const entry of entries.slice(0, removeCount)) removeFile(entry.target);
    } catch { /* 缓存清理失败不影响播放 */ }
  };

  return {
    async plan(queueItems) {
      segments.length = 0;
      const planned = queueItems.map((item) => {
        const filePath = segmentPath(item);
        const segment = { item, filePath, state: "pending", started: false, readyAt: null, detail: "" };
        segments.push(segment);
        return segment;
      });
      try { await mkdir(segmentCacheRoot, { recursive: true }); } catch { /* 缓存目录建不出来时按未切过处理 */ }
      for (const segment of planned) {
        // 上一轮挂机已经切过的段直接复用，不再开 ffmpeg。
        // 这一步必须等完再开始切段，否则会和"切段"抢同一个文件。
        try {
          await access(segment.filePath);
          segment.state = "ready";
          segment.started = true;
          segment.readyAt = 0;
        } catch { /* 还没切过，交给切段流程 */ }
      }
      trim();
      void pruneCache();
    },
    /** 等到第 index 段真的切好（或确定失败）。 */
    async waitForSegment(index) {
      const deadline = now() + readyTimeoutMs;
      while (now() < deadline) {
        const segment = segments[index];
        if (!segment) return { ok: false, reason: "片段不存在" };
        if (segment.state === "ready") return { ok: true };
        if (segment.state === "failed") return { ok: false, reason: segment.detail || "片段无法切出" };
        void prepareNext();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return { ok: false, reason: "等待片段就绪超时" };
    },
    /**
     * 从第 `index` 段起一条连续流。返回 `{ stream, stop }`；
     * 起点段切不出来时返回 `{ failed: true, reason }`，调用方应换下一段重试。
     */
    async run({ index = 0 } = {}) {
      const from = Math.max(0, Math.min(segments.length - 1, Math.floor(index) || 0));
      const first = await this.waitForSegment(from);
      if (!first.ok) return { failed: true, reason: first.reason };
      const usable = segments.slice(from).filter((segment) => segment.state !== "failed");
      if (!usable.length) return { failed: true, reason: "没有可切出的片段" };
      // 这条流已经把 from 之后的段都写进 concat 列表了，期间不能被缓存清理删掉。
      runStartIndex = from;
      const directory = await mkdtemp(path.join(tmpdir(), "web-player-cast-list-"));
      const listPath = path.join(directory, "segments.ffconcat");
      await writeFile(listPath, renderConcatList(usable.map((segment) => segment.filePath)));
      void prepareNext();
      const child = spawnImpl(ffmpegPath, createCastConcatStreamArgs({ listPath }), {
        windowsHide: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stderr?.resume?.();
      let stopped = false;
      const cleanup = () => {
        void unlink(listPath).catch(() => undefined);
        void rm(directory, { recursive: true, force: true }).catch(() => undefined);
      };
      const stop = async () => {
        if (stopped) return;
        stopped = true;
        if (activeStop === stop) activeStop = null;
        await terminateChildProcess(child, { killTree: true }).catch(() => undefined);
        cleanup();
      };
      activeStop = stop;
      child.once("error", (error) => child.stdout?.destroy(error));
      child.once("close", (code) => {
        if (!stopped) {
          stopped = true;
          if (activeStop === stop) activeStop = null;
          cleanup();
          if (code) child.stdout?.destroy(new Error(`连续流中断（ffmpeg ${code}）。`));
        }
      });
      return { stream: child.stdout, stop, firstIndex: from };
    },
    /** 每段的切段状态，用于"这一段为什么没播"的说明。 */
    status() {
      return segments.map((segment) => ({ state: segment.state, detail: segment.detail }));
    },
    segmentState(index) {
      return segments[index]?.state ?? "missing";
    },
    async close() {
      closed = true;
      await activeStop?.().catch(() => undefined);
    },
  };
}
