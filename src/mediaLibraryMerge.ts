import type { PlayerMediaRootStatus } from "./playerTypes";

/** 扫描结果与现有列表里都带得动的最小形状（影片与字幕都满足）。 */
type RootScopedItem = {
  id: string;
  mediaRootId?: string;
};

/**
 * 挑出"本次服务端扫描读不到、但必须保留在列表里"的条目。
 *
 * 服务端对读不到的媒体根（浏览器授权目录未绑定本机路径、目录被删/改名、磁盘掉线）
 * 返回 status !== "ready" 且 videos 为空。如果直接用扫描结果替换整个列表，
 * 用户点一次"刷新全部媒体库"（下载完成后也会自动触发一次）就会把播放列表、
 * 继续观看和收藏全部静默清空，而且浏览器的扫描结果从不写缓存，刷新页面也回不来。
 */
export function preserveUnreadableRootItems<T extends RootScopedItem>(
  scannedItems: T[],
  previousItems: T[],
  mediaRoots: PlayerMediaRootStatus[] | undefined,
): T[] {
  const scannedIds = new Set(scannedItems.map((item) => item.id));
  const unreadableRootIds = new Set(
    (mediaRoots ?? []).filter((root) => root.status !== "ready").map((root) => root.id),
  );
  if (!unreadableRootIds.size) return [];
  const preserved = [];
  const preservedIds = new Set<string>();
  for (const item of previousItems) {
    if (scannedIds.has(item.id) || preservedIds.has(item.id)) continue;
    if (!item.mediaRootId || !unreadableRootIds.has(item.mediaRootId)) continue;
    preservedIds.add(item.id);
    preserved.push(item);
  }
  return preserved;
}

/** 读不到的媒体库名称，用来把"为什么少了/为什么还在"讲清楚。 */
export function unreadableRootLabels(mediaRoots: PlayerMediaRootStatus[] | undefined): string[] {
  return (mediaRoots ?? [])
    .filter((root) => root.status !== "ready")
    .map((root) => (root.label || root.id).trim())
    .filter(Boolean);
}
