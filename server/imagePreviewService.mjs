import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { hashValue } from "./hashUtils.mjs";

/**
 * 库外文件清理里那些「浏览器不能直接显示、但 ffmpeg 能解」的图片预览。
 *
 * 目前只有 TIFF：Chrome/Edge/Firefox 都不解码 TIFF，只有 macOS 上的 Safari 靠系统
 * ImageIO 能显示，所以把 `.tif/.tiff` 塞进 `<img src="/api/media/...">` 只会得到一张
 * 裂图。这里用服务端 ffmpeg 转成 PNG 再给前端，Windows 上也能预览。
 *
 * 输出的 PNG 落在项目本地缓存目录里（`.local-web-player-data/image-previews/`），
 * 键包含源文件大小与修改时间，源文件变了自动重新生成。
 */

/** 预览输出的最长边：右侧预览列够用，整屏放大也不糊，同时避免超大扫描图撑爆内存。 */
export const imagePreviewMaxEdge = 2560;

// 转码口径（缩放策略 / 像素格式 / 编码器）变化时必须 bump，否则旧 PNG 会被继续复用。
const imagePreviewCacheVersion = "image-preview-png-v1";

export function createImagePreviewFfmpegArgs(sourcePath, outputPath) {
  return [
    "-v", "error",
    "-i", sourcePath,
    // 多页 TIFF 只取第一页：预览是为了确认「这个文件是什么」，不做翻页阅读器。
    "-frames:v", "1",
    // 小于上限的图不放大（min(上限, 原宽/原高)），大图按原比例缩到上限内。
    "-vf", `scale='min(${imagePreviewMaxEdge},iw)':'min(${imagePreviewMaxEdge},ih)':force_original_aspect_ratio=decrease`,
    // 16-bit / 带 alpha 的 TIFF 统一成 8-bit RGBA PNG：浏览器能显示，透明底也不丢。
    "-pix_fmt", "rgba",
    "-f", "image2",
    "-y",
    outputPath,
  ];
}

export function createImagePreviewCacheId(rootId, relativePath, size, lastModified) {
  return hashValue(`${rootId || ""}|${relativePath || ""}|${size || 0}|${lastModified || 0}|${imagePreviewCacheVersion}`);
}

async function readExistingPreview(filePath) {
  try {
    const fileStat = await stat(filePath);
    return fileStat.isFile() && fileStat.size > 0 ? fileStat : null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * 与视频缩略图同一套排队口径：并发 1，避免用户在清理页连点几张 TIFF 时
 * 同时起多个 ffmpeg 抢 CPU（播放中的转码/投屏也会受影响）。
 */
export function createImagePreviewService({ cacheRoot, runProcess, maxConcurrency = 1 }) {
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
        inFlightJobs.delete(job.previewId);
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

  const generate = ({ force = false, previewId, sourcePath }) => {
    const existingJob = inFlightJobs.get(previewId);
    if (existingJob) return existingJob;

    const jobPromise = new Promise((resolve, reject) => {
      pendingJobs.push({
        previewId,
        resolve,
        reject,
        run: async () => {
          await mkdir(cacheRoot, { recursive: true });
          const filePath = path.join(cacheRoot, `${previewId}.png`);
          const existingPreview = force ? null : await readExistingPreview(filePath);
          if (existingPreview) {
            return { filePath, size: existingPreview.size, cached: true };
          }

          const temporaryPath = path.join(cacheRoot, `.${previewId}.${randomUUID()}.png`);
          try {
            await runProcess("ffmpeg", createImagePreviewFfmpegArgs(sourcePath, temporaryPath), {
              timeoutMs: 60_000,
              timeoutMessage: "转换图片预览超时。",
              killTree: true,
              stderrTailBytes: 8 * 1024,
            });
            const generatedPreview = await readExistingPreview(temporaryPath);
            if (!generatedPreview) throw new Error("ffmpeg 未生成有效的图片预览。");
            if (force) await rm(filePath, { force: true });
            try {
              await rename(temporaryPath, filePath);
            } catch (error) {
              // 并发或抢占时目标已存在且可用：当成命中缓存，不要报错。
              if (!await readExistingPreview(filePath)) throw error;
            }
            const cachedPreview = await readExistingPreview(filePath);
            if (!cachedPreview) throw new Error("图片预览缓存写入失败。");
            return { filePath, size: cachedPreview.size, cached: false };
          } finally {
            await rm(temporaryPath, { force: true });
          }
        },
      });
      runNextJobs();
    });
    inFlightJobs.set(previewId, jobPromise);
    return jobPromise;
  };

  return { generate };
}
