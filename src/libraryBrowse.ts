import { normalizeActorKey } from "./actorNfoCore.mjs";
import { getSortedVideos } from "./playerMediaUtils";
import { normalizeTagKey } from "../shared/mediaIdentity.mjs";
import type {
  PlaybackProgress,
  PlaylistSortMode,
  VideoItem,
  VideoRatingStore,
  VideoStatsStore,
} from "./playerTypes";

/**
 * 片库页的筛选 / 排序 / 分页口径。
 *
 * 这些是纯函数，不依赖 React，也不新造第二套标签、演员或排序口径：
 * - 标签身份走 `shared/mediaIdentity.mjs` 的 normalizeTagKey（与标签合并、统计、搜索排除一致）；
 * - 演员身份走 `actorNfoCore.mjs` 的 normalizeActorKey（与演员档案对齐）；
 * - 排序直接复用播放列表的 `getSortedVideos`，避免"片库和播放列表顺序不一样"。
 */

export type LibraryWatchFilter = "all" | "unwatched" | "inProgress" | "completed";
export type LibraryScrapeFilter = "all" | "scraped" | "unscraped" | "invalid";
export type LibraryRatingFilter = "all" | "rated" | "atLeast3" | "atLeast4" | "atLeast5";

export type LibraryTagFilter = {
  key: string;
  label: string;
  count?: number;
};

export type LibraryActorFilter = {
  key: string;
  label: string;
  count?: number;
};

export type LibraryFilterState = {
  mediaRootId: string | null;
  tags: LibraryTagFilter[];
  actor: LibraryActorFilter | null;
  favoritesOnly: boolean;
  watch: LibraryWatchFilter;
  scrape: LibraryScrapeFilter;
  rating: LibraryRatingFilter;
};

export type LibraryFilterContext = {
  tagsByVideoId: Readonly<Record<string, readonly string[] | undefined>>;
  actorNamesByVideoId: Readonly<Record<string, readonly string[] | undefined>>;
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>;
  favoriteVideoIds: ReadonlySet<string>;
  ratings: Readonly<Record<string, number | undefined>>;
};

export type LibrarySortContext = {
  statsStore: VideoStatsStore;
  primaryActorNameByVideoId: ReadonlyMap<string, string>;
  ratings: VideoRatingStore;
};

export function createDefaultLibraryFilters(): LibraryFilterState {
  return {
    mediaRootId: null,
    tags: [],
    actor: null,
    favoritesOnly: false,
    watch: "all",
    scrape: "all",
    rating: "all",
  };
}

/** 与演员视图的观看状态口径一致：没有进度 = 未看，completed = 看完，其余 = 在看。 */
export function getLibraryWatchState(progress: PlaybackProgress | undefined): Exclude<LibraryWatchFilter, "all"> {
  if (!progress) return "unwatched";
  return progress.completed ? "completed" : "inProgress";
}

/**
 * 刮削状态只认 NFO 的解析结果：
 * - parsed = 已刮削；
 * - invalid / tooLarge = NFO 异常（有文件但读不出来，不能当成"未刮削"）；
 * - 其余 = 未刮削。
 */
export function getLibraryScrapeState(video: VideoItem): Exclude<LibraryScrapeFilter, "all"> {
  const status = video.nfoMetadata?.status;
  if (status === "parsed") return "scraped";
  if (status === "invalid" || status === "tooLarge") return "invalid";
  return "unscraped";
}

function matchesRatingFilter(rating: number | undefined, filter: LibraryRatingFilter) {
  if (filter === "all") return true;
  if (filter === "rated") return typeof rating === "number";
  if (typeof rating !== "number") return false;
  const threshold = filter === "atLeast3" ? 3 : filter === "atLeast4" ? 4 : 5;
  return rating >= threshold;
}

export function filterLibraryVideos(
  videos: readonly VideoItem[],
  filters: LibraryFilterState,
  context: LibraryFilterContext,
) {
  const tagKeys = filters.tags.map((tag) => tag.key).filter(Boolean);
  const actorKey = filters.actor?.key ?? "";
  return videos.filter((video) => {
    if (filters.mediaRootId && video.mediaRootId !== filters.mediaRootId) return false;
    if (filters.favoritesOnly && !context.favoriteVideoIds.has(video.id)) return false;

    if (filters.watch !== "all") {
      const progress = context.progressStore[video.id];
      if (getLibraryWatchState(progress) !== filters.watch) return false;
    }

    if (filters.scrape !== "all" && getLibraryScrapeState(video) !== filters.scrape) return false;

    if (!matchesRatingFilter(context.ratings[video.id], filters.rating)) return false;

    if (tagKeys.length) {
      const videoTagKeys = new Set(
        (context.tagsByVideoId[video.id] ?? []).map((tag) => normalizeTagKey(tag)).filter(Boolean),
      );
      if (!tagKeys.every((key) => videoTagKeys.has(key))) return false;
    }

    if (actorKey) {
      const names = context.actorNamesByVideoId[video.id] ?? [];
      if (!names.some((name) => normalizeActorKey(name) === actorKey)) return false;
    }

    return true;
  });
}

export function sortLibraryVideos(
  videos: readonly VideoItem[],
  mode: PlaylistSortMode,
  isReversed: boolean,
  context: LibrarySortContext,
) {
  // getSortedVideos 会复制数组再排序；传进去的 readonly 数组不需要调用方再复制一次。
  return getSortedVideos(
    videos as VideoItem[],
    mode,
    isReversed,
    context.statsStore,
    context.primaryActorNameByVideoId,
    context.ratings,
  );
}

export type LibraryPagination = {
  items: VideoItem[];
  page: number;
  pageCount: number;
  startIndex: number;
  endIndex: number;
  total: number;
};

export function paginateLibraryVideos(
  videos: readonly VideoItem[],
  page: number,
  pageSize: number,
): LibraryPagination {
  const safePageSize = Math.max(1, Math.trunc(pageSize) || 1);
  const total = videos.length;
  const pageCount = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(1, Math.trunc(page) || 1), pageCount);
  const startIndex = total ? (safePage - 1) * safePageSize : 0;
  const items = videos.slice(startIndex, startIndex + safePageSize);
  return {
    items: [...items],
    page: safePage,
    pageCount,
    startIndex,
    endIndex: startIndex + items.length,
    total,
  };
}

const optionCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function sortOptions<T extends { count?: number; label: string }>(options: T[]) {
  return options.sort(
    (a, b) => (b.count ?? 0) - (a.count ?? 0) || optionCollator.compare(a.label, b.label),
  );
}

/** 标签筛选项：按影片标签出现次数排序；同一标签的不同写法合并成归一化 key。 */
export function createLibraryTagOptions(
  videos: readonly VideoItem[],
  tagsByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
) {
  const byKey = new Map<string, LibraryTagFilter>();
  videos.forEach((video) => {
    const seen = new Set<string>();
    (tagsByVideoId[video.id] ?? []).forEach((tag) => {
      const key = normalizeTagKey(tag);
      const label = tag.trim();
      if (!key || !label || seen.has(key)) return;
      seen.add(key);
      const existing = byKey.get(key);
      if (existing) {
        existing.count = (existing.count ?? 0) + 1;
        return;
      }
      byKey.set(key, { key, label, count: 1 });
    });
  });
  return sortOptions([...byKey.values()]);
}

/** 演员筛选项：按演员名下影片数排序；同名不同写法已由 actor metadata 归一成档案名。 */
export function createLibraryActorOptions(
  videos: readonly VideoItem[],
  actorNamesByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
) {
  const byKey = new Map<string, LibraryActorFilter>();
  videos.forEach((video) => {
    const seen = new Set<string>();
    (actorNamesByVideoId[video.id] ?? []).forEach((name) => {
      const key = normalizeActorKey(name);
      const label = name.trim();
      if (!key || !label || seen.has(key)) return;
      seen.add(key);
      const existing = byKey.get(key);
      if (existing) {
        existing.count = (existing.count ?? 0) + 1;
        return;
      }
      byKey.set(key, { key, label, count: 1 });
    });
  });
  return sortOptions([...byKey.values()]);
}

/** "清除筛选"按钮上的数字：按筛选维度计数，多选标签算一个维度。 */
export function getActiveLibraryFilterCount(filters: LibraryFilterState) {
  let count = 0;
  if (filters.mediaRootId) count += 1;
  if (filters.tags.length) count += 1;
  if (filters.actor) count += 1;
  if (filters.favoritesOnly) count += 1;
  if (filters.watch !== "all") count += 1;
  if (filters.scrape !== "all") count += 1;
  if (filters.rating !== "all") count += 1;
  return count;
}
