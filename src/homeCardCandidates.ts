import type { ActorInsight } from "./actorUtils";
import { getLibraryScrapeState, getLibraryWatchState } from "./libraryBrowse";
import { compareNaturalRelativePath } from "./playerMediaUtils";
import type { PlaybackProgress, VideoItem, VideoScoreStore } from "./playerTypes";

// 首页卡片候选视频的"先筛后建卡"辅助：只对候选视频构建卡片对象，
// 避免每次进度保存（播放中每 5s 一次）都对全库 2 万视频构建卡片后丢弃。
// 语义与 playerUiState 的 createResumableHomeCards / createRecentHomeCards /
// createFavoriteHomeCards 完全一致，仅把"先建卡再过滤"改为"先过滤再建卡"。

export type HomeQuickCounts = {
  unwatched: number;
  inProgress: number;
  favoriteUnwatched: number;
  unscraped: number;
  ratedHigh: number;
};

export function isResumableHomeProgress(progress?: PlaybackProgress) {
  return Boolean(
    progress && !progress.completed && progress.currentTime >= 1 && progress.currentTime < progress.duration - 8,
  );
}

// 找"继续观看"主卡：单遍求 updatedAt 最大的可续播视频（等价于全量建卡排序后取 [0]）。
export function findPrimaryResumableVideo(
  videos: readonly VideoItem[],
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  isResumable: (progress?: PlaybackProgress) => boolean = isResumableHomeProgress,
): VideoItem | null {
  let best: VideoItem | null = null;
  let bestUpdatedAt = -1;
  for (const video of videos) {
    const progress = progressStore[video.id];
    if (!isResumable(progress)) continue;
    const updatedAt = progress?.updatedAt ?? 0;
    if (updatedAt > bestUpdatedAt) {
      bestUpdatedAt = updatedAt;
      best = video;
    }
  }
  return best;
}

/**
 * 除主续播卡外的其余可续播影片（按最近观看倒序）：
 * 给首页队列的「还在看」tab 用，避免主卡之外还要切去片库才能继续第二部。
 */
export function getSecondaryResumableVideos(
  videos: readonly VideoItem[],
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  primaryVideoId?: string | null,
  isResumable: (progress?: PlaybackProgress) => boolean = isResumableHomeProgress,
  limit = 10,
): VideoItem[] {
  const resumable: Array<{ video: VideoItem; updatedAt: number }> = [];
  for (const video of videos) {
    if (primaryVideoId && video.id === primaryVideoId) continue;
    const progress = progressStore[video.id];
    if (!isResumable(progress)) continue;
    resumable.push({ video, updatedAt: progress?.updatedAt ?? 0 });
  }
  return resumable
    .sort((a, b) => b.updatedAt - a.updatedAt || compareNaturalRelativePath(a.video.relativePath, b.video.relativePath))
    .slice(0, limit)
    .map((entry) => entry.video);
}

// "最近观看"候选（未完成在前、completed 在后，各自按 updatedAt 降序），仅取前 limit 个。
export function getRecentHomeCandidateVideos(
  videos: readonly VideoItem[],
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  limit = 10,
): VideoItem[] {
  const withProgress = [];
  for (const video of videos) {
    const progress = progressStore[video.id];
    if (!progress) continue;
    withProgress.push({ video, progress });
  }
  return withProgress
    .sort((a, b) => {
      const aCompleted = a.progress.completed ? 1 : 0;
      const bCompleted = b.progress.completed ? 1 : 0;
      return aCompleted - bCompleted || (b.progress.updatedAt ?? 0) - (a.progress.updatedAt ?? 0);
    })
    .slice(0, limit)
    .map((entry) => entry.video);
}

// "收藏/稍后看"候选（进行中 0 < 无进度 1 < 已完成 2，随后 updatedAt/修改时间降序，再自然路径序）。
export function getFavoriteHomeCandidateVideos(
  videos: readonly VideoItem[],
  favoriteVideoIds: ReadonlySet<string>,
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  limit = 10,
): VideoItem[] {
  const favorites = [];
  for (const video of videos) {
    if (!favoriteVideoIds.has(video.id)) continue;
    const progress = progressStore[video.id];
    const statusRank = progress?.completed ? 2 : progress ? 0 : 1;
    favorites.push({ video, progress, statusRank });
  }
  return favorites
    .sort(
      (a, b) =>
        a.statusRank - b.statusRank ||
        (b.progress?.updatedAt ?? b.video.lastModified) - (a.progress?.updatedAt ?? a.video.lastModified) ||
        compareNaturalRelativePath(a.video.relativePath, b.video.relativePath),
    )
    .slice(0, limit)
    .map((entry) => entry.video);
}

/**
 * 收藏未看候选（排除已看完的影片，进行中在前、未看在后）：
 * 与片库「收藏未看」视图对齐，专门承接“真正还没看但想看”的待看清单。
 */
export function getFavoriteUnwatchedCandidateVideos(
  videos: readonly VideoItem[],
  favoriteVideoIds: ReadonlySet<string>,
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  limit = 10,
): VideoItem[] {
  const candidates: Array<{ video: VideoItem; progress?: PlaybackProgress; statusRank: number }> = [];
  for (const video of videos) {
    if (!favoriteVideoIds.has(video.id)) continue;
    const progress = progressStore[video.id];
    if (progress?.completed) continue;
    const statusRank = progress ? 0 : 1;
    candidates.push({ video, progress, statusRank });
  }
  return candidates
    .sort(
      (a, b) =>
        a.statusRank - b.statusRank ||
        (b.progress?.updatedAt ?? b.video.lastModified) - (a.progress?.updatedAt ?? a.video.lastModified) ||
        compareNaturalRelativePath(a.video.relativePath, b.video.relativePath),
    )
    .slice(0, limit)
    .map((entry) => entry.video);
}

/** 最近入库候选（按文件修改时间倒序，过滤掉未知时间 0）。 */
export function getRecentAddedHomeVideos(videos: readonly VideoItem[], limit = 10): VideoItem[] {
  return [...videos]
    .filter((video) => video.lastModified > 0)
    .sort((a, b) => b.lastModified - a.lastModified || compareNaturalRelativePath(a.relativePath, b.relativePath))
    .slice(0, limit);
}

/**
 * 首页快捷场景计数：直接复用片库的 `getLibraryWatchState` 与 `getLibraryScrapeState`，
 * 保证首页按钮上显示的数字与跳转后片库列表数量一致。
 */
export function getHomeQuickCounts(
  videos: readonly VideoItem[],
  progressStore: Readonly<Record<string, PlaybackProgress | undefined>>,
  favoriteVideoIds: ReadonlySet<string>,
  ratings: Readonly<VideoScoreStore>,
): HomeQuickCounts {
  let unwatched = 0;
  let inProgress = 0;
  let favoriteUnwatched = 0;
  let unscraped = 0;
  let ratedHigh = 0;

  for (const video of videos) {
    const watchState = getLibraryWatchState(progressStore[video.id]);
    if (watchState === "unwatched") {
      unwatched += 1;
      if (favoriteVideoIds.has(video.id)) favoriteUnwatched += 1;
    } else if (watchState === "inProgress") {
      inProgress += 1;
    }
    if (getLibraryScrapeState(video) === "unscraped") unscraped += 1;
    const score = ratings[video.id];
    if (typeof score === "number" && score >= 8) ratedHigh += 1;
  }

  return { unwatched, inProgress, favoriteUnwatched, unscraped, ratedHigh };
}

/** 首页「常看演员」发现条：优先有真实播放记录的演员，再按作品数与最新入库排序。 */
export function getHomeTopActors(actors: readonly ActorInsight[], limit = 10): ActorInsight[] {
  return [...actors]
    .sort(
      (a, b) =>
        b.stats.totalPlayedSeconds - a.stats.totalPlayedSeconds ||
        b.stats.playCount - a.stats.playCount ||
        b.videos.length - a.videos.length ||
        b.latestModified - a.latestModified,
    )
    .slice(0, limit);
}
