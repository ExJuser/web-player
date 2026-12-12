import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { collectExtraFanartNames, isExtraFanartDirectoryName } from "../src/videoArtworkCore.mjs";
import { resolveMediaPathInsideRealRoot, videoExtensions } from "./mediaRoots.mjs";
import { runProcess, terminateChildProcess, trackChildProcess } from "./processRunner.mjs";

export const FANART_TIMELINE_ALGORITHM_VERSION = 5;

const FEATURE_WIDTH = 32;
const FEATURE_HEIGHT = 18;
const FEATURE_PIXELS = FEATURE_WIDTH * FEATURE_HEIGHT;
const FEATURE_FRAME_BYTES = FEATURE_PIXELS * 3;
const VERIFY_WIDTH = 160;
const VERIFY_HEIGHT = 90;
const VERIFY_FRAME_BYTES = VERIFY_WIDTH * VERIFY_HEIGHT;
const REFINE_WINDOW_SECONDS = 3;
const REFINE_FPS = 10;

const COARSE_CANDIDATE_FLOOR = 0.42;
const COARSE_REFINE_FLOOR = 0.46;
const PEAK_MERGE_WINDOW_SECONDS = REFINE_WINDOW_SECONDS / 2;
const MAX_COARSE_PEAKS = 6;

const EXACT_GRAY_ZNCC = 0.8;
const EXACT_EDGE_ZNCC = 0.34;
const EXACT_STRONG_GRAY_ZNCC = 0.88;
const EXACT_STRONG_GRAY_EDGE_FLOOR = 0.28;
const APPROX_GRAY_ZNCC = 0.62;
const APPROX_EDGE_ZNCC = 0.23;
const APPROX_STRONG_GRAY_ZNCC = 0.72;
const APPROX_STRONG_GRAY_EDGE_FLOOR = 0.19;
const EDGE_PREFILTER_GRAY_FLOOR = 0.56;

const FINISHED_JOB_TTL_MS = 15 * 60 * 1000;
const MAX_FINISHED_JOBS = 20;

function createJobCancelledError() {
  const error = new Error("剧照时间轴定位已取消。");
  error.code = "FANART_TIMELINE_CANCELLED";
  return error;
}

function isCancelledError(error) {
  return error?.code === "FANART_TIMELINE_CANCELLED";
}

function dotProduct(left, right) {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    sum += left[index] * right[index];
  }
  return sum;
}

/**
 * 从 RGB24 缓冲区指定矩形子窗提取归一化亮度向量与 4×4 网格色度特征。
 */
export function extractSubRgbFeatures(rgbBuffer, bufferWidth, x0, y0, width, height) {
  const pixels = width * height;
  const luma = new Float32Array(pixels);
  let lumaSum = 0;
  let writeIdx = 0;
  for (let y = y0; y < y0 + height; y += 1) {
    for (let x = x0; x < x0 + width; x += 1) {
      const offset = (y * bufferWidth + x) * 3;
      const value = 0.299 * rgbBuffer[offset] + 0.587 * rgbBuffer[offset + 1] + 0.114 * rgbBuffer[offset + 2];
      luma[writeIdx] = value;
      writeIdx += 1;
      lumaSum += value;
    }
  }

  const lumaMean = lumaSum / pixels;
  let lumaNormSq = 0;
  for (let index = 0; index < pixels; index += 1) {
    const centered = luma[index] - lumaMean;
    luma[index] = centered;
    lumaNormSq += centered * centered;
  }
  const lumaInvNorm = lumaNormSq > 1e-6 ? 1 / Math.sqrt(lumaNormSq) : 0;
  if (lumaInvNorm > 0) {
    for (let index = 0; index < pixels; index += 1) {
      luma[index] *= lumaInvNorm;
    }
  }

  const chroma = new Float32Array(32);
  const blockW = Math.max(1, Math.floor(width / 4));
  const blockH = Math.max(1, Math.floor(height / 4));
  const countPerBlock = blockW * blockH;
  for (let by = 0; by < 4; by += 1) {
    for (let bx = 0; bx < 4; bx += 1) {
      let rg = 0;
      let byDiff = 0;
      for (let dy = 0; dy < blockH; dy += 1) {
        const y = y0 + by * blockH + dy;
        for (let dx = 0; dx < blockW; dx += 1) {
          const x = x0 + bx * blockW + dx;
          const offset = (y * bufferWidth + x) * 3;
          const r = rgbBuffer[offset];
          const g = rgbBuffer[offset + 1];
          const b = rgbBuffer[offset + 2];
          rg += r - g;
          byDiff += 2 * b - r - g;
        }
      }
      const idx = (by * 4 + bx) * 2;
      chroma[idx] = rg / countPerBlock;
      chroma[idx + 1] = byDiff / countPerBlock;
    }
  }

  let chromaNormSq = 0;
  for (let index = 0; index < 32; index += 1) {
    chromaNormSq += chroma[index] * chroma[index];
  }
  const chromaInvNorm = chromaNormSq > 1e-6 ? 1 / Math.sqrt(chromaNormSq) : 0;
  if (chromaInvNorm > 0) {
    for (let index = 0; index < 32; index += 1) {
      chroma[index] *= chromaInvNorm;
    }
  }

  return { luma, chroma };
}

/**
 * 提取整帧 RGB 的归一化亮度特征与 4×4 网格色度特征。
 */
export function extractFrameFeatures(rgbBuffer, width = FEATURE_WIDTH, height = FEATURE_HEIGHT) {
  return extractSubRgbFeatures(rgbBuffer, width, 0, 0, width, height);
}

export function scoreFrameFeatures(frameFeatures, fanartFeatures) {
  const lumaSim = dotProduct(frameFeatures.luma, fanartFeatures.luma);
  const chromaSim = dotProduct(frameFeatures.chroma, fanartFeatures.chroma);
  return {
    score: 0.8 * lumaSim + 0.2 * chromaSim,
    lumaSim,
    chromaSim,
  };
}

function cropGrayBuffer(buffer, bufferWidth, x0, y0, width, height) {
  const out = new Float32Array(width * height);
  let writeIdx = 0;
  for (let y = y0; y < y0 + height; y += 1) {
    const rowOffset = y * bufferWidth + x0;
    for (let x = 0; x < width; x += 1) {
      out[writeIdx] = buffer[rowOffset + x];
      writeIdx += 1;
    }
  }
  return out;
}

/** 计算灰度图 Sobel 梯度幅值，过滤仅靠暗度/色块相似造成的误报。 */
export function computeSobelMagnitude(grayBuffer, width, height) {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const gx =
        -grayBuffer[i - width - 1] +
        grayBuffer[i - width + 1] -
        2 * grayBuffer[i - 1] +
        2 * grayBuffer[i + 1] -
        grayBuffer[i + width - 1] +
        grayBuffer[i + width + 1];
      const gy =
        -grayBuffer[i - width - 1] -
        2 * grayBuffer[i - width] -
        grayBuffer[i - width + 1] +
        grayBuffer[i + width - 1] +
        2 * grayBuffer[i + width] +
        grayBuffer[i + width + 1];
      out[i] = Math.hypot(gx, gy);
    }
  }
  return out;
}

export function computeGrayscaleZncc(bufferA, bufferB) {
  const length = Math.min(bufferA?.length ?? 0, bufferB?.length ?? 0);
  if (!length) return 0;
  let meanA = 0;
  let meanB = 0;
  for (let index = 0; index < length; index += 1) {
    meanA += bufferA[index];
    meanB += bufferB[index];
  }
  meanA /= length;
  meanB /= length;

  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let index = 0; index < length; index += 1) {
    const da = bufferA[index] - meanA;
    const db = bufferB[index] - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  return denomA > 1e-6 && denomB > 1e-6 ? numerator / Math.sqrt(denomA * denomB) : 0;
}

export function classifyFanartMatch({ refinedScore, hiResZncc, edgeZncc, timestampSeconds }) {
  const roundedHiRes = Math.round((Number(hiResZncc) || 0) * 1000) / 1000;
  const roundedScore = Math.round((Math.max(Number(refinedScore) || 0, roundedHiRes)) * 1000) / 1000;
  const hasEdge = Number.isFinite(edgeZncc);
  const roundedEdge = hasEdge ? Math.round(edgeZncc * 1000) / 1000 : 1;
  const validTime = Number.isFinite(timestampSeconds) && timestampSeconds >= 0;

  const passesExact = hasEdge
    ? (roundedHiRes >= EXACT_GRAY_ZNCC && roundedEdge >= EXACT_EDGE_ZNCC) ||
      (roundedHiRes >= EXACT_STRONG_GRAY_ZNCC && roundedEdge >= EXACT_STRONG_GRAY_EDGE_FLOOR)
    : roundedScore >= EXACT_GRAY_ZNCC && roundedHiRes >= EXACT_GRAY_ZNCC;
  if (validTime && passesExact) {
    return {
      status: "matched",
      confidence: "exact",
      timestampSeconds: Math.round(timestampSeconds * 10) / 10,
      score: roundedScore,
      hiResScore: roundedHiRes,
      ...(hasEdge ? { edgeScore: roundedEdge } : {}),
    };
  }

  const passesApprox = hasEdge
    ? (roundedHiRes >= APPROX_GRAY_ZNCC && roundedEdge >= APPROX_EDGE_ZNCC) ||
      (roundedHiRes >= APPROX_STRONG_GRAY_ZNCC && roundedEdge >= APPROX_STRONG_GRAY_EDGE_FLOOR)
    : roundedScore >= APPROX_GRAY_ZNCC && roundedHiRes >= APPROX_GRAY_ZNCC;
  if (validTime && passesApprox) {
    return {
      status: "matched",
      confidence: "approximate",
      timestampSeconds: Math.round(timestampSeconds * 10) / 10,
      score: roundedScore,
      hiResScore: roundedHiRes,
      ...(hasEdge ? { edgeScore: roundedEdge } : {}),
    };
  }

  return {
    status: "unmatched",
    confidence: "none",
    timestampSeconds: null,
    score: roundedScore,
    hiResScore: roundedHiRes,
    ...(hasEdge ? { edgeScore: roundedEdge } : {}),
  };
}

export function createFanartTimelineSummary(items) {
  let landscapeCount = 0;
  let exactCount = 0;
  let approximateCount = 0;
  let unmatchedCount = 0;
  for (const item of items) {
    if (item?.isLandscape16x9) landscapeCount += 1;
    if (item?.confidence === "exact") exactCount += 1;
    else if (item?.confidence === "approximate") approximateCount += 1;
    else unmatchedCount += 1;
  }
  return {
    total: items.length,
    landscapeCount,
    exactCount,
    approximateCount,
    matchedCount: exactCount + approximateCount,
    unmatchedCount,
  };
}

function pushCoarsePeak(peaks, candidate) {
  const existing = peaks.find((item) => Math.abs(item.time - candidate.time) < PEAK_MERGE_WINDOW_SECONDS);
  if (existing) {
    if (candidate.score > existing.score) {
      existing.time = candidate.time;
      existing.score = candidate.score;
      existing.lumaSim = candidate.lumaSim;
      existing.chromaSim = candidate.chromaSim;
    }
  } else {
    peaks.push({ ...candidate });
  }
  peaks.sort((left, right) => right.score - left.score);
  if (peaks.length > MAX_COARSE_PEAKS) peaks.length = MAX_COARSE_PEAKS;
}

/** 按剧照宽高比生成待匹配裁剪变体：16:9 覆盖全帧/85%裁边；3:2/4:3 覆盖等比居中裁窗与全帧拉伸；竖图取等比居中竖窗。 */
export function buildAspectCropVariants(width, height) {
  const aspect = width > 0 && height > 0 ? width / height : 16 / 9;
  if (aspect >= 1.58) {
    return [
      { key: "full100", cw: FEATURE_WIDTH, ch: FEATURE_HEIGHT, cx: 0, cy: 0, vw: VERIFY_WIDTH, vh: VERIFY_HEIGHT, vx: 0, vy: 0, cropExpr: null },
      { key: "center85", cw: 28, ch: 16, cx: 2, cy: 1, vw: 136, vh: 76, vx: 12, vy: 7, cropExpr: "crop=iw*0.85:ih*0.85:iw*0.075:ih*0.075" },
    ];
  }
  if (aspect >= 1.15) {
    const cw = Math.max(16, Math.min(FEATURE_WIDTH, Math.round(FEATURE_HEIGHT * aspect)));
    const vw = Math.max(80, Math.min(VERIFY_WIDTH, Math.round(VERIFY_HEIGHT * aspect)));
    const cw85 = Math.max(12, Math.round(cw * 0.85));
    const ch85 = Math.max(10, Math.round(FEATURE_HEIGHT * 0.85));
    const vw85 = Math.max(60, Math.round(vw * 0.85));
    const vh85 = Math.max(50, Math.round(VERIFY_HEIGHT * 0.85));
    return [
      { key: "asp100", cw, ch: FEATURE_HEIGHT, cx: Math.floor((FEATURE_WIDTH - cw) / 2), cy: 0, vw, vh: VERIFY_HEIGHT, vx: Math.floor((VERIFY_WIDTH - vw) / 2), vy: 0, cropExpr: null },
      { key: "asp85", cw: cw85, ch: ch85, cx: Math.floor((FEATURE_WIDTH - cw85) / 2), cy: Math.floor((FEATURE_HEIGHT - ch85) / 2), vw: vw85, vh: vh85, vx: Math.floor((VERIFY_WIDTH - vw85) / 2), vy: Math.floor((VERIFY_HEIGHT - vh85) / 2), cropExpr: "crop=iw*0.85:ih*0.85:iw*0.075:ih*0.075" },
      { key: "full100", cw: FEATURE_WIDTH, ch: FEATURE_HEIGHT, cx: 0, cy: 0, vw: VERIFY_WIDTH, vh: VERIFY_HEIGHT, vx: 0, vy: 0, cropExpr: null },
    ];
  }
  const cw = Math.max(10, Math.min(FEATURE_WIDTH, Math.round(FEATURE_HEIGHT * aspect)));
  const vw = Math.max(48, Math.min(VERIFY_WIDTH, Math.round(VERIFY_HEIGHT * aspect)));
  return [
    { key: "port100", cw, ch: FEATURE_HEIGHT, cx: Math.floor((FEATURE_WIDTH - cw) / 2), cy: 0, vw, vh: VERIFY_HEIGHT, vx: Math.floor((VERIFY_WIDTH - vw) / 2), vy: 0, cropExpr: null },
  ];
}

// 不同位置共用同一份参考特征，粗筛平移视频裁窗，精筛再按像素对齐。
function buildHorizontalOffsets(variant) {
  const offsets = new Set([variant.cx]);
  if (!variant.cropExpr) {
    const span = FEATURE_WIDTH - variant.cw;
    for (let x = 0; x <= span; x += 2) offsets.add(x);
    offsets.add(span);
  }
  return [...offsets];
}

function alignCropX(frame, variant) {
  if (variant.offsets.length === 1) return variant.vx;
  const { vw, samples } = variant;
  let bestX = variant.vx;
  let bestScore = -Infinity;
  // 用稀疏亮度相关性选横向位置，只对最佳位置和原中心做完整边缘校验。
  for (let x = 0; x <= VERIFY_WIDTH - vw; x += 1) {
    let sum = 0;
    let squares = 0;
    let product = 0;
    for (const sample of samples) {
      const value = frame[sample.offset + x];
      sum += value;
      squares += value * value;
      product += value * sample.weight;
    }
    const variance = squares - sum * sum / samples.length;
    const score = variance > 0 ? product / Math.sqrt(variance) : 0;
    if (score > bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  return bestX;
}

function isLandscape16x9Dimensions(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  const ratio = width / height;
  return ratio >= 1.58 && ratio <= 1.95;
}

function spawnFfmpegBytes(args, { signal, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createJobCancelledError());
      return;
    }
    const child = spawnImpl("ffmpeg", args, {
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    trackChildProcess(child);
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void terminateChildProcess(child, { killTree: true }).finally(() => reject(createJobCancelledError()));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (signal?.aborted) {
        reject(createJobCancelledError());
        return;
      }
      if (code !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString("utf8").trim();
        reject(new Error(stderrText || `ffmpeg exited with code ${code}.`));
        return;
      }
      resolve(Buffer.concat(stdoutChunks));
    });
  });
}

function listConfiguredRootIds(config) {
  const mediaRoots = Array.isArray(config?.media?.roots) ? config.media.roots : [];
  const photoRoots = Array.isArray(config?.photoAlbums?.roots) ? config.photoAlbums.roots : [];
  return [...mediaRoots, ...photoRoots]
    .map((entry) => (typeof entry?.id === "string" ? entry.id.trim() : ""))
    .filter(Boolean);
}

async function resolveVideoAndFanarts(config, rootId, relativePath) {
  const normalizedRootId = typeof rootId === "string" ? rootId.trim() : "";
  let realVideoPath;
  try {
    realVideoPath = await resolveMediaPathInsideRealRoot(config, normalizedRootId, relativePath, videoExtensions);
  } catch (error) {
    if (error instanceof Error && error.message === "Unknown media root.") {
      const configuredIds = listConfiguredRootIds(config);
      console.error(
        `[fanart-timeline] Unknown media root: rootId=${JSON.stringify(normalizedRootId)} configured=${JSON.stringify(configuredIds)} relativePath=${JSON.stringify(relativePath)}`,
      );
      const diagnosticError = new Error(
        `找不到媒体库「${normalizedRootId || "(空)"}」（服务端当前已加载 ${configuredIds.length} 个媒体库；请刷新页面重新同步配置，或检查 config/app.json 后重试）。`,
      );
      diagnosticError.code = "UNKNOWN_MEDIA_ROOT";
      diagnosticError.statusCode = 400;
      throw diagnosticError;
    }
    throw error;
  }
  const videoStats = await stat(realVideoPath);
  if (!videoStats.isFile()) {
    throw new Error("找不到对应的本地视频文件。");
  }

  const videoDirectory = path.dirname(realVideoPath);
  const dirEntries = await readdir(videoDirectory, { withFileTypes: true });
  const extraFanartDirEntry = dirEntries.find(
    (entry) => entry.isDirectory() && isExtraFanartDirectoryName(entry.name),
  );
  if (!extraFanartDirEntry) {
    return {
      realVideoPath,
      videoIdentity: { size: videoStats.size, lastModified: Math.round(videoStats.mtimeMs) },
      fanarts: [],
      fanartsSignature: "",
    };
  }

  const fanartDir = path.join(videoDirectory, extraFanartDirEntry.name);
  const fanartDirEntries = await readdir(fanartDir, { withFileTypes: true });
  const fanartNames = collectExtraFanartNames(
    fanartDirEntries.filter((entry) => entry.isFile()).map((entry) => entry.name),
  );

  const fanarts = await Promise.all(
    fanartNames.map(async (name) => {
      const filePath = path.join(fanartDir, name);
      const fileStats = await stat(filePath);
      return {
        name,
        path: filePath,
        size: fileStats.size,
        mtimeMs: Math.round(fileStats.mtimeMs),
      };
    }),
  );

  const fanartsSignature = fanarts
    .map((item) => `${item.name}:${item.size}:${item.mtimeMs}`)
    .join("|");

  return {
    realVideoPath,
    videoIdentity: { size: videoStats.size, lastModified: Math.round(videoStats.mtimeMs) },
    fanarts,
    fanartsSignature,
  };
}

function createPublicJobSnapshot(job) {
  if (!job) return null;
  return {
    jobId: job.jobId,
    rootId: job.rootId,
    relativePath: job.relativePath,
    state: job.state,
    phase: job.phase,
    phaseLabel: job.phaseLabel,
    done: job.done,
    total: job.total,
    matchedCount: job.matchedCount,
    error: job.error,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    result: job.result,
  };
}

export function createFanartTimelineService({
  loadConfig,
  getStore,
  getTools,
  spawnImpl = spawn,
  runProcessImpl = runProcess,
  now = Date.now,
} = {}) {
  const jobsById = new Map();
  const activeJobKeyByVideo = new Map();
  const abortControllersByJobId = new Map();

  function videoKeyOf(rootId, relativePath) {
    return `${rootId}|${relativePath}`;
  }

  function pruneOldJobs() {
    const cutoff = now() - FINISHED_JOB_TTL_MS;
    const finished = [];
    for (const job of jobsById.values()) {
      if (job.finishedAt !== null) finished.push(job);
    }
    finished.sort((left, right) => left.finishedAt - right.finishedAt);
    let excess = finished.length - MAX_FINISHED_JOBS;
    for (const job of finished) {
      if (job.finishedAt <= cutoff || excess > 0) {
        jobsById.delete(job.jobId);
        excess -= 1;
      }
    }
  }

  async function probeVideoDuration(videoPath, signal) {
    const stdout = await runProcessImpl(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=duration:format=duration",
        "-of",
        "json",
        videoPath,
      ],
      { timeoutMs: 10_000, signal, killTree: true },
    );
    const parsed = JSON.parse(stdout || "{}");
    const streamDuration = Number(parsed?.streams?.[0]?.duration);
    if (Number.isFinite(streamDuration) && streamDuration > 0) return streamDuration;
    const formatDuration = Number(parsed?.format?.duration);
    return Number.isFinite(formatDuration) && formatDuration > 0 ? formatDuration : 0;
  }

  async function probeImageDimensions(imagePath, signal) {
    try {
      const stdout = await runProcessImpl(
        "ffprobe",
        ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", imagePath],
        { timeoutMs: 8_000, signal, killTree: true },
      );
      const [width, height] = stdout.trim().split(",").map(Number);
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        return { width, height };
      }
    } catch {
      // 尺寸读取失败不影响特征匹配，降级为未知尺寸。
    }
    return { width: 0, height: 0 };
  }

  async function decodeFanartReference(fanart, signal) {
    const dims = await probeImageDimensions(fanart.path, signal);
    const geometryVariants = buildAspectCropVariants(dims.width, dims.height);
    const base = geometryVariants[0];
    if (base.cw < FEATURE_WIDTH) {
      // 剧照本身已放大时，只裁视频，不能同时裁掉剧照四周。
      const cw = Math.round(base.cw * 0.8);
      const vw = Math.round(base.vw * 0.8);
      geometryVariants.push({ key: "zoom80", cw, ch: 14, cx: Math.floor((FEATURE_WIDTH - cw) / 2), cy: 2,
        vw, vh: 72, vx: Math.floor((VERIFY_WIDTH - vw) / 2), vy: 9, cropExpr: null });
    }
    const variants = await Promise.all(
      geometryVariants.map(async (variant) => {
        const cropPrefix = variant.cropExpr ? `${variant.cropExpr},` : "";
        const [rgbSmall, grayLarge] = await Promise.all([
          spawnFfmpegBytes(
            [
              "-v",
              "error",
              "-i",
              fanart.path,
              "-vf",
              `${cropPrefix}scale=${variant.cw}:${variant.ch}:flags=area`,
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "pipe:1",
            ],
            { signal, spawnImpl },
          ),
          spawnFfmpegBytes(
            [
              "-v",
              "error",
              "-i",
              fanart.path,
              "-vf",
              `${cropPrefix}scale=${variant.vw}:${variant.vh}:flags=area,format=gray`,
              "-f",
              "rawvideo",
              "-pix_fmt",
              "gray",
              "pipe:1",
            ],
            { signal, spawnImpl },
          ),
        ]);
        const verifyGray = cropGrayBuffer(grayLarge, variant.vw, 0, 0, variant.vw, variant.vh);
        const offsets = buildHorizontalOffsets(variant);
        const samples = [];
        if (offsets.length > 1) {
          for (let y = 2; y < variant.vh; y += 6) {
            for (let x = 2; x < variant.vw; x += 6) {
              samples.push({ offset: (variant.vy + y) * VERIFY_WIDTH + x, weight: verifyGray[y * variant.vw + x] });
            }
          }
          const mean = samples.reduce((sum, sample) => sum + sample.weight, 0) / samples.length;
          for (const sample of samples) sample.weight -= mean;
        }
        return {
          ...variant,
          offsets,
          samples,
          features: extractFrameFeatures(rgbSmall, variant.cw, variant.ch),
          verifyGray,
          verifyEdge: computeSobelMagnitude(verifyGray, variant.vw, variant.vh),
        };
      }),
    );
    return {
      name: fanart.name,
      width: dims.width,
      height: dims.height,
      isLandscape16x9: isLandscape16x9Dimensions(dims.width, dims.height),
      variants,
    };
  }

  function scanVideoFramesPass({ videoPath, fanartRefs, useHwaccel, signal, onProgress }) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(createJobCancelledError());
        return;
      }

      const topCandidates = fanartRefs.map(() => []);
      const args = [
        "-hide_banner",
        ...(useHwaccel ? ["-hwaccel", "d3d11va"] : []),
        "-i",
        videoPath,
        "-an",
        "-sn",
        "-dn",
        "-fps_mode",
        "vfr",
        "-vf",
        `fps=2,scale=${FEATURE_WIDTH}:${FEATURE_HEIGHT}:flags=area,showinfo`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ];

      const child = spawnImpl("ffmpeg", args, {
        windowsHide: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      trackChildProcess(child);

      const frameTimestamps = [];
      let stderrCarry = "";
      let stderrTail = "";
      let processedFrames = 0;
      let carry = Buffer.alloc(0);
      let settled = false;

      const cleanup = () => signal.removeEventListener("abort", onAbort);
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        void terminateChildProcess(child, { killTree: true }).finally(() => reject(createJobCancelledError()));
      };
      signal.addEventListener("abort", onAbort, { once: true });

      const processAvailableFrames = () => {
        while (carry.length >= FEATURE_FRAME_BYTES && processedFrames < frameTimestamps.length) {
          const frameBuffer = carry.subarray(0, FEATURE_FRAME_BYTES);
          carry = carry.subarray(FEATURE_FRAME_BYTES);
          const time = frameTimestamps[processedFrames];
          processedFrames += 1;

          // 同一帧内复用相同裁切几何窗口的特征计算，避免多张同比例剧照重复提取。
          const frameFeaturesByGeometry = new Map();
          for (let index = 0; index < fanartRefs.length; index += 1) {
            let bestScored = { score: -1, lumaSim: 0, chromaSim: 0 };
            for (const variant of fanartRefs[index].variants) {
              for (const x of variant.offsets) {
                const geometryKey = `${x},${variant.cy},${variant.cw},${variant.ch}`;
                let frameFeatures = frameFeaturesByGeometry.get(geometryKey);
                if (!frameFeatures) {
                  frameFeatures = extractSubRgbFeatures(frameBuffer, FEATURE_WIDTH, x, variant.cy, variant.cw, variant.ch);
                  frameFeaturesByGeometry.set(geometryKey, frameFeatures);
                }
                const scored = scoreFrameFeatures(frameFeatures, variant.features);
                if (scored.score > bestScored.score) bestScored = scored;
              }
            }
            if (bestScored.score >= COARSE_CANDIDATE_FLOOR) {
              pushCoarsePeak(topCandidates[index], { time, ...bestScored });
            }
          }
          onProgress?.(time, processedFrames);
        }
      };

      child.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stderrTail = `${stderrTail}${text}`.slice(-2000);
        stderrCarry += text;
        const lines = stderrCarry.split(/\r?\n/u);
        stderrCarry = lines.pop() ?? "";
        for (const line of lines) {
          const match = line.match(/pts_time:\s*([\d.]+)/u);
          if (match) frameTimestamps.push(Number(match[1]));
        }
        processAvailableFrames();
      });

      child.stdout.on("data", (chunk) => {
        carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        processAvailableFrames();
      });

      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      });

      child.on("close", (code) => {
        if (settled) return;
        processAvailableFrames();
        settled = true;
        cleanup();
        if (signal.aborted) {
          reject(createJobCancelledError());
          return;
        }
        if (code !== 0) {
          const err = new Error(stderrTail.trim() || `ffmpeg exited with code ${code}.`);
          err.decodedFrames = processedFrames;
          reject(err);
          return;
        }
        resolve({ decodedFrames: processedFrames, topCandidates });
      });
    });
  }

  async function scanVideoFrames(options) {
    if (process.platform === "win32") {
      try {
        return await scanVideoFramesPass({ ...options, useHwaccel: true });
      } catch (error) {
        if (isCancelledError(error) || (error?.decodedFrames ?? 0) > 0) {
          throw error;
        }
        // d3d11va 不可用或驱动不兼容时自动回退 CPU 解码。
      }
    }
    return scanVideoFramesPass({ ...options, useHwaccel: false });
  }

  async function refineAndVerifyCandidateWindow(videoPath, approxTime, variants, signal) {
    const windowStart = Math.max(0, approxTime - REFINE_WINDOW_SECONDS / 2);
    const rawBuffer = await spawnFfmpegBytes(
      [
        "-v",
        "error",
        "-ss",
        windowStart.toFixed(3),
        "-t",
        String(REFINE_WINDOW_SECONDS),
        "-i",
        videoPath,
        "-an",
        "-sn",
        "-dn",
        "-vf",
        `fps=${REFINE_FPS},scale=${VERIFY_WIDTH}:${VERIFY_HEIGHT}:flags=area,format=gray`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
      ],
      { signal, spawnImpl },
    );

    const frameCount = Math.floor(rawBuffer.length / VERIFY_FRAME_BYTES);
    let best = { time: approxTime, grayZncc: -1, edgeZncc: -1, composite: -Infinity };
    const stepSeconds = 1 / REFINE_FPS;
    for (let index = 0; index < frameCount; index += 1) {
      const slice = rawBuffer.subarray(index * VERIFY_FRAME_BYTES, (index + 1) * VERIFY_FRAME_BYTES);
      for (const variant of variants) {
        const alignedX = alignCropX(slice, variant);
        for (const x of alignedX === variant.vx ? [variant.vx] : [variant.vx, alignedX]) {
          const subGray = cropGrayBuffer(slice, VERIFY_WIDTH, x, variant.vy, variant.vw, variant.vh);
          const grayZncc = computeGrayscaleZncc(subGray, variant.verifyGray);
          if (grayZncc < EDGE_PREFILTER_GRAY_FLOOR && best.grayZncc >= EDGE_PREFILTER_GRAY_FLOOR) continue;
          const edgeZncc = grayZncc >= EDGE_PREFILTER_GRAY_FLOOR
            ? computeGrayscaleZncc(computeSobelMagnitude(subGray, variant.vw, variant.vh), variant.verifyEdge)
            : 0;
          // 先比较置信等级，避免边缘不合格的高灰度帧挤掉有效匹配。
          const time = windowStart + index * stepSeconds;
          const { confidence } = classifyFanartMatch({ hiResZncc: grayZncc, edgeZncc, timestampSeconds: time });
          const tier = confidence === "exact" ? 2 : confidence === "approximate" ? 1 : 0;
          const composite = tier * 3 + grayZncc + 0.5 * Math.max(0, edgeZncc);
          if (composite > best.composite) best = { time, grayZncc, edgeZncc, composite };
        }
      }
    }
    return best;
  }

  async function runJob(job, { realVideoPath, videoIdentity, fanarts, fanartsSignature, signal }) {
    try {
      job.state = "scanning";
      job.phase = "preparing";
      job.phaseLabel = "提取剧照特征";
      job.done = 0;
      job.total = fanarts.length;
      job.updatedAt = now();

      const videoDurationSeconds = await probeVideoDuration(realVideoPath, signal);
      const fanartRefs = [];
      for (let index = 0; index < fanarts.length; index += 1) {
        if (signal.aborted) throw createJobCancelledError();
        fanartRefs.push(await decodeFanartReference(fanarts[index], signal));
        job.done = index + 1;
        job.updatedAt = now();
      }

      const durationTotal = Math.max(1, Math.round(videoDurationSeconds));
      job.phase = "scanning";
      job.phaseLabel = "扫描正片画面";
      job.done = 0;
      job.total = videoDurationSeconds > 0 ? durationTotal : 0;
      job.updatedAt = now();

      const coarseResult = await scanVideoFrames({
        videoPath: realVideoPath,
        fanartRefs,
        signal,
        onProgress: (ptsTime, decodedFrames) => {
          job.done = videoDurationSeconds > 0
            ? Math.min(durationTotal, Math.max(0, Math.round(ptsTime)))
            : decodedFrames;
          job.updatedAt = now();
        },
      });

      const refineIndices = fanartRefs
        .map((_, index) => index)
        .filter((index) => (coarseResult.topCandidates[index]?.[0]?.score ?? 0) >= COARSE_REFINE_FLOOR);

      job.phase = "refining";
      job.phaseLabel = "局部帧校准";
      job.done = 0;
      job.total = refineIndices.length;
      job.updatedAt = now();

      const items = fanartRefs.map((ref) => ({
        name: ref.name,
        width: ref.width,
        height: ref.height,
        isLandscape16x9: ref.isLandscape16x9,
        status: "unmatched",
        confidence: "none",
        timestampSeconds: null,
        score: 0,
        hiResScore: 0,
      }));

      let refinedCompleted = 0;
      for (const index of refineIndices) {
        if (signal.aborted) throw createJobCancelledError();
        const ref = fanartRefs[index];
        const candidates = coarseResult.topCandidates[index] ?? [];
        let bestRefined = { time: candidates[0]?.time ?? 0, grayZncc: -1, edgeZncc: -1, composite: -1 };
        let bestCoarseScore = candidates[0]?.score ?? 0;
        for (const candidate of candidates) {
          const refined = await refineAndVerifyCandidateWindow(realVideoPath, candidate.time, ref.variants, signal);
          if (refined.composite > bestRefined.composite) {
            bestRefined = refined;
            bestCoarseScore = candidate.score;
          }
        }
        const classification = classifyFanartMatch({
          refinedScore: bestCoarseScore,
          hiResZncc: bestRefined.grayZncc,
          edgeZncc: bestRefined.edgeZncc,
          timestampSeconds: bestRefined.time,
        });
        items[index] = {
          name: ref.name,
          width: ref.width,
          height: ref.height,
          isLandscape16x9: ref.isLandscape16x9,
          ...classification,
        };
        refinedCompleted += 1;
        job.done = refinedCompleted;
        job.matchedCount = items.filter((item) => item.status === "matched").length;
        job.updatedAt = now();
      }

      const result = {
        algorithmVersion: FANART_TIMELINE_ALGORITHM_VERSION,
        fanartsSignature,
        videoDurationSeconds: Math.round(videoDurationSeconds * 10) / 10,
        updatedAt: now(),
        summary: createFanartTimelineSummary(items),
        items,
      };

      const store = await getStore();
      store.saveFanartTimelineCache(
        job.rootId,
        job.relativePath,
        videoIdentity,
        FANART_TIMELINE_ALGORITHM_VERSION,
        result,
      );

      job.state = "done";
      job.phase = "done";
      job.phaseLabel = "定位完成";
      job.done = Math.max(1, job.total);
      job.total = Math.max(1, job.total);
      job.matchedCount = result.summary.matchedCount;
      job.result = result;
      job.finishedAt = now();
      job.updatedAt = job.finishedAt;
    } catch (error) {
      if (isCancelledError(error) || signal.aborted) {
        job.state = "cancelled";
        job.phase = "cancelled";
        job.phaseLabel = "已取消";
        job.error = null;
      } else {
        job.state = "failed";
        job.phase = "failed";
        job.phaseLabel = "定位失败";
        job.error = error instanceof Error ? error.message : String(error);
      }
      job.finishedAt = now();
      job.updatedAt = job.finishedAt;
    } finally {
      abortControllersByJobId.delete(job.jobId);
      if (activeJobKeyByVideo.get(job.key) === job.jobId) {
        activeJobKeyByVideo.delete(job.key);
      }
      pruneOldJobs();
    }
  }

  async function inspectPrerequisites(rootId, relativePath) {
    const tools = await getTools();
    if (!tools?.ffmpeg || !tools?.ffprobe) {
      return {
        available: false,
        reason: "未检测到 ffmpeg / ffprobe，无法执行剧照时间轴定位。",
      };
    }
    const config = await loadConfig();
    const resolved = await resolveVideoAndFanarts(config, rootId, relativePath);
    if (!resolved.fanarts.length) {
      return {
        available: false,
        reason: "当前影片目录没有 extrafanart 剧照。",
      };
    }
    return { available: true, ...resolved };
  }

  function requireRootAndRelativePath(rootId, relativePath) {
    const normalizedRootId = typeof rootId === "string" ? rootId.trim() : "";
    if (!normalizedRootId || !relativePath) {
      const error = new Error("缺少影片媒体库或相对路径。");
      error.statusCode = 400;
      throw error;
    }
    return normalizedRootId;
  }

  async function query({ rootId, relativePath }) {
    const normalizedRootId = requireRootAndRelativePath(rootId, relativePath);

    const activeJobId = activeJobKeyByVideo.get(videoKeyOf(normalizedRootId, relativePath));
    if (activeJobId && jobsById.has(activeJobId)) {
      return { status: "running", job: createPublicJobSnapshot(jobsById.get(activeJobId)) };
    }

    const prereq = await inspectPrerequisites(normalizedRootId, relativePath);
    if (!prereq.available) {
      return { status: "unavailable", reason: prereq.reason };
    }

    const store = await getStore();
    const cached = store.getFanartTimelineCache(
      normalizedRootId,
      relativePath,
      prereq.videoIdentity,
      FANART_TIMELINE_ALGORITHM_VERSION,
    );
    if (cached && cached.fanartsSignature === prereq.fanartsSignature) {
      return { status: "cached", cache: cached };
    }

    return {
      status: "idle",
      fanartCount: prereq.fanarts.length,
    };
  }

  async function start({ rootId, relativePath, force = false }) {
    const normalizedRootId = requireRootAndRelativePath(rootId, relativePath);

    const videoKey = videoKeyOf(normalizedRootId, relativePath);
    const existingJobId = activeJobKeyByVideo.get(videoKey);
    if (existingJobId && jobsById.has(existingJobId)) {
      return { status: "running", job: createPublicJobSnapshot(jobsById.get(existingJobId)) };
    }

    const prereq = await inspectPrerequisites(normalizedRootId, relativePath);
    if (!prereq.available) {
      const error = new Error(prereq.reason);
      error.code = "FANART_TIMELINE_UNAVAILABLE";
      throw error;
    }

    if (!force) {
      const store = await getStore();
      const cached = store.getFanartTimelineCache(
        normalizedRootId,
        relativePath,
        prereq.videoIdentity,
        FANART_TIMELINE_ALGORITHM_VERSION,
      );
      if (cached && cached.fanartsSignature === prereq.fanartsSignature) {
        return { status: "cached", cache: cached };
      }
    }

    const jobId = randomUUID();
    const createdAt = now();
    const job = {
      jobId,
      key: videoKey,
      rootId: normalizedRootId,
      relativePath,
      state: "queued",
      phase: "preparing",
      phaseLabel: "准备剧照特征",
      done: 0,
      total: prereq.fanarts.length,
      matchedCount: 0,
      error: null,
      startedAt: createdAt,
      updatedAt: createdAt,
      finishedAt: null,
      result: null,
    };
    const abortController = new AbortController();
    jobsById.set(jobId, job);
    activeJobKeyByVideo.set(videoKey, jobId);
    abortControllersByJobId.set(jobId, abortController);

    void runJob(job, {
      realVideoPath: prereq.realVideoPath,
      videoIdentity: prereq.videoIdentity,
      fanarts: prereq.fanarts,
      fanartsSignature: prereq.fanartsSignature,
      signal: abortController.signal,
    });

    return { status: "running", job: createPublicJobSnapshot(job) };
  }

  function getJob(jobId) {
    return createPublicJobSnapshot(jobsById.get(jobId) ?? null);
  }

  function cancelJob(jobId) {
    const job = jobsById.get(jobId);
    if (!job) return null;
    const controller = abortControllersByJobId.get(jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    if (job.finishedAt === null) {
      job.state = "cancelled";
      job.phase = "cancelled";
      job.phaseLabel = "已取消";
      job.error = null;
      job.updatedAt = now();
    }
    return createPublicJobSnapshot(job);
  }

  function getActiveJobCount() {
    return activeJobKeyByVideo.size;
  }

  async function close() {
    for (const controller of abortControllersByJobId.values()) {
      if (!controller.signal.aborted) controller.abort();
    }
  }

  return {
    query,
    start,
    getJob,
    cancelJob,
    getActiveJobCount,
    close,
  };
}
