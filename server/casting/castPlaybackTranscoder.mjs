import { spawn } from "node:child_process";
import path from "node:path";
import { terminateChildProcess } from "../processRunner.mjs";

const HDR_TRANSFERS = new Set(["arib-std-b67", "hlg", "smpte2084", "pq"]);
const ENHANCEMENT_PROFILES = new Set(["anime", "general"]);

function finitePositive(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function parseFrameRate(value) {
  const [numerator, denominator = "1"] = String(value || "").split("/");
  const fps = Number(numerator) / Number(denominator);
  return Number.isFinite(fps) && fps > 0 ? fps : 0;
}

/**
 * ffprobe 的原始 JSON → 增强决策需要的视频参数。
 * 投屏链路（普通投屏与挂机连续流）共用这一份解析，避免两处口径漂移。
 */
export function createVideoProbeFromFfprobe(rawProbe) {
  const video = rawProbe?.streams?.find((stream) => stream?.codec_type === "video");
  if (!video) return null;
  return {
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    displayWidth: Number(video.width) || 0,
    displayHeight: Number(video.height) || 0,
    fps: parseFrameRate(video.avg_frame_rate || video.r_frame_rate),
    pixelFormat: String(video.pix_fmt || ""),
    colorTransfer: String(video.color_transfer || ""),
  };
}

export function createCastEnhancementPlan(input = {}) {
  const profile = ENHANCEMENT_PROFILES.has(input.profile) ? input.profile : null;
  if (!profile) return { available: false, reason: "enhanceUnsupported" };

  const pixelFormat = String(input.pixelFormat || "").toLowerCase();
  const colorTransfer = String(input.colorTransfer || "").toLowerCase();
  const bitDepth = Number(input.bitDepth) || (/p(?:10|12|16)(?:le|be)?$/.test(pixelFormat) ? 10 : 8);
  if (input.hdr === true || bitDepth > 8 || HDR_TRANSFERS.has(colorTransfer)) {
    return { available: false, reason: "hdrUnsupported" };
  }

  const sourceWidth = finitePositive(input.displayWidth ?? input.width, 0);
  const sourceHeight = finitePositive(input.displayHeight ?? input.height, 0);
  if (!sourceWidth || !sourceHeight) return { available: false, reason: "mediaProbeRequired" };

  const highFrameRate = finitePositive(input.fps, 0) > 40;
  const targetHeight = input.targetHeight === 1440 ? 1440 : highFrameRate ? 1440 : 2160;
  const targetWidth = targetHeight === 1440 ? 2560 : 3840;
  // 连续流必须整条流共用一种编码与分辨率，"片源已经达到目标"不等于"可以混进增强流"，
  // 所以挂机路径会用 allowAlreadyAtTarget 关掉这条拒绝，只保留色彩管线安全性检查。
  if (!input.allowAlreadyAtTarget && (sourceWidth >= targetWidth || sourceHeight >= targetHeight)) {
    return { available: false, reason: "alreadyAtTarget" };
  }

  return {
    available: true,
    profile,
    targetWidth,
    targetHeight,
    encoder: input.encoder === "h264" ? "h264" : "hevc",
    maxrate: targetHeight === 1440 ? "15M" : "25M",
    bufsize: targetHeight === 1440 ? "30M" : "50M",
    shaderPath: input.shaderPath || null,
    shaderCachePath: input.shaderCachePath || null,
  };
}

export function escapeLibplaceboPath(filePath) {
  if (!path.isAbsolute(filePath)) throw new TypeError("Enhancement shader path must be absolute.");
  return filePath.replaceAll("\\", "/").replace(/^([A-Za-z]):/, "$1\\:").replaceAll("'", "\\'");
}

/**
 * 只拼 `libplacebo` 那一截滤镜（含 hwupload/hwdownload）：普通投屏的转码流与挂机的
 * 连续流切段都用它，保证两条链路的放大/着色器参数只有一个来源。
 */
export function createEnhancementLibplaceboFilter(enhance) {
  if (!enhance || enhance.available === false) throw new TypeError("Enhancement plan is required.");
  const width = Math.round(finitePositive(enhance.targetWidth, 0));
  const height = Math.round(finitePositive(enhance.targetHeight, 0));
  if (!width || !height || width % 2 || height % 2) throw new TypeError("Enhancement target dimensions must be positive even integers.");
  const options = [
    `w=${width}`,
    `h=${height}`,
    "force_original_aspect_ratio=decrease",
    "force_divisible_by=2",
    "normalize_sar=true",
    "upscaler=ewa_lanczossharp",
    "antiringing=0.5",
    "deband=true",
  ];
  if (enhance.shaderPath) options.push(`custom_shader_path='${escapeLibplaceboPath(enhance.shaderPath)}'`);
  // 每次投屏、跳转、换档都会重启 ffmpeg；把 libplacebo 的编译产物缓存到磁盘，
  // 省掉重复的着色器编译（尤其自定义 hook 那一份），也就是省掉启动时那部分首字节延迟。
  // 缓存文件只由本机路径拼出，不接受客户端输入。
  if (enhance.shaderCachePath) options.push(`shader_cache='${escapeLibplaceboPath(enhance.shaderCachePath)}'`);
  return `format=yuv420p,hwupload,libplacebo=${options.join(":")},hwdownload,format=yuv420p`;
}

function createEnhancementFilter(enhance, playbackRate) {
  if (!enhance || enhance.available === false) return `setpts=(PTS-STARTPTS)/${playbackRate}`;
  return `${createEnhancementLibplaceboFilter(enhance)},setpts=(PTS-STARTPTS)/${playbackRate}`;
}

export function createAtempoFilter(playbackRate) {
  const factors = [];
  let remaining = playbackRate;
  while (remaining < 0.5) {
    factors.push(0.5);
    remaining /= 0.5;
  }
  while (remaining > 2) {
    factors.push(2);
    remaining /= 2;
  }
  factors.push(remaining);
  return factors.map((factor) => `atempo=${Number(factor.toFixed(6))}`).join(",");
}

export function createCastTranscodeArgs({ filePath, startTime, playbackRate, enhance = null }) {
  const enhanced = enhance && enhance.available !== false;
  const args = [
    "-hide_banner",
    "-loglevel", "error",
    "-progress", "pipe:2",
    "-stats_period", "1",
  ];
  if (enhanced) args.push("-init_hw_device", "vulkan=vk:0");
  args.push(
    "-ss", String(Math.max(0, startTime)),
    "-i", filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", createEnhancementFilter(enhance, playbackRate),
    "-af", createAtempoFilter(playbackRate),
  );
  if (enhanced) {
    args.push(
      "-c:v", enhance.encoder === "h264" ? "h264_nvenc" : "hevc_nvenc",
      "-preset", "p5",
      "-tune", "hq",
      "-rc", "vbr",
      "-cq", "24",
      "-b:v", "0",
      "-maxrate", enhance.maxrate || "25M",
      "-bufsize", enhance.bufsize || "50M",
      "-pix_fmt", "yuv420p",
    );
  } else {
    args.push(
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-tune", "zerolatency",
      "-pix_fmt", "yuv420p",
    );
  }
  args.push(
    "-c:a", "aac",
    "-ac", "2",
    "-ar", "48000",
    "-muxdelay", "0",
    "-muxpreload", "0",
    "-f", "mpegts",
    "pipe:1",
  );
  return args;
}

function parseProgressNumber(value) {
  const number = Number.parseFloat(String(value || "").replace(/x$|kbits\/s$/i, ""));
  return Number.isFinite(number) ? number : undefined;
}

export function createFfmpegProgressParser({ onProgress = () => {}, onDiagnostic = () => {} } = {}) {
  let buffered = "";
  let progress = {};
  const consumeLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    const separator = line.indexOf("=");
    if (separator < 1) {
      onDiagnostic(line);
      return;
    }
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);
    progress[key] = value;
    if (key !== "progress") return;
    onProgress({
      frame: parseProgressNumber(progress.frame),
      fps: parseProgressNumber(progress.fps),
      bitrate: parseProgressNumber(progress.bitrate),
      speed: parseProgressNumber(progress.speed),
      outTimeSeconds: parseProgressNumber(progress.out_time_us) === undefined
        ? undefined
        : parseProgressNumber(progress.out_time_us) / 1_000_000,
      state: value,
    });
    progress = {};
  };
  return {
    push(chunk) {
      buffered += String(chunk);
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      lines.forEach(consumeLine);
    },
    end() {
      if (buffered) consumeLine(buffered);
      buffered = "";
    },
  };
}

export function createCastPlaybackTranscodeStream(input, options = {}) {
  const onProgress = options.onProgress ?? input.onProgress;
  const onDiagnostic = options.onDiagnostic ?? input.onDiagnostic;
  const onExit = options.onExit ?? input.onExit;
  const diagnostics = [];
  const progressParser = createFfmpegProgressParser({
    onProgress,
    onDiagnostic: (line) => {
      diagnostics.push(line);
      if (diagnostics.length > 20) diagnostics.shift();
      onDiagnostic?.(line);
    },
  });
  const child = (options.spawnImpl ?? spawn)(
    options.ffmpegPath ?? "ffmpeg",
    createCastTranscodeArgs(input),
    { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stderr?.setEncoding?.("utf8");
  child.stderr?.on("data", (chunk) => progressParser.push(chunk));
  let closeRequested = false;
  let finished = false;
  let exitReported = false;
  const reportExit = (result) => {
    if (exitReported) return;
    exitReported = true;
    onExit?.(result);
  };
  const close = () => {
    if (closeRequested || finished) return;
    closeRequested = true;
    void terminateChildProcess(child, { killTree: true });
  };
  child.once("error", (error) => {
    if (!closeRequested) reportExit({ expected: false, error, diagnostics: [...diagnostics] });
    child.stdout?.destroy(error);
  });
  child.once("close", (code, signal) => {
    progressParser.end();
    const expected = closeRequested || code === 0;
    if (!expected) child.stdout?.destroy(new Error(`ffmpeg exited with ${code}.`));
    finished = true;
    reportExit({ expected, code, signal, diagnostics: [...diagnostics] });
  });
  return { stream: child.stdout, close };
}
