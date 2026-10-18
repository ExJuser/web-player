import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const thumbnailWidth = 960;
const thumbnailHeight = 540;
const playlistThumbnailWidth = 320;
const playlistThumbnailHeight = 180;

export function createVideoThumbnailFfmpegArgs(sourcePath, outputPath, { seekTime, variant = "standard" } = {}) {
  const targetWidth = variant === "playlist" ? playlistThumbnailWidth : thumbnailWidth;
  const targetHeight = variant === "playlist" ? playlistThumbnailHeight : thumbnailHeight;
  const isResumeFrame = variant === "resume";
  // pad 在 yuv420p 下不接受奇数目标尺寸：历史上的 240x135 会让所有真实影片报
  // "Padded dimensions cannot be smaller than input dimensions"（ffmpeg 8 实测）。
  // 播放列表现在用 320x180，两个尺寸都保持偶数；这里的 4:4:4 分支保留，
  // 防止以后新增的奇数尺寸再次踩同一个坑，同时避免偶数尺寸无谓放大 JPEG。
  const padInputFormat = targetWidth % 2 === 1 || targetHeight % 2 === 1 ? "format=yuv444p," : "";
  const filter = `${isResumeFrame ? "" : "thumbnail=60,"}scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,${padInputFormat}pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=0x050607`;
  return [
    "-v", "error",
    "-ss", String(isResumeFrame && Number.isFinite(seekTime) ? Math.max(0, seekTime) : 2),
    "-i", sourcePath,
    "-frames:v", "1",
    "-an",
    "-vf", filter,
    "-c:v", "mjpeg",
    "-q:v", "3",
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
  const jobStates = new Map();
  const concurrency = Math.max(1, Math.floor(maxConcurrency));
  let activeJobs = 0;

  const runNextJobs = () => {
    while (activeJobs < concurrency && pendingJobs.length) {
      const job = pendingJobs.shift();
      activeJobs += 1;
      jobStates.set(job.thumbnailId, "rendering");
      const finishJob = () => {
        activeJobs -= 1;
        jobStates.delete(job.thumbnailId);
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
      jobStates.set(thumbnailId, "queued");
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
            await runProcess("ffmpeg", createVideoThumbnailFfmpegArgs(sourcePath, temporaryPath, { seekTime, variant }), {
              timeoutMs: 30_000,
              timeoutMessage: "生成视频缩略图超时。",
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

  return {
    generate,
    /** `null` 表示没有排队/在跑的任务；`queued` / `rendering` 供批量状态接口回答。 */
    getStatus: (thumbnailId) => jobStates.get(thumbnailId) ?? null,
    getStats: () => ({ queued: pendingJobs.length, rendering: activeJobs, concurrency }),
  };
}
