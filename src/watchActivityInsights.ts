import type { VideoItem, VideoTagStore, WatchActivityStore } from "./playerTypes";
import { normalizeTagKey } from "./tagUtils";

export type WatchActivityMetric = "watched" | "plays" | "completed" | "emission";
export type WatchActivityRange = 30 | 90 | 365;

export type WatchActivityDayInsight = {
  date: string;
  watchedSeconds: number;
  playCount: number;
  completedCount: number;
  emissionCount: number;
  videoIds: string[];
};

export type WatchActivityTagInsight = {
  key: string;
  tag: string;
  watchedSeconds: number;
  playCount: number;
  completedCount: number;
  emissionCount: number;
  videoIds: string[];
};

export type WatchActivityInsights = {
  rangeDays: number;
  days: WatchActivityDayInsight[];
  activeDays: number;
  maxMetricValue: number;
  totalWatchedSeconds: number;
  totalPlayCount: number;
  totalCompletedCount: number;
  totalEmissionCount: number;
  topTags: WatchActivityTagInsight[];
};

export type WatchActivityMonthGroup = {
  key: string;
  label: string;
  leadingEmptyDays: number;
  activeDays: number;
  days: WatchActivityDayInsight[];
};

export type WatchActivityPeriodSummary = {
  watchedSeconds: number;
  playCount: number;
  completedCount: number;
  /** 周期内至少完成过一次的影片数（去重），与 completedCount 的"次数"口径区分。 */
  completedVideoCount: number;
  emissionCount: number;
  activeDays: number;
};

export type ExploreWeekMomentum = {
  current: WatchActivityPeriodSummary;
  previous: WatchActivityPeriodSummary;
  /** 相对上一周期的时长变化比例；上一周期为 0 时为 null，避免除零和"+∞%"。 */
  watchedSecondsDeltaRatio: number | null;
  /** 以今天（或昨天）为终点连续有观看记录的天数。 */
  streakDays: number;
  /** 当前媒体库范围内是否存在任何历史观看记录。 */
  hasActivity: boolean;
};

export type WatchActivityHeatmapWeek = {
  key: string;
  days: Array<WatchActivityDayInsight | null>;
};

export type WatchActivityHeatmapMonthLabel = {
  key: string;
  label: string;
  /** 0 起的周列索引，组件用它把月份放到对应列。 */
  weekIndex: number;
};

export type WatchActivityHeatmap = {
  weeks: WatchActivityHeatmapWeek[];
  monthLabels: WatchActivityHeatmapMonthLabel[];
};

export const watchActivityRangeOptions: Array<{ value: WatchActivityRange; label: string }> = [
  { value: 30, label: "30 天" },
  { value: 90, label: "90 天" },
  { value: 365, label: "365 天" },
];

export const watchActivityMetricOptions: Array<{ value: WatchActivityMetric; label: string }> = [
  { value: "watched", label: "时长" },
  { value: "plays", label: "次数" },
  { value: "completed", label: "完成" },
  { value: "emission", label: "发射" },
];

export const watchActivityWeekdayLabels = ["一", "二", "三", "四", "五", "六", "日"];

const dateKeyPattern = /^\d{4}-\d{2}-\d{2}$/;

function padDatePart(value: number) {
  return String(value).padStart(2, "0");
}

export function createLocalDateKey(timestamp = Date.now()) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`;
}

export function isValidWatchActivityDate(date: string) {
  return dateKeyPattern.test(date);
}

export function createWatchActivityKey(date: string, videoId: string) {
  return `${date}::${videoId}`;
}

export function getWatchActivityMetricValue(
  activity: Pick<WatchActivityDayInsight, "watchedSeconds" | "playCount" | "completedCount" | "emissionCount">,
  metric: WatchActivityMetric,
) {
  if (metric === "plays") return activity.playCount;
  if (metric === "completed") return activity.completedCount;
  if (metric === "emission") return activity.emissionCount;
  return activity.watchedSeconds;
}

export function formatWatchActivityDate(date: string) {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("zh-Hans-CN", { month: "numeric", day: "numeric", weekday: "short" });
}

function hasWatchActivity(
  day: Pick<WatchActivityDayInsight, "watchedSeconds" | "playCount" | "completedCount" | "emissionCount">,
) {
  return day.watchedSeconds > 0 || day.playCount > 0 || day.completedCount > 0 || day.emissionCount > 0;
}

function getMondayFirstWeekdayIndex(date: Date) {
  return (date.getDay() + 6) % 7;
}

export function groupWatchActivityDaysByMonth(days: WatchActivityDayInsight[]): WatchActivityMonthGroup[] {
  const groups: WatchActivityMonthGroup[] = [];
  const groupByKey = new Map<string, WatchActivityMonthGroup>();

  days.forEach((day) => {
    const key = day.date.slice(0, 7);
    let group = groupByKey.get(key);
    if (!group) {
      const monthNumber = Number(day.date.slice(5, 7));
      const monthStart = new Date(`${key}-01T00:00:00`);
      group = {
        key,
        label: Number.isFinite(monthNumber) ? `${monthNumber}月` : key,
        leadingEmptyDays: Number.isNaN(monthStart.getTime()) ? 0 : getMondayFirstWeekdayIndex(monthStart),
        activeDays: 0,
        days: [],
      };
      groupByKey.set(key, group);
      groups.push(group);
    }
    group.days.push(day);
    if (hasWatchActivity(day)) group.activeDays += 1;
  });

  return groups;
}

function createEmptyDay(date: string): WatchActivityDayInsight {
  return {
    date,
    watchedSeconds: 0,
    playCount: 0,
    completedCount: 0,
    emissionCount: 0,
    videoIds: [],
  };
}

function addDays(date: Date, delta: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + delta);
  return next;
}

function createDateRange(rangeDays: number, todayKey: string) {
  const today = new Date(`${todayKey}T00:00:00`);
  const dates: string[] = [];
  for (let offset = rangeDays - 1; offset >= 0; offset -= 1) {
    dates.push(createLocalDateKey(addDays(today, -offset).getTime()));
  }
  return dates;
}

export function buildWatchActivityInsights(
  activityStore: WatchActivityStore,
  videos: VideoItem[],
  videoTags: VideoTagStore,
  options: {
    rangeDays?: WatchActivityRange;
    metric?: WatchActivityMetric;
    today?: string;
    tagLimit?: number;
  } = {},
): WatchActivityInsights {
  const rangeDays = options.rangeDays ?? 30;
  const metric = options.metric ?? "watched";
  const today = options.today && isValidWatchActivityDate(options.today) ? options.today : createLocalDateKey();
  const tagLimit = options.tagLimit ?? 8;
  const videoIds = new Set(videos.map((video) => video.id));
  const daysByDate = new Map(createDateRange(rangeDays, today).map((date) => [date, createEmptyDay(date)]));
  const dayVideoIdsByDate = new Map<string, Set<string>>();
  const tagStatsByKey = new Map<string, WatchActivityTagInsight>();
  const tagVideoIdsByKey = new Map<string, Set<string>>();

  Object.values(activityStore).forEach((item) => {
    if (!videoIds.has(item.videoId)) return;
    const day = daysByDate.get(item.date);
    if (!day) return;
    day.watchedSeconds += item.watchedSeconds;
    day.playCount += item.playCount;
    day.completedCount += item.completedCount;
    day.emissionCount += item.emissionCount;
    const dayVideoIds = dayVideoIdsByDate.get(item.date) ?? new Set<string>();
    if (!dayVideoIds.has(item.videoId)) {
      dayVideoIds.add(item.videoId);
      day.videoIds.push(item.videoId);
      dayVideoIdsByDate.set(item.date, dayVideoIds);
    }

    const seenTagKeys = new Set<string>();
    (videoTags[item.videoId] ?? []).forEach((tag) => {
      const key = normalizeTagKey(tag);
      if (!key || seenTagKeys.has(key)) return;
      seenTagKeys.add(key);
      const existing = tagStatsByKey.get(key);
      if (existing) {
        existing.watchedSeconds += item.watchedSeconds;
        existing.playCount += item.playCount;
        existing.completedCount += item.completedCount;
        existing.emissionCount += item.emissionCount;
        const tagVideoIds = tagVideoIdsByKey.get(key);
        if (!tagVideoIds?.has(item.videoId)) {
          tagVideoIds?.add(item.videoId);
          existing.videoIds.push(item.videoId);
        }
        return;
      }
      tagVideoIdsByKey.set(key, new Set([item.videoId]));
      tagStatsByKey.set(key, {
        key,
        tag,
        watchedSeconds: item.watchedSeconds,
        playCount: item.playCount,
        completedCount: item.completedCount,
        emissionCount: item.emissionCount,
        videoIds: [item.videoId],
      });
    });
  });

  const days = Array.from(daysByDate.values());
  days.forEach((day) => {
    day.videoIds.sort((a, b) => {
      const aActivity = activityStore[createWatchActivityKey(day.date, a)];
      const bActivity = activityStore[createWatchActivityKey(day.date, b)];
      return (bActivity?.watchedSeconds ?? 0) - (aActivity?.watchedSeconds ?? 0);
    });
  });
  const totals = days.reduce(
    (summary, day) => {
      summary.watchedSeconds += day.watchedSeconds;
      summary.playCount += day.playCount;
      summary.completedCount += day.completedCount;
      summary.emissionCount += day.emissionCount;
      summary.maxMetricValue = Math.max(summary.maxMetricValue, getWatchActivityMetricValue(day, metric));
      if (hasWatchActivity(day)) summary.activeDays += 1;
      return summary;
    },
    { watchedSeconds: 0, playCount: 0, completedCount: 0, emissionCount: 0, maxMetricValue: 0, activeDays: 0 },
  );
  const topTags = Array.from(tagStatsByKey.values())
    .filter((tag) => getWatchActivityMetricValue(tag, metric) > 0)
    .sort(
      (a, b) =>
        getWatchActivityMetricValue(b, metric) - getWatchActivityMetricValue(a, metric) ||
        a.tag.localeCompare(b.tag, "zh-Hans-CN", { numeric: true }),
    )
    .slice(0, tagLimit);

  return {
    rangeDays,
    days,
    activeDays: totals.activeDays,
    maxMetricValue: totals.maxMetricValue,
    totalWatchedSeconds: totals.watchedSeconds,
    totalPlayCount: totals.playCount,
    totalCompletedCount: totals.completedCount,
    totalEmissionCount: totals.emissionCount,
    topTags,
  };
}

function createEmptyPeriodSummary(): WatchActivityPeriodSummary {
  return {
    watchedSeconds: 0,
    playCount: 0,
    completedCount: 0,
    completedVideoCount: 0,
    emissionCount: 0,
    activeDays: 0,
  };
}

function calculateWatchActivityStreak(activeDates: ReadonlySet<string>, today: string, maxLookback = 3660) {
  let cursor = today;
  if (!activeDates.has(cursor)) {
    cursor = createLocalDateKey(addDays(new Date(`${today}T00:00:00`), -1).getTime());
  }

  let streakDays = 0;
  while (streakDays < maxLookback && activeDates.has(cursor)) {
    streakDays += 1;
    cursor = createLocalDateKey(addDays(new Date(`${cursor}T00:00:00`), -1).getTime());
  }
  return streakDays;
}

/**
 * 探索概览首屏的"近 7 天放映"摘要。
 *
 * 与时间线分区统计不同，这里固定比较最近 7 天与之前 7 天：首屏需要回答
 * "最近有没有变化"，而不是再重复一遍可切换范围的累计数字。
 */
export function buildExploreWeekMomentum(
  activityStore: WatchActivityStore,
  videos: VideoItem[],
  options: { days?: number; today?: string } = {},
): ExploreWeekMomentum {
  const days = Math.max(1, Math.min(90, Math.floor(options.days ?? 7)));
  const today = options.today && isValidWatchActivityDate(options.today) ? options.today : createLocalDateKey();
  const currentDates = new Set(createDateRange(days, today));
  const previousEnd = createLocalDateKey(addDays(new Date(`${today}T00:00:00`), -days).getTime());
  const previousDates = new Set(createDateRange(days, previousEnd));
  const videoIds = new Set(videos.map((video) => video.id));

  const current = createEmptyPeriodSummary();
  const previous = createEmptyPeriodSummary();
  const currentActiveDates = new Set<string>();
  const previousActiveDates = new Set<string>();
  const currentCompletedVideoIds = new Set<string>();
  const previousCompletedVideoIds = new Set<string>();
  const activeDates = new Set<string>();

  Object.values(activityStore).forEach((item) => {
    if (!videoIds.has(item.videoId)) return;
    if (hasWatchActivity(item)) activeDates.add(item.date);

    const period = currentDates.has(item.date)
      ? current
      : previousDates.has(item.date)
        ? previous
        : null;
    if (!period) return;

    period.watchedSeconds += item.watchedSeconds;
    period.playCount += item.playCount;
    period.completedCount += item.completedCount;
    period.emissionCount += item.emissionCount;
    if (hasWatchActivity(item)) {
      (period === current ? currentActiveDates : previousActiveDates).add(item.date);
    }
    if (item.completedCount > 0) {
      (period === current ? currentCompletedVideoIds : previousCompletedVideoIds).add(item.videoId);
    }
  });

  current.activeDays = currentActiveDates.size;
  previous.activeDays = previousActiveDates.size;
  current.completedVideoCount = currentCompletedVideoIds.size;
  previous.completedVideoCount = previousCompletedVideoIds.size;

  return {
    current,
    previous,
    watchedSecondsDeltaRatio: previous.watchedSeconds > 0
      ? (current.watchedSeconds - previous.watchedSeconds) / previous.watchedSeconds
      : null,
    streakDays: calculateWatchActivityStreak(activeDates, today),
    hasActivity: activeDates.size > 0,
  };
}

/**
 * 把逐日观看记录折成 52/53 列 × 7 行的年视图。
 *
 * 365 天不再渲染 12 个月卡片和最多 5 张/天的轮播缩略图：一年是一张热力图，
 * 每个格子只表达一个指标强度。第一周按周一补齐空格，最后一周也补齐到 7 行。
 */
export function buildWatchActivityHeatmap(days: WatchActivityDayInsight[]): WatchActivityHeatmap {
  if (!days.length) return { weeks: [], monthLabels: [] };

  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const firstDate = new Date(`${ordered[0].date}T00:00:00`);
  const leadingEmptyDays = Number.isNaN(firstDate.getTime()) ? 0 : (firstDate.getDay() + 6) % 7;
  const weeks: WatchActivityHeatmapWeek[] = [];
  const monthLabels: WatchActivityHeatmapMonthLabel[] = [];
  const seenMonthKeys = new Set<string>();
  let current: Array<WatchActivityDayInsight | null> = Array.from({ length: leadingEmptyDays }, () => null);

  const pushWeek = () => {
    const firstDay = current.find((day): day is WatchActivityDayInsight => Boolean(day)) ?? null;
    weeks.push({
      key: firstDay?.date ?? `week-${weeks.length}`,
      days: current,
    });
    current = [];
  };

  ordered.forEach((day) => {
    const monthKey = day.date.slice(0, 7);
    if (!seenMonthKeys.has(monthKey)) {
      seenMonthKeys.add(monthKey);
      monthLabels.push({
        key: monthKey,
        label: `${Number(day.date.slice(5, 7))}月`,
        weekIndex: weeks.length,
      });
    }

    current.push(day);
    if (current.length === 7) pushWeek();
  });

  if (current.length) {
    while (current.length < 7) current.push(null);
    pushWeek();
  }

  // 范围从月中开始时，第一个月可能只占 1~2 列；和下一个标签挤在一起会重叠。
  // 丢掉这种过窄的首月标签（末月同理），保留完整月份。
  const spacedMonthLabels = monthLabels.filter((label, index) => {
    const next = monthLabels[index + 1];
    const previous = monthLabels[index - 1];
    if (next && next.weekIndex - label.weekIndex < 3) return false;
    if (!next && previous && label.weekIndex - previous.weekIndex < 3) return false;
    return true;
  });

  return { weeks, monthLabels: spacedMonthLabels };
}
