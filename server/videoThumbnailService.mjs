import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const thumbnailWidth = 960;
const thumbnailHeight = 540;
const playlistThumbnailWidth = 240;
const playlistThumbnailHeight = 135;

export function createVideoThumbnailFfmpegArgs(sourcePath, outputPath, { highQuality = false, seekTime, variant = "standard" } = {}) {
  const targetWidth = variant === "playlist" ? playlistThumbnailWidth : thumbnailWidth;
  const targetHeight = variant === "playlist" ? playlistThumbnailHeight : thumbnailHeight;
  const isResumeFrame = variant === "resume";
  // pad 在 yuv420p 下不接受奇数目标尺寸：播放列表的 240x135 会直接报
  // "Padded dimensions cannot be smaller than input dimensions"（ffmpeg 8 实测，
  // 所有真实影片都失败，不是个别文件）。先转 4:4:4 再 pad 就允许奇数高宽；
  // 偶数尺寸（960x540 / 高清目标）保持原像素格式，避免无谓放大 JPEG。
  const padInputFormat = targetWidth % 2 === 1 || targetHeight % 2 === 1 ? "format=yuv444p," : "";
  const filter = highQuality
    ? "thumbnail=60,scale='min(3840,iw)':'min(2160,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    : `${isResumeFrame ? "" : "thumbnail=60,"}scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,${padInputFormat}pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=0x050607`;
  return [
    "-v", "error",
    "-ss", String(isResumeFrame && Number.isFinite(seekTime) ? Math.max(0, seekTime) : 2),
    "-i", sourcePath,
    "-frames:v", "1",
    "-an",
    "-vf", filter,
    "-c:v", "mjpeg",
    "-q:v", highQuality ? "2" : "3",
    "-f", "image2",
    "-y",
    outputPath,
  ];
}

async function readExistingThumbnail(filePath) {
  try {
    const fileStat = await stat(filePath);
    return fileStat.isFile() && fileStat.size > 0 ? fileStat : null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export function createVideoThumbnailService({ cacheRoot, runProcess, maxConcurrency = 1 }) {
  const pendingJobs = [];
  const inFlightJobs = new Map();
  const concurrency = Math.max(1, Math.floor(maxConcurrency));
  let activeJobs = 0;

  const runNextJobs = () => {
    while (activeJobs < concurrency && pendingJobs.length) {
      const job = pendingJobs.shift();
      activeJobs += 1;
      const finishJob = () => {
        activeJobs -= 1;
        inFlightJobs.delete(job.thumbnailId);
        runNextJobs();
      };
      void job.run().then(
        (result) => {
          finishJob();
          job.resolve(result);
        },
        (error) => {
          finishJob();
          job.reject(error);
        },
      );
    }
  };

  const generate = ({ force = false, seekTime, thumbnailId, sourcePath, variant = "standard" }) => {
    const existingJob = inFlightJobs.get(thumbnailId);
    if (existingJob) return existingJob;

    const jobPromise = new Promise((resolve, reject) => {
      pendingJobs.push({
        thumbnailId,
        resolve,
        reject,
        run: async () => {
          await mkdir(cacheRoot, { recursive: true });
          const filePath = path.join(cacheRoot, `${thumbnailId}.blob`);
          const existingThumbnail = force ? null : await readExistingThumbnail(filePath);
          if (existingThumbnail) {
            return { filePath, size: existingThumbnail.size, cached: true };
          }

          const temporaryPath = path.join(cacheRoot, `.${thumbnailId}.${randomUUID()}.jpg`);
          try {
            const highQuality = variant === "mosaic-target";
            await runProcess("ffmpeg", createVideoThumbnailFfmpegArgs(sourcePath, temporaryPath, { highQuality, seekTime, variant }), {
              timeoutMs: highQuality ? 60_000 : 30_000,
              timeoutMessage: highQuality ? "生成高清目标图超时。" : "生成视频缩略图超时。",
              killTree: true,
              stderrTailBytes: 8 * 1024,
            });
            const generatedThumbnail = await readExistingThumbnail(temporaryPath);
            if (!generatedThumbnail) throw new Error("ffmpeg 未生成有效的视频缩略图。");
            if (force) await rm(filePath, { force: true });
            try {
              await rename(temporaryPath, filePath);
            } catch (error) {
              if (!await readExistingThumbnail(filePath)) throw error;
            }
            const cachedThumbnail = await readExistingThumbnail(filePath);
            if (!cachedThumbnail) throw new Error("视频缩略图缓存写入失败。");
            return { filePath, size: cachedThumbnail.size, cached: false };
          } finally {
            await rm(temporaryPath, { force: true });
          }
        },
      });
      runNextJobs();
    });
    inFlightJobs.set(thumbnailId, jobPromise);
    return jobPromise;
  };

  return { generate };
}
