import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";

import {
  createDefaultLibraryFilters,
  createLibraryActorOptions,
  createLibraryTagOptions,
  filterLibraryVideos,
  getActiveLibraryFilterCount,
  paginateLibraryVideos,
  sortLibraryVideos,
  type LibraryActorFilter,
  type LibraryFilterState,
  type LibraryRatingFilter,
  type LibraryScrapeFilter,
  type LibraryTagFilter,
  type LibraryWatchFilter,
} from "./libraryBrowse";
import { useLibrarySearch } from "./useLibrarySearch";
import type { PlaylistSearchRecord } from "./playerPlaylistSearch";
import type {
  PlaylistSortMode,
  ProgressStore,
  VideoItem,
  VideoRatingStore,
  VideoStatsStore,
} from "./playerTypes";

export const defaultLibrarySortMode: PlaylistSortMode = "modified";
export const defaultLibraryPageSize = 30;
export const libraryPageSizeOptions = [30, 50, 100] as const;

type UseLibraryBrowseControllerOptions = {
  /** 片库视图是否可见：不可见时不做 2 万部级别的筛选/排序，切回来再算。 */
  isActive: boolean;
  videos: VideoItem[];
  tagsByVideoId: Readonly<Record<string, string[] | undefined>>;
  actorNamesByVideoId: Readonly<Record<string, string[] | undefined>>;
  progressStore: ProgressStore;
  favoriteVideoIds: ReadonlySet<string>;
  ratings: VideoRatingStore;
  videoStats: VideoStatsStore;
  /** 播放统计是 ref 里的可变对象：用版本号触发排序重算，不靠对象身份。 */
  videoStatsRevision: number;
  primaryActorNameByVideoId: ReadonlyMap<string, string>;
  searchRecords: PlaylistSearchRecord[];
};

/**
 * 片库页的页面状态与派生列表。
 *
 * 只负责"筛选 → 搜索 → 排序 → 分页"这条链；标签、演员、排序的比较口径都在
 * `libraryBrowse.ts` / `playerMediaUtils.ts`，这里不复制第二份。
 */
export function useLibraryBrowseController({
  isActive,
  videos,
  tagsByVideoId,
  actorNamesByVideoId,
  progressStore,
  favoriteVideoIds,
  ratings,
  videoStats,
  videoStatsRevision,
  primaryActorNameByVideoId,
  searchRecords,
}: UseLibraryBrowseControllerOptions) {
  const [filters, setFilters] = useState<LibraryFilterState>(createDefaultLibraryFilters);
  const [sortMode, setSortMode] = useState<PlaylistSortMode>(defaultLibrarySortMode);
  const [isSortReversed, setIsSortReversed] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(defaultLibraryPageSize);
  const [detailVideoId, setDetailVideoId] = useState<string | null>(null);

  const updateFilters = useCallback((updater: (current: LibraryFilterState) => LibraryFilterState) => {
    setFilters(updater);
    setPage(1);
  }, []);

  const tagOptions = useMemo(
    () => (isActive ? createLibraryTagOptions(videos, tagsByVideoId) : []),
    [isActive, tagsByVideoId, videos],
  );
  const actorOptions = useMemo(
    () => (isActive ? createLibraryActorOptions(videos, actorNamesByVideoId) : []),
    [actorNamesByVideoId, isActive, videos],
  );

  const facetVideos = useMemo(
    () => filterLibraryVideos(isActive ? videos : [], filters, {
      tagsByVideoId,
      actorNamesByVideoId,
      progressStore,
      favoriteVideoIds,
      ratings,
    }),
    [actorNamesByVideoId, favoriteVideoIds, filters, isActive, progressStore, ratings, tagsByVideoId, videos],
  );

  const sortContext = useMemo(
    () => ({ statsStore: videoStats, primaryActorNameByVideoId, ratings }),
    // 统计对象可能原地更新，必须带上版本号。
    [primaryActorNameByVideoId, ratings, videoStats, videoStatsRevision],
  );

  // 输入框即时响应，真正丢给 worker 的查询走 deferred：大库搜索不会卡住每次按键。
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const effectiveSearchQuery = isActive ? deferredSearchQuery : "";
  const search = useLibrarySearch(facetVideos, searchRecords, effectiveSearchQuery);
  const matchedVideos = effectiveSearchQuery.trim() ? search.videos : facetVideos;
  const sortedVideos = useMemo(
    () => sortLibraryVideos(matchedVideos, sortMode, isSortReversed, sortContext),
    [isSortReversed, matchedVideos, sortContext, sortMode],
  );
  const pagination = useMemo(
    () => paginateLibraryVideos(sortedVideos, page, pageSize),
    [page, pageSize, sortedVideos],
  );

  const isSearchPending = isActive && Boolean(searchQuery.trim())
    && (deferredSearchQuery !== searchQuery || search.isPending);
  const activeFilterCount = getActiveLibraryFilterCount(filters);

  const setMediaRootId = useCallback((mediaRootId: string | null) => {
    updateFilters((current) => ({ ...current, mediaRootId }));
  }, [updateFilters]);

  const toggleTag = useCallback((tag: LibraryTagFilter) => {
    updateFilters((current) => {
      const exists = current.tags.some((item) => item.key === tag.key);
      return {
        ...current,
        tags: exists
          ? current.tags.filter((item) => item.key !== tag.key)
          : [...current.tags, { key: tag.key, label: tag.label }],
      };
    });
  }, [updateFilters]);

  const removeTag = useCallback((key: string) => {
    updateFilters((current) => ({ ...current, tags: current.tags.filter((item) => item.key !== key) }));
  }, [updateFilters]);

  const setActor = useCallback((actor: LibraryActorFilter | null) => {
    updateFilters((current) => ({ ...current, actor }));
  }, [updateFilters]);

  const toggleFavoritesOnly = useCallback(() => {
    updateFilters((current) => ({ ...current, favoritesOnly: !current.favoritesOnly }));
  }, [updateFilters]);

  const setWatch = useCallback((watch: LibraryWatchFilter) => {
    updateFilters((current) => ({ ...current, watch }));
  }, [updateFilters]);

  const setScrape = useCallback((scrape: LibraryScrapeFilter) => {
    updateFilters((current) => ({ ...current, scrape }));
  }, [updateFilters]);

  const setRating = useCallback((rating: LibraryRatingFilter) => {
    updateFilters((current) => ({ ...current, rating }));
  }, [updateFilters]);

  const clearFilters = useCallback(() => {
    setFilters(createDefaultLibraryFilters());
    setSearchQuery("");
    setPage(1);
  }, []);

  const updateSearchQuery = useCallback((query: string) => {
    setSearchQuery(query);
    setPage(1);
  }, []);

  const updateSortMode = useCallback((mode: PlaylistSortMode) => {
    setSortMode(mode);
    setPage(1);
  }, []);

  const toggleSortReversed = useCallback(() => {
    setIsSortReversed((reversed) => !reversed);
    setPage(1);
  }, []);

  const updatePageSize = useCallback((size: number) => {
    setPageSize(size);
    setPage(1);
  }, []);

  const detailVideo = useMemo(
    () => (detailVideoId ? videos.find((video) => video.id === detailVideoId) ?? null : null),
    [detailVideoId, videos],
  );

  // 影片被删除 / 重命名后 id 会消失：抽屉不能停在一部已经不存在的影片上。
  useEffect(() => {
    if (detailVideoId && !detailVideo) setDetailVideoId(null);
  }, [detailVideo, detailVideoId]);

  const openDetail = useCallback((video: VideoItem) => setDetailVideoId(video.id), []);
  const closeDetail = useCallback(() => setDetailVideoId(null), []);

  return {
    filters,
    sortMode,
    isSortReversed,
    searchQuery,
    isSearchPending,
    activeFilterCount,
    page: pagination.page,
    pageSize,
    pageCount: pagination.pageCount,
    startIndex: pagination.startIndex,
    endIndex: pagination.endIndex,
    totalCount: isActive ? videos.length : 0,
    filteredCount: pagination.total,
    videos: pagination.items,
    tagOptions,
    actorOptions,
    detailVideo,
    setMediaRootId,
    toggleTag,
    removeTag,
    setActor,
    toggleFavoritesOnly,
    setWatch,
    setScrape,
    setRating,
    clearFilters,
    setSearchQuery: updateSearchQuery,
    setSortMode: updateSortMode,
    toggleSortReversed,
    setPage,
    setPageSize: updatePageSize,
    openDetail,
    closeDetail,
  };
}

export type LibraryBrowseController = ReturnType<typeof useLibraryBrowseController>;

