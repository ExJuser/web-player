import { calculateActorAge, type ActorInsight, type ActorVideoEntry } from "./actorUtils";
import { normalizeTagKey } from "./tagUtils";

export type ActorSort =
  | "count"
  | "unwatched"
  | "recent"
  | "playCount"
  | "duration"
  | "emissionCount"
  | "cup"
  | "height"
  | "age"
  | "name";

export type ActorSortDirection = "asc" | "desc";
export type ActorVideoSort = "recent" | "rating" | "duration" | "name";

export type ActorSortOption = {
  value: ActorSort;
  label: string;
  descLabel: string;
  ascLabel: string;
  defaultDirection: ActorSortDirection;
  group: "archive" | "body" | "viewing";
};

export const actorSortOptions: readonly ActorSortOption[] = [
  { value: "count", label: "影片数", descLabel: "多→少", ascLabel: "少→多", defaultDirection: "desc", group: "archive" },
  { value: "unwatched", label: "未看影片", descLabel: "多→少", ascLabel: "少→多", defaultDirection: "desc", group: "archive" },
  { value: "recent", label: "最近入库", descLabel: "新→旧", ascLabel: "旧→新", defaultDirection: "desc", group: "archive" },
  { value: "name", label: "姓名", descLabel: "Z→A", ascLabel: "A→Z", defaultDirection: "asc", group: "archive" },
  { value: "cup", label: "罩杯", descLabel: "大→小", ascLabel: "小→大", defaultDirection: "desc", group: "body" },
  { value: "height", label: "身高", descLabel: "高→矮", ascLabel: "矮→高", defaultDirection: "desc", group: "body" },
  { value: "age", label: "年龄", descLabel: "长→轻", ascLabel: "轻→长", defaultDirection: "asc", group: "body" },
  { value: "playCount", label: "播放次数", descLabel: "多→少", ascLabel: "少→多", defaultDirection: "desc", group: "viewing" },
  { value: "duration", label: "观看时长", descLabel: "长→短", ascLabel: "短→长", defaultDirection: "desc", group: "viewing" },
  { value: "emissionCount", label: "发射次数", descLabel: "多→少", ascLabel: "少→多", defaultDirection: "desc", group: "viewing" },
];

export function getActorSortOption(sort: ActorSort): ActorSortOption {
  return actorSortOptions.find((option) => option.value === sort) ?? actorSortOptions[0];
}

export type ActorHeightRange = "under155" | "155-160" | "160-165" | "165-170" | "170plus";
export type ActorAgeRange = "under23" | "23-26" | "27-30" | "31-35" | "36plus";
export type ActorBustRange = "under85" | "85-89" | "90-94" | "95plus";
export type ActorWaistRange = "under57" | "57-60" | "61plus";
export type ActorHipRange = "under85" | "85-89" | "90-94" | "95plus";
export type ActorWatchFilter = "hasUnwatched" | "neverWatched" | "allCompleted" | "hasFavorites";
export type ActorMinVideosFilter = 3 | 5 | 10;

export type ActorFilterState = {
  cups: string[];
  heightRange: ActorHeightRange | null;
  ageRange: ActorAgeRange | null;
  bustRange: ActorBustRange | null;
  waistRange: ActorWaistRange | null;
  hipRange: ActorHipRange | null;
  watchState: ActorWatchFilter | null;
  tags: string[];
  minVideos: ActorMinVideosFilter | null;
  onlyWithProfile: boolean;
};

export const defaultActorFilters: ActorFilterState = {
  cups: [],
  heightRange: null,
  ageRange: null,
  bustRange: null,
  waistRange: null,
  hipRange: null,
  watchState: null,
  tags: [],
  minVideos: null,
  onlyWithProfile: false,
};

export const actorHeightRangeOptions: readonly { value: ActorHeightRange; label: string; test: (height: number) => boolean }[] = [
  { value: "under155", label: "155cm 以下", test: (h) => h < 155 },
  { value: "155-160", label: "155–159cm", test: (h) => h >= 155 && h < 160 },
  { value: "160-165", label: "160–164cm", test: (h) => h >= 160 && h < 165 },
  { value: "165-170", label: "165–169cm", test: (h) => h >= 165 && h < 170 },
  { value: "170plus", label: "170cm 及以上", test: (h) => h >= 170 },
];

export const actorAgeRangeOptions: readonly { value: ActorAgeRange; label: string; test: (age: number) => boolean }[] = [
  { value: "under23", label: "22 岁及以下", test: (age) => age <= 22 },
  { value: "23-26", label: "23–26 岁", test: (age) => age >= 23 && age <= 26 },
  { value: "27-30", label: "27–30 岁", test: (age) => age >= 27 && age <= 30 },
  { value: "31-35", label: "31–35 岁", test: (age) => age >= 31 && age <= 35 },
  { value: "36plus", label: "36 岁及以上", test: (age) => age >= 36 },
];

export const actorBustRangeOptions: readonly { value: ActorBustRange; label: string; test: (bust: number) => boolean }[] = [
  { value: "under85", label: "85cm 以下", test: (v) => v < 85 },
  { value: "85-89", label: "85–89cm", test: (v) => v >= 85 && v <= 89 },
  { value: "90-94", label: "90–94cm", test: (v) => v >= 90 && v <= 94 },
  { value: "95plus", label: "95cm 及以上", test: (v) => v >= 95 },
];

export const actorWaistRangeOptions: readonly { value: ActorWaistRange; label: string; test: (waist: number) => boolean }[] = [
  { value: "under57", label: "56cm 及以下", test: (v) => v <= 56 },
  { value: "57-60", label: "57–60cm", test: (v) => v >= 57 && v <= 60 },
  { value: "61plus", label: "61cm 及以上", test: (v) => v >= 61 },
];

export const actorHipRangeOptions: readonly { value: ActorHipRange; label: string; test: (hip: number) => boolean }[] = [
  { value: "under85", label: "85cm 以下", test: (v) => v < 85 },
  { value: "85-89", label: "85–89cm", test: (v) => v >= 85 && v <= 89 },
  { value: "90-94", label: "90–94cm", test: (v) => v >= 90 && v <= 94 },
  { value: "95plus", label: "95cm 及以上", test: (v) => v >= 95 },
];

export const actorWatchFilterOptions: readonly { value: ActorWatchFilter; label: string }[] = [
  { value: "hasUnwatched", label: "有未看影片" },
  { value: "neverWatched", label: "从未看过" },
  { value: "allCompleted", label: "已看全部" },
  { value: "hasFavorites", label: "含收藏影片" },
];

export const actorMinVideosOptions: readonly { value: ActorMinVideosFilter; label: string }[] = [
  { value: 3, label: "3 部及以上" },
  { value: 5, label: "5 部及以上" },
  { value: 10, label: "10 部及以上" },
];

/**
 * 归一化罩杯字母（如 "e杯" / "E+" / "AA" → "E" / "AA"），无法识别时返回 null。
 */
export function normalizeActorCupKey(cup: string | null | undefined): string | null {
  if (typeof cup !== "string") return null;
  const cleaned = cup.normalize("NFKC").trim().toUpperCase();
  if (!cleaned) return null;
  const match = /^(AAA|AA|[A-Z])/u.exec(cleaned);
  return match ? match[1] : null;
}

/**
 * 罩杯大小序号（AAA=-1, AA=0, A=1, B=2, ..., Z=26），用于排序与筛选顺序。
 */
export function parseActorCupRank(cup: string | null | undefined): number | null {
  const key = normalizeActorCupKey(cup);
  if (!key) return null;
  if (key === "AAA") return -1;
  if (key === "AA") return 0;
  return key.charCodeAt(0) - 64;
}

export function hasActorBodyProfile(actor: ActorInsight["actor"]): boolean {
  return Boolean(
    actor.cup
    || actor.height
    || actor.bust
    || actor.waist
    || actor.hip
    || actor.birthday,
  );
}

export type ActorCardBodySummary = {
  cup: string | null;
  age: number | null;
  height: number | null;
  measurementsText: string | null;
  birthplace: string | null;
};

/**
 * 组装演员卡片上直接可见的身材/档案摘要，避免点进详情页才看得到三围。
 */
export function buildActorCardBodySummary(
  actor: ActorInsight["actor"],
  now = new Date(),
): ActorCardBodySummary {
  const cup = normalizeActorCupKey(actor.cup);
  const age = calculateActorAge(actor.birthday, now);
  const height = typeof actor.height === "number" && actor.height > 0 ? actor.height : null;
  const parts: string[] = [];
  if (typeof actor.bust === "number" && actor.bust > 0) parts.push(`B${actor.bust}`);
  if (typeof actor.waist === "number" && actor.waist > 0) parts.push(`W${actor.waist}`);
  if (typeof actor.hip === "number" && actor.hip > 0) parts.push(`H${actor.hip}`);
  const measurementsText = parts.length ? parts.join(" · ") : null;
  const birthplace = typeof actor.birthplace === "string" && actor.birthplace.trim() ? actor.birthplace.trim() : null;
  return { cup, age, height, measurementsText, birthplace };
}

export function countActiveActorFilters(filters: ActorFilterState): number {
  let count = 0;
  if (filters.cups.length) count += 1;
  if (filters.heightRange) count += 1;
  if (filters.ageRange) count += 1;
  if (filters.bustRange) count += 1;
  if (filters.waistRange) count += 1;
  if (filters.hipRange) count += 1;
  if (filters.watchState) count += 1;
  if (filters.tags.length) count += 1;
  if (filters.minVideos !== null) count += 1;
  if (filters.onlyWithProfile) count += 1;
  return count;
}

export function matchesActorFilters(
  entry: ActorInsight,
  filters: ActorFilterState,
  { favoriteVideoIds, now = new Date() }: { favoriteVideoIds?: ReadonlySet<string>; now?: Date } = {},
): boolean {
  if (filters.onlyWithProfile && !hasActorBodyProfile(entry.actor)) return false;

  if (filters.cups.length) {
    const cupKey = normalizeActorCupKey(entry.actor.cup);
    if (!cupKey || !filters.cups.includes(cupKey)) return false;
  }

  if (filters.heightRange) {
    const height = entry.actor.height;
    const option = actorHeightRangeOptions.find((item) => item.value === filters.heightRange);
    if (typeof height !== "number" || !option || !option.test(height)) return false;
  }

  if (filters.ageRange) {
    const age = calculateActorAge(entry.actor.birthday, now);
    const option = actorAgeRangeOptions.find((item) => item.value === filters.ageRange);
    if (age === null || !option || !option.test(age)) return false;
  }

  if (filters.bustRange) {
    const bust = entry.actor.bust;
    const option = actorBustRangeOptions.find((item) => item.value === filters.bustRange);
    if (typeof bust !== "number" || !option || !option.test(bust)) return false;
  }

  if (filters.waistRange) {
    const waist = entry.actor.waist;
    const option = actorWaistRangeOptions.find((item) => item.value === filters.waistRange);
    if (typeof waist !== "number" || !option || !option.test(waist)) return false;
  }

  if (filters.hipRange) {
    const hip = entry.actor.hip;
    const option = actorHipRangeOptions.find((item) => item.value === filters.hipRange);
    if (typeof hip !== "number" || !option || !option.test(hip)) return false;
  }

  if (filters.watchState) {
    if (filters.watchState === "hasUnwatched" && entry.stats.unwatchedCount <= 0) return false;
    if (
      filters.watchState === "neverWatched"
      && !(entry.stats.playCount === 0 && entry.stats.unwatchedCount === entry.videos.length)
    ) return false;
    if (
      filters.watchState === "allCompleted"
      && !(entry.videos.length > 0 && entry.stats.completedCount === entry.videos.length)
    ) return false;
    if (
      filters.watchState === "hasFavorites"
      && !entry.videos.some(({ video }) => favoriteVideoIds?.has(video.id))
    ) return false;
  }

  if (filters.minVideos !== null && entry.videos.length < filters.minVideos) return false;

  if (filters.tags.length) {
    const actorTagKeys = new Set(entry.commonTags.map((tag) => normalizeTagKey(tag)));
    if (!filters.tags.every((tag) => actorTagKeys.has(normalizeTagKey(tag)))) return false;
  }

  return true;
}

export type ActorFacetCounts = {
  cups: { value: string; label: string; count: number }[];
  heights: Record<ActorHeightRange, number>;
  ages: Record<ActorAgeRange, number>;
  busts: Record<ActorBustRange, number>;
  waists: Record<ActorWaistRange, number>;
  hips: Record<ActorHipRange, number>;
  watchStates: Record<ActorWatchFilter, number>;
  minVideos: Record<ActorMinVideosFilter, number>;
  tags: { value: string; label: string; count: number }[];
  withProfileCount: number;
};

/**
 * 统计各筛选分面的全库计数，让用户在点选前就知道每个条件能筛出多少演员。
 */
export function buildActorFacetCounts(
  actors: readonly ActorInsight[],
  { favoriteVideoIds, now = new Date() }: { favoriteVideoIds?: ReadonlySet<string>; now?: Date } = {},
): ActorFacetCounts {
  const cupCounts = new Map<string, number>();
  const tagCounts = new Map<string, { label: string; count: number }>();
  const heights: Record<ActorHeightRange, number> = {
    under155: 0,
    "155-160": 0,
    "160-165": 0,
    "165-170": 0,
    "170plus": 0,
  };
  const ages: Record<ActorAgeRange, number> = {
    under23: 0,
    "23-26": 0,
    "27-30": 0,
    "31-35": 0,
    "36plus": 0,
  };
  const busts: Record<ActorBustRange, number> = {
    under85: 0,
    "85-89": 0,
    "90-94": 0,
    "95plus": 0,
  };
  const waists: Record<ActorWaistRange, number> = {
    under57: 0,
    "57-60": 0,
    "61plus": 0,
  };
  const hips: Record<ActorHipRange, number> = {
    under85: 0,
    "85-89": 0,
    "90-94": 0,
    "95plus": 0,
  };
  const watchStates: Record<ActorWatchFilter, number> = {
    hasUnwatched: 0,
    neverWatched: 0,
    allCompleted: 0,
    hasFavorites: 0,
  };
  const minVideos: Record<ActorMinVideosFilter, number> = {
    3: 0,
    5: 0,
    10: 0,
  };
  let withProfileCount = 0;

  for (const entry of actors) {
    if (hasActorBodyProfile(entry.actor)) withProfileCount += 1;

    const cupKey = normalizeActorCupKey(entry.actor.cup);
    if (cupKey) cupCounts.set(cupKey, (cupCounts.get(cupKey) ?? 0) + 1);

    if (typeof entry.actor.height === "number" && entry.actor.height > 0) {
      for (const option of actorHeightRangeOptions) {
        if (option.test(entry.actor.height)) {
          heights[option.value] += 1;
          break;
        }
      }
    }

    const age = calculateActorAge(entry.actor.birthday, now);
    if (age !== null) {
      for (const option of actorAgeRangeOptions) {
        if (option.test(age)) {
          ages[option.value] += 1;
          break;
        }
      }
    }

    if (typeof entry.actor.bust === "number" && entry.actor.bust > 0) {
      for (const option of actorBustRangeOptions) {
        if (option.test(entry.actor.bust)) {
          busts[option.value] += 1;
          break;
        }
      }
    }
    if (typeof entry.actor.waist === "number" && entry.actor.waist > 0) {
      for (const option of actorWaistRangeOptions) {
        if (option.test(entry.actor.waist)) {
          waists[option.value] += 1;
          break;
        }
      }
    }
    if (typeof entry.actor.hip === "number" && entry.actor.hip > 0) {
      for (const option of actorHipRangeOptions) {
        if (option.test(entry.actor.hip)) {
          hips[option.value] += 1;
          break;
        }
      }
    }

    if (entry.stats.unwatchedCount > 0) watchStates.hasUnwatched += 1;
    if (entry.stats.playCount === 0 && entry.stats.unwatchedCount === entry.videos.length) watchStates.neverWatched += 1;
    if (entry.videos.length > 0 && entry.stats.completedCount === entry.videos.length) watchStates.allCompleted += 1;
    if (favoriteVideoIds && entry.videos.some(({ video }) => favoriteVideoIds.has(video.id))) watchStates.hasFavorites += 1;

    if (entry.videos.length >= 3) minVideos[3] += 1;
    if (entry.videos.length >= 5) minVideos[5] += 1;
    if (entry.videos.length >= 10) minVideos[10] += 1;

    const seenKeys = new Set<string>();
    for (const tag of entry.commonTags) {
      const key = normalizeTagKey(tag);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const current = tagCounts.get(key);
      tagCounts.set(key, { label: current?.label ?? tag, count: (current?.count ?? 0) + 1 });
    }
  }

  const cups = Array.from(cupCounts.entries())
    .sort((a, b) => (parseActorCupRank(a[0]) ?? 999) - (parseActorCupRank(b[0]) ?? 999) || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, label: `${value} 杯`, count }));

  const tags = Array.from(tagCounts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }))
    .map(({ label, count }) => ({ value: label, label, count }));

  return { cups, heights, ages, busts, waists, hips, watchStates, minVideos, tags, withProfileCount };
}

/**
 * 演员详情页的影片排序：只看这个人的作品，排序目标从"档案顺序"变成"挑一部来看"。
 * 评分缺失的排末尾（不当成 0 分，否则未评分影片会和 1 分片混在一起）。
 */
export function sortActorVideos(
  entries: readonly ActorVideoEntry[],
  sort: ActorVideoSort,
  ratings: Readonly<Record<string, number>> = {},
) {
  const nameComparison = (a: ActorVideoEntry, b: ActorVideoEntry) => a.video.name.localeCompare(b.video.name, undefined, { numeric: true, sensitivity: "base" });
  return [...entries].sort((a, b) => {
    if (sort === "name") return nameComparison(a, b);
    if (sort === "rating") {
      const aRating = typeof ratings[a.video.id] === "number" ? ratings[a.video.id] : Number.NEGATIVE_INFINITY;
      const bRating = typeof ratings[b.video.id] === "number" ? ratings[b.video.id] : Number.NEGATIVE_INFINITY;
      return bRating - aRating || nameComparison(a, b);
    }
    if (sort === "duration") return (b.video.duration ?? 0) - (a.video.duration ?? 0) || nameComparison(a, b);
    return b.video.lastModified - a.video.lastModified || nameComparison(a, b);
  });
}

export type ActorSearchMatch = {
  actorId: string;
  name: string;
  videoCount: number;
};

/**
 * 搜索框里的演员直达：先比匹配强度（全名 > 前缀 > 包含），再比作品数。
 *
 * 只做"包含"的话，搜"あ"会把所有名字里带假名的演员都算命中，挑作品最多的那位
 * 往往不是用户想找的人；分级之后短查询也能落到更接近的名字上。
 */
export function findActorSearchMatch(actors: readonly ActorInsight[], query: string): ActorSearchMatch | null {
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase();
  if (!normalizedQuery) return null;
  let best: { entry: ActorInsight; rank: number } | null = null;
  for (const entry of actors) {
    const labels = [entry.actor.name, ...entry.actor.aliases.map((alias) => alias.label)]
      .map((label) => label.normalize("NFKC").trim().toLocaleLowerCase());
    const rank = labels.some((label) => label === normalizedQuery)
      ? 3
      : labels.some((label) => label.startsWith(normalizedQuery))
        ? 2
        : labels.some((label) => label.includes(normalizedQuery))
          ? 1
          : 0;
    if (!rank) continue;
    if (
      !best
      || rank > best.rank
      || (rank === best.rank && entry.videos.length > best.entry.videos.length)
    ) {
      best = { entry, rank };
    }
  }
  if (!best) return null;
  return { actorId: best.entry.actor.id, name: best.entry.actor.name, videoCount: best.entry.videos.length };
}

function compareNullableMetric(a: number | null, b: number | null, direction: 1 | -1): number {
  const aMissing = a === null;
  const bMissing = b === null;
  // 缺失资料的演员永远排末尾，避免按罩杯/身高/年龄升序时把空白资料顶到第一屏。
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  return (a - b) * direction;
}

export function filterAndSortActors({
  actors,
  query,
  filters = defaultActorFilters,
  sort,
  sortDirection,
  favoriteVideoIds,
  now = new Date(),
}: {
  actors: readonly ActorInsight[];
  query: string;
  filters?: ActorFilterState;
  sort: ActorSort;
  sortDirection: ActorSortDirection;
  favoriteVideoIds?: ReadonlySet<string>;
  now?: Date;
}) {
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase();
  const matchingActors = actors.filter((entry) => {
    if (normalizedQuery) {
      const matchesText =
        entry.actor.name.normalize("NFKC").toLocaleLowerCase().includes(normalizedQuery)
        || entry.actor.aliases.some((alias) => alias.label.normalize("NFKC").toLocaleLowerCase().includes(normalizedQuery))
        || (entry.actor.birthplace?.normalize("NFKC").toLocaleLowerCase().includes(normalizedQuery) ?? false)
        || entry.commonTags.some((tag) => tag.normalize("NFKC").toLocaleLowerCase().includes(normalizedQuery));
      if (!matchesText) return false;
    }
    return matchesActorFilters(entry, filters, { favoriteVideoIds, now });
  });

  const direction: 1 | -1 = sortDirection === "asc" ? 1 : -1;

  return matchingActors.sort((a, b) => {
    const nameComparison = a.actor.name.localeCompare(b.actor.name, undefined, { numeric: true, sensitivity: "base" });
    if (sort === "name") return nameComparison * direction;
    if (sort === "unwatched") return (a.stats.unwatchedCount - b.stats.unwatchedCount) * direction || (b.videos.length - a.videos.length) || nameComparison;
    if (sort === "recent") return (a.latestModified - b.latestModified) * direction || nameComparison;
    if (sort === "playCount") return (a.stats.playCount - b.stats.playCount) * direction || nameComparison;
    if (sort === "duration") return (a.stats.totalPlayedSeconds - b.stats.totalPlayedSeconds) * direction || nameComparison;
    if (sort === "emissionCount") return (a.stats.emissionCount - b.stats.emissionCount) * direction || nameComparison;
    if (sort === "cup") {
      return compareNullableMetric(parseActorCupRank(a.actor.cup), parseActorCupRank(b.actor.cup), direction)
        || compareNullableMetric(a.actor.bust ?? null, b.actor.bust ?? null, direction)
        || nameComparison;
    }
    if (sort === "height") {
      return compareNullableMetric(a.actor.height ?? null, b.actor.height ?? null, direction) || nameComparison;
    }
    if (sort === "age") {
      return compareNullableMetric(calculateActorAge(a.actor.birthday, now), calculateActorAge(b.actor.birthday, now), direction)
        || nameComparison;
    }
    return (a.videos.length - b.videos.length) * direction || nameComparison;
  });
}
