import { useCallback, useEffect, useSyncExternalStore } from "react";

import { playlistThumbnailStore, type PlaylistThumbnailState } from "./playlistThumbnailStore";
import { thumbnailDemand } from "./thumbnailDemand";
import type { VideoItem } from "./playerTypes";

export type VideoThumbnailSnapshot = PlaylistThumbnailState;

const idleSnapshot: VideoThumbnailSnapshot = { status: "idle" };

/**
 * 订阅某个视频的缩略图状态，并把它登记进缩略图需求表。
 *
 * 登记（`thumbnailDemand.acquire`）是这套机制的关键：只要界面上渲染了这张缩略图，
 * 调度器就会去取图，不再依赖 App 里另一份"哪些视频要缩略图"的手写清单。
 * 多个组件渲染同一影片时按引用计数，卸载时只注销自己那一份。
 */
export function useVideoThumbnail(video: VideoItem | null): VideoThumbnailSnapshot {
  const videoId = video?.id ?? null;
  // 同名海报/缩略图是"素材来源"的一部分：扫描补上 posterUrl 之后要重新登记，
  // 否则调度器仍拿着旧对象，永远只走视频截帧。
  const artworkKey = video
    ? `${video.posterUrl ?? ""}\u0000${video.fanartUrl ?? ""}\u0000${video.thumbUrl ?? ""}\u0000${video.posterFile ? "file" : ""}`
    : "";
  useEffect(() => {
    if (!video) return;
    return thumbnailDemand.acquire(video);
    // video 对象只在 id / 素材来源变化时需要重新登记；其它字段变化不影响缩略图身份。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, artworkKey]);

  const subscribe = useCallback(
    (listener: () => void) => (videoId ? playlistThumbnailStore.subscribe(videoId, listener) : () => undefined),
    [videoId],
  );
  const getSnapshot = useCallback(
    () => (videoId ? (playlistThumbnailStore.get(videoId) ?? idleSnapshot) : idleSnapshot),
    [videoId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
