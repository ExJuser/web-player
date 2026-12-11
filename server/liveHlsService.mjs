import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { normalizeMediaProbe, probeMediaFile, selectCompatibleMediaVideoEncoder } from "./mediaCompatibility.mjs";
import { runProcess, terminateChildProcess, trackChildProcess } from "./processRunner.mjs";

export const LIVE_HLS_SEGMENT_DURATION = 4;
const LIVE_HLS_SEEK_AHEAD_THRESHOLD = 3;
const LIVE_HLS_MAX_SESSIONS = 2;
const LIVE_HLS_IDLE_TIMEOUT_MS = 60_000;
const LIVE_HLS_SEGMENT_WAIT_TIMEOUT_MS = 25_000;
const LIVE_HLS_POLL_INTERVAL_MS = 80;

const liveHlsVideoEncoderArgs = {
  libx264: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-sc_threshold", "0"],
  h264_nvenc: ["-c:v", "h264_nvenc", "-preset", "p2", "-cq", "22", "-b:v", "0", "-pix_fmt", "yuv420p"],
  h264_qsv: ["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "22", "-pix_fmt", "yuv420p"],
  h264_amf: ["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "22", "-qp_p", "22", "-pix_fmt", "yuv420p"],
};

export function formatLiveHlsSegmentName(index) {
  return `seg_${String(index).padStart(5, "0")}.ts`;
}

export function computeLiveHlsSegmentDurations(durationSeconds, segmentDuration = LIVE_HLS_SEGMENT_DURATION) {
  const total = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : segmentDuration;
  const step = Math.max(1, Number(segmentDuration) || LIVE_HLS_SEGMENT_DURATION);
  const segments = [];
  let remaining = total;
  while (remaining > 0.001) {
    if (remaining <= step + 0.25 && segments.length > 0 && remaining < 0.5) {
      // 极短尾段并入上一段，避免 hls.js 在末尾 0.1s 切片上卡顿或 404。
      segments[segments.length - 1] = Number((segments[segments.length - 1] + remaining).toFixed(3));
      break;
    }
    const current = Math.min(step, remaining);
    segments.push(Number(Math.max(0.1, current).toFixed(3)));
    remaining -= current;
  }
  if (!segments.length) segments.push(step);
  return segments;
}

export function buildLiveHlsPlaylist(durationSeconds, segmentDuration = LIVE_HLS_SEGMENT_DURATION) {
  const durations = computeLiveHlsSegmentDurations(durationSeconds, segmentDuration);
  const targetDuration = Math.ceil(Math.max(...durations, segmentDuration));
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${targetDuration}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  durations.forEach((segDuration, index) => {
    lines.push(`#EXTINF:${segDuration.toFixed(3)},`);
    lines.push(formatLiveHlsSegmentName(index));
  });
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

export function planLiveHlsEncoding(probe, preferredHardwareEncoder = "libx264") {
  const video = probe?.video;
  const audio = probe?.audio;
  const isCopyableH264 = Boolean(
    video &&
    video.codec === "h264" &&
    !video.nonMonotonicPts &&
    !/10/i.test(video.profile || "") &&
    !/10|12|16/.test(video.pixelFormat || ""),
  );
  const videoMode = isCopyableH264 ? "copy" : "transcode";
  const videoEncoder = videoMode === "copy"
    ? "copy"
    : (liveHlsVideoEncoderArgs[preferredHardwareEncoder] ? preferredHardwareEncoder : "libx264");

  let audioMode = "none";
  if (audio) {
    // 视频需要转码时同步重编码音频，避免 -ss 起播时 -c:a copy 夹带关键帧之前数秒的前导音频包导致分片时长与起始 PTS 漂移。
    const isCopyableAac = videoMode === "copy" && audio.codec === "aac" && (!audio.channels || audio.channels <= 2);
    audioMode = isCopyableAac ? "copy" : "transcode";
  }

  const deinterlace = Boolean(
    videoMode === "transcode" &&
    video?.fieldOrder &&
    !["progressive", "unknown"].includes(video.fieldOrder),
  );

  const rawFrameRate = Number(video?.frameRate);
  const frameRate = Number.isFinite(rawFrameRate) && rawFrameRate >= 10 && rawFrameRate <= 120
    ? rawFrameRate
    : 30;

  return { videoMode, videoEncoder, audioMode, deinterlace, frameRate };
}

function createEncoderGopArgs(selectedEncoder, gopFrames, segmentDuration) {
  const gop = String(Math.max(24, Math.round(gopFrames)));
  if (selectedEncoder === "h264_qsv") {
    // QSV 忽略 -force_key_frames，必须靠 -g 与 -idr_interval 0 固定每个分片边界出 IDR 帧。
    return ["-g", gop, "-idr_interval", "0"];
  }
  if (selectedEncoder === "h264_nvenc") {
    return ["-g", gop, "-forced-idr", "1", "-force_key_frames", `expr:gte(t,n_forced*${segmentDuration})`];
  }
  if (selectedEncoder === "h264_amf") {
    return ["-g", gop, "-force_key_frames", `expr:gte(t,n_forced*${segmentDuration})`];
  }
  return ["-g", gop, "-keyint_min", gop, "-force_key_frames", `expr:gte(t,n_forced*${segmentDuration})`];
}

export function createLiveHlsFfmpegArgs({
  sourcePath,
  sessionDir,
  startSegmentIndex = 0,
  segmentDuration = LIVE_HLS_SEGMENT_DURATION,
  plan,
  videoEncoderOverride,
}) {
  const startIndex = Math.max(0, Math.floor(startSegmentIndex));
  const startTime = startIndex * segmentDuration;
  const selectedEncoder = videoEncoderOverride || plan.videoEncoder || "libx264";
  const gopFrames = (Number.isFinite(plan.frameRate) && plan.frameRate > 0 ? plan.frameRate : 30) * segmentDuration;
  const videoArgs = plan.videoMode === "copy"
    ? ["-c:v", "copy"]
    : [
        ...(plan.deinterlace ? ["-vf", "bwdif=mode=send_frame:parity=auto:deint=interlaced"] : []),
        ...(liveHlsVideoEncoderArgs[selectedEncoder] ?? liveHlsVideoEncoderArgs.libx264),
        ...createEncoderGopArgs(selectedEncoder, gopFrames, segmentDuration),
      ];
  const audioArgs = plan.audioMode === "none"
    ? ["-an"]
    : plan.audioMode === "copy"
      ? ["-map", "0:a:0?", "-c:a", "copy"]
      : ["-map", "0:a:0?", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "192k"];

  return [
    "-v", "error",
    "-y",
    "-fflags", "+genpts",
    ...(startTime > 0 ? ["-ss", String(startTime)] : []),
    "-i", sourcePath,
    "-map", "0:v:0",
    ...audioArgs,
    "-sn",
    "-dn",
    ...videoArgs,
    // 关闭 mpegts 默认 1.4s 复用延迟，让分片 PTS 与播放列表时间轴严丝合缝对齐；
    // startTime > 0 时禁止同时传 -avoid_negative_ts make_zero，否则会把 -output_ts_offset 抹零导致 hls.js 断点起播黑屏。
    "-muxdelay", "0",
    "-muxpreload", "0",
    ...(startTime > 0
      ? ["-output_ts_offset", String(startTime)]
      : ["-avoid_negative_ts", "make_zero"]),
    "-f", "hls",
    "-hls_time", String(segmentDuration),
    "-hls_list_size", "0",
    "-start_number", String(startIndex),
    "-hls_flags", "temp_file+independent_segments",
    "-hls_segment_filename", path.join(sessionDir, "seg_%05d.ts"),
    path.join(sessionDir, "ffmpeg.m3u8"),
  ];
}

async function fileExistsNonEmpty(filePath) {
  try {
    const info = await stat(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

export function createLiveHlsService({
  rootDir,
  runProcessImpl = runProcess,
  spawnImpl = spawn,
  now = () => Date.now(),
  segmentDuration = LIVE_HLS_SEGMENT_DURATION,
  idleTimeoutMs = LIVE_HLS_IDLE_TIMEOUT_MS,
  segmentWaitTimeoutMs = LIVE_HLS_SEGMENT_WAIT_TIMEOUT_MS,
  maxSessions = LIVE_HLS_MAX_SESSIONS,
} = {}) {
  const sessions = new Map();
  let preferredEncoderPromise = null;
  let sweptStaleDir = false;
  let closed = false;

  const getPreferredEncoder = () => {
    if (!preferredEncoderPromise) {
      preferredEncoderPromise = selectCompatibleMediaVideoEncoder(runProcessImpl).catch(() => "libx264");
    }
    return preferredEncoderPromise;
  };

  const sweepStaleRootOnce = async () => {
    if (sweptStaleDir) return;
    sweptStaleDir = true;
    try {
      const entries = await readdir(rootDir, { withFileTypes: true });
      await Promise.all(
        entries
          .filter((entry) => !sessions.has(entry.name))
          .map((entry) => rm(path.join(rootDir, entry.name), { recursive: true, force: true }).catch(() => undefined)),
      );
    } catch {
      // 目录尚未创建或无法读取时忽略。
    }
  };

  const stopSessionProcess = async (session) => {
    const proc = session.activeProcess;
    if (!proc) return;
    session.activeProcess = null;
    proc.aborted = true;
    proc.notifyWaiters?.();
    await terminateChildProcess(proc.child, { killTree: true }).catch(() => undefined);
  };

  const destroySession = async (sessionId) => {
    const session = sessions.get(sessionId);
    if (!session) return false;
    sessions.delete(sessionId);
    session.destroyed = true;
    await stopSessionProcess(session);
    await rm(session.sessionDir, { recursive: true, force: true }).catch(() => undefined);
    return true;
  };

  const evictIfOverLimit = async () => {
    while (sessions.size >= maxSessions) {
      let oldest = null;
      for (const session of sessions.values()) {
        if (!oldest || session.lastAccessedAt < oldest.lastAccessedAt) oldest = session;
      }
      if (!oldest) break;
      await destroySession(oldest.id);
    }
  };

  const cleanupIdleSessions = async () => {
    const cutoff = now() - idleTimeoutMs;
    const staleIds = [];
    for (const session of sessions.values()) {
      if (session.lastAccessedAt < cutoff) staleIds.push(session.id);
    }
    await Promise.all(staleIds.map((id) => destroySession(id)));
  };

  const idleTimer = idleTimeoutMs > 0
    ? setInterval(() => { void cleanupIdleSessions(); }, Math.min(15_000, Math.max(1000, Math.floor(idleTimeoutMs / 2))))
    : null;
  idleTimer?.unref?.();

  const startTranscodeFrom = async (session, startSegmentIndex, { forceSoftware = false } = {}) => {
    if (session.destroyed) return;
    await stopSessionProcess(session);
    if (session.destroyed) return;

    const encoder = session.plan.videoMode === "copy"
      ? "copy"
      : (forceSoftware || session.forceSoftwareEncoder ? "libx264" : session.plan.videoEncoder);
    const args = createLiveHlsFfmpegArgs({
      sourcePath: session.sourcePath,
      sessionDir: session.sessionDir,
      startSegmentIndex,
      segmentDuration,
      plan: session.plan,
      videoEncoderOverride: encoder,
    });

    const child = spawnImpl("ffmpeg", args, {
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "ignore", "pipe"],
    });
    trackChildProcess(child);

    const stderrChunks = [];
    const waiters = new Set();
    const procState = {
      child,
      startSegmentIndex,
      encoder,
      aborted: false,
      exited: false,
      exitCode: null,
      stderr: "",
      addWaiter(fn) {
        waiters.add(fn);
        return () => waiters.delete(fn);
      },
      notifyWaiters() {
        for (const fn of waiters) fn();
      },
    };
    session.activeProcess = procState;
    session.currentEncoder = encoder;

    child.stderr?.on("data", (chunk) => {
      if (stderrChunks.length < 32) stderrChunks.push(chunk);
    });
    child.once("error", (error) => {
      procState.exited = true;
      procState.exitCode = -1;
      procState.stderr = error instanceof Error ? error.message : String(error);
      procState.notifyWaiters();
    });
    child.once("close", (code) => {
      procState.exited = true;
      procState.exitCode = code;
      procState.stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
      if (
        !procState.aborted &&
        code !== 0 &&
        session.plan.videoMode === "transcode" &&
        procState.encoder !== "libx264"
      ) {
        session.forceSoftwareEncoder = true;
      }
      procState.notifyWaiters();
    });
  };

  const findHighestProducedSegment = async (session, fromIndex) => {
    try {
      const entries = await readdir(session.sessionDir);
      let highest = fromIndex - 1;
      for (const name of entries) {
        const match = /^seg_(\d{5})\.ts$/.exec(name);
        if (!match) continue;
        const idx = Number(match[1]);
        if (idx >= fromIndex && idx > highest) highest = idx;
      }
      return highest;
    } catch {
      return fromIndex - 1;
    }
  };

  const ensureTranscodeCoversSegment = async (session, targetIndex) => {
    const run = async () => {
      if (session.destroyed) return;
      const segPath = path.join(session.sessionDir, formatLiveHlsSegmentName(targetIndex));
      if (await fileExistsNonEmpty(segPath)) return;

      const proc = session.activeProcess;
      if (proc && !proc.aborted && !proc.exited && proc.startSegmentIndex <= targetIndex) {
        const highest = await findHighestProducedSegment(session, proc.startSegmentIndex);
        if (targetIndex <= Math.max(proc.startSegmentIndex, highest) + LIVE_HLS_SEEK_AHEAD_THRESHOLD) {
          return;
        }
      }
      await startTranscodeFrom(session, targetIndex);
    };
    const next = session.restartChain.then(run, run);
    session.restartChain = next.catch(() => undefined);
    await next;
  };

  const waitForSegmentFile = async (session, targetIndex, signal) => {
    const segPath = path.join(session.sessionDir, formatLiveHlsSegmentName(targetIndex));
    const deadline = now() + segmentWaitTimeoutMs;

    while (!session.destroyed && !signal?.aborted) {
      if (await fileExistsNonEmpty(segPath)) return segPath;

      const proc = session.activeProcess;
      if (proc && proc.exited) {
        if (await fileExistsNonEmpty(segPath)) return segPath;
        if (proc.aborted) {
          // 被另一个 Seek 抢占了，重新检查当前会话状态。
          if (session.destroyed) break;
          await ensureTranscodeCoversSegment(session, targetIndex);
          continue;
        }
        // 硬件编码失败时自动切回 libx264 重试一次。
        if (
          proc.exitCode !== 0 &&
          session.plan.videoMode === "transcode" &&
          proc.encoder !== "libx264" &&
          !session.forceSoftwareEncoder
        ) {
          session.forceSoftwareEncoder = true;
          await startTranscodeFrom(session, targetIndex, { forceSoftware: true });
          continue;
        }
        if (proc.exitCode === 0) {
          const error = new Error("已到达影片末尾，目标分片不存在。");
          error.statusCode = 404;
          throw error;
        }
        const error = new Error(proc.stderr || `实时转码进程异常退出（code ${proc.exitCode}）。`);
        error.statusCode = 502;
        throw error;
      }

      if (now() >= deadline) {
        const error = new Error("等待实时转码分片超时。");
        error.statusCode = 504;
        throw error;
      }

      await new Promise((resolveWait) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          removeWaiter?.();
          signal?.removeEventListener("abort", finish);
          resolveWait();
        };
        const timer = setTimeout(finish, LIVE_HLS_POLL_INTERVAL_MS);
        const removeWaiter = proc?.addWaiter?.(finish);
        signal?.addEventListener("abort", finish, { once: true });
      });
    }

    const error = new Error(session.destroyed ? "实时播放会话已关闭。" : "请求已取消。");
    error.statusCode = session.destroyed ? 410 : 499;
    throw error;
  };

  return {
    async createSession({ sourcePath, startSeconds = 0, rawProbe = null }) {
      if (closed) throw new Error("实时播放服务已关闭。");
      await sweepStaleRootOnce();
      await access(sourcePath);
      await evictIfOverLimit();

      const probeData = rawProbe ?? await probeMediaFile(runProcessImpl, sourcePath);
      const probe = normalizeMediaProbe(probeData);
      if (!probe.video) {
        const error = new Error("未检测到视频轨，无法启动实时播放。");
        error.statusCode = 400;
        throw error;
      }
      const duration = probe.format.duration || segmentDuration;
      const preferredEncoder = await getPreferredEncoder();
      const plan = planLiveHlsEncoding(probe, preferredEncoder);
      const durations = computeLiveHlsSegmentDurations(duration, segmentDuration);
      const playlist = buildLiveHlsPlaylist(duration, segmentDuration);

      const sessionId = randomBytes(12).toString("hex");
      const sessionDir = path.join(rootDir, sessionId);
      await mkdir(sessionDir, { recursive: true });

      const clampedStart = Number.isFinite(startSeconds) && startSeconds > 0
        ? Math.min(startSeconds, Math.max(0, duration - 0.5))
        : 0;
      const initialSegmentIndex = Math.min(durations.length - 1, Math.floor(clampedStart / segmentDuration));

      const session = {
        id: sessionId,
        sourcePath,
        sessionDir,
        duration,
        segmentCount: durations.length,
        playlist,
        plan,
        currentEncoder: plan.videoEncoder,
        forceSoftwareEncoder: false,
        activeProcess: null,
        restartChain: Promise.resolve(),
        lastAccessedAt: now(),
        destroyed: false,
      };
      sessions.set(sessionId, session);

      // 立刻从目标起点起流，缩短客户端拿到 m3u8 后的首段等待时间。
      void ensureTranscodeCoversSegment(session, initialSegmentIndex);

      return {
        sessionId,
        playlistUrl: `/api/media-live-hls/sessions/${sessionId}/index.m3u8`,
        duration,
        segmentDuration,
        segmentCount: durations.length,
        videoMode: plan.videoMode,
        videoEncoder: plan.videoEncoder,
        audioMode: plan.audioMode,
      };
    },

    getPlaylist(sessionId) {
      const session = sessions.get(sessionId);
      if (!session || session.destroyed) return null;
      session.lastAccessedAt = now();
      return session.playlist;
    },

    async getSegmentPath(sessionId, segmentIndex, { signal } = {}) {
      const session = sessions.get(sessionId);
      if (!session || session.destroyed) {
        const error = new Error("实时播放会话不存在或已过期。");
        error.statusCode = 404;
        throw error;
      }
      if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= session.segmentCount) {
        const error = new Error("请求的分片索引超出范围。");
        error.statusCode = 404;
        throw error;
      }
      session.lastAccessedAt = now();
      await ensureTranscodeCoversSegment(session, segmentIndex);
      const segPath = await waitForSegmentFile(session, segmentIndex, signal);
      session.lastAccessedAt = now();
      return segPath;
    },

    deleteSession: destroySession,

    async closeSessionsForSourcePath(sourcePath) {
      if (!sourcePath) return 0;
      const normalize = (value) => {
        const resolved = path.resolve(String(value));
        return process.platform === "win32" ? resolved.toLowerCase() : resolved;
      };
      const target = normalize(sourcePath);
      const matchingIds = [];
      for (const session of sessions.values()) {
        if (normalize(session.sourcePath) === target) {
          matchingIds.push(session.id);
        }
      }
      await Promise.all(matchingIds.map((id) => destroySession(id)));
      return matchingIds.length;
    },

    getActiveSessionCount() {
      return sessions.size;
    },

    async close() {
      closed = true;
      if (idleTimer) clearInterval(idleTimer);
      const ids = [...sessions.keys()];
      await Promise.all(ids.map((id) => destroySession(id)));
    },
  };
}
