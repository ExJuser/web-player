import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { hashValue } from "./hashUtils.mjs";
import { isImageSubtitleCodec } from "./subtitleCodecUtils.mjs";

const mp4FormatNames = new Set(["mov", "mp4", "m4a", "3gp", "3g2", "mj2"]);
// 浏览器 <video> 根本不解封装的容器：WebM/Matroska 解封装器覆盖不到它们，
// 所以「内部是 H.264」也播不了，必须换容器。按 ffprobe 报出的容器名判定，不看扩展名。
const undemuxableContainerNames = new Set(["asf", "avi", "flv", "rm", "rmvb"]);
const directVideoCodecs = new Set(["h264", "av1", "vp8", "vp9"]);
const directAudioCodecs = new Set(["aac", "mp3", "opus", "vorbis"]);
const mp4AudioCodecs = new Set(["aac", "mp3"]);
const compatibleHardwareVideoEncoders = ["h264_nvenc", "h264_qsv", "h264_amf"];
const compatibleVideoEncoderArgs = {
  libx264: ["-c:v", "libx264", "-preset", "medium", "-crf", "20"],
  h264_nvenc: ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "20", "-b:v", "0"],
  h264_qsv: ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20"],
  h264_amf: ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "20", "-qp_p", "20"],
};
const mediaContentTypesByExtension = {
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "application/x-subrip; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".ogv": "video/ogg",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".wmv": "video/x-ms-wmv",
  ".avi": "video/x-msvideo",
  ".flv": "video/x-flv",
};
const compatibleMediaCacheVersion = "mp4-remux-v2";

function compatibilityResult(probe, playability, { canRemux = false, canTranscode = false } = {}) {
  return { probe, playability, canRemux, canTranscode };
}

export function mediaContentTypeForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return mediaContentTypesByExtension[extension] ?? "application/octet-stream";
}

export function createCompatibleMediaCacheId(rootId, relativePath, size, lastModified) {
  return hashValue(`${rootId || ""}|${relativePath || ""}|${size || 0}|${lastModified || 0}|${compatibleMediaCacheVersion}`);
}

export function createCompatibleMediaUrl(cacheId) {
  return `/api/media-compatible/${encodeURIComponent(cacheId)}.mp4`;
}

export function resolveCompatibleMediaPath(rootPath, cacheId) {
  if (!/^[a-f0-9]{64}$/.test(cacheId)) throw new Error("Invalid compatible media id.");
  return path.join(rootPath, `${cacheId}.mp4`);
}

function splitFormatNames(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function parseNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function parseFrameRate(value) {
  if (typeof value !== "string" || !value || value === "0/0") return undefined;
  const [numerator, denominator] = value.split("/").map(Number);
  if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0) {
    const frameRate = numerator / denominator;
    return frameRate > 0 ? frameRate : undefined;
  }
  return parseNumber(value);
}

function normalizeStream(stream) {
  const tags = stream?.tags && typeof stream.tags === "object" ? stream.tags : {};
  return {
    index: Number(stream?.index),
    type: String(stream?.codec_type || "unknown"),
    codec: String(stream?.codec_name || "unknown").toLowerCase(),
    profile: typeof stream?.profile === "string" ? stream.profile : undefined,
    level: parseNumber(stream?.level),
    pixelFormat: typeof stream?.pix_fmt === "string" ? stream.pix_fmt : undefined,
    width: Number.isFinite(Number(stream?.width)) ? Number(stream.width) : undefined,
    height: Number.isFinite(Number(stream?.height)) ? Number(stream.height) : undefined,
    frameRate: parseFrameRate(stream?.avg_frame_rate) ?? parseFrameRate(stream?.r_frame_rate),
    fieldOrder: typeof stream?.field_order === "string" ? stream.field_order.toLowerCase() : undefined,
    bitRate: parseNumber(stream?.bit_rate),
    language: typeof tags.language === "string" ? tags.language : undefined,
    title: typeof tags.title === "string" ? tags.title : undefined,
  };
}

function normalizeMediaProbe(rawProbe) {
  const streams = Array.isArray(rawProbe?.streams) ? rawProbe.streams.map(normalizeStream) : [];
  const formatNames = splitFormatNames(rawProbe?.format?.format_name);
  return {
    format: {
      name: rawProbe?.format?.format_name || "unknown",
      names: formatNames,
      duration: Number(rawProbe?.format?.duration) || undefined,
      size: Number(rawProbe?.format?.size) || undefined,
      bitRate: parseNumber(rawProbe?.format?.bit_rate),
    },
    video: streams.find((stream) => stream.type === "video") ?? null,
    audio: streams.find((stream) => stream.type === "audio") ?? null,
    subtitles: streams.filter((stream) => stream.type === "subtitle"),
    streams,
  };
}

function isUndemuxableContainer(probe) {
  const names = Array.isArray(probe?.format?.names) ? probe.format.names : [];
  return names.some((name) => undemuxableContainerNames.has(name));
}

function basePlayability(status, reason, probe) {
  const bitRate = probe?.video?.bitRate ?? probe?.format?.bitRate;
  return {
    status,
    reason,
    container: probe?.format?.name,
    // 客户端要按这个字段决定"是否在画面区说明此文件播不了"，不能让前端再去猜容器或匹配文案。
    containerUndemuxable: isUndemuxableContainer(probe),
    videoCodec: probe?.video?.codec,
    audioCodec: probe?.audio?.codec,
    pixelFormat: probe?.video?.pixelFormat,
    videoProfile: probe?.video?.profile,
    videoLevel: probe?.video?.level,
    frameRate: probe?.video?.frameRate,
    bitRate,
    performanceWarning: createPlaybackPerformanceWarning(probe, bitRate),
  };
}

function formatRiskBitRate(bitRate) {
  return bitRate >= 1000 * 1000 ? `${Math.round(bitRate / 1000 / 1000)}Mbps` : `${Math.round(bitRate / 1000)}Kbps`;
}

function createPlaybackPerformanceWarning(probe, bitRate) {
  const video = probe?.video;
  if (!video || video.codec !== "h264" || /10/i.test(video.profile || "") || /10|12|16/.test(video.pixelFormat || "")) return undefined;

  const reasons = [];
  const pixels = (video.width || 0) * (video.height || 0);
  if (pixels >= 3840 * 2160) reasons.push("4K 分辨率");
  if (video.frameRate && video.frameRate > 45) reasons.push(`${Math.round(video.frameRate)}fps`);
  if (bitRate && bitRate >= 40 * 1000 * 1000) reasons.push(`${formatRiskBitRate(bitRate)} 高码率`);
  if (video.level && video.level > 42) reasons.push(`H.264 Level ${(video.level / 10).toFixed(1)}`);

  if (!reasons.length) return undefined;
  return `视频编码可播放，但 ${reasons.join("、")} 可能让浏览器解码掉帧；若画面卡顿，建议转码为较低码率的 H.264 MP4。`;
}

export function classifyMediaProbe(rawProbe, fileName = "") {
  const probe = normalizeMediaProbe(rawProbe);
  const extension = path.extname(fileName).toLowerCase();
  const video = probe.video;
  const audio = probe.audio;
  const hasImageSubtitle = probe.subtitles.some((subtitle) => isImageSubtitleCodec(subtitle.codec));

  if (!video) {
    return compatibilityResult(probe, basePlayability("unsupported", "未检测到视频轨。", probe));
  }

  if (video.codec === "hevc" || video.codec === "h265") {
    return compatibilityResult(probe, basePlayability("unsupported", "HEVC/H.265 可转码为 H.264 兼容 MP4。", probe), { canTranscode: true });
  }

  if (video.codec === "h264" && /10/i.test(video.profile || "")) {
    return compatibilityResult(probe, basePlayability("unsupported", "10-bit H.264 可转码为 8-bit H.264 兼容 MP4。", probe), { canTranscode: true });
  }

  if (video.pixelFormat && /10|12|16/.test(video.pixelFormat)) {
    return compatibilityResult(probe, basePlayability("unsupported", "高位深视频可转码为 8-bit H.264 兼容 MP4。", probe), { canTranscode: true });
  }

  if (!directVideoCodecs.has(video.codec)) {
    return compatibilityResult(probe, basePlayability("unsupported", `${video.codec} 视频编码可转码为 H.264 兼容 MP4。`, probe), { canTranscode: true });
  }

  if (audio && !directAudioCodecs.has(audio.codec)) {
    return compatibilityResult(probe, basePlayability("unsupported", `${audio.codec} 音频编码可转码为 AAC 兼容 MP4。`, probe), { canTranscode: true });
  }

  const isMp4File = extension === ".mp4" || extension === ".m4v";
  const isMp4Container = probe.format.names.some((name) => mp4FormatNames.has(name));
  const hasMp4CompatibleStreams = video.codec === "h264" && (!audio || mp4AudioCodecs.has(audio.codec));

  if (isMp4File && isMp4Container) {
    return compatibilityResult(
      probe,
      basePlayability(
        "direct",
        hasImageSubtitle ? "视频可直接播放；内封图形字幕不会原生显示。" : "视频可直接播放。",
        probe,
      ),
      { canRemux: hasMp4CompatibleStreams },
    );
  }

  if (hasMp4CompatibleStreams) {
    // .mkv 在 Chromium 里通常能播（WebM 解封装器覆盖 Matroska），而 .flv/.avi/.wmv 是彻底不解封装，
    // 两者状态相同但原因不同，文案不能合并成一句，否则总有一种情况是被说错的。
    const containerUndemuxable = isUndemuxableContainer(probe);
    return compatibilityResult(
      probe,
      basePlayability(
        "remuxRecommended",
        containerUndemuxable
          ? "此容器浏览器不能解封装，但内部编码可播：生成兼容 MP4 只换容器，不转码。"
          : "编码可浏览器播放，但当前容器不稳定，建议生成兼容 MP4。",
        probe,
      ),
      { canRemux: true },
    );
  }

  return compatibilityResult(probe, basePlayability("unknown", "当前容器或编码组合的浏览器兼容性不确定。", probe));
}

export function createNeedsLocalPathPlayability() {
  return {
    status: "needsLocalPath",
    reason: "浏览器添加的媒体库需要先配置本机路径，才能使用 ffprobe/ffmpeg。",
    // 没有探测过就没有"容器不解封装"的结论；字段必须存在且为确定布尔值，
    // 客户端靠它区分"已探测"和"旧口径缓存"（见 src/mediaPlayabilityCache.ts）。
    containerUndemuxable: false,
    canRemux: false,
    canTranscode: false,
  };
}

function createUnknownPlayability(reason = "尚未探测媒体兼容性。") {
  return {
    status: "unknown",
    reason,
    containerUndemuxable: false,
    canRemux: false,
    canTranscode: false,
  };
}

/** `options` 透传给 runProcess（`signal` 用于让可暂停/可取消的后台分析中断这次探测）。 */
export async function probeMediaFile(runProcess, filePath, options = {}) {
  const raw = await runProcess("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ], options);
  return JSON.parse(raw || "{}");
}

export async function getCachedCompatibleMedia(rootPath, rootId, video) {
  const cacheId = createCompatibleMediaCacheId(rootId, video.relativePath, video.size, video.lastModified);
  const cachePath = resolveCompatibleMediaPath(rootPath, cacheId);
  try {
    const cacheStat = await stat(cachePath);
    if (!cacheStat.isFile() || cacheStat.size <= 0) {
      await rm(cachePath, { force: true });
      return { cacheId, cachePath, compatibleUrl: undefined };
    }
    return { cacheId, cachePath, compatibleUrl: createCompatibleMediaUrl(cacheId) };
  } catch {
    return { cacheId, cachePath, compatibleUrl: undefined };
  }
}

export function createCompatibleRemuxArgs(sourcePath, outputPath) {
  return [
    "-v",
    "error",
    "-y",
    "-fflags",
    "+genpts",
    "-i",
    sourcePath,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-c",
    "copy",
    "-avoid_negative_ts",
    "make_zero",
    "-video_track_timescale",
    "90000",
    "-movflags",
    "+faststart",
    "-progress",
    "pipe:1",
    "-nostats",
    outputPath,
  ];
}

export function createCompatibleTranscodeArgs(sourcePath, outputPath, { deinterlace = false, videoEncoder = "libx264" } = {}) {
  const videoEncoderArgs = compatibleVideoEncoderArgs[videoEncoder] ?? compatibleVideoEncoderArgs.libx264;
  return [
    "-v", "error",
    "-y",
    "-fflags", "+genpts",
    "-i", sourcePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    ...(deinterlace ? ["-vf", "bwdif=mode=send_frame:parity=auto:deint=interlaced"] : []),
    ...videoEncoderArgs,
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-avoid_negative_ts", "make_zero",
    "-video_track_timescale", "90000",
    "-movflags", "+faststart",
    "-progress", "pipe:1",
    "-nostats",
    outputPath,
  ];
}

export async function selectCompatibleMediaVideoEncoder(runProcess, { signal } = {}) {
  for (const videoEncoder of compatibleHardwareVideoEncoders) {
    try {
      await runProcess(
        "ffmpeg",
        [
          "-v", "error",
          "-f", "lavfi",
          "-i", "color=c=black:s=64x64:r=1:d=1",
          "-frames:v", "1",
          "-an",
          ...compatibleVideoEncoderArgs[videoEncoder],
          "-pix_fmt", "yuv420p",
          "-f", "null",
          "-",
        ],
        {
          timeoutMs: 10_000,
          timeoutMessage: "硬件编码器探测超时。",
          signal,
          abortMessage: "已取消转码兼容 MP4。",
        },
      );
      return videoEncoder;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return "libx264";
}

export function createCompatibleRemuxTimeoutMs(sourceSize = 0) {
  const bytes = Number.isFinite(sourceSize) ? Math.max(0, sourceSize) : 0;
  // 转封装主要受磁盘吞吐影响。按保守的 5 MiB/s 给大文件动态放宽，并至少预留 10 分钟。
  return Math.max(10 * 60 * 1000, Math.ceil(bytes / (5 * 1024 * 1024) * 1000) + 5 * 60 * 1000);
}

export function createCompatibleTranscodeTimeoutMs(durationSeconds = 0, sourceSize = 0) {
  const duration = Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0;
  if (duration > 0) return Math.max(30 * 60 * 1000, Math.ceil(duration * 10 * 1000) + 10 * 60 * 1000);
  const bytes = Number.isFinite(sourceSize) ? Math.max(0, sourceSize) : 0;
  return Math.max(30 * 60 * 1000, Math.ceil(bytes / (1024 * 1024) * 1000) + 10 * 60 * 1000);
}

async function createVideoPlayability({ root, video, filePath, compatibleMediaRoot, runProcess }) {
  if (root?.source === "browser" && !root.localPath) {
    return createNeedsLocalPathPlayability();
  }

  try {
    const rawProbe = await probeMediaFile(runProcess, filePath);
    const result = classifyMediaProbe(rawProbe, video.name || video.relativePath);
    const cached = await getCachedCompatibleMedia(compatibleMediaRoot, root.id, video);
    return {
      ...result.playability,
      canRemux: result.canRemux,
      canTranscode: result.canTranscode,
      ...(cached.compatibleUrl ? { compatibleUrl: cached.compatibleUrl } : {}),
    };
  } catch (error) {
    return createUnknownPlayability(error instanceof Error ? `媒体探测失败：${error.message}` : "媒体探测失败。");
  }
}

function parseFfmpegTimestamp(value) {
  const text = String(value || "").trim();
  const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function parseFfmpegProgressChunk(chunk, state, durationSeconds, onProgress, operationLabel = "复制媒体流") {
  state.buffer += chunk.toString("utf8");
  const lines = state.buffer.split(/\r?\n/);
  state.buffer = lines.pop() ?? "";

  for (const line of lines) {
    const index = line.indexOf("=");
    if (index <= 0) continue;
    const key = line.slice(0, index);
    const value = line.slice(index + 1);
    let currentSeconds = null;
    if (key === "out_time_us" || key === "out_time_ms") {
      currentSeconds = Number(value) / 1_000_000;
    } else if (key === "out_time") {
      currentSeconds = parseFfmpegTimestamp(value);
    } else if (key === "total_size" && !(durationSeconds > 0)) {
      const processedBytes = Number(value);
      if (Number.isFinite(processedBytes) && processedBytes >= 0 && processedBytes !== state.lastProcessedBytes) {
        state.lastProcessedBytes = processedBytes;
        onProgress?.({ processedBytes, message: `正在${operationLabel}，已写入 ${formatProgressBytes(processedBytes)}` });
      }
    } else if (key === "progress" && value === "end") {
      onProgress?.({ percent: 100, message: "生成完成，正在写入缓存..." });
    }

    if (currentSeconds !== null && Number.isFinite(currentSeconds) && durationSeconds > 0) {
      const percent = Math.max(1, Math.min(99, Math.round((currentSeconds / durationSeconds) * 100)));
      if (percent !== state.lastPercent) {
        state.lastPercent = percent;
        onProgress?.({ percent, message: `正在${operationLabel} ${percent}%` });
      }
    }
  }
}

function formatProgressBytes(bytes) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(bytes / 1024))} KB`;
}

async function validateCompatibleMediaOutput(runProcess, outputPath, signal) {
  const outputStat = await stat(outputPath);
  if (!outputStat.isFile() || outputStat.size <= 0) throw new Error("生成兼容 MP4 失败：输出文件为空。");
  const probe = normalizeMediaProbe(await probeMediaFile(runProcess, outputPath, { signal }));
  if (!probe.video || !probe.format.names.some((name) => mp4FormatNames.has(name))) {
    throw new Error("生成兼容 MP4 失败：输出文件不是有效的 MP4 视频。");
  }
}

export async function remuxCompatibleMedia({ runProcess, sourcePath, sourceSize = 0, outputPath, durationSeconds = 0, signal, onProgress }) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const temporaryOutputPath = `${outputPath}.tmp.mp4`;
  await rm(temporaryOutputPath, { force: true });
  const progressState = { buffer: "", lastPercent: 0, lastProcessedBytes: -1 };
  onProgress?.({ ...(durationSeconds > 0 ? { percent: 0 } : {}), message: "正在启动 ffmpeg..." });
  try {
    await runProcess(
      "ffmpeg",
      createCompatibleRemuxArgs(sourcePath, temporaryOutputPath),
      {
        timeoutMs: createCompatibleRemuxTimeoutMs(sourceSize),
        timeoutMessage: "生成兼容 MP4 超时。",
        signal,
        abortMessage: "已取消生成兼容 MP4。",
        onStdout: (chunk) => parseFfmpegProgressChunk(chunk, progressState, durationSeconds, onProgress),
      },
    );
    onProgress?.({ ...(durationSeconds > 0 ? { percent: 100 } : {}), message: "正在校验兼容 MP4..." });
    await validateCompatibleMediaOutput(runProcess, temporaryOutputPath, signal);
    await rename(temporaryOutputPath, outputPath);
  } catch (error) {
    await rm(temporaryOutputPath, { force: true });
    throw error;
  }
  onProgress?.({ percent: 100, message: "已生成兼容 MP4。" });
}

export async function transcodeCompatibleMedia({ runProcess, sourcePath, sourceSize = 0, outputPath, durationSeconds = 0, deinterlace = false, videoEncoder = "libx264", signal, onProgress }) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const temporaryOutputPath = `${outputPath}.tmp.mp4`;
  await rm(temporaryOutputPath, { force: true });
  const progressState = { buffer: "", lastPercent: 0, lastProcessedBytes: -1 };
  onProgress?.({ ...(durationSeconds > 0 ? { percent: 0 } : {}), message: "正在启动 ffmpeg 转码..." });
  const runTranscode = async (selectedVideoEncoder) => {
    await runProcess(
      "ffmpeg",
      createCompatibleTranscodeArgs(sourcePath, temporaryOutputPath, { deinterlace, videoEncoder: selectedVideoEncoder }),
      {
        timeoutMs: createCompatibleTranscodeTimeoutMs(durationSeconds, sourceSize),
        timeoutMessage: "转码兼容 MP4 超时。",
        signal,
        abortMessage: "已取消转码兼容 MP4。",
        onStdout: (chunk) => parseFfmpegProgressChunk(chunk, progressState, durationSeconds, onProgress, "转码"),
      },
    );
  };
  try {
    try {
      await runTranscode(videoEncoder);
    } catch (error) {
      if (signal?.aborted || videoEncoder === "libx264") throw error;
      await rm(temporaryOutputPath, { force: true });
      progressState.buffer = "";
      progressState.lastPercent = 0;
      progressState.lastProcessedBytes = -1;
      onProgress?.({ ...(durationSeconds > 0 ? { percent: 0 } : {}), message: "硬件编码失败，正在改用软件编码重新开始..." });
      await runTranscode("libx264");
    }
    onProgress?.({ ...(durationSeconds > 0 ? { percent: 100 } : {}), message: "正在校验兼容 MP4..." });
    await validateCompatibleMediaOutput(runProcess, temporaryOutputPath, signal);
    await rename(temporaryOutputPath, outputPath);
  } catch (error) {
    await rm(temporaryOutputPath, { force: true });
    throw error;
  }
  onProgress?.({ percent: 100, message: "已转码为兼容 MP4。" });
}
