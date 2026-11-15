import {
  formatFileSize,
  formatModifiedTime,
  formatResolution,
  formatTime,
} from "./playerFormatUtils";
import { playlistPageSizeOptions } from "./playerConstants";
import { compareNaturalRelativePath } from "./playerMediaUtils";
import { inferSeriesTitle, type SeriesVideo } from "./playerSeriesUtils";
import type { VideoNfoReleaseDate } from "./playerTypes";
import { createWatchActivityKey, type WatchActivityDayInsight } from "./watchActivityInsights";

export type RatingFilterOperator = "gt" | "lt" | "eq";
export type RatingPlaylistMode = "numeric" | "unrated";

type MediaRootForUi = {
  id?: string;
  label?: string;
  source?: "browser" | "local";
  localPath?: string;
};

type SeriesVideoForUi = SeriesVideo & {
  id: string;
};

type MediaRootStatusForUi = {
  status: "ready" | "needsAccess" | "error";
  videoCount: number;
  error?: string;
};

type VideoForCompatibilityUi = {
  url?: string;
  name?: string;
  size?: number;
  duration?: number;
  width?: number;
  height?: number;
  lastModified?: number;
  nfoMetadata?: { releaseDate?: VideoNfoReleaseDate };
  playbackSource?: "browser" | "server";
  playability?: {
    status: "direct" | "remuxRecommended" | "unsupported" | "unknown" | "needsLocalPath";
    reason?: string;
    compatibleUrl?: string;
    videoCodec?: string;
    audioCodec?: string;
    pixelFormat?: string;
    videoProfile?: string;
    videoLevel?: number;
    frameRate?: number;
    bitRate?: number;
    performanceWarning?: string;
    canRemux?: boolean;
    canTranscode?: boolean;
  };
};

type RatedVideoForUi = {
  id: string;
};

type IdentifiedVideoForUi = {
  id: string;
  duration?: number;
  lastModified?: number;
  size?: number;
};

type ProgressForUi = {
  completed?: boolean;
  currentTime?: number;
  duration?: number;
  updatedAt?: number;
};

type HomeCardVideoForUi = IdentifiedVideoForUi & {
  name: string;
  relativePath: string;
  lastModified: number;
};

type HomeCardForUi<Video extends HomeCardVideoForUi, Progress extends ProgressForUi = ProgressForUi> = {
  video: Video;
  progress?: Progress;
};

type WatchActivityVideoForUi = IdentifiedVideoForUi & {
  relativePath: string;
};

type WatchActivityCardForUi<Video extends WatchActivityVideoForUi> = {
  video: Video;
};

type WatchActivityStoreForUi = Record<string, { watchedSeconds?: number } | undefined>;

type SubtitleForUi = {
  id: string;
  name?: string;
  isManual?: boolean;
  relativePath?: string;
  source?: "external" | "manual" | "embedded";
  format?: "srt" | "vtt" | "ass" | "ssa";
  videoId?: string;
  embeddedTrack?: {
    streamIndex: number;
    codec: string;
    language?: string;
    title?: string;
    extractable: boolean;
    reason?: string;
  };
};

type PersistedEmbeddedSubtitleForUi = {
  id: string;
  name: string;
  relativePath: string;
  format: "srt" | "vtt";
  videoId: string;
  embeddedTrack: NonNullable<SubtitleForUi["embeddedTrack"]>;
};

const playabilityStatusLabels: Record<NonNullable<VideoForCompatibilityUi["playability"]>["status"], string> = {
  direct: "可直接播放",
  remuxRecommended: "建议转封装",
  unsupported: "需转码",
  unknown: "兼容性未知",
  needsLocalPath: "需本机路径",
};

export function getMediaRootEditAction(_root: MediaRootForUi) {
  return { visible: true, disabled: false, label: "编辑信息" };
}

function formatRootStatus(status: MediaRootStatusForUi | undefined, readyUnit: string) {
  if (!status) return "等待扫描";
  if (status.status === "ready") return `${status.videoCount} ${readyUnit}`;
  if (status.status === "needsAccess") return "需配置本机路径";
  return status.error ? `扫描失败：${status.error}` : "扫描失败";
}

export function formatMediaRootStatus(status?: MediaRootStatusForUi) {
  return formatRootStatus(status, "个视频");
}

export function formatPhotoRootStatus(status?: MediaRootStatusForUi) {
  return formatRootStatus(status, "个图集");
}

export function getPlayableVideoUrl(video: VideoForCompatibilityUi, source: "original" | "compatible" = "compatible") {
  if (source === "original") return video.url || "";
  return video.playability?.compatibleUrl || video.url || "";
}

export function formatPlayabilityStatus(playability?: VideoForCompatibilityUi["playability"]) {
  if (!playability) return "未探测";
  if (playability.compatibleUrl) return "兼容 MP4";
  return playabilityStatusLabels[playability.status];
}

export function formatCodecSummary(playability?: VideoForCompatibilityUi["playability"]) {
  if (!playability) return "未探测";
  const videoParts = [
    playability.videoCodec,
    playability.videoProfile,
    playability.videoLevel ? `L${(playability.videoLevel / 10).toFixed(1)}` : undefined,
  ].filter(Boolean);
  const performanceParts = [
    playability.frameRate ? `${playability.frameRate.toFixed(playability.frameRate % 1 ? 2 : 0)}fps` : undefined,
    playability.bitRate ? formatBitRate(playability.bitRate) : undefined,
  ].filter(Boolean);
  return [
    videoParts.join(" "),
    ...performanceParts,
    playability.audioCodec,
    playability.pixelFormat,
  ].filter(Boolean).join(" / ") || "未探测";
}

function formatBitRate(bitRate: number) {
  if (!Number.isFinite(bitRate) || bitRate <= 0) return undefined;
  if (bitRate >= 1000 * 1000) return `${(bitRate / 1000 / 1000).toFixed(bitRate >= 10 * 1000 * 1000 ? 0 : 1)}Mbps`;
  return `${Math.round(bitRate / 1000)}Kbps`;
}

export function formatNfoReleaseDate(date?: VideoNfoReleaseDate) {
  if (!date) return "";
  const parts = date.value.split("-").map(Number);
  if (!parts[0]) return "";
  if (date.precision === "day" && parts.length === 3) return `${parts[0]}年${parts[1]}月${parts[2]}日`;
  if (date.precision === "month" && parts.length >= 2) return `${parts[0]}年${parts[1]}月`;
  return `${parts[0]}年`;
}

export function createVideoMetadataRows(video: VideoForCompatibilityUi) {
  const rows: Array<readonly [string, string]> = [
    ["文件名", video.name ?? ""],
    ["大小", formatFileSize(video.size ?? Number.NaN)],
    ["时长", video.duration ? formatTime(video.duration) : "读取中"],
    ["分辨率", formatResolution(video.width, video.height)],
    ["播放兼容", formatPlayabilityStatus(video.playability)],
    ["编码", formatCodecSummary(video.playability)],
    ["修改", formatModifiedTime(video.lastModified ?? 0)],
  ];
  const releaseDate = formatNfoReleaseDate(video.nfoMetadata?.releaseDate);
  if (releaseDate) rows.splice(3, 0, ["发行日期", releaseDate]);
  return rows;
}

export function createVideoMetadataTitle(video: VideoForCompatibilityUi) {
  return createVideoMetadataRows(video)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
}

export function getCompatibleMediaAction(video: VideoForCompatibilityUi | null | undefined, options: { canUseServerTools: boolean }) {
  const playability = video?.playability;
  const isDirectRepairCandidate = playability?.status === "direct" && Boolean(playability.canRemux);
  const isTranscodeCandidate = playability?.status === "unsupported" && Boolean(playability.canTranscode);
  const canCreate = Boolean(
    options.canUseServerTools &&
    (playability?.status === "remuxRecommended" || isDirectRepairCandidate || isTranscodeCandidate) &&
    !playability?.compatibleUrl,
  );
  const shouldExplainPlayability = Boolean(
    playability &&
      !playability.compatibleUrl &&
      (playability.status !== "direct" || playability.performanceWarning || isDirectRepairCandidate),
  );

  return {
    visible: shouldExplainPlayability || canCreate,
    disabled: !canCreate,
    canCreate,
    mode: isTranscodeCandidate ? "transcode" as const : "remux" as const,
    label: canCreate ? (isTranscodeCandidate ? "转码为兼容 MP4" : isDirectRepairCandidate ? "生成修复 MP4" : "生成兼容 MP4") : "",
  };
}

export function createMediaRootIdSet(roots: Array<{ id?: string }>) {
  return new Set(roots.map((root) => root.id));
}

export function filterVideosByMediaRootIds<Video extends IdentifiedVideoForUi & { mediaRootId?: string }>(
  videos: Video[],
  mediaRootIds: ReadonlySet<string | undefined>,
) {
  return videos.filter((video) => Boolean(video.mediaRootId && mediaRootIds.has(video.mediaRootId)));
}

export function filterMediaRootStatusesByMediaRootIds<Status extends MediaRootStatusForUi & { id: string }>(
  statuses: Status[],
  mediaRootIds: ReadonlySet<string | undefined>,
) {
  return statuses.filter((status) => mediaRootIds.has(status.id));
}

export function createLibraryStats<Video extends IdentifiedVideoForUi, Progress extends ProgressForUi>(input: {
  videos: Video[];
  progressStore: Record<string, Progress | undefined>;
  favoriteVideoIds: ReadonlySet<string>;
  now?: number;
}) {
  let unfinished = 0;
  let completed = 0;
  let favorites = 0;
  let totalBytes = 0;
  let totalDurationSeconds = 0;
  let knownDurationVideos = 0;
  let recentlyAdded = 0;
  let latestAddedAt = 0;
  const recentThreshold = (input.now ?? Date.now()) - 7 * 24 * 60 * 60 * 1000;
  input.videos.forEach((video) => {
    const progress = input.progressStore[video.id];
    if (progress?.completed) completed += 1;
    else if ((progress?.currentTime ?? 0) >= 1) unfinished += 1;
    if (input.favoriteVideoIds.has(video.id)) favorites += 1;
    totalBytes += Number.isFinite(video.size) ? Math.max(video.size ?? 0, 0) : 0;
    const duration = progress?.duration || video.duration || 0;
    if (Number.isFinite(duration) && duration > 0) {
      totalDurationSeconds += duration;
      knownDurationVideos += 1;
    }
    const lastModified = Number.isFinite(video.lastModified) ? Math.max(video.lastModified ?? 0, 0) : 0;
    if (lastModified > 0 && lastModified >= recentThreshold) recentlyAdded += 1;
    latestAddedAt = Math.max(latestAddedAt, lastModified);
  });
  return {
    total: input.videos.length,
    unstarted: Math.max(input.videos.length - unfinished - completed, 0),
    unfinished,
    completed,
    favorites,
    totalBytes,
    totalDurationSeconds,
    knownDurationVideos,
    recentlyAdded,
    latestAddedAt: latestAddedAt || null,
  };
}

export function createResumableHomeCards<Video extends HomeCardVideoForUi, Progress extends ProgressForUi, Card extends HomeCardForUi<Video, Progress>>(input: {
  videos: Video[];
  createCard: (video: Video) => Card;
  isResumableProgress: (progress?: Progress) => boolean;
}) {
  return input.videos
    .map(input.createCard)
    .filter((card) => input.isResumableProgress(card.progress))
    .sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0));
}

export function createRecentHomeCards<Video extends HomeCardVideoForUi, Progress extends ProgressForUi, Card extends HomeCardForUi<Video, Progress>>(
  videos: Video[],
  createCard: (video: Video) => Card,
  limit = 10,
) {
  return videos
    .map(createCard)
    .filter((card) => Boolean(card.progress))
    .sort((a, b) => {
      const aCompleted = a.progress?.completed ? 1 : 0;
      const bCompleted = b.progress?.completed ? 1 : 0;
      return aCompleted - bCompleted || (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0);
    })
    .slice(0, limit);
}

export function createFavoriteHomeCards<Video extends HomeCardVideoForUi, Progress extends ProgressForUi, Card extends HomeCardForUi<Video, Progress>>(input: {
  videos: Video[];
  favoriteVideoIds: ReadonlySet<string>;
  createCard: (video: Video) => Card;
  limit?: number;
}) {
  const limit = input.limit ?? 10;
  const statusRank = (card: Card) => (card.progress?.completed ? 2 : card.progress ? 0 : 1);
  return input.videos
    .filter((video) => input.favoriteVideoIds.has(video.id))
    .map(input.createCard)
    .sort(
      (a, b) =>
        statusRank(a) - statusRank(b) ||
        (b.progress?.updatedAt ?? b.video.lastModified) - (a.progress?.updatedAt ?? a.video.lastModified) ||
        compareNaturalRelativePath(a.video.relativePath, b.video.relativePath),
    )
    .slice(0, limit);
}

export function createPrimaryHomeCard<Card>(primaryResumeCard: Card | null | undefined, firstPlaylistCard: Card | null | undefined) {
  return primaryResumeCard ?? firstPlaylistCard ?? null;
}

export { createVideoStatsKey } from "./videoStatsKey";

export function getRatingFilterLabel(operator: RatingFilterOperator, threshold: number) {
  const symbol = operator === "gt" ? ">" : operator === "lt" ? "<" : "=";
  return `评分 ${symbol} ${threshold}`;
}

export function getActiveRatingPlaylistLabel(mode: RatingPlaylistMode | null, filterLabel: string) {
  return mode === "unrated" ? "未评分" : filterLabel;
}

export function getFavoritePlaylistVideos<Video extends IdentifiedVideoForUi>(videos: Video[], favoriteVideoIds: ReadonlySet<string>) {
  return videos.filter((video) => favoriteVideoIds.has(video.id));
}

export function resolveVisiblePlaylistVideos<Video>(input: {
  ratingPlaylistMode: RatingPlaylistMode | null;
  ratingPlaylistVideos: Video[];
  playlistFilter: "all" | "favorites";
  favoritePlaylistVideos: Video[];
  playlistVideos: Video[];
}) {
  if (input.ratingPlaylistMode) return input.ratingPlaylistVideos;
  if (input.playlistFilter === "favorites") return input.favoritePlaylistVideos;
  return input.playlistVideos;
}

export function createVideoIndexById<Video extends IdentifiedVideoForUi>(videos: Video[]) {
  const indexes = new Map<string, number>();
  videos.forEach((video, index) => indexes.set(video.id, index));
  return indexes;
}

export function resolvePlaylistIndexVideos<Video>(input: {
  isRatingPlaylistActive: boolean;
  ratingPlaylistVideos: Video[];
  playlistVideos: Video[];
}) {
  if (input.isRatingPlaylistActive) return input.ratingPlaylistVideos;
  return input.playlistVideos;
}

export function isVideoVisible<Video extends IdentifiedVideoForUi>(videoId: string | null | undefined, visibleVideos: Video[]) {
  return Boolean(videoId && visibleVideos.some((video) => video.id === videoId));
}

export function createRatingStats<Video extends RatedVideoForUi>(
  videos: Video[],
  ratings: Record<string, number | undefined>,
) {
  let rated = 0;
  let high = 0;
  let low = 0;
  videos.forEach((video) => {
    const rating = ratings[video.id];
    if (typeof rating !== "number") return;
    rated += 1;
    if (rating > 8) high += 1;
    if (rating < 6) low += 1;
  });
  return {
    rated,
    unrated: Math.max(videos.length - rated, 0),
    high,
    low,
  };
}

export function doesVideoMatchRatingFilter(
  rating: number | undefined,
  operator: RatingFilterOperator,
  threshold: number,
) {
  if (typeof rating !== "number") return false;
  if (operator === "gt") return rating > threshold;
  if (operator === "lt") return rating < threshold;
  return rating === threshold;
}

export function filterRatingPlaylistVideos<Video extends RatedVideoForUi>(
  videos: Video[],
  ratings: Record<string, number | undefined>,
  mode: RatingPlaylistMode | null,
  operator: RatingFilterOperator,
  threshold: number,
) {
  if (!mode) return [];
  if (mode === "unrated") {
    return videos.filter((video) => typeof ratings[video.id] !== "number");
  }
  return videos.filter((video) => doesVideoMatchRatingFilter(ratings[video.id], operator, threshold));
}

export function countRatingFilterMatches<Video extends RatedVideoForUi>(
  videos: Video[],
  ratings: Record<string, number | undefined>,
  operator: RatingFilterOperator,
  threshold: number,
) {
  let matches = 0;
  videos.forEach((video) => {
    if (doesVideoMatchRatingFilter(ratings[video.id], operator, threshold)) matches += 1;
  });
  return matches;
}

export function createPlaylistPageLabels(input: {
  totalCount: number;
  startIndex: number;
  pageCount: number;
}) {
  const startLabel = input.totalCount ? input.startIndex + 1 : 0;
  const endLabel = Math.min(input.startIndex + input.pageCount, input.totalCount);
  return { startLabel, endLabel };
}

export function formatPlaylistVisibleCountLabel(input: {
  totalCount: number;
  pageSize: number;
  startLabel: number;
  endLabel: number;
}) {
  return input.totalCount > input.pageSize
    ? `${input.startLabel}-${input.endLabel} / ${input.totalCount}`
    : `${input.totalCount}`;
}

export function createPlaylistPageSizeSelectOptions(values = playlistPageSizeOptions) {
  return values.map((size) => ({ value: size, label: `${size}/页` }));
}

export function createPlaylistPanelLabels(input: {
  isRatingPlaylistActive: boolean;
  playlistVisibleCountLabel: string;
  activeRatingPlaylistLabel: string;
  playlistVideoCount: number;
  playlistFilter: "all" | "favorites";
  totalVideoCount: number;
}) {
  const ariaLabel = input.isRatingPlaylistActive ? "评分视频列表" : "播放列表";

  const title = input.isRatingPlaylistActive
    ? `评分列表 · ${input.playlistVisibleCountLabel} 个视频 · ${input.activeRatingPlaylistLabel}`
    : input.playlistVideoCount
      ? input.playlistFilter === "favorites"
        ? `${input.playlistVisibleCountLabel} / ${input.playlistVideoCount} 个收藏`
        : `${input.playlistVisibleCountLabel} 个视频`
      : input.totalVideoCount
        ? "当前媒体库没有视频"
        : "等待新增媒体库";

  return { ariaLabel, title };
}

export function createWatchActivityCarouselCardsByDate<Video extends WatchActivityVideoForUi, Card extends WatchActivityCardForUi<Video>>(input: {
  days: WatchActivityDayInsight[];
  videoById: ReadonlyMap<string, Video>;
  createCard: (video: Video) => Card;
  maxCardsPerDay?: number;
}) {
  const maxCardsPerDay = input.maxCardsPerDay ?? 5;
  const cardsByDate = new Map<string, Card[]>();
  input.days.forEach((day) => {
    const cards = day.videoIds
      .slice(0, maxCardsPerDay)
      .map((videoId) => input.videoById.get(videoId))
      .filter((video): video is Video => Boolean(video))
      .map(input.createCard);
    if (cards.length) cardsByDate.set(day.date, cards);
  });
  return cardsByDate;
}

export function resolveSelectedWatchActivityDay(days: WatchActivityDayInsight[], selectedDate: string | null | undefined) {
  return (
    days.find((day) => day.date === selectedDate) ??
    [...days]
      .reverse()
      .find((day) => day.watchedSeconds > 0 || day.playCount > 0 || day.completedCount > 0 || day.emissionCount > 0) ??
    days[days.length - 1] ??
    null
  );
}

export function createSelectedWatchActivityCards<Video extends WatchActivityVideoForUi, Card extends WatchActivityCardForUi<Video>>(input: {
  day: WatchActivityDayInsight | null;
  videos: Video[];
  activityStore: WatchActivityStoreForUi;
  createCard: (video: Video) => Card;
  maxCards?: number;
}) {
  if (!input.day) return [];
  const day = input.day;
  const maxCards = input.maxCards ?? 6;
  const selectedIds = new Set(day.videoIds);
  return input.videos
    .filter((video) => selectedIds.has(video.id))
    .map(input.createCard)
    .sort((a, b) => {
      const aActivity = input.activityStore[createWatchActivityKey(day.date, a.video.id)];
      const bActivity = input.activityStore[createWatchActivityKey(day.date, b.video.id)];
      return (bActivity?.watchedSeconds ?? 0) - (aActivity?.watchedSeconds ?? 0) || compareNaturalRelativePath(a.video.relativePath, b.video.relativePath);
    })
    .slice(0, maxCards);
}

export function createSeriesTitleByVideoId<Video extends SeriesVideoForUi>(videos: Video[]) {
  const titles = new Map<string, string>();
  videos.forEach((video) => titles.set(video.id, inferSeriesTitle(video)));
  return titles;
}

/**
 * 系列标题索引只在"影响推断结果的字段"变化时才换新身份。
 *
 * 播放时每 5 秒落一次进度、会把 `playlistVideos` 换成新数组（统计类排序依赖它），
 * 若这里跟着换身份，`seriesTitleByVideoId` 的下游（搜索记录集、首页卡片）会一起重算：
 * 表现就是播放中右侧搜索结果每隔几秒重建一次。值其实完全没变，所以比完内容就沿用旧 Map。
 */
export function createStableSeriesTitleByVideoId<Video extends SeriesVideoForUi>(
  videos: Video[],
  previous: ReadonlyMap<string, string> | null,
) {
  const titles = createSeriesTitleByVideoId(videos);
  if (previous && hasSameSeriesTitleEntries(previous, titles)) return previous as Map<string, string>;
  return titles;
}

function hasSameSeriesTitleEntries(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>) {
  if (left.size !== right.size) return false;
  for (const [videoId, title] of right) {
    if (left.get(videoId) !== title) return false;
  }
  return true;
}

export function createSubtitleControlOptions(subtitles: SubtitleForUi[]) {
  return [
    { value: "off", label: "字幕关闭" },
    ...subtitles.map((subtitle) => ({
      value: subtitle.id,
      label: subtitle.isManual ? `手动: ${subtitle.name ?? ""}` : subtitle.name ?? "",
    })),
    { value: "manual", label: "选择字幕..." },
  ];
}

export function resolveSubtitleSelection(
  currentSelection: string,
  subtitles: SubtitleForUi[],
  options?: { autoSelectFromOff?: boolean },
) {
  if (subtitles.some((subtitle) => subtitle.id === currentSelection)) return currentSelection;
  if (currentSelection === "off" && !options?.autoSelectFromOff) return "off";
  return subtitles.find((subtitle) => !subtitle.isManual)?.id ?? "off";
}

export function resolveRestoredEmbeddedSubtitleSelection(
  currentSelection: string,
  restoredSubtitles: SubtitleForUi[],
  videoId: string,
  autoSelectVideoId: string | null,
) {
  if (currentSelection !== "off" || autoSelectVideoId !== videoId) return currentSelection;
  return restoredSubtitles.find((subtitle) => subtitle.source === "embedded" && subtitle.videoId === videoId)?.id ?? currentSelection;
}

export function createPersistedEmbeddedSubtitles(subtitles: SubtitleForUi[]): PersistedEmbeddedSubtitleForUi[] {
  return subtitles
    .flatMap((subtitle) => {
      if (
        subtitle.source === "embedded" &&
        subtitle.videoId &&
        subtitle.relativePath &&
        subtitle.embeddedTrack
      ) {
        return [
          {
            id: subtitle.id,
            name: subtitle.name ?? "内封字幕",
            relativePath: subtitle.relativePath,
            format: subtitle.format === "srt" ? "srt" : "vtt",
            videoId: subtitle.videoId,
            embeddedTrack: subtitle.embeddedTrack,
          },
        ];
      }
      return [];
    });
}
