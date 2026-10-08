import type { VideoItem } from "./playerTypes";

/**
 * 影片列表的"只改一部"更新：找不到、或这一部本来就是这个状态时返回**原数组**。
 *
 * 收敛在这里的原因是这三处改动原先都写在 `setVideos((previous) => { ...; videosRef.current = next; ... })`
 * 里顺手改 ref——违反 AGENTS「React state updater 必须保持纯函数」，而 StrictMode 会
 * 把 updater 跑两遍（审计文档 E-3）。改成"从 ref 算好再 setState"之后，
 * 调用方用 `next !== videosRef.current` 就能判断要不要真的写。
 */
export function updateVideoInList(
  videos: readonly VideoItem[],
  videoId: string,
  resolve: (video: VideoItem) => VideoItem | null,
): VideoItem[] {
  let didChange = false;
  const nextVideos = videos.map((video) => {
    if (video.id !== videoId) return video;
    const updated = resolve(video);
    // null / undefined 表示"这一部不用改"；返回同一个对象也算没变。
    if (!updated || updated === video) return video;
    didChange = true;
    return updated;
  });
  return didChange ? nextVideos : (videos as VideoItem[]);
}
