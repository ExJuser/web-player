import { isResumableProgress } from "./playerMediaUtils";
import type { PlaybackProgress, ProgressStore, VideoItem, VideoScoreStore } from "./playerTypes";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 探索概览首屏的三个动作候选。
 *
 * 概览的职责不是再放一份报表，而是把"我看过的内容"变成下一步动作：
 * - 继续观看：优先最近一次留下未完成进度的影片；
 * - 重温：已看完、且距离上次观看超过一个月的影片（差评不推荐）；
 * - 随机探索：从没打开过的影片里抽一部。
 *
 * 候选只保留每个动作最值得操作的一条，同时给出总数，避免在首屏渲染长列表。
 */
export type ExploreActionCandidates = {
  continueVideo: VideoItem | null;
  continueProgress: PlaybackProgress | null;
  continueCount: number;
  rewatchVideo: VideoItem | null;
  rewatchCount: number;
  unwatchedCount: number;
};

export type ExploreActionVideoEntry = {
  video: VideoItem;
  progress: PlaybackProgress;
};

function isRewatchCandidate(progress: PlaybackProgress, rating: number | undefined, cutoff: number) {
  if (!progress.completed || progress.updatedAt > cutoff) return false;
  // 站点评分低于 6（10 分制）的影片不进入"重温"候选；未评分影片仍可被推荐。
  return typeof rating !== "number" || rating >= 6;
}

export function createEmptyExploreActionCandidates(): ExploreActionCandidates {
  return {
    continueVideo: null,
    continueProgress: null,
    continueCount: 0,
    rewatchVideo: null,
    rewatchCount: 0,
    unwatchedCount: 0,
  };
}

export function buildExploreActionCandidates(input: {
  videos: readonly VideoItem[];
  progressStore: Readonly<ProgressStore>;
  ratings: Readonly<VideoScoreStore>;
  now?: number;
  rewatchAfterDays?: number;
}): ExploreActionCandidates {
  const now = input.now ?? Date.now();
  const rewatchAfterDays = Math.max(1, Math.floor(input.rewatchAfterDays ?? 30));
  const rewatchCutoff = now - rewatchAfterDays * DAY_MS;

  let continueVideo: VideoItem | null = null;
  let continueProgress: PlaybackProgress | null = null;
  let continueUpdatedAt = Number.NEGATIVE_INFINITY;
  let continueCount = 0;

  let rewatchVideo: VideoItem | null = null;
  let rewatchRating = Number.NEGATIVE_INFINITY;
  let rewatchUpdatedAt = Number.POSITIVE_INFINITY;
  let rewatchCount = 0;

  let unwatchedCount = 0;

  for (const video of input.videos) {
    const progress = input.progressStore[video.id];
    if (!progress) {
      unwatchedCount += 1;
      continue;
    }

    if (isResumableProgress(progress)) {
      continueCount += 1;
      if (progress.updatedAt > continueUpdatedAt) {
        continueUpdatedAt = progress.updatedAt;
        continueVideo = video;
        continueProgress = progress;
      }
    }

    const rating = input.ratings[video.id];
    const hasRating = typeof rating === "number" && rating > 0;
    if (!isRewatchCandidate(progress, rating, rewatchCutoff)) continue;

    rewatchCount += 1;
    const ratingValue = hasRating ? (rating as number) : 0;
    if (ratingValue > rewatchRating || (ratingValue === rewatchRating && progress.updatedAt < rewatchUpdatedAt)) {
      rewatchRating = ratingValue;
      rewatchUpdatedAt = progress.updatedAt;
      rewatchVideo = video;
    }
  }

  return {
    continueVideo,
    continueProgress,
    continueCount,
    rewatchVideo,
    rewatchCount,
    unwatchedCount,
  };
}

/**
 * 首屏动作卡只展示一条代表；用户点"查看全部"时再按同一口径收集完整列表。
 * 上限 50 条足够弹窗浏览，也避免把两万部影片全部建成 DOM。
 */
export function listExploreContinueVideos(input: {
  videos: readonly VideoItem[];
  progressStore: Readonly<ProgressStore>;
  limit?: number;
}): ExploreActionVideoEntry[] {
  const limit = Math.max(1, Math.floor(input.limit ?? 50));
  const entries: ExploreActionVideoEntry[] = [];
  for (const video of input.videos) {
    const progress = input.progressStore[video.id];
    if (!progress || !isResumableProgress(progress)) continue;
    entries.push({ video, progress });
  }
  return entries
    .sort(
      (a, b) =>
        b.progress.updatedAt - a.progress.updatedAt
        || a.video.name.localeCompare(b.video.name, "zh-Hans-CN", { numeric: true }),
    )
    .slice(0, limit);
}

export function listExploreRewatchVideos(input: {
  videos: readonly VideoItem[];
  progressStore: Readonly<ProgressStore>;
  ratings: Readonly<VideoScoreStore>;
  now?: number;
  rewatchAfterDays?: number;
  limit?: number;
}): ExploreActionVideoEntry[] {
  const now = input.now ?? Date.now();
  const rewatchAfterDays = Math.max(1, Math.floor(input.rewatchAfterDays ?? 30));
  const cutoff = now - rewatchAfterDays * DAY_MS;
  const limit = Math.max(1, Math.floor(input.limit ?? 50));
  const entries: ExploreActionVideoEntry[] = [];
  for (const video of input.videos) {
    const progress = input.progressStore[video.id];
    if (!progress || !isRewatchCandidate(progress, input.ratings[video.id], cutoff)) continue;
    entries.push({ video, progress });
  }
  return entries
    .sort((a, b) => {
      const aRating = input.ratings[a.video.id] ?? 0;
      const bRating = input.ratings[b.video.id] ?? 0;
      return bRating - aRating
        || a.progress.updatedAt - b.progress.updatedAt
        || a.video.name.localeCompare(b.video.name, "zh-Hans-CN", { numeric: true });
    })
    .slice(0, limit);
}

/**
 * 从"从未打开过"的影片里等概率抽一部。
 *
 * 用蓄水池采样，避免为了随机再复制一份全库数组；片库有两万部时也只保留一个候选。
 * 传 `excludeVideoId` 时（"换一张"），只要还有别的可抽就尽量避开上一张。
 */
export function pickRandomUnwatchedVideo(
  videos: readonly VideoItem[],
  progressStore: Readonly<ProgressStore>,
  random: () => number = Math.random,
  excludeVideoId?: string,
): VideoItem | null {
  let picked: VideoItem | null = null;
  let count = 0;
  let fallback: VideoItem | null = null;
  for (const video of videos) {
    if (progressStore[video.id]) continue;
    if (excludeVideoId && video.id === excludeVideoId) {
      fallback = video;
      continue;
    }
    count += 1;
    if (random() * count < 1) picked = video;
  }
  return picked ?? fallback;
}
