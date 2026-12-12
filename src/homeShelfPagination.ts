export type HomeShelfPaginationResult<T> = {
  page: number;
  totalPages: number;
  startIndex: number;
  visibleItems: T[];
  hasPrev: boolean;
  hasNext: boolean;
};

/**
 * 根据首页主栏容器宽度计算横向影片轨道（最近入库 / 片单队列）每页列数，
 * 与 responsive.css 中 `@container home-primary` 的断点保持一致。
 */
export function getHomeStripVideoColumns(containerWidth: number): number {
  if (containerWidth <= 0) return 4;
  if (containerWidth <= 619) return 1;
  if (containerWidth <= 819) return 2;
  if (containerWidth <= 1120) return 3;
  return 4;
}

/**
 * 根据首页主栏容器宽度计算「常看演员」发现带每页列数，
 * 与 responsive.css 中 `@container home-primary` 的断点保持一致。
 */
export function getHomeActorColumns(containerWidth: number): number {
  if (containerWidth <= 0) return 6;
  if (containerWidth <= 619) return 3;
  if (containerWidth <= 819) return 4;
  if (containerWidth <= 1059) return 5;
  return 6;
}

/** 对首页单行卡片进行分页切片，并把越界页码夹回有效区间。 */
export function paginateHomeShelfItems<T>(
  items: readonly T[],
  pageSize: number,
  requestedPage: number,
): HomeShelfPaginationResult<T> {
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : 1;
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const rawPage = Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 0;
  const page = Math.min(Math.max(0, rawPage), totalPages - 1);
  const startIndex = page * safePageSize;
  const visibleItems = items.slice(startIndex, startIndex + safePageSize);

  return {
    page,
    totalPages,
    startIndex,
    visibleItems,
    hasPrev: page > 0,
    hasNext: page < totalPages - 1,
  };
}
