import { access } from "node:fs/promises";
import { escapeLibplaceboPath } from "./castPlaybackTranscoder.mjs";

function probeArgs(kind, shaderPath) {
  const input = [
    "-hide_banner", "-loglevel", "error",
    // Recent NVENC generations reject very small frames; 256x256 stays cheap while
    // exercising actual encoder initialization instead of merely listing codecs.
    "-f", "lavfi", "-i", "color=size=256x256:rate=1:duration=0.1",
  ];
  if (kind === "vulkan") {
    return [
      "-hide_banner", "-loglevel", "error",
      "-init_hw_device", "vulkan=vk:0",
      "-f", "lavfi", "-i", "color=size=64x64:rate=1:duration=0.1",
      "-vf", "format=yuv420p,hwupload,libplacebo=w=64:h=64,hwdownload,format=yuv420p",
      "-frames:v", "1", "-f", "null", "-",
    ];
  }
  if (kind === "shader") {
    const escaped = escapeLibplaceboPath(shaderPath);
    return [
      "-hide_banner", "-loglevel", "error",
      "-init_hw_device", "vulkan=vk:0",
      "-f", "lavfi", "-i", "color=size=64x64:rate=1:duration=0.1",
      "-vf", `format=yuv420p,hwupload,libplacebo=w=128:h=128:custom_shader_path='${escaped}',hwdownload,format=yuv420p`,
      "-frames:v", "1", "-f", "null", "-",
    ];
  }
  return [...input, "-frames:v", "1", "-c:v", kind, "-f", "null", "-"];
}

async function canRun(runProcess, ffmpegPath, args) {
  try {
    await runProcess(ffmpegPath, args, {
      timeoutMs: 10_000,
      timeoutMessage: "投屏增强能力探测超时。",
      stderrTailBytes: 8 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}

export function createCastEnhancementCapabilitiesLoader({
  runProcess,
  ffmpegPath = "ffmpeg",
  shaderPaths = {},
  prepareShaderPaths = null,
  accessImpl = access,
} = {}) {
  let cached = null;
  return async function loadCastEnhancementCapabilities() {
    if (cached) return cached;
    cached = (async () => {
      const resolvedShaderPaths = prepareShaderPaths ? await prepareShaderPaths() : shaderPaths;
      const vulkan = await canRun(runProcess, ffmpegPath, probeArgs("vulkan"));
      const [hevc, h264] = await Promise.all([
        canRun(runProcess, ffmpegPath, probeArgs("hevc_nvenc")),
        canRun(runProcess, ffmpegPath, probeArgs("h264_nvenc")),
      ]);
      const encoders = { hevc, h264 };
      const profiles = {};
      for (const profile of ["general", "anime"]) {
        const shaderPath = resolvedShaderPaths[profile];
        let assetAvailable = false;
        if (shaderPath) assetAvailable = await accessImpl(shaderPath).then(() => true, () => false);
        const shader = vulkan && assetAvailable
          ? await canRun(runProcess, ffmpegPath, probeArgs("shader", shaderPath))
          : false;
        profiles[profile] = { available: vulkan && (hevc || h264) && shader, shader };
      }
      const available = Object.values(profiles).some((profile) => profile.available);
      let reason = null;
      if (!vulkan) reason = "vulkanUnavailable";
      else if (!hevc && !h264) reason = "nvencUnavailable";
      else if (!available) reason = "shaderUnavailable";
      return { available, vulkan, encoders, profiles, reason };
    })().catch((error) => {
      cached = null;
      throw error;
    });
    return cached;
  };
}
