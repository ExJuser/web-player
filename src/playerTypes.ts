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
  parentDirectory?: FileSystemDirectoryHandle;
  mediaRootId?: string;
  playbackSource?: "browser" | "server";
  playability?: VideoPlayability;
  actorHints?: VideoActorHints;
  nfoMetadata?: VideoNfoMetadata;
};

export type VideoVersionRole = "original" | "edit" | "restored";
export type VideoVersionRelationConfidence = "explicit" | "inferred" | "manual";
export type VideoVersionRelationSource = "generated" | "filename" | "manual";

export type VideoVersionRelationMember = {
  videoId: string;
  role: VideoVersionRole;
  sequence: number;
  source: VideoVersionRelationSource;
};

export type VideoVersionRelationGroup = {
  id: string;
  sourceVideoId: string | null;
  members: VideoVersionRelationMember[];
  confidence: VideoVersionRelationConfidence;
  createdAt: number;
  updatedAt: number;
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
};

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
  compatibleUrl?: string;
  container?: string;
  /** 浏览器 <video> 根本不解封装这个容器（.flv/.avi/.wmv 等），与编码是否可播无关。 */
  containerUndemuxable?: boolean;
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
  source?: "external" | "manual" | "embedded";
  rawText?: string;
  format?: "srt" | "vtt";
  videoId?: string;
  mediaRootId?: string;
  embeddedTrack?: EmbeddedSubtitleTrack;
};

export type EmbeddedSubtitleTrack = {
  streamIndex: number;
  codec: string;
  language?: string;
  title?: string;
  extractable: boolean;
  reason?: string;
};

export type PersistedEmbeddedSubtitle = {
  id: string;
  name: string;
  relativePath: string;
  format: "srt" | "vtt";
  videoId: string;
  embeddedTrack: EmbeddedSubtitleTrack;
};

export type DanmakuProvider = "bilibili" | "bahamut" | "combined" | "manual";

export type DanmakuCommentMode = "scroll" | "top" | "bottom";

export type DanmakuComment = {
  id: string;
  time: number;
  text: string;
  simplifiedText?: string;
  mode: DanmakuCommentMode;
  color?: string;
  hash: string;
  sourceLanguage?: "zh-Hans" | "zh-Hant" | "ja" | "en" | "mixed" | "unknown";
};

export type DanmakuSource = {
  id: string;
  provider: DanmakuProvider;
  title: string;
  sourceUrl: string;
  language: "zh-Hans" | "zh-Hant" | "ja" | "en" | "mixed" | "unknown";
  commentCount: number;
  translatedCount: number;
  updatedAt: number;
  sourceBreakdown?: DanmakuSourceBreakdown[];
  requiresCredential?: boolean;
  error?: string;
};

export type DanmakuSourceBreakdown = {
  provider: DanmakuProvider;
  label: string;
  sourceUrl?: string;
  commentCount: number;
  translatedCount?: number;
  children?: DanmakuSourceBreakdown[];
};

export type DanmakuPreferences = {
  enabled: boolean;
  opacity: number;
  speed: number;
  density: number;
  displayArea: number;
  fontSize: number;
  showSimplified: boolean;
};

type DanmakuSelection = {
  sourceId: string;
  sourceName: string;
  provider: DanmakuProvider;
  updatedAt: number;
};

export type DanmakuSelectionStore = Record<string, DanmakuSelection>;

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
export type VideoEditSegment = {
  id: string;
  startTime: number;
  endTime: number;
  updatedAt: number;
};
export type VideoEditSegmentStore = Record<string, VideoEditSegment[]>;
export type VideoTagStore = Record<string, string[]>;
export type VideoRatingStore = Record<string, number>;
export type VideoCommentStore = Record<string, string>;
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
  /**
   * 库外文件汇总（媒体库目录里「库看不见」的文件）。
   * 只用于首页那一行入口与扫描结果说明；真正的清单在服务端的 media_scan_entries 里。
   * 可选：旧扫描缓存没有这个字段，不能当成"0 个库外文件"。
   */
  outOfLibrary?: {
    count: number;
    bytes: number;
  };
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
  /** 全库库外文件汇总；旧缓存没有这个字段。 */
  outOfLibrary?: {
    count: number;
    bytes: number;
    issueCount?: number;
  };
};

export type PersistedDuplicateVideoPair = {
  key: string;
  aId: string;
  bId: string;
  score: number;
  severity: "duplicate" | "suspicious";
  reasons: string[];
  /** 该候选对是否进入过内容指纹阶段；缺省表示旧数据或本次未运行指纹阶段。 */
  fingerprintChecked?: boolean;
  /** 仅当 fingerprintChecked 为 true 时有意义：抽样指纹是否完全一致。 */
  fingerprintMatched?: boolean;
};

export type PersistedDuplicateDetectionResult = {
  mode: HomeMediaMode;
  scopeKey?: string;
  pairs: PersistedDuplicateVideoPair[];
  updatedAt: number;
  message?: string;
};

export type PlayerDataStore = {
  version?: number;
  progress: ProgressStore;
  favorites: string[];
  videoRatings: VideoRatingStore;
  videoComments: VideoCommentStore;
  videoTags: VideoTagStore;
  actorProfiles: ActorProfileStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  videoActorOverrides: VideoActorOverrideStore;
  videoStats: VideoStatsStore;
  watchActivity: WatchActivityStore;
  videoHighlights: VideoHighlightStore;
  videoEditSegments: VideoEditSegmentStore;
  tagMergeDecisions: TagMergeDecisionStore;
  embeddedSubtitles: PersistedEmbeddedSubtitle[];
  danmakuSelections: DanmakuSelectionStore;
  danmakuPreferences: DanmakuPreferences;
  preferences: PlayerPreferences;
  settings: PlayerPersistentSettings;
  duplicateDetection?: PersistedDuplicateDetectionResult | null;
  duplicateDetections?: Partial<Record<HomeMediaMode, PersistedDuplicateDetectionResult>>;
  metadata?: PlayerLibraryMetadata | PlayerGlobalMetadata;
};

export type PlayerStartupData = Pick<
  PlayerDataStore,
  | "version"
  | "progress"
  | "favorites"
  | "videoRatings"
  | "videoComments"
  | "videoTags"
  | "actorProfiles"
  | "actorTagDefinitions"
  | "videoActorOverrides"
  | "videoStats"
  | "watchActivity"
  | "tagMergeDecisions"
  | "danmakuPreferences"
  | "preferences"
  | "settings"
  | "metadata"
>;

export type PlayerDeferredData = Pick<
  PlayerDataStore,
  | "videoHighlights"
  | "videoEditSegments"
  | "embeddedSubtitles"
  | "danmakuSelections"
  | "duplicateDetection"
  | "duplicateDetections"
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
export type HomeMediaMode = "anime" | "special";
export type ActiveView = "home" | "explore" | "feed" | "idle" | "cleanup" | "player" | "photos" | "photoViewer";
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
  homeMediaMode: HomeMediaMode;
  isSeriesMode: boolean;
  selectedSeriesKey: string;
  isCinemaMode: boolean;
  startFromHighEnergy: boolean;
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

export type PhotoAlbumPreferences = {
  sortMode: PhotoAlbumSortMode;
  sortDirection: PhotoAlbumSortDirection;
  readingMode: PhotoAlbumReadingMode;
  singleReaderBackground: PhotoReaderBackground;
  continuousReaderBackground: PhotoReaderBackground;
  continuousPageGap: PhotoContinuousPageGap;
  singleFitMode: PhotoSingleFitMode;
  singleZoom: number;
  continuousZoom: number;
  favoritesOnly: boolean;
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
