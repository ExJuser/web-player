import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { terminateChildProcess } from "../processRunner.mjs";
import {
  createCastEnhancementPlan,
  createEnhancementLibplaceboFilter,
  createFfmpegProgressParser,
  createVideoProbeFromFfprobe,
} from "./castPlaybackTranscoder.mjs";

/**
 * 挂机跨段连播的"连续流"：把队列里每一段先按 `-ss/-t` 切出来，
 * 再用 concat 解复用器串成一条 MPEG-TS 交给电视。
 *
 * 这样电视端全程只 SetAVTransportURI 一次：换段发生在服务端拼接好的流内部，
 * 电视的缓冲不会被清掉，也就没有"换段重新缓冲"这一步。
 *
 * 编码口径：一条 MPEG-TS 只能有一种视频编码。ffmpeg 的 concat 解复用器按**第一段**的
 * 编码解释后面所有段，混入 HEVC 时 HEVC 帧会被整段丢弃、输出仍是声明为 H.264 的坏流
 * （实测：解码报 missing picture in access unit，电视端位置直接停住）。所以只有
 * "电视能直接解"的片段才走 `-c copy`，其余（HEVC、10bit、非 AAC 音轨……）在切段时
 * 转码成 H.264 + AAC，保证一条流里编码始终一致。
 *
 * 切段文件按 影片+时间窗 缓存并复用（同一段第二次挂机不再重切）。
 */
/** 切段缓存上限：按字节兜底（默认 6 GB），避免长时间挂机把磁盘吃满。 */
const defaultMaxCacheBytes = 6 * 1024 * 1024 * 1024;
/** 同时限制文件数，防止大量小文件把文件系统塞满。 */
const defaultMaxCacheFiles = 2500;
/** 缓存版本：切段口径变化（新增转码分支 / 新增增强分支）后旧缓存不再复用。 */
const castSegmentCacheVersion = "v3";
/** 电视可直接解的编码：H.264 8bit 视频 + AAC/MP3 音轨。 */
const castCopyVideoCodecs = new Set(["h264"]);
const castCopyAudioCodecs = new Set(["aac", "mp3"]);
const transcodeMaxHeight = 1080;
const transcodeMaxFrameRate = 30;
/** 超过这个帧率才需要降帧，避免把 29.97/30 这类正常帧率也当成超标。 */
const transcodeFrameRateTolerance = 5;
/** 增强切段的队列探测并发：太大会和播放心跳、缩略图任务抢 IO。 */
const defaultEnhanceProbeConcurrency = 3;

/**
 * 增强片段的"配方签名"：从**真正的参数拼装**里取，而不是手写一份字段清单。
 *
 * 这样改滤镜、preset、cq、码率上限、GOP 公式都会自动换签名——不会出现"改了切段参数、
 * 忘了升 `castSegmentCacheVersion`，于是复用了旧口径的片段"这种最难查的坏流。
 * 帧率用固定占位（GOP 是逐段按源帧率算的，不该进会话级签名）。
 * 还没有定档（没有目标尺寸）的模板返回 null：那只是登记阶段的占位键，定档后会被重算。
 */
function createEnhancementRecipe(enhance) {
  const targetWidth = Math.round(Number(enhance?.targetWidth) || 0);
  const targetHeight = Math.round(Number(enhance?.targetHeight) || 0);
  if (!targetWidth || !targetHeight) return null;
  try {
    return createCastSegmentEnhancementArgs({
      filePath: "<source>",
      startTime: 0,
      endTime: 1,
      outputPath: "<output>",
      enhance: { ...enhance, targetWidth, targetHeight },
      fps: 0,
    }).join(" ");
  } catch {
    return null;
  }
}

/**
 * 增强签名：同一条队列在不同档位下切出来的片段**绝不能互相复用**。
 * 一条 MPEG-TS 只能有一种编码，拿未增强的片段去拼增强流会直接得到坏流，
 * 所以档位（档位名/编码器/目标尺寸/着色器）与切段配方都必须进缓存键。
 */
export function createCastSegmentEnhancementKey(enhance) {
  if (!enhance || enhance.available === false) return "none";
  return createHash("sha1").update([
    enhance.profile,
    enhance.encoder,
    `${Math.round(Number(enhance.targetWidth) || 0)}x${Math.round(Number(enhance.targetHeight) || 0)}`,
    enhance.shaderPath ? path.basename(enhance.shaderPath) : "plain",
    enhance.shaderCachePath ? "cached" : "uncached",
    createEnhancementRecipe(enhance) ?? "undimensioned",
  ].join("|")).digest("hex").slice(0, 8);
}

export function createCastSegmentCacheId(videoId, startTime, endTime, enhanceKey = "none") {
  const digest = createHash("sha1")
    .update(`${videoId}|${startTime}|${endTime}|${castSegmentCacheVersion}|${enhanceKey}`)
    .digest("hex").slice(0, 12);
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

function findStream(probe, type) {
  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  return streams.find((stream) => stream?.codec_type === type) ?? null;
}

/** 有界并发地跑一批任务：队列探测不能一次拉起上百个 ffprobe。 */
async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: size }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

function videoHeightOf(probe) {
  const height = Number(findStream(probe, "video")?.height);
  return Number.isFinite(height) && height > 0 ? height : null;
}

function parseFrameRate(value) {
  const [numerator, denominator] = String(value ?? "").split("/").map(Number);
  if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0) {
    const frameRate = numerator / denominator;
    return frameRate > 0 ? frameRate : null;
  }
  return Number.isFinite(numerator) && numerator > 0 ? numerator : null;
}

function videoFrameRateOf(probe) {
  const video = findStream(probe, "video");
  return parseFrameRate(video?.avg_frame_rate) ?? parseFrameRate(video?.r_frame_rate);
}

/** 这一段能不能直接 `-c copy` 进 TS；不能就说清是哪一项不兼容。 */
export function decideCastSegmentMode(probe) {
  const video = findStream(probe, "video");
  const audio = findStream(probe, "audio");
  if (!video) return { mode: "transcode", reason: "没有视频轨" };
  const videoCodec = String(video.codec_name || "").toLowerCase();
  const pixelFormat = String(video.pix_fmt || "").toLowerCase();
  if (!castCopyVideoCodecs.has(videoCodec)) {
    return { mode: "transcode", reason: videoCodec ? `${videoCodec} 视频编码` : "未知视频编码" };
  }
  if (/10|12|16/.test(pixelFormat)) return { mode: "transcode", reason: `${pixelFormat} 高位深` };
  const audioCodec = String(audio?.codec_name || "").toLowerCase();
  if (audio && !castCopyAudioCodecs.has(audioCodec)) {
    return { mode: "transcode", reason: audioCodec ? `${audioCodec} 音频编码` : "未知音频编码" };
  }
  return { mode: "copy", reason: "" };
}

/** 不兼容片段统一转成电视最稳的口径：H.264 8bit + AAC 立体声，最高 1080p/30fps。 */
export function createCastSegmentTranscodeArgs({ filePath, startTime, endTime, outputPath, probe = null }) {
  const duration = Math.max(0.1, endTime - startTime);
  const filters = [];
  const height = videoHeightOf(probe);
  if (height && height > transcodeMaxHeight) filters.push(`scale=-2:${transcodeMaxHeight}`);
  const frameRate = videoFrameRateOf(probe);
  if (frameRate && frameRate > transcodeMaxFrameRate + transcodeFrameRateTolerance) filters.push(`fps=${transcodeMaxFrameRate}`);
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    "-ss", String(Math.max(0, startTime)),
    "-t", duration.toFixed(3),
    "-i", filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    ...(filters.length ? ["-vf", filters.join(",")] : []),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "21",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "160k",
    "-ac", "2",
    "-avoid_negative_ts", "make_zero",
    "-muxdelay", "0",
    "-muxpreload", "0",
    "-f", "mpegts",
    outputPath,
  ];
}

/**
 * 增强切段：与普通转码同为"重出这一段"，但走 GPU 增强链（libplacebo + NVENC）。
 *
 * 输出参数必须是**会话级统一**的：编码器、目标包围盒、像素格式、SAR、GOP、音频。
 * concat 解复用器只按第一段的声明解释后面所有段，任何一项漂移都会让整条流在电视端坏掉。
 * 不降帧：60fps 源的代价已经由 1440p 档位与码率上限承担，这里保持源帧率。
 */
export function createCastSegmentEnhancementArgs({ filePath, startTime, endTime, outputPath, enhance, fps = 0 }) {
  const duration = Math.max(0.1, endTime - startTime);
  const numericFrameRate = Number(fps);
  const frameRate = Number.isFinite(numericFrameRate) && numericFrameRate > 0 ? numericFrameRate : 25;
  const gop = Math.max(1, Math.round(frameRate * 2));
  const encoder = enhance?.encoder === "h264" ? "h264_nvenc" : "hevc_nvenc";
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    // 切段进程同样上报机器可解析的进度：挂机增强的"数字不撒谎"全靠它。
    "-progress", "pipe:2",
    "-stats_period", "1",
    "-init_hw_device", "vulkan=vk:0",
    "-ss", String(Math.max(0, startTime)),
    "-t", duration.toFixed(3),
    "-i", filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", `${createEnhancementLibplaceboFilter(enhance)},setsar=1`,
    "-c:v", encoder,
    "-preset", "p5",
    "-tune", "hq",
    "-rc", "vbr",
    "-cq", "24",
    "-b:v", "0",
    "-maxrate", enhance.maxrate || "25M",
    "-bufsize", enhance.bufsize || "50M",
    "-pix_fmt", "yuv420p",
    "-profile:v", enhance.encoder === "h264" ? "high" : "main",
    "-g", String(gop),
    "-no-scenecut", "1",
    "-forced-idr", "1",
    "-c:a", "aac",
    "-b:a", "160k",
    "-ac", "2",
    "-ar", "48000",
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

export function createCastConcatFileArgs({ listPath, outputPath }) {
  return ["-hide_banner", "-loglevel", "error", "-y", "-fflags", "+genpts",
    "-f", "concat", "-safe", "0", "-i", listPath,
    "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
    "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", "-f", "mp4", outputPath];
}

const concatQuote = (value) => String(value).replaceAll("'", "'\\''");

export function renderConcatList(paths) {
  return `${["ffconcat version 1.0", ...paths.map((file) => `file '${concatQuote(file)}'`)].join("\n")}\n`;
}

/**
 * 默认探测实现：ffprobe 读流信息；`{ durationOnly: true }` 时只读容器时长
 * （切段后拿真实时长建时间轴：copy 会回退到关键帧，实际比请求窗口长）。
 */
export function createFfprobeProbe({ spawnImpl, ffprobePath = "ffprobe", timeoutMs = 30000 }) {
  return (filePath, { durationOnly = false } = {}) => new Promise((resolve, reject) => {
    const args = durationOnly
      ? ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath]
      : ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", filePath];
    const child = spawnImpl(ffprobePath, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let detail = "";
    const timer = setTimeout(() => {
      child.kill?.();
      reject(new Error("ffprobe 超时"));
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => { stdout = `${stdout}${chunk}`.slice(-1_000_000); });
    child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-400); });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(detail.trim() || `ffprobe exited with ${code}.`)); return; }
      if (durationOnly) {
        const seconds = Number(String(stdout).trim());
        resolve({ duration: Number.isFinite(seconds) && seconds > 0 ? seconds : null });
        return;
      }
      try { resolve(JSON.parse(stdout || "{}")); } catch (error) { reject(error); }
    });
  });
}

/**
 * 连续流。`plan(items, { enhance, overrides })` 登记队列顺序；`run({ index })` 从第 index 段开始起一条流。
 *
 * 未切好的段不进 concat 列表：列表里出现读不到的文件时 ffmpeg 会**直接结束整条流**
 * （实测），后面所有段就都播不到。因此一条流只覆盖"已经切好"的那一段前缀，
 * 没切好的那一index作为流的终点返回（`endIndex`），就绪后由调用方从它接着开新流。
 *
 * `enhance` 是会话级增强模板（档位/编码器/着色器）。开启后整条队列的每一段都必须按同一
 * 口径重出，所以登记阶段会先探测队列、定档，并把不能进增强流的段（HDR/10-bit）挑出来。
 */
export function createContinuousCastStream(options) {
  const spawnImpl = options.spawnImpl ?? spawn;
  const ffmpegPath = options.ffmpegPath ?? "ffmpeg";
  const now = options.now ?? Date.now;
  const createId = options.createSegmentId ?? createCastSegmentCacheId;
  const probeSegment = options.probeSegment ?? createFfprobeProbe({
    spawnImpl,
    ffprobePath: options.ffprobePath,
    timeoutMs: options.probeTimeoutMs,
  });
  const readyTimeoutMs = options.readyTimeoutMs ?? 120000;
  /** 切段的 ffmpeg 必须有上限：挂住的进程会把整条流水线卡死（见 cutSegment）。 */
  const cutTimeoutMs = options.cutTimeoutMs ?? 2 * 60 * 1000;
  const transcodeTimeoutMs = options.transcodeTimeoutMs ?? 10 * 60 * 1000;
  const enhanceTimeoutMs = options.enhanceTimeoutMs ?? 10 * 60 * 1000;
  const maxCacheBytes = options.maxCacheBytes ?? defaultMaxCacheBytes;
  const maxCacheFiles = options.maxCacheFiles ?? defaultMaxCacheFiles;
  const enhanceProbeConcurrency = Math.max(1, Math.floor(options.enhanceProbeConcurrency ?? defaultEnhanceProbeConcurrency));
  const segmentCacheRoot = options.segmentCacheRoot ?? path.resolve(".local-web-player-data", "casting", "segments");
  const workingRoot = options.workingRoot ?? path.join(segmentCacheRoot, ".work");
  const segments = [];
  const sourceProbes = new Map();
  /** 最近几条"连续流被 ffmpeg 中断"的原因（取走后清空）。 */
  let streamErrors = [];
  let preparing = false;
  let closed = false;
  /**
   * 正在占用临时目录的批次/流。换批现在会在旧的一批还在播的时候就把下一批封好（预取），
   * 所以这里必须记集合而不是"最后一个"：`close()` 要把两批都收干净。
   */
  const activeStops = new Set();
  /** 本会话的增强模板与登记摘要，`plan()` 会重算。 */
  let enhanceTemplate = null;
  let enhanceKey = "none";
  let enhanceSummary = { enhanceActive: false, enhanceReason: null, planned: 0, ineligible: [] };

  const segmentPath = (segment) => path.join(segmentCacheRoot, segment.cacheId);

  /** 同一个源片只会被探测一次：一段挂机队列里同一部影片往往占好几段。 */
  const probeSource = async (filePath) => {
    if (!sourceProbes.has(filePath)) {
      const pending = Promise.resolve().then(() => probeSegment(filePath)).catch((error) => {
        sourceProbes.delete(filePath);
        throw error;
      });
      sourceProbes.set(filePath, pending);
    }
    return sourceProbes.get(filePath);
  };

  /**
   * 队列探测（决定"这一段能不能进增强流"）：
   * 单次 ffprobe 抖动不该让整段在本次会话里永久消失——`plan()` 只在换档/降级时才会重来，
   * 而被判出局的段永远不会进 `cutSegment`（那里才有第二次探测机会），
   * 所以这里先重试一次；仍然读不到才算真的读不到，交给上层按原因排除。
   */
  const probeQueueSource = async (filePath) => {
    try {
      return await probeSource(filePath);
    } catch {
      return probeSource(filePath).catch(() => null);
    }
  };

  const runFfmpeg = (args, { timeoutMs = cutTimeoutMs, timeoutMessage = "ffmpeg 超时", onProgress = null } = {}) => new Promise((resolve) => {
    const child = spawnImpl(ffmpegPath, args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
    let detail = "";
    let settled = false;
    // 增强切段带 `-progress pipe:2`：stderr 里既有机器可解析的 key=value，也有错误日志。
    // 前者给上层报"切到哪、多快、多少码率"，后者只留尾巴当失败原因。
    const progressParser = onProgress ? createFfmpegProgressParser({ onProgress }) : null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      void terminateChildProcess(child, { killTree: true }).catch(() => child.kill?.());
      const seconds = timeoutMs / 1000;
      finish({ ok: false, detail: `${timeoutMessage}（超过 ${seconds >= 10 ? Math.round(seconds) : Number(seconds.toFixed(1))} 秒）` });
    }, timeoutMs);
    child.stderr?.on("data", (chunk) => {
      detail = `${detail}${chunk}`.slice(-400);
      progressParser?.push(chunk);
    });
    child.once("error", (error) => finish({ ok: false, detail: error.message }));
    child.once("close", (code) => {
      progressParser?.end();
      finish({ ok: code === 0, detail: detail.trim() || (code === 0 ? "" : `ffmpeg exited with ${code}.`) });
    });
  });

  const measureSegment = async (segment) => {
    try {
      const probed = await probeSegment(segment.filePath, { durationOnly: true });
      const seconds = Number(probed?.duration);
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    } catch { return null; }
  };

  /**
   * 切一段：先探测源编码决定 copy / 转码 / 增强转码，再写 `.part` 后原子改名。
   * 半截文件绝不能出现在缓存里——它会被 concat 当有效输入读进去。
   * ffmpeg 必须带超时：挂住的转码会把整条切段流水线卡死（`preparing` 一直是 true），
   * 之后所有段都永远停在"还没切好"，挂机看起来就是"在播但再也不换段"。
   */
  const cutSegment = async (segment) => {
    const temporaryPath = `${segment.filePath}.part`;
    const startedAt = now();
    try {
      const probe = await probeSource(segment.item.filePath);
      // 增强开启时不再按段"能 copy 就 copy"：整条流必须同一种编码，
      // 所以可增强的段一律走增强转码，不能增强的段在登记阶段就被排除了。
      const decision = segment.enhancePlan ? { mode: "enhance", reason: "" } : decideCastSegmentMode(probe);
      const shared = {
        filePath: segment.item.filePath,
        startTime: segment.cutStartTime,
        endTime: segment.item.endTime,
        outputPath: temporaryPath,
      };
      const args = decision.mode === "enhance"
        ? createCastSegmentEnhancementArgs({ ...shared, enhance: segment.enhancePlan, fps: videoFrameRateOf(probe) ?? 0 })
        : decision.mode === "transcode"
          ? createCastSegmentTranscodeArgs({ ...shared, probe })
          : createCastSegmentCutArgs(shared);
      const result = await runFfmpeg(args, {
        timeoutMs: decision.mode === "copy" ? cutTimeoutMs : decision.mode === "enhance" ? enhanceTimeoutMs : transcodeTimeoutMs,
        timeoutMessage: decision.mode === "copy" ? "切段超时" : decision.mode === "enhance" ? "增强转码超时" : "转码超时",
        // 转码首段可能要几十秒；普通转码也要上报进度，否则界面会一直停在 0/N，像是连接死锁。
        onProgress: decision.mode !== "copy" && options.onSegmentProgress
          ? (progress) => options.onSegmentProgress({ ...progress, index: segment.index, seconds: Math.max(0, (now() - startedAt) / 1000) })
          : null,
      });
      if (!result.ok) throw new Error(result.detail || "ffmpeg 未能切出片段");
      await rename(temporaryPath, segment.filePath);
      segment.mode = decision.mode;
      segment.detail = decision.mode === "transcode" ? `已转码（源为 ${decision.reason}）` : "";
      segment.durationSeconds = await measureSegment(segment);
      segment.encodeSeconds = Math.max(0, (now() - startedAt) / 1000);
      segment.state = "ready";
    } catch (error) {
      segment.state = "failed";
      segment.encodeSeconds = Math.max(0, (now() - startedAt) / 1000);
      segment.detail = error instanceof Error ? error.message : String(error);
      await unlink(temporaryPath).catch(() => undefined);
      await unlink(segment.filePath).catch(() => undefined);
    }
    // 切段结果是"降级判据"的唯一事实来源（吞吐不足/连续失败），必须上报。
    options.onSegmentState?.({
      index: segment.index,
      state: segment.state,
      mode: segment.mode,
      detail: segment.detail,
      encodeSeconds: segment.encodeSeconds,
      // 这一段本来的播放窗口：吞吐判据要用"切了多久 / 要播多久"，不能用别处的估算。
      windowSeconds: Math.max(0, segment.item.endTime - segment.cutStartTime),
    });
  };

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
      let remainingBytes = totalBytes;
      let remainingFiles = entries.length;
      for (const entry of entries) {
        if (remainingBytes <= maxCacheBytes && remainingFiles <= maxCacheFiles) break;
        if (isInActiveRun(entry.target)) continue;
        remainingBytes -= entry.size;
        remainingFiles -= 1;
        removeFile(entry.target);
      }
    } catch { /* 缓存清理失败不影响播放 */ }
  };

  /**
   * 增强登记：先探测队列（去重、有界并发），再定档，最后给每段装上增强计划。
   *
   * 定档必须是**会话级**的：同一时刻一条 MPEG-TS 只能有一种编码与一种分辨率，
   * 所以目标包围盒按队列里可增强片段的最高帧率决定（>40fps 走 1440p，否则 2160p），
   * 不允许"这一段 4K、那一段 1440p"。
   */
  const classifyQueue = async (planned) => {
    const uniqueFiles = [...new Set(planned.map((segment) => segment.item.filePath))];
    const probes = new Map();
    let done = 0;
    await mapWithConcurrency(uniqueFiles, enhanceProbeConcurrency, async (filePath) => {
      probes.set(filePath, await probeQueueSource(filePath));
      done += 1;
      options.onEnhancePrepare?.({ phase: "probe", done, total: uniqueFiles.length });
    });
    const ineligible = [];
    const shapes = new Map();
    const reject = (segment, reason, detail) => {
      segment.eligible = false;
      segment.state = "failed";
      segment.detail = detail;
      ineligible.push({ index: segment.index, title: segment.item?.title ?? "", reason });
    };
    for (const segment of planned) {
      const shape = createVideoProbeFromFfprobe(probes.get(segment.item.filePath));
      // allowAlreadyAtTarget 只关掉"片源已经够大"这条拒绝：连续流里"不用放大"≠"可以混进增强流"，
      // 但"色彩管线不安全"依旧必须出局（不得静默把 HDR/10-bit 压成 SDR）。
      const safety = createCastEnhancementPlan({
        ...(shape ?? {}),
        profile: enhanceTemplate.profile,
        encoder: enhanceTemplate.encoder,
        targetHeight: 2160,
        shaderPath: enhanceTemplate.shaderPath,
        shaderCachePath: enhanceTemplate.shaderCachePath,
        allowAlreadyAtTarget: true,
      });
      if (!shape || !safety.available) {
        const reason = safety.reason || "mediaProbeRequired";
        reject(
          segment,
          reason,
          reason === "mediaProbeRequired" ? "无法读取片源参数，无法进入增强流" : "片源是 HDR/10-bit，无法进入增强流",
        );
        continue;
      }
      shapes.set(segment.index, shape);
    }
    const safeShapes = [...shapes.values()];
    if (!safeShapes.length) {
      return { enhanceActive: false, enhanceReason: ineligible[0]?.reason ?? "noEligibleSegments", plan: null, ineligible };
    }
    const maxFps = safeShapes.reduce((max, shape) => Math.max(max, Number(shape.fps) || 0), 0);
    // 显式档位（设备记忆/降级阶梯指定的 1440p）优先；否则由队列最高帧率定档。
    const forcedHeight = Number(enhanceTemplate.targetHeight);
    const targetHeight = forcedHeight === 1440 || forcedHeight === 2160 ? forcedHeight : maxFps > 40 ? 1440 : 2160;
    let encoder = enhanceTemplate.encoder === "h264" ? "h264" : "hevc";
    let targetWidth = targetHeight === 1440 ? 2560 : 3840;
    for (const segment of planned) {
      const shape = shapes.get(segment.index);
      if (!shape) continue;
      const plan = createCastEnhancementPlan({
        ...shape,
        profile: enhanceTemplate.profile,
        encoder,
        targetHeight,
        shaderPath: enhanceTemplate.shaderPath,
        shaderCachePath: enhanceTemplate.shaderCachePath,
        allowAlreadyAtTarget: true,
      });
      if (plan.available) {
        segment.enhancePlan = plan;
        encoder = plan.encoder;
        targetWidth = plan.targetWidth;
        continue;
      }
      reject(segment, plan.reason, "片源无法进入增强流");
    }
    // 逐段重新按最终档位算缓存键：探测出来的档位可能与模板里预填的不同。
    for (const segment of planned) {
      if (!segment.enhancePlan) continue;
      segment.cacheId = createId(segment.item.videoId, segment.cutStartTime, segment.item.endTime, createCastSegmentEnhancementKey(segment.enhancePlan));
      segment.filePath = segmentPath(segment);
    }
    const eligible = planned.filter((segment) => segment.enhancePlan).length;
    return {
      enhanceActive: eligible > 0,
      enhanceReason: eligible > 0 ? null : "noEligibleSegments",
      profile: enhanceTemplate.profile,
      encoder,
      targetWidth,
      targetHeight,
      eligible,
      // 完整计划交给上层持有：降级阶梯（`nextCastEnhancementPlan`）要按它算下一档，
      // 换档/降级时重新 plan 也直接拿它当模板。
      plan: planned.find((segment) => segment.enhancePlan)?.enhancePlan ?? null,
      ineligible,
    };
  };

  return {
    async plan(queueItems, { enhance = null, overrides = null } = {}) {
      segments.length = 0;
      sourceProbes.clear();
      // 登记之后、起流之前，整条队列都不能被清理动到：`run()` 里还会按 startIndex 再收窄一次范围。
      // 增强片段的体积约为源片段的 4 倍，挂机切段比过去更容易触到字节上限，这个窗口不能留空。
      runStartIndex = 0;
      enhanceTemplate = enhance && enhance.available !== false ? enhance : null;
      enhanceKey = createCastSegmentEnhancementKey(enhanceTemplate);
      const planned = queueItems.map((item, index) => {
        // 换档续播时把当前片段的起点前移：重开的流从"观众正在看的位置"接着走，
        // 而不是把整段重放一遍。队列下标与 items 的对齐关系不变。
        const overrideStart = Number(overrides?.[index]?.startTime);
        const cutStartTime = Number.isFinite(overrideStart) && overrideStart >= 0 && overrideStart < item.endTime - 0.5
          ? overrideStart
          : item.startTime;
        const segment = {
          index,
          item,
          cutStartTime,
          cacheId: createId(item.videoId, cutStartTime, item.endTime, enhanceKey),
          filePath: null,
          state: "pending",
          started: false,
          readyAt: null,
          detail: "",
          mode: "copy",
          durationSeconds: null,
          encodeSeconds: null,
          enhancePlan: null,
          eligible: true,
        };
        segment.filePath = segmentPath(segment);
        segments.push(segment);
        return segment;
      });
      try { await mkdir(segmentCacheRoot, { recursive: true }); } catch { /* 缓存目录建不出来时按未切过处理 */ }
      const classification = enhanceTemplate ? await classifyQueue(planned) : null;
      for (const segment of planned) {
        if (!segment.eligible) continue;
        // 上一轮挂机已经切过的段直接复用，不再开 ffmpeg。
        // 这一步必须等完再开始切段，否则会和"切段"抢同一个文件。
        try {
          await access(segment.filePath);
          segment.state = "ready";
          segment.started = true;
          segment.readyAt = 0;
          // 复用段的真实时长要补测：时间轴按它换算电视位置。
          void measureSegment(segment).then((seconds) => { segment.durationSeconds = seconds; });
        } catch { /* 还没切过，交给切段流程 */ }
      }
      trim();
      void pruneCache();
      enhanceSummary = {
        enhanceActive: Boolean(classification?.enhanceActive),
        enhanceReason: classification?.enhanceReason ?? null,
        profile: classification?.profile ?? null,
        encoder: classification?.encoder ?? null,
        targetWidth: classification?.targetWidth ?? null,
        targetHeight: classification?.targetHeight ?? null,
        planned: planned.length,
        eligible: classification?.eligible ?? 0,
        plan: classification?.plan ?? null,
        ineligible: classification?.ineligible ?? [],
      };
      return { ...enhanceSummary };
    },
    /** 增强登记的摘要（已就绪段数由 `status()` 统计，两者口径不同不能混用）。 */
    enhanceInfo() {
      return { ...enhanceSummary };
    },
    /**
     * 找从 `index` 起（含回绕）第一个"还能用"的段。增强会排除部分片段
     * （HDR/10-bit），起点落在这种段上时必须顺延，否则整条流起不来。
     */
    usableIndex(index) {
      if (!segments.length) return 0;
      const total = segments.length;
      const start = ((Math.floor(index) || 0) % total + total) % total;
      for (let offset = 0; offset < total; offset += 1) {
        const cursor = (start + offset) % total;
        if (segments[cursor].state !== "failed") return cursor;
      }
      return start;
    },
    /** 这一段切出来实际有多长（秒）；还没切好/测不出来时返回 null。 */
    durationOf(index) {
      const seconds = Number(segments[index]?.durationSeconds);
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    },
    /** 这一段是不是已经切好（转码需要时间，就绪状态决定一条流能覆盖到哪儿）。 */
    isReady(index) {
      return segments[index]?.state === "ready";
    },
    /** 等到第 index 段真的切好（或确定失败）。 */
    async waitForSegment(index) {
      const deadline = now() + readyTimeoutMs;
      while (now() < deadline) {
        if (closed) return { ok: false, reason: "投屏已停止" };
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
     * 从第 `index` 段起一条连续流。覆盖范围是"已经切好的连续前缀"（坏段跳过），
     * 返回 `{ stream, stop, firstIndex, endIndex, indices }`；起点段切不出来时返回
     * `{ failed: true, reason }`，调用方应换下一段重试。
     */
    async prepareMedia({ index = 0 } = {}) {
      return this.run({ index, asFile: true });
    },
    async run({ index = 0, asFile = false } = {}) {
      const requested = Math.max(0, Math.min(segments.length - 1, Math.floor(index) || 0));
      // 起点可能落在被增强排除的段上（HDR/10-bit）或切不出来的段上：顺延到能用的那一段。
      const from = this.usableIndex(requested);
      // 从等待首段开始就保护本次流会用到的缓存；否则异步清理可能在合批期间删掉
      // 已标记为 ready、但 concat ffmpeg 还没来得及打开的片段。
      runStartIndex = from;
      const first = await this.waitForSegment(from);
      if (!first.ok) return { failed: true, reason: first.reason, failedIndex: from };
      // 给后台切段一个有限的合批窗口，避免首段刚就绪就封装成单片段文件。
      // 慢转码不无限拖延起播；仍保留有限 MP4 的时长索引和 Range 能力。
      if (asFile) {
        const deadline = now() + (options.batchWaitMs ?? 1500);
        void prepareNext();
        while (!closed && now() < deadline) {
          let seconds = 0;
          let pending = false;
          for (const segment of segments.slice(from)) {
            if (seconds >= 300) break;
            if (segment.state === "pending") { pending = true; break; }
            if (segment.state === "ready") seconds += segment.durationSeconds || (segment.item.endTime - segment.cutStartTime);
          }
          if (!pending) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (closed) return { failed: true, reason: "投屏已停止", failedIndex: from };
      }
      const usable = [];
      const indices = [];
      let endIndex = segments.length;
      let preparedSeconds = 0;
      for (let cursor = from; cursor < segments.length; cursor += 1) {
        const segment = segments[cursor];
        // 有限文件分批封装，避免已缓存整晚队列时复制出一个巨大的临时文件。
        if (asFile && preparedSeconds >= 300) { endIndex = cursor; break; }
        if (segment.state === "ready") {
          usable.push(segment); indices.push(cursor);
          preparedSeconds += segment.durationSeconds || (segment.item.endTime - segment.cutStartTime);
          continue;
        }
        // 确定失败（切不出/编码转不动）的段直接排除，别让它挡住后面的段。
        if (segment.state === "failed") continue;
        // 还没切好：这一条流到这里为止，就绪后从它接着开新流。
        endIndex = cursor;
        break;
      }
      if (!usable.length) return { failed: true, reason: "没有可切出的片段", failedIndex: from };
      await mkdir(workingRoot, { recursive: true });
      const directory = await mkdtemp(path.join(workingRoot, "run-"));
      const listPath = path.join(directory, "segments.ffconcat");
      await writeFile(listPath, renderConcatList(usable.map((segment) => segment.filePath)));
      void prepareNext();
      if (asFile) {
        const filePath = path.join(directory, "queue.mp4");
        const cleanup = async () => { await rm(directory, { recursive: true, force: true }); };
        try {
          const result = await runFfmpeg(createCastConcatFileArgs({ listPath, outputPath: filePath }), { timeoutMessage: "投屏文件封装超时" });
          if (!result.ok || closed) throw new Error(closed ? "投屏已停止" : result.detail);
          const fileStat = await stat(filePath);
          if (!fileStat.size) throw new Error("投屏文件为空");
          const durationSeconds = await measureSegment({ filePath });
          const stop = async () => {
            activeStops.delete(stop);
            await cleanup();
          };
          activeStops.add(stop);
          return { filePath, contentType: "video/mp4", durationSeconds, stop, firstIndex: from, endIndex, indices };
        } catch (error) {
          await cleanup().catch(() => undefined);
          return { failed: true, reason: error.message, failedIndex: from };
        }
      }
      const child = spawnImpl(ffmpegPath, createCastConcatStreamArgs({ listPath }), {
        windowsHide: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      // 连续流被中断的原因要留给上层如实上报：以前这里只 resume() 丢掉，
      // 电视端只剩下"无法播放这一段的格式"这种猜出来的原因。
      let concatDetail = "";
      child.stderr?.on("data", (chunk) => { concatDetail = `${concatDetail}${chunk}`.slice(-400); });
      child.stderr?.resume?.();
      let stopped = false;
      const cleanup = () => {
        void unlink(listPath).catch(() => undefined);
        void rm(directory, { recursive: true, force: true }).catch(() => undefined);
      };
      const stop = async () => {
        if (stopped) return;
        stopped = true;
        activeStops.delete(stop);
        await terminateChildProcess(child, { killTree: true }).catch(() => undefined);
        cleanup();
      };
      activeStops.add(stop);
      child.once("error", (error) => child.stdout?.destroy(error));
      child.once("close", (code) => {
        if (!stopped) {
          stopped = true;
          activeStops.delete(stop);
          cleanup();
          if (code) {
            streamErrors = [...streamErrors, { index: from, detail: concatDetail.trim() || `ffmpeg exited with ${code}` }].slice(-10);
            child.stdout?.destroy(new Error(`连续流中断（ffmpeg ${code}）。`));
          }
        }
      });
      return { stream: child.stdout, stop, firstIndex: from, endIndex, indices };
    },
    /** 每段的切段状态，用于"这一段为什么没播"的说明。 */
    status() {
      return segments.map((segment, index) => ({
        index,
        title: segment.item?.title ?? "",
        state: segment.state,
        detail: segment.detail,
        mode: segment.mode,
        /** 这一段是不是按当前增强档重出的（降级/换档后会被重新登记）。 */
        enhanced: Boolean(segment.enhancePlan),
        encodeSeconds: segment.encodeSeconds,
        durationSeconds: segment.durationSeconds,
      }));
    },
    segmentState(index) {
      return segments[index]?.state ?? "missing";
    },
    /** 取走"连续流被中断"的原因，供调用方记进失败列表（异常必须有出口）。 */
    takeStreamErrors() {
      const list = streamErrors;
      streamErrors = [];
      return list;
    },
    async close() {
      closed = true;
      // 预取的批次与在播的批次同时存在：两个都要收，否则预取那份临时目录会留在磁盘上。
      await Promise.allSettled([...activeStops].map((stop) => stop()));
      activeStops.clear();
      runStartIndex = null;
      await pruneCache();
    },
  };
}
