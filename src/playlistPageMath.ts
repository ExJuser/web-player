/**
 * 播放列表分页的索引换算。
 *
 * 自动滚动定位（`usePlaylistScrollController`）和"选中影片时直接落到它所在的页"
 * （`useVideoSelectionController`）必须用同一份口径：两处各写一次时，一处改了
 * 页码公式，另一处就会把列表停到相邻页上，表现为底部分页和列表内容对不上。
 */
export function getPlaylistPageForIndex(index: number, pageSize: number) {
  const safePageSize = Math.max(1, Math.floor(pageSize) || 1);
  const safeIndex = Math.max(0, Math.floor(index) || 0);
  return Math.floor(safeIndex / safePageSize) + 1;
}
