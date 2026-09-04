import type { PlaylistSearchMatch } from "./playerPlaylistSearch";
import type { HomeMediaMode, VideoItem } from "./playerTypes";

export const VIDEO_SEARCH_PAGE_SIZE = 8;

export type VideoSearchScope = {
  key: HomeMediaMode;
  label: string;
  totalCount: number;
};

export type VideoSearchPagination = {
  page: number;
  pageCount: number;
  pageSize: number;
  startIndex: number;
  startLabel: number;
  endLabel: number;
};

export type VideoSearchResultViewModel = {
  video: VideoItem;
  tags: string[];
  actorTags: string[];
  systemTags: string[];
  rating?: number;
  comment?: string;
  searchMatch?: PlaylistSearchMatch;
};

export function createVideoSearchScope(
  mode: HomeMediaMode,
  label: string,
  videos: readonly VideoItem[],
): VideoSearchScope {
  return { key: mode, label, totalCount: videos.length };
}

export function createVideoSearchPagination(total: number, page: number, pageSize: number = VIDEO_SEARCH_PAGE_SIZE): VideoSearchPagination {
  const safePageSize = Math.max(1, Math.floor(pageSize) || VIDEO_SEARCH_PAGE_SIZE);
  const safeTotal = Math.max(0, total);
  const pageCount = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const startIndex = safeTotal ? (safePage - 1) * safePageSize : 0;
  const pageCountItems = Math.min(safePageSize, Math.max(0, safeTotal - startIndex));

  return {
    page: safePage,
    pageCount,
    pageSize: safePageSize,
    startIndex,
    startLabel: pageCountItems ? startIndex + 1 : 0,
    endLabel: pageCountItems ? startIndex + pageCountItems : 0,
  };
}

export function paginateVideoSearchResults<T>(items: readonly T[], page: number, pageSize: number = VIDEO_SEARCH_PAGE_SIZE) {
  const pagination = createVideoSearchPagination(items.length, page, pageSize);
  return {
    ...pagination,
    items: items.slice(pagination.startIndex, pagination.startIndex + pagination.pageSize),
  };
}

export function formatVideoSearchScopeLabel(scope: VideoSearchScope) {
  return `范围：${scope.label} · ${scope.totalCount} 部影片`;
}
