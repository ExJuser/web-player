import { collator, mediaScanBatchDelay, mediaScanBatchSize } from "./playerConstants";
import { isUsableCachedPlayability } from "./mediaPlayabilityCache";
import type { MediaCollection, MediaScanBatch, PlaybackProgress, PlaylistSortMode, ProgressStore, SubtitleItem, VideoItem, VideoPlayability, VideoRatingStore, VideoStatsStore } from "./playerTypes";
import { createVideoStatsKey } from "./playerUiState";
import { extractFilenameSeriesCode } from "./playerSeriesUtils";

const cjkNumberValues: Record<string, number> = {
  "\u96f6": 0,
  "\u3007": 0,
  "\u4e00": 1,
  "\u4e8c": 2,
  "\u4e24": 2,
  "\u5169": 2,
  "\u4e09": 3,
  "\u56db": 4,
  "\u4e94": 5,
  "\u516d": 6,
  "\u4e03": 7,
  "\u516b": 8,
  "\u4e5d": 9,
};

const cjkNumberUnits: Record<string, number> = {
  "\u5341": 10,
  "\u767e": 100,
  "\u5343": 1000,
};

function parseNumberishText(value: string) {
  const normalized = value.trim();
  const digitMatch = normalized.match(/\d+/);
  if (digitMatch) return Number(digitMatch[0]);

  let total = 0;
  let current = 0;
  let hasNumber = false;

  for (const char of normalized) {
    const digitValue = cjkNumberValues[char];
    if (digitValue !== undefined) {
      current = digitValue;
      hasNumber = true;
      continue;
    }

    const unitValue = cjkNumberUnits[char];
    if (unitValue !== undefined) {
      total += (current || 1) * unitValue;
      current = 0;
      hasNumber = true;
    }
  }

  return hasNumber ? total + current : null;
}

function parseSeasonNumber(segment: string) {
  const normalized = segment
    .normalize("NFKC")
    .replace(/[\u3010\u3011\[\]\(\)\uff08\uff09]/g, " ")
    .trim();
  const cjkMatch = normalized.match(
    /\u7b2c\s*([\d\u96f6\u3007\u4e00\u4e8c\u4e24\u5169\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343]+)\s*[\u5b63\u671f\u90e8]/,
  );
  if (cjkMatch) return parseNumberishText(cjkMatch[1]);

  const latinMatch = normalized.match(/(?:^|[\s._-])(?:s|season)\s*0*(\d{1,3})(?:$|[\s._-])/i);
  if (latinMatch) return Number(latinMatch[1]);

  return null;
}

export function splitRelativePath(path: string) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

function hasSeasonDirectory(video: VideoItem) {
  return splitRelativePath(video.relativePath).slice(0, -1).some((segment) => parseSeasonNumber(segment) !== null);
}

export function compareNaturalRelativePath(aPath: string, bPath: string) {
  const aSegments = splitRelativePath(aPath);
  const bSegments = splitRelativePath(bPath);
  const length = Math.max(aSegments.length, bSegments.length);

  for (let index = 0; index < length; index += 1) {
    const aSegment = aSegments[index];
    const bSegment = bSegments[index];
    if (aSegment === undefined) return -1;
    if (bSegment === undefined) return 1;

    const aSeasonNumber = parseSeasonNumber(aSegment);
    const bSeasonNumber = parseSeasonNumber(bSegment);
    if (aSeasonNumber !== null && bSeasonNumber !== null && aSeasonNumber !== bSeasonNumber) {
      return aSeasonNumber - bSeasonNumber;
    }

    const result = collator.compare(aSegment, bSegment);
    if (result !== 0) return result;
  }

  return 0;
}

function getStatsSortValue(video: VideoItem, statsStore: VideoStatsStore, mode: PlaylistSortMode) {
  const stats = statsStore[createVideoStatsKey(video)];
  if (!stats) return 0;

  if (mode === "playedDuration") return stats.totalPlayedSeconds;
  if (mode === "playCount") return stats.playCount;
  if (mode === "emissionCount") return stats.emissionCount;
  if (mode === "playIntensity") {
    const duration = stats.durationSeconds || video.duration || 0;
    return duration > 0 ? stats.totalPlayedSeconds / duration : 0;
  }

  return 0;
}

function isStatsPlaylistSortMode(mode: PlaylistSortMode) {
  return mode === "playedDuration" || mode === "playIntensity" || mode === "playCount" || mode === "emissionCount";
}

function getReleaseDateSortKey(video: VideoItem) {
  return video.nfoMetadata?.releaseDate?.sortKey ?? null;
}

export function sortVideosByReleaseDate(videos: VideoItem[], isReversed: boolean) {
  const dated: VideoItem[] = [];
  const undated: VideoItem[] = [];
  videos.forEach((video) => (getReleaseDateSortKey(video) === null ? undated : dated).push(video));
  dated.sort((a, b) => {
    const aKey = getReleaseDateSortKey(a) ?? 0;
    const bKey = getReleaseDateSortKey(b) ?? 0;
    return (isReversed ? aKey - bKey : bKey - aKey) || compareNaturalRelativePath(a.relativePath, b.relativePath);
  });
  undated.sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  return [...dated, ...undated];
}

/**
 * “演员名称”排序用的主演员名表：值为该影片用于排序/分组的第一位演员名称。
 * 一部影片对应多个演员时只取第一位，避免同一影片在播放列表里出现多次
 * （列表索引、播放队列和分页都按唯一影片计数，重复条目会一起错位）。
 */
export type PrimaryActorNameMap = ReadonlyMap<string, string>;

function getPrimaryActorName(video: VideoItem, primaryActorNameByVideoId: PrimaryActorNameMap) {
  return primaryActorNameByVideoId.get(video.id) ?? "";
}

/**
 * 按第一位演员名称排序：同一个演员的影片必须连续成块，播放列表的分组只合并相邻项。
 * 没有演员的影片始终排在末尾（与发行日期的缺失值口径一致），不受反向开关影响。
 */
export function sortVideosByActorName(videos: VideoItem[], isReversed: boolean, primaryActorNameByVideoId: PrimaryActorNameMap) {
  const labeled: VideoItem[] = [];
  const unlabeled: VideoItem[] = [];
  videos.forEach((video) => (getPrimaryActorName(video, primaryActorNameByVideoId) ? labeled : unlabeled).push(video));
  labeled.sort((a, b) => {
    const aName = getPrimaryActorName(a, primaryActorNameByVideoId);
    const bName = getPrimaryActorName(b, primaryActorNameByVideoId);
    return (isReversed ? collator.compare(bName, aName) : collator.compare(aName, bName)) || compareNaturalRelativePath(a.relativePath, b.relativePath);
  });
  unlabeled.sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  return [...labeled, ...unlabeled];
}

function getRatingSortValue(video: VideoItem, ratingByVideoId: VideoRatingStore) {
  const rating = ratingByVideoId[video.id];
  return typeof rating === "number" && Number.isFinite(rating) ? rating : null;
}

/**
 * 按评分排序：评分只存在于 `videoRatings`，与 `VideoStatsStore` 不是同一份数据，所以单独走一条排序路径。
 * 未评分的影片**始终排在末尾**（与发行日期、演员名称的缺失值口径一致），反向开关只翻转已评分部分的分数方向——
 * 若简单对整体调用 `.reverse()`，特殊库里绝大多数没评分的影片会整片盖住排好序的结果。
 */
export function sortVideosByRating(videos: VideoItem[], isReversed: boolean, ratingByVideoId: VideoRatingStore) {
  const rated: VideoItem[] = [];
  const unrated: VideoItem[] = [];
  videos.forEach((video) => (getRatingSortValue(video, ratingByVideoId) === null ? unrated : rated).push(video));
  rated.sort((a, b) => {
    const aRating = getRatingSortValue(a, ratingByVideoId) ?? 0;
    const bRating = getRatingSortValue(b, ratingByVideoId) ?? 0;
    return (isReversed ? aRating - bRating : bRating - aRating) || compareNaturalRelativePath(a.relativePath, b.relativePath);
  });
  unrated.sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  return [...rated, ...unrated];
}

type FilenameSeriesCounts = ReadonlyMap<string, number>;

function compareVideos(a: VideoItem, b: VideoItem, mode: PlaylistSortMode, statsStore: VideoStatsStore, filenameSeriesCounts?: FilenameSeriesCounts) {
  if (mode === "modified") {
    return b.lastModified - a.lastModified || compareNaturalRelativePath(a.relativePath, b.relativePath);
  }

  if (mode === "size") {
    return b.size - a.size || compareNaturalRelativePath(a.relativePath, b.relativePath);
  }

  if (isStatsPlaylistSortMode(mode)) {
    return getStatsSortValue(b, statsStore, mode) - getStatsSortValue(a, statsStore, mode) || compareNaturalRelativePath(a.relativePath, b.relativePath);
  }

  if (mode === "name") {
    const aSeries = extractFilenameSeriesCode(a.name);
    const bSeries = extractFilenameSeriesCode(b.name);
    const aRecognized = Boolean(aSeries && (filenameSeriesCounts?.get(aSeries) ?? 0) > 1);
    const bRecognized = Boolean(bSeries && (filenameSeriesCounts?.get(bSeries) ?? 0) > 1);
    if (aRecognized !== bRecognized) return aRecognized ? -1 : 1;
    // 同番号必须连续：文件名开头的站点名/字幕组前缀会让 `489155.com@FC2PPV-...` 与
    // `hhd800.com@FC2-PPV-...` 排到相隔很远的两个位置，而播放列表分组只合并相邻项，
    // 同一个系列就会被拆成多个“FC2 系列”标题。先按番号聚块，块内仍按文件名排序，
    // 因此集号、CD 顺序不受影响。
    if (aRecognized && aSeries && bSeries && aSeries !== bSeries) {
      return collator.compare(aSeries, bSeries) || compareNaturalRelativePath(a.relativePath, b.relativePath);
    }
  }

  if (hasSeasonDirectory(a) || hasSeasonDirectory(b)) {
    return compareNaturalRelativePath(a.relativePath, b.relativePath) || collator.compare(a.name, b.name);
  }

  return collator.compare(a.name, b.name) || compareNaturalRelativePath(a.relativePath, b.relativePath);
}

export function getSortedVideos(
  videos: VideoItem[],
  mode: PlaylistSortMode,
  isReversed: boolean,
  statsStore: VideoStatsStore = {},
  primaryActorNameByVideoId: PrimaryActorNameMap = new Map(),
  ratingByVideoId: VideoRatingStore = {},
) {
  if (mode === "releaseDate") return sortVideosByReleaseDate(videos, isReversed);
  if (mode === "actor") return sortVideosByActorName(videos, isReversed, primaryActorNameByVideoId);
  if (mode === "rating") return sortVideosByRating(videos, isReversed, ratingByVideoId);
  const filenameSeriesCounts = new Map<string, number>();
  if (mode === "name") {
    videos.forEach((video) => {
      const series = extractFilenameSeriesCode(video.name);
      if (series) filenameSeriesCounts.set(series, (filenameSeriesCounts.get(series) ?? 0) + 1);
    });
  }
  const sorted = [...videos].sort((a, b) => compareVideos(a, b, mode, statsStore, filenameSeriesCounts));
  return isReversed ? sorted.reverse() : sorted;
}

// 只需要排序结果首元素时（如初始选中第 1 个视频），用 O(n) 单遍求最值代替 O(n log n) 全量排序。
// 2 万视频规模下全量排序约 240-360ms，单遍求首元素只需约 1/14 的比较次数。
export function getFirstSortedVideo(
  videos: VideoItem[],
  mode: PlaylistSortMode,
  isReversed: boolean,
  statsStore: VideoStatsStore = {},
  primaryActorNameByVideoId: PrimaryActorNameMap = new Map(),
  ratingByVideoId: VideoRatingStore = {},
) {
  if (mode === "releaseDate") {
    let bestDated: VideoItem | null = null;
    let firstUndated: VideoItem | null = null;
    for (const video of videos) {
      if (getReleaseDateSortKey(video) === null) {
        if (!firstUndated || compareNaturalRelativePath(video.relativePath, firstUndated.relativePath) < 0) firstUndated = video;
        continue;
      }
      if (!bestDated) {
        bestDated = video;
        continue;
      }
      const comparison = compareNaturalRelativePath(video.relativePath, bestDated.relativePath);
      const videoDate = getReleaseDateSortKey(video) ?? 0;
      const bestDate = getReleaseDateSortKey(bestDated) ?? 0;
      if ((isReversed ? videoDate < bestDate : videoDate > bestDate)
        || (videoDate === bestDate && comparison < 0)) bestDated = video;
    }
    return bestDated ?? firstUndated;
  }
  if (mode === "actor") {
    let bestLabeled: VideoItem | null = null;
    let firstUnlabeled: VideoItem | null = null;
    for (const video of videos) {
      const actorName = getPrimaryActorName(video, primaryActorNameByVideoId);
      if (!actorName) {
        if (!firstUnlabeled || compareNaturalRelativePath(video.relativePath, firstUnlabeled.relativePath) < 0) firstUnlabeled = video;
        continue;
      }
      if (!bestLabeled) {
        bestLabeled = video;
        continue;
      }
      const bestName = getPrimaryActorName(bestLabeled, primaryActorNameByVideoId);
      const comparison = collator.compare(actorName, bestName);
      if ((isReversed ? comparison > 0 : comparison < 0)
        || (comparison === 0 && compareNaturalRelativePath(video.relativePath, bestLabeled.relativePath) < 0)) bestLabeled = video;
    }
    return bestLabeled ?? firstUnlabeled;
  }
  if (mode === "rating") {
    let bestRated: VideoItem | null = null;
    let firstUnrated: VideoItem | null = null;
    for (const video of videos) {
      const rating = getRatingSortValue(video, ratingByVideoId);
      if (rating === null) {
        if (!firstUnrated || compareNaturalRelativePath(video.relativePath, firstUnrated.relativePath) < 0) firstUnrated = video;
        continue;
      }
      if (!bestRated) {
        bestRated = video;
        continue;
      }
      const bestRating = getRatingSortValue(bestRated, ratingByVideoId) ?? 0;
      const comparison = compareNaturalRelativePath(video.relativePath, bestRated.relativePath);
      if ((isReversed ? rating < bestRating : rating > bestRating)
        || (rating === bestRating && comparison < 0)) bestRated = video;
    }
    return bestRated ?? firstUnrated;
  }
  const filenameSeriesCounts = new Map<string, number>();
  if (mode === "name") {
    videos.forEach((video) => {
      const series = extractFilenameSeriesCode(video.name);
      if (series) filenameSeriesCounts.set(series, (filenameSeriesCounts.get(series) ?? 0) + 1);
    });
  }
  let best: VideoItem | null = null;
  for (const video of videos) {
    if (!best) {
      best = video;
      continue;
    }
    const comparison = compareVideos(video, best, mode, statsStore, filenameSeriesCounts);
    if (isReversed ? comparison > 0 : comparison < 0) best = video;
  }
  return best;
}

export function isResumableProgress(progress?: PlaybackProgress) {
  if (!progress || progress.completed || progress.currentTime < 1) return false;
  return progress.currentTime < Math.max(0, progress.duration - 8);
}

export function getLatestResumableVideo(videos: VideoItem[], progressStore: ProgressStore) {
  let latest: { video: VideoItem; progress: PlaybackProgress } | undefined;
  for (const video of videos) {
    const progress = progressStore[video.id];
    if (!isResumableProgress(progress)) continue;
    if (!latest || progress.updatedAt > latest.progress.updatedAt) {
      latest = { video, progress };
    }
  }
  return latest;
}

export function createEmptyMediaCollection(): MediaCollection {
  return {
    videos: [],
    subtitles: [],
    scannedFiles: 0,
    filteredSmallVideos: 0,
  };
}

export function mergeMediaBatch(collection: MediaCollection, batch: MediaScanBatch): MediaCollection {
  return {
    videos: [...collection.videos, ...batch.videos],
    subtitles: [...collection.subtitles, ...batch.subtitles],
    scannedFiles: batch.scannedFiles,
    filteredSmallVideos: batch.filteredSmallVideos,
  };
}

export function sortMediaCollection(collection: MediaCollection): MediaCollection {
  return {
    ...collection,
    videos: [...collection.videos].sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath)),
    subtitles: [...collection.subtitles].sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath)),
  };
}

export function mergeVideoRuntimeState(nextVideos: VideoItem[], previousVideos: VideoItem[]) {
  const previousById = new Map(previousVideos.map((video) => [video.id, video]));
  return nextVideos.map((video) => {
    const previous = previousById.get(video.id);
    if (!previous) return video;
    // 扫描结果本身不带探测数据，所以这里会把上一个状态里的 playability 带过来。
    // 但旧口径（没有 containerUndemuxable）的结果必须当成"未探测"：留着它既不会再探一次，
    // 也命不中画面区提示，用户只会看到一块没有任何说明的黑屏。
    const nextPlayability = isUsableCachedPlayability(video.playability) ? video.playability : undefined;
    const previousPlayability = isUsableCachedPlayability(previous.playability) ? previous.playability : undefined;
    const basePlayability = nextPlayability ?? previousPlayability;
    const playability: VideoPlayability | undefined = basePlayability
      ? {
          ...basePlayability,
          ...(previousPlayability?.compatibleUrl && !nextPlayability?.compatibleUrl
            ? { compatibleUrl: previousPlayability.compatibleUrl }
            : {}),
        }
      : undefined;
    return {
      ...video,
      duration: previous.duration ?? video.duration,
      width: previous.width ?? video.width,
      height: previous.height ?? video.height,
      thumbnailUrl: previous.thumbnailUrl ?? video.thumbnailUrl,
      thumbnailStatus: previous.thumbnailStatus ?? video.thumbnailStatus,
      ...(playability ? { playability } : {}),
    };
  });
}

export function shouldFlushMediaScan(lastFlushAt: number, pendingVideos: VideoItem[], pendingSubtitles: SubtitleItem[]) {
  return pendingVideos.length + pendingSubtitles.length >= mediaScanBatchSize || Date.now() - lastFlushAt >= mediaScanBatchDelay;
}
