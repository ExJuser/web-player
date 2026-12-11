import path from "node:path";
import { isImageSubtitleCodec } from "./subtitleCodecUtils.mjs";

const mp4FormatNames = new Set(["mov", "mp4", "m4a", "3gp", "3g2", "mj2"]);
// 浏览器 <video> 根本不解封装的容器：WebM/Matroska 解封装器覆盖不到它们，
// 所以「内部是 H.264」也无法直放，必须实时流式换容器。按 ffprobe 报出的容器名判定，不看扩展名。
const undemuxableContainerNames = new Set(["asf", "avi", "flv", "rm", "rmvb"]);
const directVideoCodecs = new Set(["h264", "av1", "vp8", "vp9"]);
const directAudioCodecs = new Set(["aac", "mp3", "opus", "vorbis"]);
const mp4AudioCodecs = new Set(["aac", "mp3"]);
const compatibleHardwareVideoEncoders = ["h264_nvenc", "h264_qsv", "h264_amf"];
const hardwareProbeEncoderArgs = {
  h264_nvenc: ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "20", "-b:v", "0"],
  h264_qsv: ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20"],
  h264_amf: ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "20", "-qp_p", "20"],
};
const mediaContentTypesByExtension = {
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "application/x-subrip; charset=utf-8",
  ".ass": "text/plain; charset=utf-8",
  ".ssa": "text/plain; charset=utf-8",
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

function compatibilityResult(probe, playability, { canRemux = false, canTranscode = false } = {}) {
  return { probe, playability, canRemux, canTranscode };
}

export function mediaContentTypeForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return mediaContentTypesByExtension[extension] ?? "application/octet-stream";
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
    channels: Number.isFinite(Number(stream?.channels)) ? Number(stream.channels) : undefined,
    frameRate: parseFrameRate(stream?.avg_frame_rate) ?? parseFrameRate(stream?.r_frame_rate),
    fieldOrder: typeof stream?.field_order === "string" ? stream.field_order.toLowerCase() : undefined,
    hasBFrames: Number.isFinite(Number(stream?.has_b_frames)) ? Number(stream.has_b_frames) : 0,
    nonMonotonicPts: Boolean(stream?.non_monotonic_pts),
    bitRate: parseNumber(stream?.bit_rate),
    language: typeof tags.language === "string" ? tags.language : undefined,
    title: typeof tags.title === "string" ? tags.title : undefined,
  };
}

export function normalizeMediaProbe(rawProbe) {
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

export function isUndemuxableContainer(probe) {
  const names = Array.isArray(probe?.format?.names) ? probe.format.names : [];
  return names.some((name) => undemuxableContainerNames.has(name));
}

function basePlayability(status, reason, probe) {
  const bitRate = probe?.video?.bitRate ?? probe?.format?.bitRate;
  return {
    status,
    reason,
    container: probe?.format?.name,
    // 客户端要按这个字段决定是否自动启用实时流式播放，不能让前端再去猜容器或匹配文案。
    containerUndemuxable: isUndemuxableContainer(probe),
    // 含 B 帧却缺失/损坏 ctts 的 MP4 会出现 P 帧 PTS 倒流，浏览器会稳定丢弃过期 P 帧；
    // 客户端据此自动切实时流转码平滑播放。
    nonMonotonicPts: Boolean(probe?.video?.nonMonotonicPts),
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
  if (!video) return undefined;
  if (video.nonMonotonicPts) {
    return "视频时间戳（PTS）顺序异常，将自动通过实时流平滑播放。";
  }
  if (video.codec !== "h264" || /10/i.test(video.profile || "") || /10|12|16/.test(video.pixelFormat || "")) return undefined;

  const reasons = [];
  const pixels = (video.width || 0) * (video.height || 0);
  if (pixels >= 3840 * 2160) reasons.push("4K 分辨率");
  if (video.frameRate && video.frameRate > 45) reasons.push(`${Math.round(video.frameRate)}fps`);
  if (bitRate && bitRate >= 40 * 1000 * 1000) reasons.push(`${formatRiskBitRate(bitRate)} 高码率`);
  if (video.level && video.level > 42) reasons.push(`H.264 Level ${(video.level / 10).toFixed(1)}`);

  if (!reasons.length) return undefined;
  return `视频编码可播放，但 ${reasons.join("、")} 可能让浏览器解码掉帧。`;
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
    return compatibilityResult(probe, basePlayability("unsupported", "HEVC/H.265 在浏览器无法直放时将自动实时转码播放。", probe), { canTranscode: true });
  }

  if (video.codec === "h264" && /10/i.test(video.profile || "")) {
    return compatibilityResult(probe, basePlayability("unsupported", "10-bit H.264 在浏览器无法直放时将自动实时转码播放。", probe), { canTranscode: true });
  }

  if (video.pixelFormat && /10|12|16/.test(video.pixelFormat)) {
    return compatibilityResult(probe, basePlayability("unsupported", "高位深视频在浏览器无法直放时将自动实时转码播放。", probe), { canTranscode: true });
  }

  if (!directVideoCodecs.has(video.codec)) {
    return compatibilityResult(probe, basePlayability("unsupported", `${video.codec} 视频编码将自动实时转码为 H.264 播放。`, probe), { canTranscode: true });
  }

  if (audio && !directAudioCodecs.has(audio.codec)) {
    return compatibilityResult(probe, basePlayability("unsupported", `${audio.codec} 音频编码将自动实时转码为 AAC 播放。`, probe), { canTranscode: true });
  }

  const isMp4File = extension === ".mp4" || extension === ".m4v";
  const isMp4Container = probe.format.names.some((name) => mp4FormatNames.has(name));
  const hasMp4CompatibleStreams = video.codec === "h264" && (!audio || mp4AudioCodecs.has(audio.codec));

  if (isMp4File && isMp4Container) {
    return compatibilityResult(
      probe,
      basePlayability(
        "direct",
        hasImageSubtitle ? "视频可直接播放；图片型字幕轨不会原生显示。" : "视频可直接播放。",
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
          ? "此容器浏览器不能解封装，但内部编码可播：将自动实时换封装播放，不重新编码。"
          : "编码可浏览器播放，但当前容器不稳定。",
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
    nonMonotonicPts: false,
    canRemux: false,
    canTranscode: false,
  };
}

/**
 * 检测解码重排后的帧序列是否存在 PTS 倒流（典型成因：含 B 帧的 MP4 缺失 ctts，所有包 PTS === DTS，
 * 导致 P 帧显示时间落后于前方的 B 帧，Chromium 渲染管线会将其判为过期帧直接丢弃）。
 */
export function detectNonMonotonicPtsFromFrames(frames) {
  const list = Array.isArray(frames) ? frames : [];
  let maxPts = null;
  let inversions = 0;
  let bFrameCount = 0;
  let frameCount = 0;
  for (const frame of list) {
    if (frame?.pict_type === "B") bFrameCount += 1;
    const pts = Number(frame?.pts_time);
    if (!Number.isFinite(pts)) continue;
    frameCount += 1;
    if (maxPts !== null && pts < maxPts - 0.001) {
      inversions += 1;
    } else if (maxPts === null || pts > maxPts) {
      maxPts = pts;
    }
  }
  return {
    nonMonotonicPts: inversions >= 2,
    inversions,
    bFrameCount,
    frameCount,
  };
}

async function sampleVideoFramesPts(runProcess, filePath, readInterval, options = {}) {
  const raw = await runProcess("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-read_intervals",
    readInterval,
    "-show_entries",
    "frame=pts_time,pict_type",
    "-print_format",
    "json",
    filePath,
  ], options);
  const parsed = JSON.parse(raw || "{}");
  return detectNonMonotonicPtsFromFrames(parsed?.frames);
}

/**
 * 仅对「含 B 帧且浏览器会尝试直放」的视频做轻量级帧时间戳抽样（约 48 帧，通常 100~200ms）。
 * 探测失败时安全降级为 false，不影响常规播放。
 */
export async function probeVideoTimestampOrder(runProcess, filePath, rawProbe, options = {}) {
  const probe = normalizeMediaProbe(rawProbe);
  if (!probe.video || isUndemuxableContainer(probe)) return false;
  if (!(probe.video.hasBFrames > 0)) return false;
  try {
    const firstSample = await sampleVideoFramesPts(runProcess, filePath, "%+#48", options);
    if (firstSample.nonMonotonicPts) return true;
    if (firstSample.bFrameCount === 0 && probe.format.duration && probe.format.duration > 30) {
      const seekSeconds = Math.min(15, Math.floor(probe.format.duration * 0.1));
      const secondSample = await sampleVideoFramesPts(runProcess, filePath, `${seekSeconds}%+#32`, options);
      return secondSample.nonMonotonicPts;
    }
    return false;
  } catch {
    return false;
  }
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
  const parsed = JSON.parse(raw || "{}");
  const hasNonMonotonicPts = await probeVideoTimestampOrder(runProcess, filePath, parsed, options);
  if (Array.isArray(parsed?.streams)) {
    const videoStream = parsed.streams.find((stream) => String(stream?.codec_type || "") === "video");
    if (videoStream) {
      videoStream.non_monotonic_pts = hasNonMonotonicPts;
    }
  }
  return parsed;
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
          ...hardwareProbeEncoderArgs[videoEncoder],
          "-pix_fmt", "yuv420p",
          "-f", "null",
          "-",
        ],
        {
          timeoutMs: 10_000,
          timeoutMessage: "硬件编码器探测超时。",
          signal,
          abortMessage: "已取消编码器探测。",
        },
      );
      return videoEncoder;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return "libx264";
}
