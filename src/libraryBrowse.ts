import { normalizeActorKey } from "./actorNfoCore.mjs";
import { resolveActorVideoWatchedState } from "./actorUtils";
import { getSortedVideos } from "./playerMediaUtils";
import { normalizeDirectorKey, normalizeStudioKey } from "./videoStudioDirector";
import { normalizeTagKey } from "../shared/mediaIdentity.mjs";
import type {
  PlaybackProgress,
  PlaylistSortMode,
  VideoItem,
  VideoScoreStore,
  VideoStatsStore,
} from "./playerTypes";

/**
 * 片库页的筛选 / 排序 / 分页口径。
 *
 * 这些是纯函数，不依赖 React，也不新造第二套标签、演员、厂牌或排序口径：
 * - 标签身份走 `shared/mediaIdentity.mjs` 的 normalizeTagKey（与标签合并、统计、搜索排除一致）；
 * - 演员身份走 `actorNfoCore.mjs` 的 normalizeActorKey（与演员档案对齐）；
 * - 厂牌/导演身份走 `videoStudioDirector.ts` 的 normalizeStudioKey / normalizeDirectorKey；
 * - 排序直接复用播放列表的 `getSortedVideos`，避免"片库和播放列表顺序不一样"。
 */

export type LibraryWatchFilter = "all" | "unwatched" | "inProgress" | "completed";
export type LibraryScrapeFilter = "all" | "scraped" | "unscraped" | "invalid";
/** 站点评分是 0–5 制换算成的 0–10 口径（见 `src/videoScore.ts`），筛选阈值按 10 分制给。 */
export type LibraryRatingFilter = "all" | "rated" | "atLeast7" | "atLeast8" | "atLeast9";

export type LibraryFacetOption = {
  key: string;
  label: string;
  count?: number;
};

export type LibraryTagFilter = LibraryFacetOption;
export type LibraryActorFilter = LibraryFacetOption;
export type LibraryStudioFilter = LibraryFacetOption;
export type LibraryDirectorFilter = LibraryFacetOption;

export type LibraryFilterState = {
  mediaRootId: string | null;
  tags: LibraryTagFilter[];
  actor: LibraryActorFilter | null;
  /** 厂牌单选：一部片只有一个厂牌，多选没有意义。 */
  studio: LibraryStudioFilter | null;
  /** 导演多选：多选语义是"任一命中"（OR），不是标签那种 AND。 */
  directors: LibraryDirectorFilter[];
  favoritesOnly: boolean;
  watch: LibraryWatchFilter;
  scrape: LibraryScrapeFilter;
  rating: LibraryRatingFilter;
};

export type LibraryFilterContext = {
  tagsByVideoId: Readonly<Record<string, readonly string[] | undefined>>;
  actorNamesByVideoId: Readonly<Record<string, readonly string[] | undefined>>;
  studioByVideoId: Readonly<Record<string, string | undefined>>;
  directorsByVideoId: Readonly<Record<string, readonly string[] | undefined>>;
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>;
  favoriteVideoIds: ReadonlySet<string>;
  ratings: Readonly<Record<string, number | undefined>>;
};

export type LibrarySortContext = {
  statsStore: VideoStatsStore;
  primaryActorNameByVideoId: ReadonlyMap<string, string>;
  ratings: VideoScoreStore;
};

export function createDefaultLibraryFilters(): LibraryFilterState {
  return {
    mediaRootId: null,
    tags: [],
    actor: null,
    studio: null,
    directors: [],
    favoritesOnly: false,
    watch: "all",
    scrape: "all",
    rating: "all",
  };
}

/** 与演员视图共用一份观看状态口径：没有进度 = 未看，completed = 看完，其余 = 在看。 */
export const getLibraryWatchState = resolveActorVideoWatchedState;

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
  const threshold = filter === "atLeast7" ? 7 : filter === "atLeast8" ? 8 : 9;
  return rating >= threshold;
}

export function filterLibraryVideos(
  videos: readonly VideoItem[],
  filters: LibraryFilterState,
  context: LibraryFilterContext,
) {
  const tagKeys = filters.tags.map((tag) => tag.key).filter(Boolean);
  const actorKey = filters.actor?.key ?? "";
  const studioKey = filters.studio?.key ?? "";
  const directorKeys = filters.directors.map((director) => director.key).filter(Boolean);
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

    if (studioKey) {
      if (normalizeStudioKey(context.studioByVideoId[video.id]) !== studioKey) return false;
    }

    if (directorKeys.length) {
      // 导演是"任一命中"：一部片通常只有一位导演，做成标签那种 every 会永远返回空集。
      const videoDirectorKeys = (context.directorsByVideoId[video.id] ?? []).map((name) => normalizeDirectorKey(name));
      if (!directorKeys.some((key) => videoDirectorKeys.includes(key))) return false;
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

const optionCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function sortOptions<T extends { count?: number; label: string }>(options: T[]) {
  return options.sort(
    (a, b) => (b.count ?? 0) - (a.count ?? 0) || optionCollator.compare(a.label, b.label),
  );
}

function createFacetOptions(
  videos: readonly VideoItem[],
  valuesByVideoId: Readonly<Record<string, string | readonly string[] | undefined>>,
  normalizeKey: (value: string) => string,
) {
  const byKey = new Map<string, LibraryFacetOption>();
  videos.forEach((video) => {
    const seen = new Set<string>();
    toFacetValues(valuesByVideoId[video.id]).forEach((value) => {
      const key = normalizeKey(value);
      const label = value.trim();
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

/** 单值与多值 store 共用一套 facet 生成：厂牌是单值，导演/标签是数组。 */
function toFacetValues(value: string | readonly string[] | undefined): readonly string[] {
  if (typeof value === "string") return [value];
  return value ?? [];
}

/** 标签筛选项：按影片标签出现次数排序；同一标签的不同写法合并成归一化 key。 */
export function createLibraryTagOptions(
  videos: readonly VideoItem[],
  tagsByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
) {
  return createFacetOptions(videos, tagsByVideoId, normalizeTagKey);
}

/** 演员筛选项：按演员名下影片数排序；同名不同写法已由 actor metadata 归一成档案名。 */
export function createLibraryActorOptions(
  videos: readonly VideoItem[],
  actorNamesByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
) {
  return createFacetOptions(videos, actorNamesByVideoId, normalizeActorKey);
}

/** 厂牌筛选项：按厂牌名下影片数排序；同一厂牌的多站写法（`PRESTIGE,プレステージ`）合并成一个。 */
export function createLibraryStudioOptions(
  videos: readonly VideoItem[],
  studioByVideoId: Readonly<Record<string, string | undefined>>,
) {
  return createFacetOptions(videos, studioByVideoId, normalizeStudioKey);
}

/** 导演筛选项：按导演名下影片数排序。 */
export function createLibraryDirectorOptions(
  videos: readonly VideoItem[],
  directorsByVideoId: Readonly<Record<string, readonly string[] | undefined>>,
) {
  return createFacetOptions(videos, directorsByVideoId, normalizeDirectorKey);
}

/** "清除筛选"按钮上的数字：按筛选维度计数，多选标签/导演各算一个维度。 */
export function getActiveLibraryFilterCount(filters: LibraryFilterState) {
  let count = 0;
  if (filters.mediaRootId) count += 1;
  if (filters.tags.length) count += 1;
  if (filters.actor) count += 1;
  if (filters.studio) count += 1;
  if (filters.directors.length) count += 1;
  if (filters.favoritesOnly) count += 1;
  if (filters.watch !== "all") count += 1;
  if (filters.scrape !== "all") count += 1;
  if (filters.rating !== "all") count += 1;
  return count;
}
