import { revokeObjectUrl } from "./appResourceCleanup";
import type { VideoItem } from "./playerTypes";

export type PlaylistThumbnailState = {
  status: NonNullable<VideoItem["thumbnailStatus"]>;
  url?: string;
  /** 失败原因（卡片 title / 后台任务行用）；ready 时清空。 */
  reason?: string;
  /** 明确不可自动重试的环境错误（源文件没了 / 没绑定本机路径 / 没 ffmpeg）为 false。 */
  retryable?: boolean;
};

type PlaylistThumbnailUpdate = PlaylistThumbnailState & { videoId: string };

function isSameEntry(previous: PlaylistThumbnailState | undefined, next: PlaylistThumbnailState) {
  return previous?.status === next.status
    && previous?.url === next.url
    && previous?.reason === next.reason
    && previous?.retryable === next.retryable;
}

export function createPlaylistThumbnailStore() {
  const entries = new Map<string, PlaylistThumbnailState>();
  const listeners = new Map<string, Set<() => void>>();

  const notify = (videoId: string) => {
    listeners.get(videoId)?.forEach((listener) => listener());
  };

  const setMany = (updates: PlaylistThumbnailUpdate[]) => {
    updates.forEach((update) => {
      const previous = entries.get(update.videoId);
      const nextUrl = update.url ?? (update.status === "failed" || update.status === "idle" ? undefined : previous?.url);
      if (previous?.url && previous.url !== nextUrl) revokeObjectUrl(previous.url);
      const next: PlaylistThumbnailState = {
        status: update.status,
        url: nextUrl,
        ...(update.status === "failed" && update.reason ? { reason: update.reason } : {}),
        ...(update.status === "failed" && update.retryable === false ? { retryable: false } : {}),
      };
      if (isSameEntry(previous, next)) return;
      entries.set(update.videoId, next);
      notify(update.videoId);
    });
  };

  const clear = () => {
    entries.forEach((entry) => revokeObjectUrl(entry.url));
    const changedIds = Array.from(entries.keys());
    entries.clear();
    changedIds.forEach(notify);
  };

  return {
    clear,
    get: (videoId: string) => entries.get(videoId),
    setFailed: (videoId: string, reason?: string, retryable = true) => setMany([{ videoId, status: "failed", reason, retryable }]),
    setMany,
    subscribe(videoId: string, listener: () => void) {
      const videoListeners = listeners.get(videoId) ?? new Set();
      videoListeners.add(listener);
      listeners.set(videoId, videoListeners);
      return () => {
        videoListeners.delete(listener);
        if (!videoListeners.size) listeners.delete(videoId);
      };
    },
  };
}

// 模块级单例：缩略图状态全局唯一，组件直接订阅，避免 props 透传。
// 生命周期由调度器在换库时 reset() 管理。
export const playlistThumbnailStore = createPlaylistThumbnailStore();

export type PlaylistThumbnailStore = ReturnType<typeof createPlaylistThumbnailStore>;
