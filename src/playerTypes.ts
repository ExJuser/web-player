import type { ActorProfileMetadata } from "../shared/actorProfileMetadata.mjs";

export type FileSystemDirectoryHandle = {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle>;
  removeEntry?(name: string, options?: { recursive?: boolean }): Promise<void>;
  queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  isSameEntry?(other: FileSystemDirectoryHandle): Promise<boolean>;
  kind: "directory";
  name: string;
};

export type FileSystemFileHandle = {
  getFile(): Promise<File>;
  createWritable?(): Promise<LocalWritableFileStream>;
  kind: "file";
  name: string;
};

export type DataTransferItemWithHandle = DataTransferItem & {
  getAsFileSystemHandle?: () => Promise<FileSystemDirectoryHandle | FileSystemFileHandle | null>;
};

type LocalWritableFileStream = {
  write(data: string): Promise<void>;
  close(): Promise<void>;
};

export type VideoItem = {
  id: string;
  name: string;
  relativePath: string;
  file?: File;
  url: string;
  size: number;
  lastModified: number;
  source?: "local";
  duration?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  thumbnailStatus?: "idle" | "loading" | "ready" | "failed";
  posterFile?: File;
  posterUrl?: string;
  fanartFile?: File;
  fanartUrl?: string;
  thumbFile?: File;
  thumbUrl?: string;
  /**
   * 剧照：影片同目录 `extrafanart/` 里的图片，存**媒体库根相对路径**（不是 URL）。
   * 服务端来源按 `encodeMediaUrl(mediaRootId, path)` 拼 URL，浏览器来源按
   * `parentDirectory` 里的文件句柄懒读——两种来源共用一份字段，避免各挂一套。
   */
  fanarts?: string[];
  parentDirectory?: FileSystemDirectoryHandle;
  mediaRootId?: string;
  playbackSource?: "browser" | "server";
  playability?: VideoPlayability;
  actorHints?: VideoActorHints;
  nfoMetadata?: VideoNfoMetadata;
};

export type ActorSource = "manual" | "nfo" | "tag";
export type VideoActorNfoStatus = "parsed" | "noActors" | "invalid" | "tooLarge";
export type VideoActorHints = {
  fileName: string;
  names: string[];
  status: VideoActorNfoStatus;
};

export type VideoNfoStatus = "parsed" | "invalid" | "tooLarge";
export type VideoNfoTagSource = "tag" | "genre";
export type VideoNfoReleaseDateSource = "releasedate" | "release" | "premiered" | "year";
export type VideoNfoDatePrecision = "day" | "month" | "year";
export type VideoNfoReleaseDate = {
  value: string;
  sortKey: number;
  precision: VideoNfoDatePrecision;
  source: VideoNfoReleaseDateSource;
};
export type VideoNfoMetadata = {
  fileName: string;
  status: VideoNfoStatus;
  tags: string[];
  genres: string[];
  releaseDate?: VideoNfoReleaseDate;
  /** Amane 刮削写入的站点评分原值（javdb 0–5 制，如 4.42）。换算口径见 `src/videoScore.ts`。 */
  rating?: number;
  /** 同一评分的 0–50 写法（如 44）；`<rating>` 缺失时作为兜底。 */
  criticRating?: number;
  /** 评分人数：NFO 的 `<votes>` 正整数。 */
  votes?: number;
  /**
   * 厂牌：NFO 的 `<studio>` 原值，缺失时回落 `<maker>`。
   * 别名归一见 `normalizeStudioKey`（`src/videoStudioDirector.ts`）。
   */
  studio?: string;
  /** 子品牌/发行商：NFO 的 `<label>` 原值。 */
  label?: string;
  /** 企划系列：NFO 的 `<set><name>` 或 `<series>` 原值。 */
  series?: string;
  /** 剧情简介：NFO 的 `<plot>`（缺失时回落 `<outline>`）。 */
  plot?: string;
  /** 导演：NFO 的 `<director>` 原值，可能多位（实测最多 3 位）。 */
  directors?: string[];
};

export type ActorAlias = {
  key: string;
  label: string;
};

export type ActorProfile = {
  id: string;
  name: string;
  aliases: ActorAlias[];
  updatedAt: number;
} & ActorProfileMetadata;

export type ActorProfileStore = Record<string, ActorProfile>;
export type ActorTagDefinition = {
  key: string;
  label: string;
  updatedAt: number;
};
export type ActorTagDefinitionStore = Record<string, ActorTagDefinition>;
export type VideoActorOverride = {
  actorIds: string[];
  updatedAt: number;
};
export type VideoActorOverrideStore = Record<string, VideoActorOverride>;

export type VideoMetadata = Pick<VideoItem, "duration" | "width" | "height">;

type VideoPlayabilityStatus = "direct" | "remuxRecommended" | "unsupported" | "unknown" | "needsLocalPath";

export type VideoPlayability = {
  status: VideoPlayabilityStatus;
  reason: string;
  container?: string;
  /** 浏览器 <video> 根本不解封装这个容器（.flv/.avi/.wmv 等），与编码是否可播无关。 */
  containerUndemuxable?: boolean;
  /** 视频帧 PTS 存在倒流（如含 B 帧却缺失 ctts 的 MP4），直放会导致浏览器稳定丢弃过期帧。 */
  nonMonotonicPts?: boolean;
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

export type SubtitleItem = {
  id: string;
  name: string;
  relativePath: string;
  file?: File;
  url: string;
  isManual?: boolean;
  source?: "external" | "manual";
  rawText?: string;
  /** `.ass`/`.ssa` 只作为来源标记：播放前统一转成 WebVTT，排版特效不保留。 */
  format?: "srt" | "vtt" | "ass" | "ssa";
  videoId?: string;
  mediaRootId?: string;
};

export type PlaybackProgress = {
  currentTime: number;
  duration: number;
  updatedAt: number;
  completed: boolean;
  history?: PlaybackHistory;
};

export type PlaybackHistory = {
  duration: number;
  buckets: number[];
  updatedAt: number;
};

export type ProgressStore = Record<string, PlaybackProgress>;
export type VideoHighlightSegment = {
  id: string;
  startTime: number;
  endTime: number;
  tag?: string;
  source?: "manual" | "auto";
  confidence?: number;
  detectedStartTime?: number;
  analyzerVersion?: number;
  adjustedAt?: number;
  updatedAt: number;
};
export type VideoHighlightStore = Record<string, VideoHighlightSegment[]>;
export type VideoTagStore = Record<string, string[]>;
/** 影片评分表：影片 id → 0–10 的站点评分（来自 NFO 刮削数据，不是用户手打，口径见 `src/videoScore.ts`）。 */
export type VideoScoreStore = Record<string, number>;
export type VideoCommentStore = Record<string, string>;
/** 厂牌表：影片 id → `<studio>` 显示名（口径见 `src/videoStudioDirector.ts`）。 */
export type VideoStudioStore = Record<string, string>;
/** 子品牌表：影片 id → `<label>` 显示名（口径见 `src/videoStudioDirector.ts`）。 */
export type VideoLabelStore = Record<string, string>;
/** 导演表：影片 id → `<director>` 显示名数组（同一部片里的别名已去重）。 */
export type VideoDirectorStore = Record<string, string[]>;
export type VideoStats = {
  totalPlayedSeconds: number;
  playCount: number;
  durationSeconds: number;
  emissionCount: number;
  lastEmissionAt?: number;
  updatedAt: number;
};
export type VideoStatsStore = Record<string, VideoStats>;
export type WatchActivityItem = {
  date: string;
  videoId: string;
  watchedSeconds: number;
  playCount: number;
  completedCount: number;
  emissionCount: number;
  updatedAt: number;
};
export type WatchActivityStore = Record<string, WatchActivityItem>;
type TagMergeDecision = {
  from: string;
  to: string;
  decision: "merge" | "keep";
  updatedAt: number;
};
export type TagMergeDecisionStore = Record<string, TagMergeDecision>;

export type PlayerPersistentSettings = {
  volume: number;
  /** 静音状态要跟音量一起持久化：否则刷新页面后按音量恢复播放会突然出声。 */
  muted: boolean;
  skipFolderAccessPrompt: boolean;
  theme?: "dark" | "light";
};

export type PlayerLibraryMetadata = {
  id: string;
  name: string;
  videoCount: number;
  scannedFiles: number;
  updatedAt: number;
};

export type PlayerMediaRootStatus = {
  id: string;
  label: string;
  source?: "browser" | "local";
  status: "ready" | "needsAccess" | "error";
  videoCount: number;
  scannedFiles: number;
  updatedAt: number;
  error?: string;
  /** 本轮扫描遇到的问题数（读不到的目录/文件）；有值时说明清单可能不完整。 */
  scanIssueCount?: number;
};

export type PlayerGlobalMetadata = {
  id: "global";
  name: string;
  videoCount: number;
  scannedFiles: number;
  updatedAt: number;
  mediaRoots: PlayerMediaRootStatus[];
};

export type PlayerDataStore = {
  version?: number;
  progress: ProgressStore;
  favorites: string[];
  videoComments: VideoCommentStore;
  videoTags: VideoTagStore;
  actorProfiles: ActorProfileStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  videoActorOverrides: VideoActorOverrideStore;
  videoStats: VideoStatsStore;
  watchActivity: WatchActivityStore;
  videoHighlights: VideoHighlightStore;
  tagMergeDecisions: TagMergeDecisionStore;
  preferences: PlayerPreferences;
  settings: PlayerPersistentSettings;
  metadata?: PlayerLibraryMetadata | PlayerGlobalMetadata;
};

export type PlayerStartupData = Pick<
  PlayerDataStore,
  | "version"
  | "progress"
  | "favorites"
  | "videoComments"
  | "videoTags"
  | "actorProfiles"
  | "actorTagDefinitions"
  | "videoActorOverrides"
  | "videoStats"
  | "watchActivity"
  | "tagMergeDecisions"
  | "preferences"
  | "settings"
  | "metadata"
>;

export type PlayerDeferredData = Pick<
  PlayerDataStore,
  "videoHighlights"
>;

export type PlaylistFilter = "all" | "favorites";
export type PlaylistSortMode =
  | "name"
  | "actor"
  | "rating"
  | "modified"
  | "releaseDate"
  | "size"
  | "playedDuration"
  | "playIntensity"
  | "playCount"
  | "emissionCount";
export type PlaybackMode = "sequential" | "single-loop" | "list-loop" | "shuffle" | "favorites-only";
export type ActiveView = "home" | "library" | "explore" | "player" | "photos" | "photoViewer";
export type AutoNextPrompt = {
  nextVideoId: string;
  nextVideoName: string;
  remainingSeconds: number;
};
export type ShortcutAction =
  | "togglePlay"
  | "seekBackward"
  | "seekForward"
  | "holdSpeed"
  | "volumeUp"
  | "volumeDown"
  | "toggleMute"
  | "toggleFullscreen"
  | "toggleFavorite"
  | "playPrevious"
  | "playNext"
  | "togglePrivacy"
  | "toggleCinema"
  | "toggleShortcuts";
export type ShortcutMap = Record<ShortcutAction, string>;

export type SubtitleStylePreferences = {
  fontSize: number;
  fontFamily: "sans-serif" | "serif" | "monospace";
  fontWeight: 400 | 600 | 700;
};

export type RecentVideoTag = {
  key: string;
  label: string;
  usedAt: number;
};

/**
 * 被用户"删除"的影片标签（软删除）。
 * 删除只写这份隐藏清单：影片的 videoTags、播放时长等数据一律不动，
 * 只在所有展示/统计/搜索口径里不再出现；用户可在标签管理里原样恢复。
 * 身份用归一化 key，label 只用于显示。
 */
export type HiddenVideoTag = {
  key: string;
  label: string;
  hiddenAt: number;
};

export type PlayerPreferences = {
  playlistSortMode: PlaylistSortMode;
  isPlaylistSortReversed: boolean;
  playlistPageSize: number;
  playbackMode: PlaybackMode;
  seekStep: number;
  holdPlaybackRate: number;
  shortcuts: ShortcutMap;
  isCinemaMode: boolean;
  startFromHighEnergy: boolean;
  autoLoadSubtitles: boolean;
  subtitleStyle: SubtitleStylePreferences;
  recentVideoTags: RecentVideoTag[];
  /** 已隐藏（软删除）的影片标签：见 HiddenVideoTag。 */
  hiddenVideoTags: HiddenVideoTag[];
};

export type HomeVideoCard = {
  video: VideoItem;
  progress?: PlaybackProgress;
  progressPercent: number;
  seriesTitle?: string;
  mediaRootLabel?: string;
  tags?: string[];
  actorTags?: string[];
  systemTags?: string[];
  rating?: number;
  ratingComment?: string;
};

export type MediaCollection = {
  videos: VideoItem[];
  subtitles: SubtitleItem[];
  scannedFiles: number;
  filteredSmallVideos: number;
};

export type MediaScanBatch = {
  videos: VideoItem[];
  subtitles: SubtitleItem[];
  scannedFiles: number;
  filteredSmallVideos: number;
};

export type PhotoAlbumImage = {
  id: string;
  name: string;
  relativePath: string;
  url: string;
  file?: File;
  size: number;
  lastModified: number;
  mediaRootId: string;
  index: number;
  parentDirectory?: FileSystemDirectoryHandle;
  /** 页来自压缩包时：包本身（浏览器句柄库用），以及页在包里的条目名（服务端用同一个字段回读）。 */
  archiveFile?: File;
  archiveEntryName?: string;
};

export type PhotoAlbum = {
  id: string;
  title: string;
  relativePath: string;
  mediaRootId: string;
  mediaRootLabel: string;
  coverImageUrl: string;
  imageCount: number;
  totalSize: number;
  updatedAt: number;
  folderModifiedAt?: number;
  /** folder = 目录形态一章；archive = 一个 ZIP/CBZ 就是一话。旧缓存没有这个字段，按 folder 处理。 */
  kind?: "folder" | "archive";
  /** 系列聚合键（`<rootId>|series:<系列名>`）；null/undefined 表示这本没有系列，自己占一张卡。 */
  seriesId?: string | null;
  seriesTitle?: string | null;
  chapterTitle?: string | null;
  /** 压缩包形态时是包文件的相对路径；目录形态为 null。 */
  archivePath?: string | null;
  images: PhotoAlbumImage[];
};

export type PhotoAlbumLibraryRoot = {
  id: string;
  label: string;
  basename: string;
  directory?: FileSystemDirectoryHandle;
  createdAt: number;
};

export type PhotoAlbumProgress = {
  imageIndex: number;
  updatedAt: number;
  completed: boolean;
};

export type PhotoAlbumSortMode = "updated" | "folderModified" | "name" | "count";
export type PhotoAlbumSortDirection = "asc" | "desc";
export type PhotoAlbumReadingMode = "single" | "continuous";
export type PhotoReaderBackground = "black" | "dark" | "light" | "white" | "sepia";
export type PhotoContinuousPageGap = "none" | "narrow" | "normal" | "wide";
export type PhotoSingleFitMode = "fit" | "width" | "original" | "custom";
export type PhotoSinglePageLayout = "single" | "double";
export type PhotoSpreadDirection = "ltr" | "rtl";
export type PhotoSpreadCoverMode = "alone" | "paired";
export type PhotoAutoPlayInterval = "0" | "3" | "5" | "10";

export type PhotoAlbumPreferences = {
  sortMode: PhotoAlbumSortMode;
  sortDirection: PhotoAlbumSortDirection;
  readingMode: PhotoAlbumReadingMode;
  singleReaderBackground: PhotoReaderBackground;
  continuousReaderBackground: PhotoReaderBackground;
  continuousPageGap: PhotoContinuousPageGap;
  singleFitMode: PhotoSingleFitMode;
  singlePageLayout: PhotoSinglePageLayout;
  doublePageDirection: PhotoSpreadDirection;
  doublePageCoverMode: PhotoSpreadCoverMode;
  singleZoom: number;
  continuousZoom: number;
  favoritesOnly: boolean;
  /** 书架一屏铺几列（4–10 列；窄屏按可用宽度自动压小，不会硬塞）。 */
  shelfColumns: number;
  recentTags: RecentVideoTag[];
  tagMergeDecisions: TagMergeDecisionStore;
};

export type PhotoAlbumStore = {
  version?: number;
  favorites: string[];
  progress: Record<string, PhotoAlbumProgress>;
  coverImageByAlbumId: Record<string, string>;
  albumTags: Record<string, string[]>;
  preferences: PhotoAlbumPreferences;
};

export type CachedPhotoAlbumScan = {
  version: number;
  rootId: string;
  rootName: string;
  albums: PhotoAlbum[];
  scannedFiles: number;
  updatedAt: number;
};

export type CachedMediaRootScan = {
  version: number;
  videos: VideoItem[];
  subtitles: SubtitleItem[];
  scannedFiles: number;
  filteredSmallVideos: number;
  metadata: PlayerGlobalMetadata;
  updatedAt: number;
};

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }
}
