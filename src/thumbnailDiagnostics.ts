/**
 * 缩略图诊断（缓存弹窗里的"为什么这张没有"入口）。
 *
 * 只负责请求形状；判定与展示都在缓存弹窗里。接口本体：
 * GET /api/player-data/thumbnails/diagnostics。
 */

export type ThumbnailDiagnostics = {
  cacheRoot: string;
  ffmpeg: boolean;
  queue: { queued: number; rendering: number; concurrency: number };
  memory: {
    entries: number;
    bytes: number;
    hits: number;
    misses: number;
    coalesced: number;
    diskReads: number;
  };
  coverage: {
    videos: number;
    standard: number;
    playlist: number;
    both: number;
    missingBoth: number;
  };
  failures: Array<{
    thumbnailId: string;
    message: string;
    retryable: boolean;
    retryAt: number;
  }>;
};

export async function fetchThumbnailDiagnostics(): Promise<ThumbnailDiagnostics> {
  const response = await fetch("/api/player-data/thumbnails/diagnostics", {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`读取缩略图诊断失败（HTTP ${response.status}）。`);
  }
  return response.json() as Promise<ThumbnailDiagnostics>;
}
