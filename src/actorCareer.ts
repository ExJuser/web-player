import type { ActorVideoEntry } from "./actorUtils";
import { getLibraryReleaseYear } from "./libraryBrowse";
import type { VideoItem } from "./playerTypes";
import { normalizeDirectorKey, normalizeStudioKey } from "./videoStudioDirector";
import { getVideoScore } from "./videoScore";

/**
 * 演员档案里的「生涯」区块：发行年份分布、厂牌/导演偏好、评分与片长均值。
 *
 * 全部从本地已有数据派生（NFO 发行日期、`<studio>`/`<director>`、站点评分、时长），
 * 不落库、不请求外部服务——所以对每个演员都有内容，不像 Amane 简介那样只覆盖女优。
 * 缺数据的维度直接不出现在结果里（没有发行日期就不画年份柱），不拿修改时间冒充发行日期。
 */

export type ActorCareerYearBucket = {
  year: number;
  count: number;
};

export type ActorCareerPreference = {
  key: string;
  label: string;
  count: number;
};

export type ActorCareerSummary = {
  /** 有发行日期的影片数；`undatedCount` 是缺发行日期的部分，界面上要说明覆盖范围。 */
  datedCount: number;
  undatedCount: number;
  firstYear: number | null;
  lastYear: number | null;
  /** 首部到最新一部的年数差（同一年为 1）。 */
  spanYears: number;
  /** 按年份升序，中间没有作品的年份补 0，用来画连续柱状图。 */
  years: ActorCareerYearBucket[];
  /** 真的有作品的年份数，跨年空洞不计；`spanYears - activeYearCount` 就是空窗年数。 */
  activeYearCount: number;
  /** 部数最多的一年；并列时取更近的那年，没有发行日期时为 null。 */
  peakYear: number | null;
  peakCount: number;
  /** `datedCount / spanYears`，保留原值，小数位由界面决定。 */
  averageYearlyCount: number | null;
  /** 探到时长的那几部相加；不是"平均片长 × 部数"，缺时长的影片不参与。 */
  totalDurationSeconds: number | null;
  topStudios: ActorCareerPreference[];
  topDirectors: ActorCareerPreference[];
  averageScore: number | null;
  scoredCount: number;
  averageDurationSeconds: number | null;
  timedCount: number;
};

export type ActorCareerStores = {
  studiosByVideoId?: Readonly<Record<string, string | undefined>>;
  directorsByVideoId?: Readonly<Record<string, string[] | undefined>>;
  scoreByVideoId?: Readonly<Record<string, number | undefined>>;
};

const defaultPreferenceLimit = 3;
const maxCareerYears = 80;

type PreferenceBucket = {
  count: number;
  /** 同一个 key 的多种写法：count 用来挑展示名。 */
  labels: Map<string, number>;
};

function addPreference(buckets: Map<string, PreferenceBucket>, key: string, label: string) {
  const trimmed = label.trim();
  if (!key || !trimmed) return;
  const bucket = buckets.get(key) ?? { count: 0, labels: new Map<string, number>() };
  bucket.count += 1;
  bucket.labels.set(trimmed, (bucket.labels.get(trimmed) ?? 0) + 1);
  buckets.set(key, bucket);
}

/**
 * 展示名：出现次数最多的写法，次数相同取更短的那个。
 * 与 `resolveDirectorName` / 合作导演 chip 的口径一致，避免同一维度两套写法。
 */
function pickLabel(labels: Map<string, number>) {
  let best = "";
  let bestCount = -1;
  for (const [label, count] of labels) {
    if (count > bestCount || (count === bestCount && label.length < best.length)) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

function toPreferenceList(buckets: Map<string, PreferenceBucket>, limit: number) {
  return Array.from(buckets, ([key, bucket]) => ({ key, label: pickLabel(bucket.labels), count: bucket.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN", { numeric: true }))
    .slice(0, limit);
}

export function buildActorCareer(
  entries: readonly ActorVideoEntry[],
  { studiosByVideoId = {}, directorsByVideoId = {}, scoreByVideoId = {} }: ActorCareerStores = {},
  { preferenceLimit = defaultPreferenceLimit }: { preferenceLimit?: number } = {},
): ActorCareerSummary {
  const countByYear = new Map<number, number>();
  const studioBuckets = new Map<string, PreferenceBucket>();
  const directorBuckets = new Map<string, PreferenceBucket>();
  let scoreTotal = 0;
  let scoredCount = 0;
  let durationTotal = 0;
  let timedCount = 0;

  for (const entry of entries) {
    const video: VideoItem = entry.video;
    const year = getLibraryReleaseYear(video);
    if (year !== null) countByYear.set(year, (countByYear.get(year) ?? 0) + 1);

    const studio = studiosByVideoId[video.id];
    if (studio) addPreference(studioBuckets, normalizeStudioKey(studio), studio);
    for (const director of directorsByVideoId[video.id] ?? []) {
      addPreference(directorBuckets, normalizeDirectorKey(director), director);
    }

    const score = scoreByVideoId[video.id] ?? getVideoScore(video.nfoMetadata);
    if (typeof score === "number" && Number.isFinite(score) && score > 0) {
      scoreTotal += score;
      scoredCount += 1;
    }
    // 时长只在真的探到时才算；服务端没探过的影片 duration 是 undefined，不能当 0。
    if (typeof video.duration === "number" && Number.isFinite(video.duration) && video.duration > 0) {
      durationTotal += video.duration;
      timedCount += 1;
    }
  }

  const datedYears = [...countByYear.keys()].sort((a, b) => a - b);
  const datedCount = [...countByYear.values()].reduce((sum, count) => sum + count, 0);
  const firstYear = datedYears.length ? datedYears[0] : null;
  const lastYear = datedYears.length ? datedYears[datedYears.length - 1] : null;
  const spanYears = firstYear !== null && lastYear !== null ? lastYear - firstYear + 1 : 0;
  const years: ActorCareerYearBucket[] = [];
  if (firstYear !== null && lastYear !== null && spanYears <= maxCareerYears) {
    for (let year = firstYear; year <= lastYear; year += 1) {
      years.push({ year, count: countByYear.get(year) ?? 0 });
    }
  }

  // 峰值与活跃年数从 countByYear 派生而不是 years：跨度超过 maxCareerYears 时 years 为空，
  // 但"最多的一年"仍然是真实可答的，不能因为不画柱子就退回 null。
  let peakYear: number | null = null;
  let peakCount = 0;
  for (const year of datedYears) {
    const count = countByYear.get(year) ?? 0;
    if (count >= peakCount) {
      peakYear = year;
      peakCount = count;
    }
  }

  return {
    datedCount,
    undatedCount: entries.length - datedCount,
    firstYear,
    lastYear,
    spanYears,
    years,
    activeYearCount: countByYear.size,
    peakYear,
    peakCount,
    averageYearlyCount: spanYears > 0 ? datedCount / spanYears : null,
    totalDurationSeconds: timedCount ? durationTotal : null,
    topStudios: toPreferenceList(studioBuckets, preferenceLimit),
    topDirectors: toPreferenceList(directorBuckets, preferenceLimit),
    averageScore: scoredCount ? scoreTotal / scoredCount : null,
    scoredCount,
    averageDurationSeconds: timedCount ? durationTotal / timedCount : null,
    timedCount,
  };
}
