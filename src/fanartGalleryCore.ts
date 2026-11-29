/** 详情抽屉里默认铺几张剧照：3 列 × 2 行。 */
export const collapsedFanartCount = 6;

export type FanartGalleryLayout = {
  /** 抽屉里直接铺开的剧照。 */
  visibleUrls: string[];
  /** 收进全屏画廊的张数；0 表示不需要「查看全部」入口。 */
  hiddenCount: number;
};

/**
 * 抽屉里只铺前几张剧照，其余收进全屏画廊。
 *
 * 以前是横向一条 104px 小图加横向滚动条：缩略图看不清，滚动条本身也难看，
 * 所以改成 3 列网格 + 折叠——网格不产生横向滚动，超出部分给全屏画廊看全。
 */
export function resolveFanartGalleryLayout(
  urls: readonly string[],
  limit: number = collapsedFanartCount,
): FanartGalleryLayout {
  const collapsed = Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : collapsedFanartCount);
  if (urls.length <= collapsed) return { visibleUrls: [...urls], hiddenCount: 0 };
  return { visibleUrls: urls.slice(0, collapsed), hiddenCount: urls.length - collapsed };
}
