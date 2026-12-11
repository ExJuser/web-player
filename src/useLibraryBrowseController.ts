import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";

import {
  createDefaultLibraryFilters,
  createLibraryActorOptions,
  createLibraryDirectorOptions,
  createLibraryLabelOptions,
  createLibrarySeriesOptions,
  createLibraryStudioOptions,
  createLibraryTagOptions,
  createLibraryViewFilters,
  createLibraryYearOptions,
  filterLibraryVideos,
  getActiveLibraryFilterCount,
  resolveLibraryViewId,
  sortLibraryVideos,
  type LibraryActorFilter,
  type LibraryDirectorFilter,
  type LibraryFacetOption,
  type LibraryFilterState,
  type LibraryLabelFilter,
  type LibraryRatingFilter,
  type LibraryScrapeFilter,
  type LibraryStudioFilter,
  type LibraryTagFilter,
  type LibraryViewId,
  type LibraryWatchFilter,
} from "./libraryBrowse";
import { useLibrarySearch } from "./useLibrarySearch";
import type { PlaylistSearchRecord } from "./playerPlaylistSearch";
import type {
  PlaylistSortMode,
  ProgressStore,
  VideoItem,
  VideoScoreStore,
  VideoStatsStore,
} from "./playerTypes";

export const defaultLibrarySortMode: PlaylistSortMode = "modified";
/** 无限加载每批 42 部：桌面约 6 行 × 7 列，滚到底自动补一批。 */
export const libraryBatchSize = 42;

type UseLibraryBrowseControllerOptions = {
  /** 片库视图是否可见：不可见时不做 2 万部级别的筛选/排序，切回来再算。 */
  isActive: boolean;
  videos: VideoItem[];
  tagsByVideoId: Readonly<Record<string, string[] | undefined>>;
  actorNamesByVideoId: Readonly<Record<string, string[] | undefined>>;
  studioByVideoId: Readonly<Record<string, string | undefined>>;
  /** 子品牌（NFO `<label>`）：与厂牌同口径归一化，单独一个筛选项。 */
  labelByVideoId: Readonly<Record<string, string | undefined>>;
  directorsByVideoId: Readonly<Record<string, string[] | undefined>>;
  progressStore: ProgressStore;
  favoriteVideoIds: ReadonlySet<string>;
  ratings: VideoScoreStore;
  videoStats: VideoStatsStore;
  /** 播放统计是 ref 里的可变对象：用版本号触发排序重算，不靠对象身份。 */
  videoStatsRevision: number;
  primaryActorNameByVideoId: ReadonlyMap<string, string>;
  /** 系列名（App 的 `seriesTitleByVideoId` Map）：由 App 侧统一推断，片库只消费，不各推一份。 */
  getSeriesTitle?: (videoId: string) => string | undefined;
  searchRecords: PlaylistSearchRecord[];
  /**
   * 从别处带进来的导演筛选（目前只有演员页的"看这位导演的全部作品"）：
   * 变化时写入 `filters.directors` 并回到第一批；传空表示不干预当前筛选。
   */
  initialDirectors?: LibraryDirectorFilter[];
  /**
   * 从别处带进来的系列筛选（作品详情抽屉里点系列，或带 `?series=` 进片库）：
   * 变化时写入 `filters.series` 并回到第一批；传 null 表示不干预当前筛选。
   */
  initialSeries?: LibraryFacetOption | null;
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
  studioByVideoId,
  labelByVideoId,
  directorsByVideoId,
  progressStore,
  favoriteVideoIds,
  ratings,
  videoStats,
  videoStatsRevision,
  primaryActorNameByVideoId,
  getSeriesTitle,
  searchRecords,
  initialDirectors,
  initialSeries,
}: UseLibraryBrowseControllerOptions) {
  const [filters, setFilters] = useState<LibraryFilterState>(createDefaultLibraryFilters);
  const [sortMode, setSortMode] = useState<PlaylistSortMode>(defaultLibrarySortMode);
  const [isSortReversed, setIsSortReversed] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(libraryBatchSize);
  const [detailVideoId, setDetailVideoId] = useState<string | null>(null);
  /** 「全部筛选」抽屉：窄屏由筛选轨上的「筛选 N」打开，宽屏由「更多」打开。 */
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);

  const resetVisibleCount = useCallback(() => setVisibleCount(libraryBatchSize), []);

  // 外部带来的导演筛选：只在真的带了一个导演时覆盖，传空不动用户已选的条件。
  useEffect(() => {
    if (!initialDirectors?.length) return;
    setFilters((current) => ({ ...current, directors: initialDirectors }));
    resetVisibleCount();
  }, [initialDirectors, resetVisibleCount]);

  // 外部带来的系列筛选（详情抽屉点系列 / `?series=` 进片库）：同上，只覆盖不主动清空。
  useEffect(() => {
    if (!initialSeries?.key) return;
    setFilters((current) => ({ ...current, series: initialSeries }));
    resetVisibleCount();
  }, [initialSeries, resetVisibleCount]);

  const updateFilters = useCallback((updater: (current: LibraryFilterState) => LibraryFilterState) => {
    setFilters(updater);
    resetVisibleCount();
  }, [resetVisibleCount]);

  const tagOptions = useMemo(
    () => (isActive ? createLibraryTagOptions(videos, tagsByVideoId) : []),
    [isActive, tagsByVideoId, videos],
  );
  const actorOptions = useMemo(
    () => (isActive ? createLibraryActorOptions(videos, actorNamesByVideoId) : []),
    [actorNamesByVideoId, isActive, videos],
  );
  const studioOptions = useMemo(
    () => (isActive ? createLibraryStudioOptions(videos, studioByVideoId) : []),
    [isActive, studioByVideoId, videos],
  );
  const labelOptions = useMemo(
    () => (isActive ? createLibraryLabelOptions(videos, labelByVideoId) : []),
    [isActive, labelByVideoId, videos],
  );
  const directorOptions = useMemo(
    () => (isActive ? createLibraryDirectorOptions(videos, directorsByVideoId) : []),
    [directorsByVideoId, isActive, videos],
  );
  const seriesOptions = useMemo(
    () => (isActive && getSeriesTitle ? createLibrarySeriesOptions(videos, getSeriesTitle) : []),
    [isActive, getSeriesTitle, videos],
  );
  const yearOptions = useMemo(
    () => (isActive ? createLibraryYearOptions(videos) : []),
    [isActive, videos],
  );

  const facetVideos = useMemo(
    () => filterLibraryVideos(isActive ? videos : [], filters, {
      tagsByVideoId,
      actorNamesByVideoId,
      studioByVideoId,
      labelByVideoId,
      directorsByVideoId,
      getSeriesTitle,
      progressStore,
      favoriteVideoIds,
      ratings,
    }),
    [
      actorNamesByVideoId,
      directorsByVideoId,
      favoriteVideoIds,
      filters,
      isActive,
      labelByVideoId,
      progressStore,
      ratings,
      getSeriesTitle,
      studioByVideoId,
      tagsByVideoId,
      videos,
    ],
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
  const visibleVideos = useMemo(
    () => sortedVideos.slice(0, visibleCount),
    [sortedVideos, visibleCount],
  );
  const hasMore = visibleVideos.length < sortedVideos.length;
  const loadMore = useCallback(() => {
    setVisibleCount((count) => Math.min(count + libraryBatchSize, sortedVideos.length));
  }, [sortedVideos.length]);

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

  const clearTags = useCallback(() => {
    updateFilters((current) => (current.tags.length ? { ...current, tags: [] } : current));
  }, [updateFilters]);

  const setActor = useCallback((actor: LibraryActorFilter | null) => {
    updateFilters((current) => ({ ...current, actor }));
  }, [updateFilters]);

  const setSeries = useCallback((series: LibraryFacetOption | null) => {
    updateFilters((current) => ({ ...current, series }));
  }, [updateFilters]);

  const setYear = useCallback((year: LibraryFacetOption | null) => {
    updateFilters((current) => ({ ...current, year }));
  }, [updateFilters]);

  const setStudio = useCallback((studio: LibraryStudioFilter | null) => {
    updateFilters((current) => ({ ...current, studio }));
  }, [updateFilters]);

  const setLabel = useCallback((label: LibraryLabelFilter | null) => {
    updateFilters((current) => ({ ...current, label }));
  }, [updateFilters]);

  /** 导演多选：再点一次已选中的导演＝取消，语义与标签一致，但过滤时是 OR。 */
  const toggleDirector = useCallback((director: LibraryDirectorFilter) => {
    updateFilters((current) => {
      const exists = current.directors.some((item) => item.key === director.key);
      return {
        ...current,
        directors: exists
          ? current.directors.filter((item) => item.key !== director.key)
          : [...current.directors, { key: director.key, label: director.label }],
      };
    });
  }, [updateFilters]);

  const removeDirector = useCallback((key: string) => {
    updateFilters((current) => ({ ...current, directors: current.directors.filter((item) => item.key !== key) }));
  }, [updateFilters]);

  const toggleFavoritesOnly = useCallback(() => {
    updateFilters((current) => ({ ...current, favoritesOnly: !current.favoritesOnly }));
  }, [updateFilters]);

  const setFavoritesOnly = useCallback((favoritesOnly: boolean) => {
    updateFilters((current) => (current.favoritesOnly === favoritesOnly ? current : { ...current, favoritesOnly }));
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
    resetVisibleCount();
  }, [resetVisibleCount]);

  /** 视图 = 一套预设筛选；手动改任意条件后 `viewId` 会回落到 "custom"，标题跟着回落。 */
  const viewId = useMemo(() => resolveLibraryViewId(filters), [filters]);
  const applyView = useCallback((id: LibraryViewId) => {
    setFilters(createLibraryViewFilters(id));
    resetVisibleCount();
  }, [resetVisibleCount]);

  const openFilterSheet = useCallback(() => setIsFilterSheetOpen(true), []);
  const closeFilterSheet = useCallback(() => setIsFilterSheetOpen(false), []);

  const updateSearchQuery = useCallback((query: string) => {
    setSearchQuery(query);
    resetVisibleCount();
  }, [resetVisibleCount]);

  const updateSortMode = useCallback((mode: PlaylistSortMode) => {
    setSortMode(mode);
    resetVisibleCount();
  }, [resetVisibleCount]);

  const toggleSortReversed = useCallback(() => {
    setIsSortReversed((reversed) => !reversed);
    resetVisibleCount();
  }, [resetVisibleCount]);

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
    batchSize: libraryBatchSize,
    totalCount: isActive ? videos.length : 0,
    filteredCount: sortedVideos.length,
    loadedCount: visibleVideos.length,
    hasMore,
    videos: visibleVideos,
    tagOptions,
    actorOptions,
    studioOptions,
    labelOptions,
    directorOptions,
    seriesOptions,
    yearOptions,
    viewId,
    isFilterSheetOpen,
    detailVideo,
    setMediaRootId,
    toggleTag,
    removeTag,
    clearTags,
    setActor,
    setSeries,
    setYear,
    setStudio,
    setLabel,
    toggleDirector,
    removeDirector,
    toggleFavoritesOnly,
    setFavoritesOnly,
    setWatch,
    setScrape,
    setRating,
    clearFilters,
    applyView,
    openFilterSheet,
    closeFilterSheet,
    setSearchQuery: updateSearchQuery,
    setSortMode: updateSortMode,
    toggleSortReversed,
    loadMore,
    openDetail,
    closeDetail,
  };
}

export type LibraryBrowseController = ReturnType<typeof useLibraryBrowseController>;

