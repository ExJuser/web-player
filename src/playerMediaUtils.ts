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

export type DuplicateVideoSeverity = "duplicate" | "suspicious";

export type DuplicateVideoPairCoverage = {
  /** 本对是否进入过内容指纹阶段（false 表示因预算被截断，未验证内容）。 */
  fingerprintChecked: boolean;
  /** 仅当 fingerprintChecked 为 true 时有意义：抽样指纹是否完全一致。 */
  fingerprintMatched?: boolean;
};

export type DuplicateVideoPair = {
  key: string;
  aId: string;
  bId: string;
  severity: DuplicateVideoSeverity;
  score: number;
  reasons: string[];
  coverage?: DuplicateVideoPairCoverage;
};

export type DuplicateDetectionCoverage = {
  /** 已纳入评分的候选对数量。 */
  processedPairs: number;
  /** 候选对总数（已评分数量等于该值，保留字段便于后续分块处理）。 */
  totalPairs: number;
  /** 因邻居上限被跳过比较的候选对数量。 */
  skippedPairs: number;
  /** 达到 H 级阈值但因内容指纹不一致或未验证而被降档的对数。 */
  downgradedPairs: number;
  /** 因指纹视频预算而被排除在指纹阶段之外的候选对数。 */
  fingerprintBudgetSkippedPairs: number;
  /** 进入内容指纹阶段的视频数。 */
  fingerprintedVideos: number;
  /** 抽样指纹完全一致的对数。 */
  fingerprintMatchedPairs: number;
  /** 因“追番不同集”被忽略的候选对数。 */
  animeEpisodeSkippedPairs: number;
  /** 检测是否因上限而未能覆盖全部候选。 */
  truncated: boolean;
};

export type DuplicateVideoGroup = {
  id: string;
  severity: DuplicateVideoSeverity;
  score: number;
  reasons: string[];
  videos: VideoItem[];
  pairs: DuplicateVideoPair[];
};

export type DuplicateDetectionProgress = {
  processedPairs: number;
  totalPairs: number;
  percent: number;
  processedFingerprints?: number;
  totalFingerprints?: number;
  processedNamePairs?: number;
  totalNamePairs?: number;
  phase?: "metadata" | "aiName" | "fingerprint";
  coverage?: DuplicateDetectionCoverage;
};

export type DuplicateNameSimilarityPair = {
  id: string;
  a: {
    id: string;
    name: string;
    relativePath: string;
    size: number;
    duration?: number;
  };
  b: {
    id: string;
    name: string;
    relativePath: string;
    size: number;
    duration?: number;
  };
  localScore: number;
};

export type DuplicateDetectionMode = "anime" | "special";

export type DuplicateDetectionContext = {
  mode?: DuplicateDetectionMode;
};

export type DuplicateDetectionOptions = DuplicateDetectionContext & {
  yieldEveryPairs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: DuplicateDetectionProgress) => void;
  getContentFingerprint?: (video: VideoItem, signal?: AbortSignal) => Promise<string | null>;
  getNameSimilarityScores?: (pairs: DuplicateNameSimilarityPair[], signal?: AbortSignal) => Promise<Map<string, number>>;
  onNameSimilarityError?: (error: unknown) => void;
  maxAiNamePairs?: number;
  aiNameBatchSize?: number;
  maxFingerprintVideos?: number;
};

const duplicateSuspiciousThreshold = 80;
const duplicateHighConfidenceThreshold = 120;
const duplicateAiNameCandidateThreshold = 60;
const duplicateFingerprintCandidateThreshold = 45;
const defaultMaxAiNamePairs = 240;
const defaultAiNameBatchSize = 80;
const defaultMaxFingerprintVideos = 200;
const duplicateCandidateNeighborLimit = 36;
/** 大小/时长窗口比较时，每个视频向前后各看的邻居数。 */
const duplicateWindowNeighborLimit = 24;
/** “大小几乎一致但名称不同”的候选也进入指纹阶段，用于捞回改名后的真实重复。 */
const duplicateRenamedFingerprintSizeDelta = 0.005;
const duplicateSameNameReason = "名称规范化一致";
const duplicateDifferentNameReason = "名称不一致";
const duplicateFingerprintMatchReason = "内容指纹一致";
/** H 级阈值已到、但内容指纹未验证或不一致时的降档原因。 */
const duplicateUnverifiedReason = "元数据高度重合但内容指纹未验证";
/** 内部信号：名称不同但字节数几乎一致，需要进入指纹阶段。 */
const duplicateRenamedCandidateReason = "大小一致但名称不同";
/** 仅用于内部判断、不展示给用户的候选原因。 */
const duplicateInternalReasons = new Set<string>([duplicateDifferentNameReason, duplicateRenamedCandidateReason]);
/** 已确认季号且集数不同时，指纹一致也不再视为重复。 */
const duplicateAnimeEpisodeSkipReason = "追番不同集";

const duplicateNoisePattern =
  /\b(?:copy|copied|backup|web|web-dl|webrip|bluray|bdrip|hdrip|x264|x265|h264|h265|hevc|avc|aac|flac|opus|1080p|720p|2160p|4k|8k)\b/gi;
/** S01E02 / 第 2 季 / Season 2 / 2nd Season 等季号写法。 */
const animeSeasonPattern =
  /\b(?:s|season\s*)0*(\d{1,2})(?:\s*e\s*\d{1,4})?\b|第\s*0*(\d{1,2})\s*[季部]|(\d{1,2})\s*(?:st|nd|rd|th)\s*season/gi;
/**
 * 集数解析：优先 SxxExx / 第 N 集，其次方括号成组编号（[01][1080p]），最后回退到行尾裸编号。
 * 注意方括号编号必须显式允许后续再跟方括号组，否则常见番剧命名无法解析。
 */
const animeEpisodePattern =
  /\b(?:s\d{1,2}\s*[ex]|ep(?:isode)?|e)\s*0*(\d{1,4})(?:v\d)?\b|第\s*0*(\d{1,4})\s*[集话話]|[\[\(【（]\s*0*(\d{1,4})(?:v\d)?\s*[\]\)】）]|(?:^|[\s._-])0*(\d{1,4})(?:\s*(?:v\d|end|fin))?(?=\s*(?:[\[\(【（][^\]\)】）]*[\]\)】）]|\.[^.]+)?\s*$)/i;

function normalizeDuplicateName(value: string) {
  return value
    .replace(/\.[^.]+$/, "")
    .normalize("NFKC")
    .replace(/[\[\u3010][^\]\u3011]*[\]\u3011]/g, " ")
    .replace(/[\[\]\(\)\u3010\u3011\uff08\uff09]/g, " ")
    .replace(duplicateNoisePattern, " ")
    .replace(/\b(?:ep|episode|e)\s*0*(\d{1,4})\b/gi, " $1 ")
    .replace(/\b0+(\d+)/g, "$1")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

function getRelativeDelta(a: number | undefined, b: number | undefined) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || !a || !b) return null;
  return Math.abs(a - b) / Math.max(a, b);
}

function getDuplicateNameTokens(value: string) {
  return normalizeDuplicateName(value)
    .split(" ")
    .map((token) => token.trim())
    .filter(Boolean);
}

function isWeakDuplicateName(tokens: string[]) {
  return tokens.length === 1 && /^\d{1,3}$/.test(tokens[0]);
}

function readAnimeSeason(value: string) {
  animeSeasonPattern.lastIndex = 0;
  const match = animeSeasonPattern.exec(value);
  if (!match) return null;
  const season = Number.parseInt(match[1] ?? match[2] ?? match[3] ?? "", 10);
  return Number.isFinite(season) && season > 0 ? season : null;
}

function stripAnimeIdentityTokens(value: string) {
  return value
    .replace(/\b(?:s\d{1,2}\s*[ex]|season\s*\d{1,2}|ep(?:isode)?|e)\s*\d{1,4}\b/gi, " ")
    .replace(/第\s*\d{1,4}\s*[集话話季部]/g, " ")
    .replace(/\b\d{1,2}\s*(?:st|nd|rd|th)\s*season\b/gi, " ")
    .replace(/(?:^| )\d{1,4}(?: |$)/g, " ")
    .replace(/\b(?:copy|copied)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getAnimeDuplicateInfo(video: VideoItem) {
  const fileName = (video.name || video.relativePath || "").split(/[\\/]/).at(-1) ?? "";
  const source = `${video.relativePath || ""}/${fileName}`.normalize("NFKC");
  const episodeMatch =
    fileName.match(animeEpisodePattern) ??
    source.match(animeEpisodePattern) ??
    fileName.match(/(\d{1,4})/);
  const episode = episodeMatch
    ? Number.parseInt(episodeMatch[1] ?? episodeMatch[2] ?? episodeMatch[3] ?? episodeMatch[4] ?? "", 10)
    : null;
  const season = readAnimeSeason(fileName) ?? readAnimeSeason(source);
  const seriesName = stripAnimeIdentityTokens(normalizeDuplicateName(fileName || video.relativePath));

  return {
    episode: Number.isFinite(episode as number) ? (episode as number) : null,
    season,
    seriesName,
  };
}

function getAnimeSeriesIdentity(info: ReturnType<typeof getAnimeDuplicateInfo>) {
  if (!info.seriesName) return "";
  return info.season === null ? info.seriesName : `${info.seriesName}#s${info.season}`;
}

/**
 * 只有“作品身份（含季号）+ 集数”都能确认、且集数确实不同时，才认为两集不同。
 * 季号并入身份：S01E01 与 S02E01 身份不同，不会被误判成同一集。
 */
function isAnimeDifferentEpisodePair(a: VideoItem, b: VideoItem, context?: DuplicateDetectionContext) {
  if (context?.mode !== "anime") return false;
  const aInfo = getAnimeDuplicateInfo(a);
  const bInfo = getAnimeDuplicateInfo(b);
  const aIdentity = getAnimeSeriesIdentity(aInfo);
  const bIdentity = getAnimeSeriesIdentity(bInfo);
  return Boolean(
    aIdentity &&
      aIdentity === bIdentity &&
      aInfo.episode !== null &&
      bInfo.episode !== null &&
      aInfo.episode !== bInfo.episode,
  );
}

function getDuplicateNameScore(a: VideoItem, b: VideoItem) {
  const reasons: string[] = [];
  const aTokens = getDuplicateNameTokens(a.name || a.relativePath);
  const bTokens = getDuplicateNameTokens(b.name || b.relativePath);
  const aName = aTokens.join(" ");
  const bName = bTokens.join(" ");
  if (!aName || !bName) return { score: 0, reasons };

  if (aName === bName) {
    if (isWeakDuplicateName(aTokens) || isWeakDuplicateName(bTokens)) {
      return { score: 20, reasons: ["短编号名称一致"] };
    }
    return { score: 60, reasons: [duplicateSameNameReason] };
  }
  reasons.push(duplicateDifferentNameReason);

  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  const union = new Set([...aSet, ...bSet]);
  if (!union.size) return { score: 0, reasons };
  let overlap = 0;
  aSet.forEach((token) => {
    if (bSet.has(token)) overlap += 1;
  });
  const similarity = overlap / union.size;
  const aNumbers = aTokens.filter((token) => /^\d+$/.test(token));
  const bNumbers = new Set(bTokens.filter((token) => /^\d+$/.test(token)));
  const hasSharedNumber = aNumbers.some((token) => bNumbers.has(token));

  if (similarity >= 0.85) {
    reasons.push("名称高度相似");
    return { score: 45, reasons };
  }
  if (similarity >= 0.65 || (hasSharedNumber && overlap >= 2)) {
    reasons.push("名称相似");
    return { score: 30, reasons };
  }
  return { score: 0, reasons };
}

function scoreDuplicatePair(a: VideoItem, b: VideoItem, context?: DuplicateDetectionContext) {
  if (isAnimeDifferentEpisodePair(a, b, context)) {
    return { score: 0, reasons: [duplicateAnimeEpisodeSkipReason] };
  }

  const reasons: string[] = [];
  let score = 0;

  const namePair = getDuplicateNameScore(a, b);
  score += namePair.score;
  reasons.push(...namePair.reasons);

  const sizeDelta = getRelativeDelta(a.size, b.size);
  const durationDelta = getRelativeDelta(a.duration, b.duration);
  if (sizeDelta !== null && sizeDelta <= 0.005) {
    score += 35;
    reasons.push("大小几乎一致");
  } else if (sizeDelta !== null && sizeDelta <= 0.02) {
    score += 25;
    reasons.push("大小接近");
  }

  if (
    sizeDelta !== null &&
    sizeDelta <= duplicateRenamedFingerprintSizeDelta &&
    !reasons.includes(duplicateSameNameReason) &&
    !reasons.includes("短编号名称一致")
  ) {
    // 名称不同、但字节数几乎一致的候选必须进入指纹阶段，否则改名后的真实重复会被整体漏检。
    reasons.push(duplicateRenamedCandidateReason);
  }

  if (durationDelta !== null && durationDelta <= 0.003) {
    score += 35;
    reasons.push("时长几乎一致");
  } else if (durationDelta !== null && durationDelta <= 0.01) {
    score += 25;
    reasons.push("时长接近");
  }

  if (a.width && a.height && b.width && b.height && a.width === b.width && a.height === b.height) {
    score += 15;
    reasons.push("分辨率一致");
  }

  return { score, reasons };
}

function createDuplicateNameSimilarityPair(
  id: string,
  a: VideoItem,
  b: VideoItem,
  localScore: number,
): DuplicateNameSimilarityPair {
  return {
    id,
    a: {
      id: a.id,
      name: a.name,
      relativePath: a.relativePath,
      size: a.size,
      duration: a.duration,
    },
    b: {
      id: b.id,
      name: b.name,
      relativePath: b.relativePath,
      size: b.size,
      duration: b.duration,
    },
    localScore,
  };
}

function createDuplicatePairKey(aId: string, bId: string) {
  return aId <= bId ? `${aId}\u0000${bId}` : `${bId}\u0000${aId}`;
}

function createDuplicateVideoPair(a: VideoItem, b: VideoItem, pair: { score: number; reasons: string[] }): DuplicateVideoPair {
  const key = createDuplicatePairKey(a.id, b.id);
  return {
    key,
    aId: a.id,
    bId: b.id,
    score: pair.score,
    severity: pair.score >= duplicateHighConfidenceThreshold ? "duplicate" : "suspicious",
    reasons: Array.from(new Set(pair.reasons)),
  };
}

function mergeDuplicatePairScore(pairScores: Map<string, DuplicateVideoPair>, a: VideoItem, b: VideoItem, pair: { score: number; reasons: string[] }) {
  if (pair.score < duplicateSuspiciousThreshold) return;
  const key = createDuplicatePairKey(a.id, b.id);
  const existing = pairScores.get(key);
  if (!existing || pair.score > existing.score) {
    pairScores.set(key, createDuplicateVideoPair(a, b, pair));
    return;
  }
  if (pair.score === existing.score) {
    pairScores.set(key, {
      ...existing,
      reasons: Array.from(new Set([...existing.reasons, ...pair.reasons])),
    });
    return;
  }
  // 分数更高的新证据说明“内容指纹一致”这条标记不属于本对，必须剔除，否则会把未验证的对标成已验证。
  if (existing.reasons.includes(duplicateFingerprintMatchReason) && !pair.reasons.includes(duplicateFingerprintMatchReason)) {
    pairScores.set(key, {
      ...createDuplicateVideoPair(a, b, pair),
      coverage: existing.coverage,
    });
  }
}

type DuplicatePairCandidate = { key: string; a: VideoItem; b: VideoItem };

function addDuplicateCandidate(candidates: Map<string, DuplicatePairCandidate>, a: VideoItem, b: VideoItem) {
  if (a.id === b.id) return;
  const key = createDuplicatePairKey(a.id, b.id);
  if (!candidates.has(key)) candidates.set(key, { key, a, b });
}

function addDuplicateBucketCandidates(candidates: Map<string, DuplicatePairCandidate>, bucket: VideoItem[]) {
  const sorted = [...bucket].sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  let skippedPairs = 0;
  for (let aIndex = 0; aIndex < sorted.length; aIndex += 1) {
    const maxIndex = Math.min(sorted.length, aIndex + 1 + duplicateCandidateNeighborLimit);
    for (let bIndex = aIndex + 1; bIndex < maxIndex; bIndex += 1) {
      addDuplicateCandidate(candidates, sorted[aIndex], sorted[bIndex]);
    }
    if (maxIndex < sorted.length) skippedPairs += 1;
  }
  return skippedPairs;
}

function getSortedWindowNeighbor(
  sorted: Array<{ video: VideoItem; value: number }>,
  fromIndex: number,
  step: 1 | -1,
  distance: number,
  maxDelta: number,
) {
  const index = fromIndex + step * distance;
  if (index < 0 || index >= sorted.length) return null;
  const delta = getRelativeDelta(sorted[fromIndex].value, sorted[index].value);
  if (delta === null || delta > maxDelta) return null;
  return sorted[index];
}

/**
 * 大小/时长窗口比较。每个视频向前后各看 duplicateWindowNeighborLimit 个邻居，
 * 避免“路径排序靠后 36 位之外的同尺寸文件永远不相遇”的确定性漏检。
 * 返回因邻居上限被跳过的候选对数量。
 */
function addDuplicateWindowCandidates(
  candidates: Map<string, DuplicatePairCandidate>,
  videos: VideoItem[],
  getValue: (video: VideoItem) => number | undefined,
  maxDelta: number,
) {
  const sorted = videos
    .map((video) => ({ video, value: getValue(video) }))
    .filter((item): item is { video: VideoItem; value: number } => typeof item.value === "number" && Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => a.value - b.value || compareNaturalRelativePath(a.video.relativePath, b.video.relativePath));

  let skippedPairs = 0;
  sorted.forEach((item, aIndex) => {
    for (const step of [1, -1] as const) {
      let distance = 1;
      for (; distance <= duplicateWindowNeighborLimit; distance += 1) {
        const neighbor = getSortedWindowNeighbor(sorted, aIndex, step, distance, maxDelta);
        if (!neighbor) break;
        addDuplicateCandidate(candidates, item.video, neighbor.video);
      }
      const overflow = getSortedWindowNeighbor(sorted, aIndex, step, distance, maxDelta);
      if (overflow) skippedPairs += 1;
    }
  });
  return skippedPairs;
}

type DuplicateCandidateSet = {
  candidates: DuplicatePairCandidate[];
  skippedPairs: number;
};

function createDuplicatePairCandidates(videos: VideoItem[]): DuplicateCandidateSet {
  const candidates = new Map<string, DuplicatePairCandidate>();
  const normalizedNameBuckets = new Map<string, VideoItem[]>();

  videos.forEach((video) => {
    const normalizedName = normalizeDuplicateName(video.name || video.relativePath);
    if (!normalizedName) return;
    const bucket = normalizedNameBuckets.get(normalizedName);
    if (bucket) {
      bucket.push(video);
    } else {
      normalizedNameBuckets.set(normalizedName, [video]);
    }
  });

  let skippedPairs = 0;
  normalizedNameBuckets.forEach((bucket) => {
    if (bucket.length > 1) skippedPairs += addDuplicateBucketCandidates(candidates, bucket);
  });
  skippedPairs += addDuplicateWindowCandidates(candidates, videos, (video) => video.size, 0.02);
  skippedPairs += addDuplicateWindowCandidates(candidates, videos, (video) => video.duration, 0.01);

  return {
    skippedPairs,
    candidates: Array.from(candidates.values()).sort(
      (a, b) => compareNaturalRelativePath(a.a.relativePath, b.a.relativePath) || compareNaturalRelativePath(b.a.relativePath, b.b.relativePath),
    ),
  };
}

function createDuplicateDisjointSet(ids: string[]) {
  const parent = new Map<string, string>();
  ids.forEach((id) => parent.set(id, id));

  const find = (id: string): string => {
    const current = parent.get(id) ?? id;
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const aRoot = find(a);
    const bRoot = find(b);
    if (aRoot !== bRoot) parent.set(bRoot, aRoot);
  };

  return { find, union };
}

function hasDuplicateContentFingerprintEvidence(pair: DuplicateVideoPair) {
  return pair.reasons.includes(duplicateFingerprintMatchReason);
}

/**
 * 元数据只能证明“像”，不能证明“同”。
 * 达到 H 级阈值但缺少内容指纹证据的对一律降为疑似，避免不同内容仅凭名称/大小/时长被标成高度重复。
 */
function isHarmonizedDuplicatePair(pair: DuplicateVideoPair, context?: DuplicateDetectionContext) {
  if (pair.severity !== "duplicate") return false;
  const coverage = pair.coverage;
  if (coverage?.fingerprintMatched === true) return true;
  if (hasDuplicateContentFingerprintEvidence(pair)) return true;
  if (coverage?.fingerprintChecked) return false;
  // 未进入指纹阶段（阶段未启用或被预算截断）时，保留原有语义，不做无依据降档。
  return true;
}

function createDuplicateGroupFromPairs(
  videoById: Map<string, VideoItem>,
  pairs: DuplicateVideoPair[],
  idPrefix: string,
  severity: DuplicateVideoSeverity,
): DuplicateVideoGroup | null {
  const videoIds = new Set<string>();
  let score = 0;
  const reasons = new Set<string>();
  pairs.forEach((pair) => {
    videoIds.add(pair.aId);
    videoIds.add(pair.bId);
    score = Math.max(score, pair.score);
    pair.reasons.forEach((reason) => {
      if (!duplicateInternalReasons.has(reason)) reasons.add(reason);
    });
  });
  const videos = Array.from(videoIds)
    .map((id) => videoById.get(id))
    .filter((video): video is VideoItem => Boolean(video))
    .sort((a, b) => compareNaturalRelativePath(a.relativePath, b.relativePath));
  if (videos.length <= 1) return null;
  const sortedPairs = [...pairs].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  // 等级与得分可能不一致（例如元数据 145 分但内容指纹不一致），必须给出可解释的原因。
  if (severity === "suspicious" && score >= duplicateHighConfidenceThreshold) {
    reasons.add(duplicateUnverifiedReason);
  }
  return {
    id: `${idPrefix}:${videos.map((video) => video.id).join("|")}`,
    severity,
    score,
    reasons: Array.from(reasons),
    videos,
    pairs: sortedPairs,
  };
}

/**
 * 分组只依据“已达 H 级且内容指纹一致”的直接对做连通分量，
 * 因此 A-B、B-C 达标不会把并不相似的 A-C 合进同一组。
 */
function buildDuplicateVideoGroups(
  videos: VideoItem[],
  pairScores: Map<string, DuplicateVideoPair>,
  context?: DuplicateDetectionContext,
): DuplicateVideoGroup[] {
  const videoById = new Map(videos.map((video) => [video.id, video]));
  const duplicatePairs: DuplicateVideoPair[] = [];
  const suspiciousPairs: DuplicateVideoPair[] = [];
  pairScores.forEach((pair) => {
    if (isHarmonizedDuplicatePair(pair, context)) duplicatePairs.push(pair);
    else suspiciousPairs.push(pair);
  });

  const disjointSet = createDuplicateDisjointSet(videos.map((video) => video.id));

  duplicatePairs.forEach((pair) => disjointSet.union(pair.aId, pair.bId));

  const duplicatePairsByRoot = new Map<string, DuplicateVideoPair[]>();
  duplicatePairs.forEach((pair) => {
    const root = disjointSet.find(pair.aId);
    const pairs = duplicatePairsByRoot.get(root) ?? [];
    pairs.push(pair);
    duplicatePairsByRoot.set(root, pairs);
  });

  const groups: DuplicateVideoGroup[] = [];
  duplicatePairsByRoot.forEach((pairs) => {
    const group = createDuplicateGroupFromPairs(videoById, pairs, "duplicate", "duplicate");
    if (group) groups.push(group);
  });

  const groupedVideoIds = new Set<string>();
  groups.forEach((group) => group.videos.forEach((video) => groupedVideoIds.add(video.id)));

  suspiciousPairs.forEach((pair) => {
    // 两端都已在某个 H 级组内时不再单独成组，避免同一视频在多个组里重复出现。
    if (groupedVideoIds.has(pair.aId) && groupedVideoIds.has(pair.bId)) return;
    const group = createDuplicateGroupFromPairs(videoById, [pair], "suspicious", "suspicious");
    if (group) groups.push(group);
  });

  return groups.sort(
    (a, b) =>
      (b.severity === "duplicate" ? 1 : 0) - (a.severity === "duplicate" ? 1 : 0) ||
      b.score - a.score ||
      compareNaturalRelativePath(a.videos[0]?.relativePath ?? "", b.videos[0]?.relativePath ?? ""),
  );
}

export function detectDuplicateVideos(videos: VideoItem[], context: DuplicateDetectionContext = {}): DuplicateVideoGroup[] {
  const pairScores = new Map<string, DuplicateVideoPair>();
  createDuplicatePairCandidates(videos).candidates.forEach((candidate) => {
    const pair = scoreDuplicatePair(candidate.a, candidate.b, context);
    mergeDuplicatePairScore(pairScores, candidate.a, candidate.b, pair);
  });
  return buildDuplicateVideoGroups(videos, pairScores, context);
}

export function rebuildDuplicateVideoGroups(
  videos: VideoItem[],
  groups: DuplicateVideoGroup[],
  context: DuplicateDetectionContext = {},
): DuplicateVideoGroup[] {
  const availableIds = new Set(videos.map((video) => video.id));
  const pairScores = new Map<string, DuplicateVideoPair>();
  groups.forEach((group) => {
    group.pairs.forEach((pair) => {
      if (!availableIds.has(pair.aId) || !availableIds.has(pair.bId)) return;
      pairScores.set(pair.key, pair);
    });
  });
  return buildDuplicateVideoGroups(videos, pairScores, context);
}

export function createDuplicateDetectionScopeKey(mode: string, videos: VideoItem[]) {
  return [
    mode,
    ...videos
      .map((video) =>
        [
          video.id,
          video.mediaRootId ?? "",
          video.relativePath,
          Math.floor(video.size || 0),
          Math.round(video.lastModified || 0),
        ].join("|"),
      )
      .sort(),
  ].join("\n");
}

function yieldToBrowser() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

type DuplicateFingerprintCandidate = {
  a: VideoItem;
  b: VideoItem;
  pair: { score: number; reasons: string[] };
};

type DuplicateNameSimilarityCandidate = DuplicateFingerprintCandidate & {
  pairKey: string;
};

/** 名称不同但字节数几乎一致的候选也要进入指纹阶段，用于捞回改名后的真实重复。 */
function shouldFingerprintCandidatePair(pair: { score: number; reasons: string[] }) {
  if (pair.reasons.includes(duplicateDifferentNameReason)) {
    return pair.reasons.includes(duplicateRenamedCandidateReason) || pair.score >= duplicateFingerprintCandidateThreshold;
  }
  return pair.score >= duplicateFingerprintCandidateThreshold;
}

export function selectDuplicateFingerprintCandidates(
  candidatePairs: DuplicateFingerprintCandidate[],
  maxFingerprintVideos: number,
) {
  const candidatesById = new Map<string, VideoItem>();
  candidatePairs
    .slice()
    .sort((a, b) => b.pair.score - a.pair.score || compareNaturalRelativePath(a.a.relativePath, b.a.relativePath))
    .forEach((candidate) => {
      if (candidatesById.size >= maxFingerprintVideos) return;
      candidatesById.set(candidate.a.id, candidate.a);
      if (candidatesById.size >= maxFingerprintVideos) return;
      candidatesById.set(candidate.b.id, candidate.b);
    });
  return Array.from(candidatesById.values());
}

type ContentFingerprintStageOutcome = {
  matchedPairKeys: Set<string>;
  fingerprintedVideoIds: Set<string>;
};

function mergeContentFingerprintMatches(
  fingerprintCandidates: VideoItem[],
  fingerprintByVideoId: Map<string, string>,
  pairScores: Map<string, DuplicateVideoPair>,
  context: DuplicateDetectionContext,
): ContentFingerprintStageOutcome {
  const videosByFingerprint = new Map<string, VideoItem[]>();
  const matchedPairKeys = new Set<string>();
  for (const video of fingerprintCandidates) {
    const fingerprint = fingerprintByVideoId.get(video.id);
    if (!fingerprint) continue;
    const fingerprintVideos = videosByFingerprint.get(fingerprint) ?? [];
    fingerprintVideos.push(video);
    videosByFingerprint.set(fingerprint, fingerprintVideos);
  }
  for (const fingerprintVideos of videosByFingerprint.values()) {
    if (fingerprintVideos.length <= 1) continue;
    for (let aIndex = 0; aIndex < fingerprintVideos.length; aIndex += 1) {
      for (let bIndex = aIndex + 1; bIndex < fingerprintVideos.length; bIndex += 1) {
        const a = fingerprintVideos[aIndex];
        const b = fingerprintVideos[bIndex];
        if (isAnimeDifferentEpisodePair(a, b, context)) continue;
        const metadataPair = scoreDuplicatePair(a, b, context);
        mergeDuplicatePairScore(pairScores, a, b, {
          score: Math.max(metadataPair.score, duplicateHighConfidenceThreshold),
          reasons: [duplicateFingerprintMatchReason, ...metadataPair.reasons],
        });
        const matchedKey = createDuplicatePairKey(a.id, b.id);
        const matchedPair = pairScores.get(matchedKey);
        if (matchedPair) matchedPair.coverage = { fingerprintChecked: true, fingerprintMatched: true };
        matchedPairKeys.add(matchedKey);
      }
    }
  }
  return { matchedPairKeys, fingerprintedVideoIds: new Set(fingerprintByVideoId.keys()) };
}

export function selectDuplicateNameSimilarityCandidates(
  candidates: DuplicateNameSimilarityCandidate[],
  pairScores: Map<string, DuplicateVideoPair>,
  maxAiNamePairs: number,
) {
  return candidates
    .filter((candidate) => pairScores.get(candidate.pairKey)?.severity !== "duplicate")
    .sort((a, b) => b.pair.score - a.pair.score || compareNaturalRelativePath(a.a.relativePath, b.a.relativePath))
    .slice(0, maxAiNamePairs);
}

export function applyDuplicateNameSimilarityScores(
  candidates: DuplicateNameSimilarityCandidate[],
  pairs: DuplicateNameSimilarityPair[],
  similarityScores: Map<string, number>,
  pairScores: Map<string, DuplicateVideoPair>,
) {
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const similarity = similarityScores.get(pairs[index].id);
    if (!Number.isFinite(similarity)) continue;
    const similarityScore = Math.max(0, Math.min(100, Math.round(similarity ?? 0)));
    const score = candidate.pair.reasons.includes("短编号名称一致")
      ? Math.min(candidate.pair.score + similarityScore, duplicateHighConfidenceThreshold - 1)
      : candidate.pair.score + similarityScore;
    if (score < duplicateSuspiciousThreshold) continue;
    mergeDuplicatePairScore(pairScores, candidate.a, candidate.b, {
      score,
      reasons: [...candidate.pair.reasons, `AI 名称相似度 ${similarityScore}%`],
    });
    markDuplicatePairFingerprintChecked(pairScores, candidate.a.id, candidate.b.id);
  }
}

export function calculateDuplicateDetectionPercent(
  progress: Required<Omit<DuplicateDetectionProgress, "percent">>,
  explicitPercent?: number,
) {
  const phasePercent =
    explicitPercent ??
    (progress.phase === "fingerprint"
      ? 50 + (progress.totalFingerprints ? Math.round((progress.processedFingerprints / progress.totalFingerprints) * 30) : 30)
      : progress.phase === "aiName"
        ? 80 + (progress.totalNamePairs ? Math.round((progress.processedNamePairs / progress.totalNamePairs) * 20) : 20)
        : progress.totalPairs
          ? Math.round((progress.processedPairs / progress.totalPairs) * 50)
          : 50);
  return Math.min(100, Math.max(0, phasePercent));
}

type DuplicateMetadataScanOptions = {
  context: DuplicateDetectionContext;
  signal?: AbortSignal;
  yieldEveryPairs: number;
  onProgress: (processedPairs: number) => void;
};

async function scanDuplicateMetadataCandidates(
  candidates: DuplicatePairCandidate[],
  options: DuplicateMetadataScanOptions,
) {
  const pairScores = new Map<string, DuplicateVideoPair>();
  const nameSimilarityCandidates: DuplicateNameSimilarityCandidate[] = [];
  const fingerprintCandidatePairs: DuplicateFingerprintCandidate[] = [];
  let processedPairs = 0;
  let animeEpisodeSkippedPairs = 0;

  for (const candidate of candidates) {
    if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
    const isSuppressedAnimePair = isAnimeDifferentEpisodePair(candidate.a, candidate.b, options.context);
    const pair = scoreDuplicatePair(candidate.a, candidate.b, options.context);
    processedPairs += 1;
    if (isSuppressedAnimePair) animeEpisodeSkippedPairs += 1;
    mergeDuplicatePairScore(pairScores, candidate.a, candidate.b, pair);
    if (!isSuppressedAnimePair && shouldFingerprintCandidatePair(pair)) {
      fingerprintCandidatePairs.push({ a: candidate.a, b: candidate.b, pair });
    }
    if (!isSuppressedAnimePair && pair.score >= duplicateAiNameCandidateThreshold) {
      nameSimilarityCandidates.push({ a: candidate.a, b: candidate.b, pair, pairKey: candidate.key });
    }
    if (processedPairs % options.yieldEveryPairs === 0) {
      options.onProgress(processedPairs);
      await yieldToBrowser();
    }
  }

  return { pairScores, nameSimilarityCandidates, fingerprintCandidatePairs, processedPairs, animeEpisodeSkippedPairs };
}

type ContentFingerprintStageOptions = {
  context: DuplicateDetectionContext;
  signal?: AbortSignal;
  getContentFingerprint?: DuplicateDetectionOptions["getContentFingerprint"];
  maxFingerprintVideos: number;
  yieldEveryPairs: number;
  onStart: (totalFingerprints: number) => void;
  onProgress: (processedFingerprints: number) => void;
  onCoverage: (checkedPairsByKey: Map<string, boolean>, budgetSkippedPairs: number, fingerprintedVideos: number) => void;
};

async function processContentFingerprintStage(
  candidatePairs: DuplicateFingerprintCandidate[],
  pairScores: Map<string, DuplicateVideoPair>,
  options: ContentFingerprintStageOptions,
) {
  if (!options.getContentFingerprint) return;
  const fingerprintCandidates = selectDuplicateFingerprintCandidates(candidatePairs, options.maxFingerprintVideos);
  if (fingerprintCandidates.length <= 1) return;

  const fingerprintByVideoId = new Map<string, string>();
  options.onStart(fingerprintCandidates.length);
  let processedFingerprints = 0;
  for (const video of fingerprintCandidates) {
    if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
    const fingerprint = await options.getContentFingerprint(video, options.signal);
    if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
    processedFingerprints += 1;
    if (fingerprint) fingerprintByVideoId.set(video.id, fingerprint);
    options.onProgress(processedFingerprints);
    if (processedFingerprints % Math.max(1, Math.floor(options.yieldEveryPairs / 20)) === 0) {
      await yieldToBrowser();
    }
  }

  const outcome = mergeContentFingerprintMatches(fingerprintCandidates, fingerprintByVideoId, pairScores, options.context);

  // 只有两端都真正取到指纹的候选对才算“已用内容验证”，其余记为用户可见的未覆盖范围。
  const checkedPairsByKey = new Map<string, boolean>();
  let budgetSkippedPairs = 0;
  for (const candidate of candidatePairs) {
    const key = createDuplicatePairKey(candidate.a.id, candidate.b.id);
    const hasBothFingerprints =
      outcome.fingerprintedVideoIds.has(candidate.a.id) && outcome.fingerprintedVideoIds.has(candidate.b.id);
    if (!hasBothFingerprints) {
      budgetSkippedPairs += 1;
      continue;
    }
    checkedPairsByKey.set(key, outcome.matchedPairKeys.has(key));
  }
  options.onCoverage(checkedPairsByKey, budgetSkippedPairs, outcome.fingerprintedVideoIds.size);
}

type NameSimilarityStageOptions = {
  signal?: AbortSignal;
  getNameSimilarityScores?: DuplicateDetectionOptions["getNameSimilarityScores"];
  onNameSimilarityError?: DuplicateDetectionOptions["onNameSimilarityError"];
  maxAiNamePairs?: number;
  batchSize?: number;
  onStart: (totalNamePairs: number) => void;
  onProgress: (processedNamePairs: number) => void;
};

function getMaxAiNamePairs(options: DuplicateDetectionOptions) {
  return Math.max(0, options.maxAiNamePairs ?? defaultMaxAiNamePairs);
}

async function processNameSimilarityStage(
  candidates: DuplicateNameSimilarityCandidate[],
  pairScores: Map<string, DuplicateVideoPair>,
  options: NameSimilarityStageOptions,
) {
  if (!options.getNameSimilarityScores || !candidates.length) return;
  const maxAiNamePairs = Math.max(0, options.maxAiNamePairs ?? defaultMaxAiNamePairs);
  const batchSize = Math.max(1, Math.min(defaultAiNameBatchSize, options.batchSize ?? defaultAiNameBatchSize));
  const selectedCandidates = selectDuplicateNameSimilarityCandidates(candidates, pairScores, maxAiNamePairs);
  if (!selectedCandidates.length) return;

  options.onStart(selectedCandidates.length);
  let processedNamePairs = 0;
  for (let offset = 0; offset < selectedCandidates.length; offset += batchSize) {
    if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
    const batchCandidates = selectedCandidates.slice(offset, offset + batchSize);
    const pairs = batchCandidates.map((candidate, index) =>
      createDuplicateNameSimilarityPair(`pair-${offset + index + 1}`, candidate.a, candidate.b, candidate.pair.score),
    );
    let similarityScores: Map<string, number>;
    try {
      similarityScores = await options.getNameSimilarityScores(pairs, options.signal);
    } catch (error) {
      if (options.signal?.aborted || (error && typeof error === "object" && "name" in error && error.name === "AbortError")) throw error;
      options.onNameSimilarityError?.(error);
      break;
    }
    if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
    processedNamePairs += batchCandidates.length;
    options.onProgress(processedNamePairs);
    applyDuplicateNameSimilarityScores(batchCandidates, pairs, similarityScores, pairScores);
  }
}

/** 标记候选对已通过内容指纹阶段验证，但两端指纹不一致。 */
function markDuplicatePairFingerprintChecked(
  pairScores: Map<string, DuplicateVideoPair>,
  aId: string,
  bId: string,
) {
  const pair = pairScores.get(createDuplicatePairKey(aId, bId));
  if (!pair || pair.coverage?.fingerprintMatched) return;
  pair.coverage = { fingerprintChecked: true, fingerprintMatched: false };
}

/**
 * 把指纹阶段的覆盖结果写回候选对。
 * 未进入指纹阶段时保持 coverage 为空，避免对“本次根本没做内容验证”的旧语义做无依据降档。
 */
function attachDuplicatePairCoverage(
  pairScores: Map<string, DuplicateVideoPair>,
  fingerprintCheckedPairs: Map<string, boolean>,
  fingerprintStageRan: boolean,
) {
  if (!fingerprintStageRan) return;
  pairScores.forEach((pair, key) => {
    if (pair.coverage?.fingerprintMatched) return;
    pair.coverage = { fingerprintChecked: true, fingerprintMatched: fingerprintCheckedPairs.get(key) === true };
  });
}

function countDowngradedDuplicatePairs(
  pairScores: Map<string, DuplicateVideoPair>,
  context: DuplicateDetectionContext,
) {
  let count = 0;
  pairScores.forEach((pair) => {
    if (pair.score >= duplicateHighConfidenceThreshold && !isHarmonizedDuplicatePair(pair, context)) count += 1;
  });
  return count;
}

/**
 * 把覆盖率信息转成用户可读的说明。检测存在采样上限时必须显式说明，不能静默漏报。
 */
export function formatDuplicateDetectionCoverageNote(coverage: DuplicateDetectionCoverage) {
  const notes: string[] = [];
  if (coverage.skippedPairs > 0) {
    notes.push(`${coverage.skippedPairs} 组因超出邻居比较上限未参与评分`);
  }
  if (coverage.fingerprintBudgetSkippedPairs > 0) {
    notes.push(`${coverage.fingerprintBudgetSkippedPairs} 组候选仅依据元数据、未做内容指纹验证`);
  }
  if (coverage.animeEpisodeSkippedPairs > 0) {
    notes.push(`${coverage.animeEpisodeSkippedPairs} 组因已确认属不同集被忽略`);
  }
  if (!notes.length) return "";
  return `覆盖说明：${notes.join("；")}。`;
}

export async function detectDuplicateVideosWithProgress(
  videos: VideoItem[],
  options: DuplicateDetectionOptions = {},
): Promise<DuplicateVideoGroup[]> {
  const candidateSet = createDuplicatePairCandidates(videos);
  const candidates = candidateSet.candidates;
  const totalPairs = candidates.length;
  const yieldEveryPairs = Math.max(1, options.yieldEveryPairs ?? 5000);
  let processedPairs = 0;
  let processedFingerprints = 0;
  let totalFingerprints = 0;
  let processedNamePairs = 0;
  let totalNamePairs = 0;
  let phase: NonNullable<DuplicateDetectionProgress["phase"]> = "metadata";
  let skippedPairs = candidateSet.skippedPairs;
  let animeEpisodeSkippedPairs = 0;
  let fingerprintBudgetSkippedPairs = 0;
  let fingerprintedVideos = 0;
  let fingerprintMatchedPairs = 0;
  let fingerprintStageRan = false;
  let downgradedPairs = 0;
  let aiCandidatePairs = 0;
  const fingerprintCheckedPairs = new Map<string, boolean>();

  const buildDuplicateDetectionCoverage = (): DuplicateDetectionCoverage => ({
    processedPairs,
    totalPairs,
    skippedPairs,
    downgradedPairs,
    fingerprintBudgetSkippedPairs,
    fingerprintedVideos,
    fingerprintMatchedPairs,
    animeEpisodeSkippedPairs,
    truncated: skippedPairs > 0 || fingerprintBudgetSkippedPairs > 0 || aiCandidatePairs > getMaxAiNamePairs(options),
  });

  const reportProgress = (explicitPercent?: number) => {
    const progress = {
      processedPairs,
      totalPairs,
      processedFingerprints,
      totalFingerprints,
      processedNamePairs,
      totalNamePairs,
      phase,
      coverage: buildDuplicateDetectionCoverage(),
    };
    options.onProgress?.({
      ...progress,
      percent: calculateDuplicateDetectionPercent(progress, explicitPercent),
    });
  };

  reportProgress();
  const metadataScan = await scanDuplicateMetadataCandidates(candidates, {
    context: options,
    signal: options.signal,
    yieldEveryPairs,
    onProgress: (nextProcessedPairs) => {
      processedPairs = nextProcessedPairs;
      reportProgress();
    },
  });
  const { pairScores, nameSimilarityCandidates, fingerprintCandidatePairs } = metadataScan;
  processedPairs = metadataScan.processedPairs;
  animeEpisodeSkippedPairs = metadataScan.animeEpisodeSkippedPairs;
  aiCandidatePairs = nameSimilarityCandidates.length;
  reportProgress(50);

  await processContentFingerprintStage(fingerprintCandidatePairs, pairScores, {
    context: options,
    signal: options.signal,
    getContentFingerprint: options.getContentFingerprint,
    maxFingerprintVideos: Math.max(0, options.maxFingerprintVideos ?? defaultMaxFingerprintVideos),
    yieldEveryPairs,
    onStart: (nextTotalFingerprints) => {
      phase = "fingerprint";
      totalFingerprints = nextTotalFingerprints;
      processedFingerprints = 0;
      fingerprintStageRan = true;
      reportProgress();
    },
    onProgress: (nextProcessedFingerprints) => {
      processedFingerprints = nextProcessedFingerprints;
      reportProgress();
    },
    onCoverage: (checkedPairsByKey, budgetSkippedPairs, stageFingerprintedVideos) => {
      fingerprintCheckedPairs.clear();
      checkedPairsByKey.forEach((matched, key) => {
        fingerprintCheckedPairs.set(key, matched);
        if (matched) fingerprintMatchedPairs += 1;
      });
      fingerprintBudgetSkippedPairs = budgetSkippedPairs;
      fingerprintedVideos = stageFingerprintedVideos;
      reportProgress();
    },
  });

  await processNameSimilarityStage(nameSimilarityCandidates, pairScores, {
    signal: options.signal,
    getNameSimilarityScores: options.getNameSimilarityScores,
    onNameSimilarityError: options.onNameSimilarityError,
    maxAiNamePairs: options.maxAiNamePairs,
    batchSize: options.aiNameBatchSize,
    onStart: (nextTotalNamePairs) => {
      phase = "aiName";
      totalNamePairs = nextTotalNamePairs;
      processedNamePairs = 0;
      reportProgress();
    },
    onProgress: (nextProcessedNamePairs) => {
      processedNamePairs = nextProcessedNamePairs;
      reportProgress();
    },
  });

  if (options.signal?.aborted) throw new DOMException("Duplicate detection aborted.", "AbortError");
  attachDuplicatePairCoverage(pairScores, fingerprintCheckedPairs, fingerprintStageRan);
  downgradedPairs = countDowngradedDuplicatePairs(pairScores, options);
  reportProgress(100);
  return buildDuplicateVideoGroups(videos, pairScores, options);
}
