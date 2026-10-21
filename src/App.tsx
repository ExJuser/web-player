import {
  FolderOpen,
  X,
} from "lucide-react";
import {
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { fetchLocalJson as fetchJson } from "./localApiClient";
import { CommandPalette } from "./CommandPalette";
import { useIdleChannelController } from "./useIdleChannelController";
import { buildIdleFilmMeta } from "./idleFilmMeta";
import { originalEntryTime } from "./recommendationFeedWindow";
import { lockLocalPlayback } from "./casting/castLocalPlayback";
import type { BackgroundTasksCardProps } from "./BackgroundTasksCard";
import { createAppCommands, type CommandRegistryContext } from "./commandRegistry";
import type { CommandIntentContext } from "./commandTypes";
import { createAiAnchorMarkers, createAiSummaryAnchors, createSubtitleTokenIndex } from "./timelineAiAnchors";
import { resolveTopBarFallbackText } from "./topBarFallbackText";
import { useCommandPaletteController } from "./useCommandPaletteController";
import { MultiViewPlayer } from "./MultiViewPlayer";
import { CastControl } from "./casting/CastControl";
import { isRemotePlaying, useCastController } from "./casting/useCastController";
import { useCastSessionsMonitor } from "./casting/useCastSessionsMonitor";
import { detachedCastCommandLabel } from "./casting/castSessionSummary";
import type { CastSession } from "./casting/castTypes";
import { getCastDisabledReason, resolveRelativeSeekSnapshot } from "./casting/castUiState";
import {
  activeViewForRoute,
  parseAppRoute,
  serializeAppRoute,
  type AppRoute,
  type ExploreRoute,
  type ExploreSection,
  type PhotoViewerReturnTarget,
} from "./appRoute";
import { ROCKET_LAUNCH_EFFECT_DURATION_MS } from "./rocketLaunchParticles";
import { useAiSubtitleController } from "./useAiSubtitleController";
import { useAutoNextController } from "./useAutoNextController";
import { useCacheStatusDialog } from "./useCacheStatusDialog";
import { useCompatibleMediaController } from "./useCompatibleMediaController";
import { useDraggableDialog } from "./useDraggableDialog";
import { useDuplicateDetectionController } from "./useDuplicateDetectionController";
import { useEmbeddedSubtitleController } from "./useEmbeddedSubtitleController";
import { useHighEnergySegmentController } from "./useHighEnergySegmentController";
import { useHighlightMontageController } from "./useHighlightMontageController";
import { useLadaRestorationController } from "./useLadaRestorationController";
import { useManualSubtitleController } from "./useManualSubtitleController";
import { useMediaLibraryInputController } from "./useMediaLibraryInputController";
import { useMediaProcessingTaskSync } from "./useMediaProcessingTaskSync";
import { useMediaRootEditDialog } from "./useMediaRootEditDialog";
import { useMediaRootPrompts } from "./useMediaRootPrompts";
import { useMediaProbeController } from "./useMediaProbeController";
import { useMediaDownloadMonitor } from "./useMediaDownloadMonitor";
import { useApplyPlayerDataStore, usePlayerDataRuntime } from "./usePlayerDataRuntime";
import { usePlaybackActivityController } from "./usePlaybackActivityController";
import { usePlaybackSegmentController } from "./usePlaybackSegmentController";
import { usePlayerControlsVisibility } from "./usePlayerControlsVisibility";
import { usePlayerFeedbackController } from "./usePlayerFeedbackController";
import { usePlayerPreferencesController } from "./usePlayerPreferencesController";
import { usePlaylistScrollController } from "./usePlaylistScrollController";
import { usePhotoAlbumActionsController } from "./usePhotoAlbumActionsController";
import { usePhotoAlbumRuntime } from "./usePhotoAlbumRuntime";
import { usePhotoAlbumTagEditor } from "./usePhotoAlbumTagEditor";
import { useAppRoute } from "./useAppRoute";
import { usePlayerVolumeController } from "./usePlayerVolumeController";
import { setNormalizedMediaVolume } from "./audioNormalization";
import { usePhotoObjectUrls } from "./usePhotoObjectUrls";
import { useObjectUrlStore } from "./useObjectUrlStore";
import { MetadataScrapeDialog } from "./MetadataScrapeDialog";
import { useMetadataScrapeController } from "./useMetadataScrapeController";
import { LibraryBrowserSection } from "./LibraryBrowserSection";
import { LibraryDetailDrawer } from "./LibraryDetailDrawer";
import { useLibraryBrowseController } from "./useLibraryBrowseController";
import { unreadableRootLabels } from "./mediaLibraryMerge";
import { useActorProfileSync } from "./useActorProfileSync";
import { useMediaScanTaskController } from "./useMediaScanTaskController";
import { resolvePlayerShortcutBlockReason } from "./playerShortcutGuard";
import { shouldRunShortcutAction } from "./shortcutActionPolicy";
import { resolveAppShellClassName } from "./appShellClassName";
import { shouldKeepPictureInPictureInBackground, shouldPauseWhenLeavingPlayer } from "./backgroundPlaybackPlan";
import { fetchThumbnailBlob } from "./videoThumbnail";
import { startHighlightAnalysis, startMediaProcessingTask } from "./mediaProcessingTaskApi";
import { fetchTranslatedSubtitle } from "./subtitleClient";
import { mergeLegacyPlayerDataStore } from "./legacyStoreMigration";
import { removeVideoFromPlayerStores } from "./videoStoreRemoval";
import { deleteMediaVideo, renameMediaVideo } from "./mediaVideoClient";
import { removePhotoObjectUrlCacheEntries, type PhotoObjectUrlCacheMetadata } from "./photoObjectUrlCache";
import { clearPhotoPreviewCache, getPhotoPreviewCacheStatus } from "./photoPreviewCache";
import { clearAllPhotoDecodeFailures, clearPhotoDecodeFailure } from "./photoFileStatus";
import { cacheStorageKindLabels, type CacheStatusItem } from "./cacheStatusUtils";
import { useProgressFavoritesController } from "./useProgressFavoritesController";
import { useRatingDialog } from "./useRatingDialog";
import { useShortcutSettings } from "./useShortcutSettings";
import { useThumbnailScheduler } from "./useThumbnailScheduler";
import { invalidateThumbnailUrls, reportThumbnailImageError, retryFailedThumbnails } from "./thumbnailScheduler";
import { updateVideoInList } from "./videoListUpdates";
import {
  isSameAdaptivePlayerColumns,
  parseCssNumber,
  playlistResizeDefaultWidth,
  playlistResizeMinWidth,
  resolveAdaptivePlayerColumns,
  resolvePlaylistMaxWidth,
} from "./playerLayout";
import { useTimelinePreviewController } from "./useTimelinePreviewController";
import { usePlayerToolActions } from "./usePlayerToolActions";
import { usePictureInPictureState } from "./usePictureInPictureState";
import { useVideoSelectionController } from "./useVideoSelectionController";
import { useVideoSearchHistory } from "./useVideoSearchHistory";
import { useVideoEditSegmentController } from "./useVideoEditSegmentController";
import { useVideoTagController } from "./useVideoTagController";
import { useTagDialogDraft } from "./useTagDialogDraft";
import {
  loadLocalConfig,
  normalizeClientLocalConfig,
  removeLocalMediaRoot,
  shouldAutoScanGlobalMediaLibrary,
  supportsServerFileAccess,
  upsertLocalMediaRoot,
} from "./localConfigClient";
import { summarizeVideoEditSegments } from "./videoEditUtils";
import { createLibraryPlaybackSegments, type PlaybackSegmentFilter } from "./playbackSegmentUtils";
import type { HighlightMontageConfirmState, HighlightMontageResultState } from "./HighlightMontageDialogs";
import type { LadaHighlightMontageMode, LadaRestorationConfirmState, LadaRestorationResultState } from "./LadaRestorationDialogs";
import { readStoredLadaOptions, resolveLadaOptions, type LadaRestoreOptions } from "./ladaPreferences";
import { loadLadaCapabilities } from "./ladaClient";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import { hasUnfinishedMediaProcessingTasks, isActiveMediaProcessingTask, isQueuedMediaProcessingTask, mergeMediaProcessingTaskState } from "./mediaProcessingTaskClient";
import { isMediaProcessingTaskRowState } from "./mediaProcessingTaskSyncPlan";
import {
  controlRecommendationAnalysis as controlRecommendationAnalysisApi,
  loadRecommendationFeedStatus,
  restoreRecommendationBlock,
  retryRecommendationFailures,
  type RecommendationAnalysisAction,
  type RecommendationAnalysisState,
  type RecommendationOpenVideo,
} from "./recommendationFeedClient";
import {
  buildSpecialModeInsights,
  type SpecialInsightTab,
  type SpecialModeVideoInsight,
} from "./specialInsights";
import {
  buildExploreWeekMomentum,
  buildWatchActivityInsights,
  formatWatchActivityDate,
  groupWatchActivityDaysByMonth,
  watchActivityMetricOptions,
  watchActivityRangeOptions,
  type WatchActivityMetric,
  type WatchActivityRange,
} from "./watchActivityInsights";
import type {
  ActorProfileStore,
  ActorTagDefinitionStore,
  EmbeddedSubtitleTrack,
  FileSystemDirectoryHandle,
  HiddenVideoTag,
  HomeVideoCard,
  MediaCollection,
  PlaybackMode,
  PlayerDataStore,
  PlayerGlobalMetadata,
  PlayerMediaRootStatus,
  CachedPhotoAlbumScan,
  PhotoAlbum,
  PhotoAlbumImage,
  PhotoAlbumLibraryRoot,
  PhotoAlbumProgress,
  PhotoAlbumReadingMode,
  PhotoContinuousPageGap,
  PhotoReaderBackground,
  PhotoSingleFitMode,
  PhotoAlbumSortDirection,
  PhotoAlbumSortMode,
  PlaylistFilter,
  PlaylistSortMode,
  ProgressStore,
  ShortcutMap,
  SubtitleItem,
  SubtitleStylePreferences,
  TagMergeDecisionStore,
  VideoHighlightStore,
  VideoEditSegmentStore,
  VideoItem,
  VideoActorOverrideStore,
  VideoMetadata,
  VideoCommentStore,
  VideoRatingStore,
  VideoTagStore,
  VideoVersionRelationGroup,
  VideoVersionRole,
} from "./playerTypes";
import {
  addActorProfile,
  buildActorInsights,
  createActorAliasIndex,
  createVideoActorMetadataResolver,
  isActorBrowsable,
  reconcileActorProfiles,
  resolveVideoActors,
  type VideoActorMetadata,
} from "./actorUtils";
import { buildBatchActorAssignment } from "./actorBatchAssign";
import { findActorSearchMatch } from "./actorDiscovery";
import { ExploreUsageSection } from "./ExploreUsageSection";
import {
  clearExploreUsage,
  exploreUsageEventName,
  getExploreUsageCacheInfo,
  readExploreUsageStore,
  recordExploreUsage,
  summarizeExploreUsage,
} from "./exploreUsage";
import { normalizeActorKey } from "./actorNfoCore.mjs";
import {
  createPhotoAlbumStats,
  defaultPhotoAlbumPreferences,
  formatPhotoAlbumProgress,
  getPagedPhotoAlbums,
  getPhotoAlbumPageBounds,
  getVisiblePhotoAlbums,
  getVisiblePhotoThumbnails,
  loadCachedPhotoAlbumImages,
  loadCachedPhotoAlbumScan,
  loadPhotoAlbumStore,
  photoAlbumSortDirectionOptions,
  photoAlbumSortOptions,
  replaceCachedPhotoAlbumScanAlbum,
  saveCachedPhotoAlbumScan,
} from "./photoAlbumStorage";
import { removePhotoAlbumState, removePhotoFromAlbumState } from "./photoAlbumDeletionState";
import {
  PROGRESS_FILE_NAME,
  createPlaybackRateOptions,
  createRateSelectOptions,
  createSeekStepSelectOptions,
  holdRates,
  playbackModeOptions,
  playlistSortOptions,
  volumeStep,
  rightKeyHoldDelay,
  defaultPlayerSettings,
  defaultPlayerPreferences,
  shortcutGroups
} from "./playerConstants";
import {
  usePlaybackDuration,
  usePlaybackPlaying,
  usePlaybackRuntime,
} from "./playbackRuntime";
import { fallbackMediaRootLabelForVideo, localRootPathForMediaRoot } from "./mediaPathUtils";
import { requestRevealMediaPath } from "./mediaRevealClient";
import {
  createGlobalVideoId,
  createLibraryMetadata,
  createLegacyVideoId,
  getSubtitlePathMatchPriority,
  hasStoredData,
  isObjectUrl,
  migrateMovedVideoData,
  migrateVideoDataById,
} from "./playerLibraryUtils";
import { extractFilenameAvid, inferSeriesTitle } from "./playerSeriesUtils";
import { describeDownloadLibraryMatch } from "./mediaDownloadNotice";
import { resolveDownloadCompletionVideos } from "./mediaDownloadCompletion.mjs";
import type { MediaDownloadItem } from "./mediaDownloadTypes";
import {
  clamp,
  formatShortcutKey,
  resolveInitialPlaybackTime,
  resolveShortcutAction,
  shortcutCodeFromEvent,
  stepHoldPlaybackRate,
} from "./playerInteractionUtils";
import {
  formatCumulativeDuration,
  formatFileSize,
  formatHomeMeta,
  formatHomeProgressLabel,
  formatModifiedTime,
  formatRelativeTime,
  formatTime,
  formatWatchActivityMetric,
} from "./playerFormatUtils";
import { getNextPlaybackRate, resolvePictureInPictureWindowMode } from "./documentPipWindow";
import { isVideoInPictureInPicture } from "./playerStageNotices";
import { useDocumentPictureInPicture } from "./useDocumentPictureInPicture";
import { useMediaSession } from "./useMediaSession";
import {
  createEmptyMediaCollection,
  createDuplicateDetectionScopeKey,
  formatDuplicateDetectionCoverageNote,
  getFirstSortedVideo,
  getLatestResumableVideo,
  getSortedVideos,
  isResumableProgress,
  mergeMediaBatch,
  mergeVideoRuntimeState,
  rebuildDuplicateVideoGroups,
  sortMediaCollection,
  type DuplicateDetectionProgress,
  type DuplicateVideoGroup,
} from "./playerMediaUtils";
import { preserveUnreadableRootItems } from "./mediaLibraryMerge";
import {
  createPersistedDuplicateDetectionResult,
  type DuplicateFingerprintCacheEntry,
  type DuplicateNameSimilarityCacheEntry,
} from "./playerDuplicateRuntime";
import {
  collectPhotoAlbumsFromDirectory,
  createCachedPhotoAlbumLibraryScan,
  createPhotoAlbumLibraryRoot,
  createPhotoAlbumLibraryRootStatus,
  photoFileExists,
  resolvePhotoAlbumDirectory,
  resolvePhotoParentDirectory,
} from "./photoAlbumScan";
import {
  deleteServerPhotoAlbum,
  deleteServerPhotoImage,
  hasReadyPhotoAlbumRoot,
  loadServerPhotoAlbumScan,
  type PhotoAlbumScanResponse,
} from "./photoAlbumServerClient";
import {
  browserVideoFileExists,
  collectVideos,
  collectVideosFromFiles,
  ensureDirectoryReadPermission,
  resolveBrowserVideoParentDirectory,
} from "./browserMediaScan";
import {
  createSubtitleUrl,
  readSubtitleText,
  restoreCachedEmbeddedSubtitles,
} from "./subtitleMedia";
import { parseSubtitleCues, type SubtitleCue } from "./subtitleUtils";
import {
  alignCachedMediaRootScanWithConfig,
  createCachedMediaRootScan,
  describeMediaScanProgress,
  scanMediaRoots,
  type LocalConfig,
  type LocalMediaRoot,
  type ScannedServerVideo,
} from "./mediaRootScanCache";
import {
  describeCleanupTaskRow,
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupTaskResult,
} from "./libraryCleanup";
import {
  getCleanupConsoleActions,
  getCleanupConsoleState,
  getCleanupTaskSnapshot,
  subscribeCleanupConsole,
  subscribeCleanupTask,
} from "./libraryCleanupTaskStore";
import {
  photoAlbumPageRowCount,
  photoThumbnailWindowSize,
  shouldStartLegacyThumbnailMigration,
} from "./appConfig";
import type { PlaybackSourceChoice, TagMergePrompt } from "./appTypes";
import {
  findPrimaryResumableVideo,
  getFavoriteHomeCandidateVideos,
  getRecentHomeCandidateVideos,
} from "./homeCardCandidates";
import { createHomeVideoCard as buildHomeVideoCard } from "./homeVideoCard";
import {
  createPersistedEmbeddedSubtitles,
  createDuplicatePlaylistMetaByVideoId,
  createLibraryStats,
  createMediaRootIdSet,
  createPlaylistPanelLabels,
  createPlaylistPageLabels,
  createPlaylistPageSizeSelectOptions,
  createPrimaryHomeCard,
  createSelectedWatchActivityCards,
  createStableSeriesTitleByVideoId,
  createVideoMetadataRows,
  createVideoMetadataTitle,
  createVideoIndexById,
  createWatchActivityCarouselCardsByDate,
  filterRatingPlaylistVideos,
  formatPlaylistVisibleCountLabel,
  getActiveRatingPlaylistLabel,
  getCompatibleMediaAction,
  getDuplicatePlaylistVideos,
  getRatingFilterLabel,
  getPlayableVideoUrl,
  createSubtitleControlOptions,
  createVideoStatsKey,
  filterMediaRootStatusesByMediaRootIds,
  filterVideosByMediaRootIds,
  getFavoritePlaylistVideos,
  isVideoVisible,
  resolvePlaylistIndexVideos,
  resolveSelectedWatchActivityDay,
  resolveVisiblePlaylistVideos,
  resolveSubtitleSelection,
  type RatingFilterOperator,
  type RatingPlaylistMode,
} from "./playerUiState";
import { buildSubtitleSystemVideoTags, createNfoTagCandidates, createTagCoverageStats, mergeVideoTagStores, normalizeTagKey } from "./tagUtils";
import { createHiddenTagKeySet, filterHiddenVideoTags } from "./tagManager";
import { TagManagerDialog } from "./TagManagerDialog";
import { useVideoTagManager } from "./useVideoTagManager";
import { formatTagExplorerSearchQuery, matchesTagExplorerSelection, type TagExplorerSelection } from "./tagExplorer";
import type { PlaylistSearchRecord } from "./playerPlaylistSearch";
import {
  createPlaylistSearchRecordInputs,
  createStablePlaylistSearchRecords,
  type PlaylistSearchRecordCache,
} from "./playlistSearchRecords";
import { useLibrarySearch } from "./useLibrarySearch";
import {
  createVideoVersionFileName,
  createVideoVersionGroups,
} from "./videoVersionUtils";
import {
  createVideoVersionRelationGroupId,
  createVideoVersionRelationIndex,
  createVideoVersionPlaylistMetaFromRelationGroups,
  hasVideoVersionRelationChanges,
  loadVideoVersionRelations,
  mergeVideoVersionRelationGroups,
  removeVideoVersionRelationMember,
  replaceVideoVersionRelationVideoId,
  saveVideoVersionRelation,
} from "./videoVersionRelations";
import {
  clearRecentFolderHandle,
  createDefaultPlayerDataStore,
  deleteActorCover,
  deleteLegacyPlayerDataStore,
  hasDirectoryWritePermission,
  isPlayerGlobalMetadata,
  loadCachedMediaRootScan,
  loadLegacyPlayerDataStore,
  loadGlobalPlayerDeferredData,
  loadGlobalPlayerDataStore,
  loadGlobalPlayerStartupData,
  loadPlayerDataStore,
  migrateLegacyCachedThumbnailsToLocalData,
  writeActorCover,
  readPhotoAlbumLibraryRoots,
  saveCachedMediaRootScan,
  saveGlobalPlayerDataStore,
  savePlayerVideoEditSegments,
  savePlayerVideoHighlights,
  writePhotoAlbumLibraryRoots,
  writeRecentFolderHandle
} from "./playerStorage";
import {
  getPlayerFrameAspectRatio,
  getVideoElementMetadata,
  loadVideoThumbnail,
  selectTrustedDuration,
} from "./videoThumbnail";
import {
  isFormControl,
  readStoredTheme,
  readStoredVolume,
  type AppTheme,
} from "./appBrowserUtils";
import { revokeObjectUrl, revokeObjectUrls } from "./appResourceCleanup";
import { createPrimaryHomeLabels, formatSpecialInsightVideoMetric } from "./appViewModel";
import { createUploadedActorCoverBlob } from "./actorCoverImage";
import { ActorCopyDialog } from "./ActorCopyDialog";
import { joinActorNamesForCopy, normalizeActorCopyNames, type ActorCopyMode } from "./actorCopyCore.mjs";
import { AiSubtitleDialog, type AiSubtitleTab } from "./AiSubtitleDialog";
import { AvidCheckDialog } from "./AvidCheckDialog";
import { useAvidCheckController } from "./useAvidCheckController";
import { createAvidLibraryIndex } from "./avidCheckCore.mjs";
import { analyzeClipboardInput } from "./clipboardIntentCore.mjs";
import { ClipboardIntentBanner, ClipboardIntentPanel } from "./ClipboardIntentPanel";
import { clipboardIntentVisibleAvidRows, useClipboardIntentController } from "./useClipboardIntentController";
import {
  type CompatibleMediaConfirmState,
  type CompatibleMediaDeleteConfirmState,
  type CompatibleMediaTaskState,
} from "./CompatibleMediaDialogs";
import { DeletionDialogs } from "./DeletionDialogs";
import { HighEnergyTagDialog } from "./HighEnergyTagDialog";
import { HomeRecentSection } from "./HomeRecentSection";
import { HomeResumeSection } from "./HomeResumeSection";
import { HomeSideColumn } from "./HomeSideColumn";
import { HomeTagExplorerDialog } from "./HomeTagExplorerDialog";
import { FavoriteHomeSection } from "./FavoriteHomeSection";
import { HomeSpecialInsightsSection } from "./HomeSpecialInsightsSection";
import { RecentlyAddedSection } from "./RecentlyAddedSection";
import { HomeListCard } from "./HomeVideoCards";
import { MediaRootDialogsGroup } from "./MediaRootDialogsGroup";
import { findMediaRootsByDirectoryName, resolveMediaRootAddDecision } from "./mediaRootDirectoryMatch.mjs";
import {
  findMediaRootIdByDirectory,
  forgetMediaRootDirectory,
  rememberMediaRootDirectory,
} from "./mediaRootDirectoryIdentity";
import { PhotoAlbumCard } from "./PhotoAlbumCard";
import { PhotoAlbumTagDialog } from "./PhotoAlbumTagDialog";
import type { PhotoAlbumViewFilter } from "./PhotoAlbumToolbar";
import { PlaylistPanel } from "./PlaylistPanel";
import type { PlaylistArchiveTab } from "./PlaylistArchiveTabs";
import { createPlaylistVideoGroups, slicePlaylistGroupsForPage } from "./playlistGrouping";
import { playlistThumbnailStore } from "./playlistThumbnailStore";
import { PlayerControlBar } from "./PlayerControlBar";
import { PlayerStage } from "./PlayerStage";
import { describeMediaElementErrorNotice, describeUnplayableMediaNotice, isVideoTrackUndecoded } from "./playerStageNotices";
import { PlayerTopBar } from "./PlayerTopBar";
import type { PlayerVersionSwitcherItem } from "./PlayerVersionSwitcher";
import { PlayerUtilityDialogs } from "./PlayerUtilityDialogs";
import { RatingDialog } from "./RatingDialog";
import { ShortcutDialog } from "./ShortcutDialog";
import { TagDialog } from "./TagDialog";
import { ThunderLinkDialog } from "./ThunderLinkDialog";
import { useThunderLinkController } from "./useThunderLinkController";
import { WatchActivitySection } from "./WatchActivitySection";
import {
  buildExploreActionCandidates,
  createEmptyExploreActionCandidates,
  listExploreContinueVideos,
  listExploreRewatchVideos,
  pickRandomUnwatchedVideo,
} from "./exploreActions";
import { ExploreMetricNotes, ExploreWeekHero } from "./ExploreWeekHero";
import { ExploreOverviewEmptyState } from "./ExploreOverviewEmptyState";
import { ExploreActionListDialog, type ExploreActionListMode } from "./ExploreActionListDialog";
import { ActorEditDialog } from "./ActorEditDialog";
import { LazyFeatureBoundary } from "./LazyFeatureBoundary";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { RenameVideoDialog } from "./RenameVideoDialog";
import { VideoVersionRelationDialog } from "./VideoVersionRelationDialog";
import {
  createVideoSearchPagination,
  createVideoSearchScope,
  paginateVideoSearchResults,
  VIDEO_SEARCH_PAGE_SIZE,
  type VideoSearchResultViewModel,
} from "./videoSearchModel";

const loadActorDashboard = () => import("./ActorDashboardSection");
const loadPhotoDashboard = () => import("./PhotoDashboardSection");
const loadPhotoViewer = () => import("./PhotoViewerSection");
const loadRecommendationFeed = () => import("./RecommendationFeedSection");
const IdleChannelSection = lazy(() => import("./IdleChannelSection").then((module) => ({ default: module.IdleChannelSection })));
const LibraryCleanupSection = lazy(() =>
  import("./LibraryCleanupSection").then((module) => ({ default: module.LibraryCleanupSection })));

const ActorDashboardSection = lazy(() =>
  loadActorDashboard().then((module) => ({ default: module.ActorDashboardSection })));
const PhotoDashboardSection = lazy(() =>
  loadPhotoDashboard().then((module) => ({ default: module.PhotoDashboardSection })));
const PhotoViewerSection = lazy(() =>
  loadPhotoViewer().then((module) => ({ default: module.PhotoViewerSection })));
const RecommendationFeedSection = lazy(() =>
  loadRecommendationFeed().then((module) => ({ default: module.RecommendationFeedSection })));

// 侧边列表宽度的口径统一在 playerLayout.ts（自适应分配与手动拖拽共用一份）。

const serverPhotoAlbumCacheRootId = "server-photo-albums";
const homeFavoriteBatchSize = 10;

/** 无当前影片时顶部信息轨与播放器占位显示的默认文案，不属于"事件"，不弹全局提示条。 */
const DEFAULT_APP_MESSAGE = "新增一个媒体库开始播放";

type AppNoticeTone = "info" | "warning" | "error";

/** 消息色调：progress 只更新顶栏/占位文案，不弹提示条——进行中的状态不需要打断用户。 */
type AppMessageTone = AppNoticeTone | "progress";

type AppNotice = {
  id: number;
  text: string;
  tone: AppNoticeTone;
  /** 可选的就地操作（例如"撤销"刚刚的屏蔽）：只在提示条还挂着时可用。 */
  action?: { label: string; run: () => void };
};

/** 带"撤销"这类操作的提示需要多留一会儿，给用户反应时间。 */
const noticeActionDismissDelayMs = 12_000;

/** 提示条自动消失时长：错误留久一点，让用户有机会读到原因。 */
const noticeDismissDelayMs: Record<AppNoticeTone, number> = {
  info: 5_000,
  warning: 9_000,
  error: 16_000,
};

type PlaylistArchiveTabKind = "library" | "search" | "favorites" | "duplicate" | "version" | "rating" | "tag";

type PlaylistArchiveTabState = PlaylistArchiveTab & {
  kind: PlaylistArchiveTabKind;
  filter: PlaylistFilter;
  page: number;
  searchPage: number;
  searchReturnPage?: number;
  searchReturnScrollTop?: number;
  query: string;
  ratingMode: RatingPlaylistMode | null;
  reversed: boolean;
  scrollTop: number;
  sortMode: PlaylistSortMode;
  tagSelection: TagExplorerSelection | null;
};
function isServerPhotoImage(image: PhotoAlbumImage) {
  return Boolean(image.url && !image.file && !image.parentDirectory);
}

/**
 * 元素此刻是不是真的在播放。
 *
 * 进度落库同时充当服务端"正在播放"的心跳（刷片全库升级据此让路），所以这个判断必须严格：
 * 暂停、播完、还没开始播都不算，否则用户停了片，后台任务卡片还停在"正在播放，全库升级自动让路"。
 */
function isVideoElementPlaying(element: HTMLVideoElement | null | undefined) {
  return Boolean(element && !element.paused && !element.ended);
}

/** 删除影片后同步减掉所在媒体根的计数：内存配置与扫描缓存两处共用。 */
function decrementMediaRootVideoCount(statuses: PlayerMediaRootStatus[], mediaRootId: string | undefined, updatedAt: number) {
  return statuses.map((status) => status.id === mediaRootId
    ? {
        ...status,
        videoCount: Math.max(status.videoCount - 1, 0),
        scannedFiles: Math.max(status.scannedFiles - 1, 0),
        updatedAt,
      }
    : status);
}

/** 启动恢复/扫描完成时选中的影片：断点优先，其次是当前排序下的第一部。 */
function pickInitialVideoId(videos: VideoItem[], dataStore: PlayerDataStore) {
  const firstVideo = getFirstSortedVideo(
    videos,
    dataStore.preferences.playlistSortMode,
    dataStore.preferences.isPlaylistSortReversed,
    {},
    new Map(),
    dataStore.videoRatings,
  );
  return getLatestResumableVideo(videos, dataStore.progress)?.video.id ?? firstVideo?.id ?? null;
}

export default function App() {
  const { appRoute, getCurrentAppRoute, navigateAppRoute } = useAppRoute();
  const initialVolumeRef = useRef(readStoredVolume());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /**
   * 画面被定制画中画小窗拿着时的元素。
   *
   * 搬进小窗后 `<video>` 已经不在主窗口的 document 里，它的事件也不再冒泡到 React 的根容器，
   * 所以这里显式留一份引用。元素本身没有从 React 树里卸载（画中画期间照样渲染它，
   * 见 `PlayerVideoElement`），`videoRef` 不会被置空；两者一起由 `activeVideoElement()` 兜住，
   * 让暂停/跳转/进度落库/音量/倍速这些既有逻辑不必各自判断画面此刻在哪。
   */
  const detachedPipVideoRef = useRef<HTMLVideoElement | null>(null);
  const activeVideoElement = useCallback(
    () => detachedPipVideoRef.current ?? videoRef.current,
    [],
  );
  /** 定制小窗的关闭入口。放在 ref 里，让声明位置更早的隐私模式也能收掉小窗。 */
  const closeDocumentPictureInPictureRef = useRef<() => void>(() => undefined);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineRef = useRef<HTMLInputElement | null>(null);
  const appShellRef = useRef<HTMLElement | null>(null);
  const playerColumnRef = useRef<HTMLElement | null>(null);
  const topBarRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dismissMenusOutside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return;
      document.querySelectorAll<HTMLDetailsElement>('details[data-dismiss-on-outside][open]').forEach((menu) => {
        if (!menu.contains(target)) menu.removeAttribute("open");
      });
    };
    const handlePointerDown = (event: PointerEvent) => dismissMenusOutside(event.target);
    const handleFocusIn = (event: FocusEvent) => dismissMenusOutside(event.target);
    const handleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      event.target.closest<HTMLButtonElement>('details[data-dismiss-on-outside][open] button')
        ?.closest<HTMLDetailsElement>("details")
        ?.removeAttribute("open");
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      document.querySelectorAll<HTMLDetailsElement>('details[data-dismiss-on-outside][open]').forEach((menu) => {
        menu.removeAttribute("open");
      });
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("click", handleClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("click", handleClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const controlBarRef = useRef<HTMLDivElement | null>(null);
  const playlistRef = useRef<HTMLDivElement | null>(null);
  const currentVideoIdRef = useRef<string | null>(null);
  const selectVideoRef = useRef<(videoId: string) => void>(() => undefined);
  /** 下载完成通知里的「立即播放」：按普通打开处理，不继承当前筛选/版本/重复片单。 */
  const openDownloadedVideoRef = useRef<(videoId: string) => void>(() => undefined);
  const saveTimerRef = useRef<number | null>(null);
  const seekTimerRef = useRef<number | null>(null);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const saveTimerVideoIdRef = useRef<string | null>(null);
  const launchEffectTimerRef = useRef<number | null>(null);
  const rightKeyHoldTimerRef = useRef<number | null>(null);
  const rightMouseHoldTimerRef = useRef<number | null>(null);
  const rightMousePointerIdRef = useRef<number | null>(null);
  const {
    actorProfilesRef,
    actorTagDefinitionsRef,
    buildPlayerDataStore,
    directoryRef,
    duplicateDetectionRef,
    favoriteVideoIdsRef,
    hasLoadedPlayerDataStoreRef,
    libraryIdRef,
    libraryMetadataRef,
    playerPreferencesRef,
    playerSettingsRef,
    progressStoreRef,
    saveCurrentPlayerDataStore,
    subtitlesRef,
    tagMergeDecisionsRef,
    videoCommentsRef,
    videoHighlightsRef,
    videoEditSegmentsRef,
    videoRatingsRef,
    videosRef,
    videoStatsRef,
    videoTagsRef,
    videoActorOverridesRef,
    watchActivityRef,
  } = usePlayerDataRuntime(initialVolumeRef.current);
  const localConfigRef = useRef<LocalConfig | null>(null);
  const mediaRootCacheLoadAttemptedRef = useRef(false);
  const deferredPlayerDataPromiseRef = useRef<Promise<void> | null>(null);
  const hasHydratedDeferredPlayerDataRef = useRef(false);
  const cachedEmbeddedSubtitleLookupKeysRef = useRef(new Set<string>());
  const photoAlbumAutoLoadAttemptedRef = useRef(false);
  const isMainVideoLoadingRef = useRef(false);
  const pendingAutoPlayVideoIdRef = useRef<string | null>(null);
  const pendingRenamePlaybackRestoreRef = useRef<{
    videoId: string;
    currentTime: number;
    shouldResume: boolean;
  } | null>(null);
  const privacyResumePlaybackRef = useRef<{ videoId: string; shouldResume: boolean } | null>(null);
  const clearedProgressVideoIdsRef = useRef(new Set<string>());
  const isRightKeyDownRef = useRef(false);
  const didRightKeyHoldRef = useRef(false);
  const isRightMouseDownRef = useRef(false);
  const didRightMouseHoldRef = useRef(false);
  const didHoldSpeedStartPlaybackRef = useRef(false);
  const wasHoldSpeedPlaybackPausedRef = useRef(false);
  const startFromBeginningVideoIdRef = useRef<string | null>(null);
  const recommendationSeekRef = useRef<{ videoId: string; time: number } | null>(null);
  const autoSubtitleSelectionVideoIdRef = useRef<string | null>(null);
  const lastSubtitleSelectionVideoIdRef = useRef<string | null>(null);
  const selectedSubtitleIdRef = useRef("off");
  const playbackStatsSessionRef = useRef<{ key: string; lastTime: number | null; lastWallTime: number | null; hasCountedPlay: boolean } | null>(null);
  const playbackActivitySessionRef = useRef<{ videoId: string; lastTime: number | null; lastWallTime: number | null; hasCountedPlay: boolean } | null>(null);
  /**
   * 看图对象 URL 表的唯一真相：ref 与 state 一起更新（审计文档 E-4）。
   * 以前这里一个 ref、843 行一个 state，每个写入点都要记得写两处。
   */
  const photoObjectUrlsStore = useObjectUrlStore();
  const photoObjectUrlAccessRef = useRef<Record<string, number>>({});
  const photoObjectUrlMetadataRef = useRef<PhotoObjectUrlCacheMetadata>({});
  const decodedPhotoImageIdsRef = useRef(new Set<string>());
  const photoImageFilePromisesRef = useRef<Record<string, Promise<File | null>>>({});
  const photoViewerScrollDirectionRef = useRef<-1 | 0 | 1>(0);
  const photoAlbumHydrationPromisesRef = useRef(new Map<string, Promise<PhotoAlbum>>());
  const duplicateDetectionRunIdRef = useRef(0);
  const duplicateDetectionAbortRef = useRef<AbortController | null>(null);
  const duplicateFingerprintCacheRef = useRef(new Map<string, DuplicateFingerprintCacheEntry>());
  const duplicateNameSimilarityCacheRef = useRef(new Map<string, DuplicateNameSimilarityCacheEntry>());
  const duplicateVideoGroupsRef = useRef<DuplicateVideoGroup[]>([]);
  const duplicateDetectionResultScopeKeyRef = useRef("");
  const duplicateDetectionMessageRef = useRef("尚未检测重复视频。");
  const lastExploreRouteRef = useRef<ExploreRoute>(
    appRoute.kind === "explore" ? appRoute : { kind: "explore", section: "overview" },
  );
  const [hasInitialMediaLoadSettled, setHasInitialMediaLoadSettled] = useState(false);
  const [hasOpenedRecommendationFeed, setHasOpenedRecommendationFeed] = useState(appRoute.kind === "feed");
  const [recommendationFeedTitle, setRecommendationFeedTitle] = useState("");
  const [recommendationAnalysis, setRecommendationAnalysis] = useState<RecommendationAnalysisState | null>(null);
  const isRecommendationAnalysisActive = Boolean(recommendationAnalysis?.analyzing || recommendationAnalysis?.queued);
  /**
   * 后台任务卡片里那一行只在"有活儿或曾经开过刷片"时出现：
   * 分析进行中/已暂停/有失败项要有地方控制，用户看过刷片后也要能看到"还有 N 部可以升级"的入口，
   * 但从不看刷片的用户不该被一行常驻的"待升级"打扰。
   */
  const showRecommendationAnalysis = Boolean(recommendationAnalysis) && (
    isRecommendationAnalysisActive
    // 暂停但已经没有任何待处理项时不要再挂着一行"已暂停 0 部等待"：那行只有"继续分析"可点，
    // 点了也没事可做，用户没法把它清掉。刷片页头部仍会显示暂停态，需要恢复时从那里点。
    || (Boolean(recommendationAnalysis?.paused) && Boolean(recommendationAnalysis?.queued || recommendationAnalysis?.upgrade))
    || Boolean(recommendationAnalysis?.failed)
    || (hasOpenedRecommendationFeed && Boolean(recommendationAnalysis?.outdated))
  );
  const updateRecommendationAnalysis = useCallback((state: RecommendationAnalysisState) => {
    setRecommendationAnalysis(state);
  }, []);

  useEffect(() => {
    if (!shouldStartLegacyThumbnailMigration()) return;
    void migrateLegacyCachedThumbnailsToLocalData().catch(() => undefined);
  }, []);

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleItem[]>([]);
  const [localConfig, setLocalConfig] = useState<LocalConfig | null>(null);
  const [mediaRootStatuses, setMediaRootStatuses] = useState<PlayerMediaRootStatus[]>([]);
  const [mediaRootId, setMediaRootId] = useState<string | null>(null);
  const [embeddedSubtitleTracks, setEmbeddedSubtitleTracks] = useState<EmbeddedSubtitleTrack[]>([]);
  const [isEmbeddedSubtitleDialogOpen, setIsEmbeddedSubtitleDialogOpen] = useState(false);
  const [embeddedSubtitleMessage, setEmbeddedSubtitleMessage] = useState("");
  const [isEmbeddedSubtitleLoading, setIsEmbeddedSubtitleLoading] = useState(false);
  const [isHighlightAnalysisLoading, setIsHighlightAnalysisLoading] = useState(false);
  const [, setMediaProbeVideoId] = useState<string | null>(null);
  const mediaProbeVideoIdRef = useRef<string | null>(null);
  const [compatibleMediaVideoId, setCompatibleMediaVideoId] = useState<string | null>(null);
  const [compatibleMediaConfirm, setCompatibleMediaConfirm] = useState<CompatibleMediaConfirmState | null>(null);
  const [compatibleMediaDeleteConfirm, setCompatibleMediaDeleteConfirm] = useState<CompatibleMediaDeleteConfirmState | null>(null);
  const [compatibleMediaTask, setCompatibleMediaTask] = useState<CompatibleMediaTaskState | null>(null);
  const compatibleMediaAbortControllerRef = useRef<AbortController | null>(null);
  const [compatibleMediaMessage, setCompatibleMediaMessage] = useState("");
  const [highlightMontageConfirm, setHighlightMontageConfirm] = useState<HighlightMontageConfirmState | null>(null);
  const [mediaProcessingTasks, setMediaProcessingTasks] = useState<MediaProcessingTaskState[]>([]);
  /**
   * 本次会话里最后一次发起的影片处理请求（剪辑/修复的完整参数）。
   * 失败后要能"按原参数重试"，而这个请求体只在发起时存在，刷新后服务端并没有存过它。
   */
  const [lastMediaProcessingRequest, setLastMediaProcessingRequest] = useState<
    { kind: "montage" | "lada"; payload: Record<string, unknown> } | null
  >(null);
  const [highlightMontageResult, setHighlightMontageResult] = useState<HighlightMontageResultState | null>(null);
  const [ladaRestorationConfirm, setLadaRestorationConfirm] = useState<LadaRestorationConfirmState | null>(null);
  const [ladaRestorationResult, setLadaRestorationResult] = useState<LadaRestorationResultState | null>(null);
  const [isDeletingCompatibleMedia, setIsDeletingCompatibleMedia] = useState(false);
  const [playbackSourceChoices, setPlaybackSourceChoices] = useState<Record<string, PlaybackSourceChoice>>({});
  // 画面元素自己报的错（解码失败 / 读不到数据）。以前这里什么都不记，格式放不了时只剩一块黑屏。
  const [videoElementError, setVideoElementError] = useState<{ videoId: string; code: number } | null>(null);
  // 画面元素**没有报错**但压根没解出画面的实测事实（`videoWidth` / `readyState`）。
  // mpeg4 这类"内核没有解码器"的文件就落在这里：error 为 null、音频照放、画面全黑，
  // 只有把元素的实际状态记下来才判得出来（口径见 `isVideoTrackUndecoded`）。
  const [videoElementPicture, setVideoElementPicture] = useState<{ videoId: string; videoWidth: number; readyState: number } | null>(null);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [aiTab, setAiTab] = useState<AiSubtitleTab>("summary");
  const [subtitleSummary, setSubtitleSummary] = useState("");
  const [subtitleQuestion, setSubtitleQuestion] = useState("");
  const [subtitleAnswer, setSubtitleAnswer] = useState("");
  const [subtitleRecap, setSubtitleRecap] = useState("");
  const [aiMessage, setAiMessage] = useState("");
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [specialInsightTab, setSpecialInsightTab] = useState<SpecialInsightTab>("played");
  const [duplicateVideoGroups, setDuplicateVideoGroups] = useState<DuplicateVideoGroup[]>([]);
  const [duplicateDetectionProgress, setDuplicateDetectionProgress] = useState<DuplicateDetectionProgress | null>(null);
  const [duplicateDetectionMessage, setDuplicateDetectionMessage] = useState("尚未检测重复视频。");
  const [duplicateDetectionResultScopeKey, setDuplicateDetectionResultScopeKey] = useState("");
  const [isDuplicateDetectionRunning, setIsDuplicateDetectionRunning] = useState(false);
  const [isDuplicatePlaylistActive, setIsDuplicatePlaylistActive] = useState(false);
  const [isVersionPlaylistActive, setIsVersionPlaylistActive] = useState(false);
  const [videoVersionRelationGroups, setVideoVersionRelationGroups] = useState<VideoVersionRelationGroup[]>([]);
  const [isVideoVersionRelationsReady, setIsVideoVersionRelationsReady] = useState(false);
  const [videoVersionRelationDialogGroupId, setVideoVersionRelationDialogGroupId] = useState<string | null>(null);
  const [videoVersionRelationError, setVideoVersionRelationError] = useState("");
  const [isVideoVersionRelationSaving, setIsVideoVersionRelationSaving] = useState(false);
  const videoVersionRelationGroupsRef = useRef<VideoVersionRelationGroup[]>([]);
  const videoVersionRelationPersistedKeysRef = useRef(new Set<string>());
  const handledGeneratedVersionIdsRef = useRef(new Set<string>());
  const updateVideoVersionRelationGroups = useCallback((groups: VideoVersionRelationGroup[]) => {
    videoVersionRelationGroupsRef.current = groups;
    setVideoVersionRelationGroups(groups);
  }, []);
  const [isTagExplorerOpen, setIsTagExplorerOpen] = useState(false);
  const [tagPlaylistSelection, setTagPlaylistSelection] = useState<TagExplorerSelection | null>(null);
  const ratingFilterOperator: RatingFilterOperator = "gt";
  const ratingFilterThreshold = 8;
  const [ratingPlaylistMode, setRatingPlaylistMode] = useState<RatingPlaylistMode | null>(null);
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const [currentVideoId, setCurrentVideoId] = useState<string | null>(
    appRoute.kind === "player" ? appRoute.videoId : null,
  );
  const [isMultiViewOpen, setIsMultiViewOpen] = useState(false);
  const [multiViewVideoIds, setMultiViewVideoIds] = useState<string[]>([]);
  const activeView = activeViewForRoute(appRoute);
  const [photoAlbums, setPhotoAlbums] = useState<PhotoAlbum[]>([]);
  const [photoRootStatuses, setPhotoRootStatuses] = useState<PlayerMediaRootStatus[]>([]);
  const [photoLibraryRoots, setPhotoLibraryRoots] = useState<PhotoAlbumLibraryRoot[]>([]);
  const [selectedPhotoAlbumId, setSelectedPhotoAlbumId] = useState<string | null>(
    appRoute.kind === "photoViewer" ? appRoute.albumId : null,
  );
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);
  const [isPhotoImmersive, setIsPhotoImmersive] = useState(false);
  const [photoAlbumProgress, setPhotoAlbumProgress] = useState<Record<string, PhotoAlbumProgress>>({});
  const [photoAlbumCoverPreferences, setPhotoAlbumCoverPreferences] = useState<Record<string, string>>({});
  const [photoAlbumTags, setPhotoAlbumTags] = useState<Record<string, string[]>>({});
  const [favoritePhotoAlbumIds, setFavoritePhotoAlbumIds] = useState<Set<string>>(() => new Set());
  const [photoAlbumReadingMode, setPhotoAlbumReadingMode] = useState<PhotoAlbumReadingMode>(defaultPhotoAlbumPreferences.readingMode);
  const [photoSingleReaderBackground, setPhotoSingleReaderBackground] = useState<PhotoReaderBackground>(defaultPhotoAlbumPreferences.singleReaderBackground);
  const [photoContinuousReaderBackground, setPhotoContinuousReaderBackground] = useState<PhotoReaderBackground>(defaultPhotoAlbumPreferences.continuousReaderBackground);
  const [photoContinuousPageGap, setPhotoContinuousPageGap] = useState<PhotoContinuousPageGap>(defaultPhotoAlbumPreferences.continuousPageGap);
  const [photoSingleZoom, setPhotoSingleZoom] = useState(defaultPhotoAlbumPreferences.singleZoom);
  const [photoSingleFitMode, setPhotoSingleFitMode] = useState<PhotoSingleFitMode>(defaultPhotoAlbumPreferences.singleFitMode);
  const [photoContinuousZoom, setPhotoContinuousZoom] = useState(defaultPhotoAlbumPreferences.continuousZoom);
  const [photoAlbumSortDirection, setPhotoAlbumSortDirection] = useState<PhotoAlbumSortDirection>(defaultPhotoAlbumPreferences.sortDirection);
  const [photoAlbumSortMode, setPhotoAlbumSortMode] = useState<PhotoAlbumSortMode>(defaultPhotoAlbumPreferences.sortMode);
  const [photoAlbumFilter, setPhotoAlbumFilter] = useState<PhotoAlbumViewFilter>(
    defaultPhotoAlbumPreferences.favoritesOnly ? "favorites" : "all",
  );
  const [photoAlbumPage, setPhotoAlbumPage] = useState(1);
  const [photoAlbumGridColumnCount, setPhotoAlbumGridColumnCount] = useState(4);
  const photoAlbumPageSize = photoAlbumGridColumnCount * photoAlbumPageRowCount;
  const previousPhotoAlbumPageSizeRef = useRef(photoAlbumPageSize);
  const [photoAlbumSearchQuery, setPhotoAlbumSearchQuery] = useState("");
  const [photoAlbumAppliedSearchQuery, setPhotoAlbumAppliedSearchQuery] = useState("");
  const [photoAlbumTagFilter, setPhotoAlbumTagFilter] = useState<string | null>(null);
  const [photoAlbumMessage, setPhotoAlbumMessage] = useState("选择一个看图文件夹后开始扫描图片。");
  const [isPhotoAlbumsLoading, setIsPhotoAlbumsLoading] = useState(false);
  const [hasLoadedPhotoAlbums, setHasLoadedPhotoAlbums] = useState(false);
  const {
    applyPhotoAlbumStore,
    favoritePhotoAlbumIdsRef,
    photoAlbumCoverPreferencesRef,
    photoAlbumDirectoriesRef,
    photoAlbumPreferencesRef,
    photoAlbumProgressRef,
    photoAlbumTagsRef,
    photoAlbumsRef,
    saveCurrentPhotoAlbumStore,
  } = usePhotoAlbumRuntime({
    favoritePhotoAlbumIds,
    photoAlbumCoverPreferences,
    photoAlbumFilter,
    photoAlbumProgress,
    photoAlbums,
    photoAlbumReadingMode,
    photoContinuousPageGap,
    photoSingleZoom,
    photoSingleFitMode,
    photoContinuousZoom,
    photoContinuousReaderBackground,
    photoSingleReaderBackground,
    photoAlbumSortDirection,
    photoAlbumSortMode,
    photoAlbumTags,
    setFavoritePhotoAlbumIds,
    setPhotoAlbumCoverPreferences,
    setPhotoAlbumFilter,
    setPhotoAlbumProgress,
    setPhotoAlbumReadingMode,
    setPhotoContinuousPageGap,
    setPhotoSingleZoom,
    setPhotoSingleFitMode,
    setPhotoContinuousZoom,
    setPhotoContinuousReaderBackground,
    setPhotoSingleReaderBackground,
    setPhotoAlbumSortDirection,
    setPhotoAlbumSortMode,
    setPhotoAlbumTags,
  });
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>("off");
  const [progressStore, setProgressStore] = useState<ProgressStore>({});
  const [favoriteVideoIds, setFavoriteVideoIds] = useState<Set<string>>(() => new Set());
  const [videoRatings, setVideoRatings] = useState<VideoRatingStore>({});
  const [videoComments, setVideoComments] = useState<VideoCommentStore>({});
  const [videoTags, setVideoTags] = useState<VideoTagStore>({});
  // 被"删除"的影片标签（软删除）：只在这里记一笔，影片数据一律不动，
  // 展示/统计/搜索统一按它过滤（见 visibleVideoTags / effectiveVideoTags）。
  const [hiddenVideoTags, setHiddenVideoTags] = useState<HiddenVideoTag[]>([]);
  const [actorProfiles, setActorProfiles] = useState<ActorProfileStore>({});
  const [actorTagDefinitions, setActorTagDefinitions] = useState<ActorTagDefinitionStore>({});
  const [videoActorOverrides, setVideoActorOverrides] = useState<VideoActorOverrideStore>({});
  const specialHomeSection: ExploreSection | null = appRoute.kind === "explore" ? appRoute.section : null;
  const selectedActorId = appRoute.kind === "explore" && appRoute.section === "actors"
    ? appRoute.actorId ?? null
    : null;

  useEffect(() => {
    if (appRoute.kind === "explore") lastExploreRouteRef.current = appRoute;
  }, [appRoute]);

  useEffect(() => {
    if (appRoute.kind === "feed") setHasOpenedRecommendationFeed(true);
  }, [appRoute.kind]);

  useEffect(() => {
    if (appRoute.kind !== "photoViewer") setIsPhotoImmersive(false);
  }, [appRoute.kind]);

  const [actorCoverVersions, setActorCoverVersions] = useState<Record<string, number>>({});
  const [actorCoverPendingAction, setActorCoverPendingAction] = useState<string | null>(null);
  const [actorEditVideoId, setActorEditVideoId] = useState<string | null>(null);
  const [tagEditorVideoId, setTagEditorVideoId] = useState<string | null>(null);
  const [videoHighlights, setVideoHighlights] = useState<VideoHighlightStore>({});
  const [videoEditSegments, setVideoEditSegments] = useState<VideoEditSegmentStore>({});
  const [, setTagMergeDecisions] = useState<TagMergeDecisionStore>({});
  const [isTagDialogOpen, setIsTagDialogOpen] = useState(false);
  const [isTagDialogSaving, setIsTagDialogSaving] = useState(false);
  const {
    dialogRef: tagDialogRef,
    isDragging: isTagDialogDragging,
    moveDrag: moveTagDialogDrag,
    offset: tagDialogOffset,
    startDrag: startTagDialogDrag,
    stopDrag: stopTagDialogDrag,
  } = useDraggableDialog(isTagDialogOpen);
  const {
    clearRatingDialogValue,
    closeRatingDialog,
    isRatingDialogOpen,
    openVideoRatingDialog,
    ratingCommentInput,
    ratingDialogVideoName,
    ratingHoverValue,
    ratingIsDirty,
    ratingIsSaving,
    ratingInput,
    ratingMessage,
    resetRatingDialogValue,
    saveRatingDialogValue,
    setRatingCommentInput,
    setRatingHoverValue,
    setRatingInput,
    setRatingMessage,
  } = useRatingDialog({
    videos,
    videosRef,
    videoRatingsRef,
    videoCommentsRef,
    setVideoRatings,
    setVideoComments,
  });
  const [tagInput, setTagInput] = useState("");
  const [isTagInputActor, setIsTagInputActor] = useState(false);
  const [activeTagSuggestionIndex, setActiveTagSuggestionIndex] = useState(0);
  const [tagMessage, setTagMessage] = useState("");
  const [isTagSuggestionLoading, setIsTagSuggestionLoading] = useState(false);
  const [tagMergePrompt, setTagMergePrompt] = useState<TagMergePrompt | null>(null);
  const [playlistFilter, setPlaylistFilter] = useState<PlaylistFilter>("all");
  const [playlistSortMode, setPlaylistSortMode] = useState<PlaylistSortMode>(
    defaultPlayerPreferences.playlistSortMode,
  );
  const [videoStatsRevision, setVideoStatsRevision] = useState(0);
  const [watchActivityRevision, setWatchActivityRevision] = useState(0);
  const [watchActivityRange, setWatchActivityRange] = useState<WatchActivityRange>(30);
  const [watchActivityMetric, setWatchActivityMetric] = useState<WatchActivityMetric>("watched");
  const [selectedWatchActivityDate, setSelectedWatchActivityDate] = useState<string | null>(null);
  const [exploreActionListMode, setExploreActionListMode] = useState<ExploreActionListMode | null>(null);
  const [launchEffectKey, setLaunchEffectKey] = useState(0);
  const [isPlaylistSortReversed, setIsPlaylistSortReversed] = useState(
    defaultPlayerPreferences.isPlaylistSortReversed,
  );
  const [playlistPageSize, setPlaylistPageSize] = useState(defaultPlayerPreferences.playlistPageSize);
  const [playlistPage, setPlaylistPage] = useState(1);
  const [playlistPageInput, setPlaylistPageInput] = useState("1");
  const [videoSearchQuery, setVideoSearchQuery] = useState("");
  /**
   * 首页搜索框里粘贴的多行原文。
   *
   * `<input type="search">` 会把换行折叠成一行；番号列表/多条磁力必须保留原始行边界，
   * 所以多行粘贴时把原文单独存一份，识别与复制都基于它。用户手动编辑输入框时清空。
   */
  const [clipboardIntentText, setClipboardIntentText] = useState("");
  /** 用户点过“按关键词搜索”：只对当前这段内容生效，新的粘贴/清空会回到自动识别。 */
  const [clipboardIntentKeywordMode, setClipboardIntentKeywordMode] = useState(false);
  // 输入框里的查询一旦不再对应“原始多行文本折叠后的样子”，说明用户改了内容/被程序改写：
  // 丢掉原文，避免旧的番号列表继续盖住新的关键词（清空、归档标签切换都走这条）。
  useEffect(() => {
    if (!clipboardIntentText) return;
    const folded = clipboardIntentText.replace(/\s+/gu, " ").trim();
    if (folded !== videoSearchQuery.trim()) setClipboardIntentText("");
  }, [clipboardIntentText, videoSearchQuery]);
  const [videoSearchPage, setVideoSearchPage] = useState(1);
  // 搜索历史的"关键词回填 + 聚焦输入框"：命令面板与历史标签都走这条。
  // 这是一个**待处理请求**（非 0 即有请求），由搜索框聚焦后回报归零：
  // 首页浮层只在聚焦时才展开结果，而"从刷片页回首页再搜"时搜索框是请求之后才挂载的，
  // 用递增计数会让它在挂载时错过、用布尔量又会让之后无关的重挂载抢焦点。
  const [videoSearchFocusToken, setVideoSearchFocusToken] = useState(0);
  const {
    entries: videoSearchHistoryEntries,
    remember: rememberVideoSearchQuery,
    clear: clearVideoSearchHistory,
  } = useVideoSearchHistory();
  // 首页浮层与播放器侧栏共用同一套固定每页数量：每页大小随视图变化会让同一搜索会话
  // 换页、换内容（首页第 2 页到侧栏可能变成第 1 页），与“共享搜索会话”的目标冲突。
  const videoSearchPageSize = VIDEO_SEARCH_PAGE_SIZE;
  const [playlistContentView, setPlaylistContentView] = useState<"videos" | "segments">("videos");
  const [playbackSegmentFilter, setPlaybackSegmentFilter] = useState<PlaybackSegmentFilter>("all");
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(defaultPlayerPreferences.shortcuts);
  const [favoriteHomeLimit, setFavoriteHomeLimit] = useState(homeFavoriteBatchSize);
  const [isCinemaMode, setIsCinemaMode] = useState(defaultPlayerPreferences.isCinemaMode);
  const [startFromHighEnergy, setStartFromHighEnergy] = useState(defaultPlayerPreferences.startFromHighEnergy);
  const [subtitleStyle, setSubtitleStyle] = useState(defaultPlayerPreferences.subtitleStyle);
  // 媒体库扫描状态（isScanning + 服务端逐库进度 + 取消）收敛在控制器里，见 useMediaScanTaskController。
  const {
    beginMediaScan,
    cancelRunningMediaScan,
    endMediaScan,
    isScanning,
    mediaScanStatus,
  } = useMediaScanTaskController({ setMessage: (text, tone) => setMessage(text, tone) });
  const [isMainVideoLoading, setIsMainVideoLoading] = useState(false);
  const [isMediaLibraryPanelOpen, setIsMediaLibraryPanelOpen] = useState(false);
  const [isPrivacyMode, setIsPrivacyMode] = useState(false);
  const [theme, setTheme] = useState<AppTheme>(readStoredTheme);
  const [photoDeleteCandidate, setPhotoDeleteCandidate] = useState<{
    albumId: string;
    albumTitle: string;
    imageId: string;
    imageIndex: number;
    name: string;
    relativePath: string;
    parentDirectory?: FileSystemDirectoryHandle;
  } | null>(null);
  const [photoAlbumDeleteCandidate, setPhotoAlbumDeleteCandidate] = useState<{
    albumId: string;
    title: string;
    relativePath: string;
    imageCount: number;
    totalSize: number;
  } | null>(null);
  const [photoMediaRootRemoveCandidate, setPhotoMediaRootRemoveCandidate] = useState<PhotoAlbumLibraryRoot | null>(null);
  const [isPhotoMediaRootRemovePending, setIsPhotoMediaRootRemovePending] = useState(false);
  const [mediaRootRemoveCandidate, setMediaRootRemoveCandidate] = useState<LocalMediaRoot | null>(null);
  const [isMediaRootRemovePending, setIsMediaRootRemovePending] = useState(false);
  const [photoDeleteError, setPhotoDeleteError] = useState("");
  const [isPhotoDeletePending, setIsPhotoDeletePending] = useState(false);
  const [videoDeleteCandidate, setVideoDeleteCandidate] = useState<VideoItem | null>(null);
  const [videoDeleteError, setVideoDeleteError] = useState("");
  const [isVideoDeletePending, setIsVideoDeletePending] = useState(false);
  const [videoRenameCandidate, setVideoRenameCandidate] = useState<VideoItem | null>(null);
  const [videoRenameValue, setVideoRenameValue] = useState("");
  const [videoRenameError, setVideoRenameError] = useState("");
  const [isVideoRenamePending, setIsVideoRenamePending] = useState(false);
  const [metadataScrapeCandidate, setMetadataScrapeCandidate] = useState<VideoItem | null>(null);
  const [metadataScrapeError, setMetadataScrapeError] = useState("");
  const pendingRenamedVideoRef = useRef<{ rootId: string; relativePath: string } | null>(null);
  const preservedPlaylistPageRef = useRef<number | null>(null);
  const searchReturnSnapshotRef = useRef<{ page: number; scrollTop: number } | null>(null);
  const preservePlaylistPageDuringDataApplyRef = useRef(false);
  const skipNextPlaylistAutoScrollRef = useRef(false);
  const skipNextPlaylistAutoScrollTimerRef = useRef<number | null>(null);
  const [playbackHighlightDeleteCandidate, setPlaybackHighlightDeleteCandidate] = useState<{
    videoId: string;
    highlightId: string;
    videoName: string;
    tag: string;
    startTime: number;
    endTime: number;
  } | null>(null);
  const [isPlaybackHighlightDeletePending, setIsPlaybackHighlightDeletePending] = useState(false);
  // 时间轴标记的删除也走确认：以前只有一个并排的"删除"按钮，误点即写库且无法撤销。
  const [playbackEditSegmentDeleteCandidate, setPlaybackEditSegmentDeleteCandidate] = useState<{
    segmentId: string;
    startTime: number;
    endTime: number;
  } | null>(null);
  const {
    ambiguousMediaRootPrompt,
    closeAmbiguousMediaRootPrompt,
    closeExistingMediaRootPrompt,
    closeMediaRootLabelPrompt,
    existingMediaRootPrompt,
    mediaRootLabelPrompt,
    requestAmbiguousMediaRootResolution,
    requestExistingMediaRootRescan,
    requestMediaRootLabel,
    submitMediaRootLabelPrompt,
    updateMediaRootLabelPromptValue,
  } = useMediaRootPrompts();
  const [skipFolderAccessPrompt, setSkipFolderAccessPrompt] = useState(defaultPlayerSettings.skipFolderAccessPrompt);
  const [message, setMessageState] = useState<string>(DEFAULT_APP_MESSAGE);
  const [appNotice, setAppNotice] = useState<AppNotice | null>(null);
  /**
   * 全局提示条状态。以前所有"扫描失败/保存失败/下载完成"都只写进 message，
   * 而 message 只在播放器子树里渲染（首页视图会把整棵播放器子树 display:none），
   * 于是首页上的一切成败都没有可见通道。现在事件型消息同时进这条提示条。
   */
  const appNoticeIdRef = useRef(0);
  const notify = useCallback((text: string, tone: AppNoticeTone = "info", action?: AppNotice["action"]) => {
    if (!text) return;
    appNoticeIdRef.current += 1;
    setAppNotice({ id: appNoticeIdRef.current, text, tone, ...(action ? { action } : {}) });
  }, []);
  const setMessage = useCallback((text: string, tone: AppMessageTone = "info") => {
    setMessageState(text);
    // 初始占位文案不是事件，进行中的状态也不值得打断：这两种都不弹提示条。
    if (!text || text === DEFAULT_APP_MESSAGE || tone === "progress") return;
    notify(text, tone);
  }, [notify]);
  useEffect(() => {
    if (!appNotice) return;
    const timerId = window.setTimeout(() => {
      setAppNotice((current) => (current?.id === appNotice.id ? null : current));
    }, appNotice.action ? noticeActionDismissDelayMs : noticeDismissDelayMs[appNotice.tone]);
    return () => window.clearTimeout(timerId);
  }, [appNotice]);
  /**
   * 顶栏「迅雷下载」与命令总线的同一个入口：读浏览器剪贴板 → 单条直接拉起，
   * 多条或读不到剪贴板时用弹窗选择/手动粘贴。
   */
  const thunderLink = useThunderLinkController({ setMessage, isPrivacyMode });
  /**
   * "不感兴趣：这类标签"写的是全局黑名单：误点一次就会让一批影片从推荐流里静默消失。
   * 这里保留当前被屏蔽的标签，既给就地"撤销"，也在刷片页提供集中管理入口。
   */
  const [blockedRecommendationTags, setBlockedRecommendationTags] = useState<string[]>([]);
  const restoreBlockedTags = useCallback((tags: string[]) => {
    const clean = Array.from(new Set(tags.filter(Boolean)));
    if (!clean.length) return;
    void restoreRecommendationBlock({ tags: clean })
      .then(() => {
        setBlockedRecommendationTags((current) => current.filter((tag) => !clean.includes(tag)));
        setMessage(`已恢复 ${clean.length} 个标签，带这些标签的影片会重新进入推荐流。`);
      })
      .catch((error) => setMessage(error instanceof Error ? error.message : "恢复屏蔽标签失败。", "error"));
  }, [setMessage]);
  const handleTagsDismissed = useCallback((tags: string[]) => {
    const clean = Array.from(new Set(tags.filter(Boolean)));
    if (!clean.length) return;
    setBlockedRecommendationTags((current) => Array.from(new Set([...current, ...clean])));
    // 误点是最常见的场景：提示条上直接给一次撤销，不必去找管理入口。
    notify(
      `已屏蔽这些标签：${clean.slice(0, 3).join("、")}${clean.length > 3 ? " 等" : ""}，带它们的影片不再进入推荐。`,
      "warning",
      { label: "撤销", run: () => restoreBlockedTags(clean) },
    );
  }, [notify, restoreBlockedTags]);

  /** 手动重试分析失败的影片（否则只能等 1 小时退避，且失败状态在队列跑完后会消失）。 */
  const retryRecommendationAnalysis = useCallback(() => {
    void retryRecommendationFailures()
      .then(async (result) => {
        setMessage(
          result.cleared ? `已重新排队 ${result.cleared} 部影片的片段分析。` : "没有需要重试的影片。",
          result.cleared ? "info" : "warning",
        );
        setRecommendationAnalysis(await loadRecommendationFeedStatus());
      })
      .catch((error) => {
        setMessage(error instanceof Error ? error.message : "重试失败项失败。", "error");
      });
  }, [setMessage]);

  /** 刷片分析的显式控制：全库升级 / 暂停 / 继续 / 取消。 */
  const controlRecommendationAnalysis = useCallback((action: RecommendationAnalysisAction) => {
    void controlRecommendationAnalysisApi(action)
      .then((status) => setRecommendationAnalysis(status))
      .catch((error) => {
        setMessage(error instanceof Error ? error.message : "刷片分析操作失败。", "error");
      });
  }, [setMessage]);
  const toggleRecommendationAnalysisPause = useCallback(() => {
    controlRecommendationAnalysis(recommendationAnalysis?.paused ? "resume" : "pause");
  }, [controlRecommendationAnalysis, recommendationAnalysis?.paused]);
  const startRecommendationUpgrade = useCallback(() => {
    controlRecommendationAnalysis("upgrade");
  }, [controlRecommendationAnalysis]);

  useEffect(() => {
    let cancelled = false;
    const syncStatus = () => loadRecommendationFeedStatus()
      .then((status) => {
        if (!cancelled) setRecommendationAnalysis(status);
      })
      .catch(() => undefined);
    void syncStatus();
    if (!isRecommendationAnalysisActive) return () => { cancelled = true; };
    const intervalId = window.setInterval(syncStatus, 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isRecommendationAnalysisActive]);

  /**
   * 看图阅读页看不到图集列表工具栏的状态行，而阅读页又不允许浮层遮挡图片，
   * 所以阅读中产生的图集状态（收藏/标记已读/进度保存失败）镜像到提示条，由阅读器顶栏中部显示。
   * 只在阅读页生效，避免与列表页工具栏的状态行重复。
   */
  const lastReaderStatusRef = useRef<{ view: string; message: string }>({ view: "", message: "" });
  useEffect(() => {
    const previous = lastReaderStatusRef.current;
    lastReaderStatusRef.current = { view: activeView, message: photoAlbumMessage };
    // 只在阅读页内出现的新状态才提示：刚进入阅读页时不要把列表页留下的旧状态又弹一遍。
    if (activeView !== "photoViewer" || previous.view !== "photoViewer") return;
    if (!photoAlbumMessage || photoAlbumMessage === previous.message) return;
    notify(photoAlbumMessage);
  }, [activeView, notify, photoAlbumMessage]);
  const {
    doubleClickFeedback,
    playerOverlayFeedback,
    showDoubleClickFeedback,
    showPlayerOverlayFeedback,
  } = usePlayerFeedbackController();
  const {
    changeVolume,
    isMuted,
    setMuted,
    setVolume,
    toggleMute,
    volume,
  } = usePlayerVolumeController({
    currentVideoId,
    getDetachedVideo: () => detachedPipVideoRef.current,
    hasLoadedPlayerDataStoreRef,
    initialMuted: playerSettingsRef.current.muted,
    initialVolume: initialVolumeRef.current,
    playerSettingsRef,
    showPlayerOverlayFeedback,
    videoRef,
  });
  const {
    closeMediaRootEditDialog,
    mediaRootEditDialog,
    openMediaRootEditDialog,
    submitMediaRootEdit,
    updateMediaRootEditLabel,
    updateMediaRootEditServerPath,
  } = useMediaRootEditDialog({
    localConfigRef,
    setLocalConfig,
    setMediaRootStatuses,
    setMessage,
  });
  const playbackRuntime = usePlaybackRuntime();
  const duration = usePlaybackDuration(playbackRuntime);
  const isPlaying = usePlaybackPlaying(playbackRuntime);
  const setCurrentTime = playbackRuntime.setCurrentTime;
  const setDuration = playbackRuntime.setDuration;
  const setIsPlaying = playbackRuntime.setIsPlaying;
  const [playbackRate, setPlaybackRate] = useState(1);
  const [seekStep, setSeekStep] = useState(defaultPlayerPreferences.seekStep);
  const [holdPlaybackRate, setHoldPlaybackRate] = useState(defaultPlayerPreferences.holdPlaybackRate);
  const [isHoldSpeedActive, setIsHoldSpeedActive] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(defaultPlayerPreferences.playbackMode);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState(16 / 9);
  const [videoRotation, setVideoRotation] = useState(0);
  const [adaptiveColumns, setAdaptiveColumns] = useState<{
    playerWidth: number;
    playerHeight: number;
    playlistWidth: number;
  } | null>(null);
  const [playlistWidthOverride, setPlaylistWidthOverride] = useState<number | null>(null);
  const [isPlaylistCollapsed, setIsPlaylistCollapsed] = useState(false);
  const [isFullscreenPlaylistOpen, setIsFullscreenPlaylistOpen] = useState(false);
  const [activePlaylistArchiveTabId, setActivePlaylistArchiveTabId] = useState("library");
  const [playlistArchiveTabs, setPlaylistArchiveTabs] = useState<PlaylistArchiveTabState[]>([{
    id: "library",
    kind: "library",
    label: "全部片库",
    marker: "库",
    closable: false,
    filter: "all",
    page: 1,
    searchPage: 1,
    query: "",
    ratingMode: null,
    reversed: defaultPlayerPreferences.isPlaylistSortReversed,
    scrollTop: 0,
    sortMode: defaultPlayerPreferences.playlistSortMode,
    tagSelection: null,
  }]);
  const playbackRateRef = useRef(playbackRate);
  const holdPlaybackRateRef = useRef(holdPlaybackRate);
  const isHoldSpeedActiveRef = useRef(isHoldSpeedActive);

  /**
   * 把状态镜像进"给回调读最新值"的 ref。
   *
   * 以前这一段直接写在渲染期（每次渲染都赋值），属于渲染期副作用：渲染可能被丢弃、
   * StrictMode 下会跑两遍（审计文档 E-2）。现在放进 **layout effect**，并且在文件里声明得
   * 比所有读这些 ref 的 effect 都早——layout effect 按声明顺序执行、且全部早于 passive effect，
   * 所以同一提交里读到它们的代码仍然拿到本次渲染的值。
   *
   * 为什么不是普通 `useEffect`：App 里有一个 `useLayoutEffect`（播放元素与当前影片一致性检查）
   * 也读 `currentVideoIdRef`，而 layout effect 整体早于 passive effect 执行，
   * 用 `useEffect` 同步会让它读到上一提交的值。
   *
   * 约束：**渲染期不得读这些 ref**（读了就会差一帧）。唯一一处渲染期读取
   * （`useRatingDialog` 里取评分弹窗的影片名）已经改成直接读 `videos` state。
   */
  useLayoutEffect(() => {
    currentVideoIdRef.current = currentVideoId;
    playbackRateRef.current = playbackRate;
    holdPlaybackRateRef.current = holdPlaybackRate;
    isHoldSpeedActiveRef.current = isHoldSpeedActive;
    isMainVideoLoadingRef.current = isMainVideoLoading;
    videosRef.current = videos;
    subtitlesRef.current = subtitles;
    selectedSubtitleIdRef.current = selectedSubtitleId;
    localConfigRef.current = localConfig;
    videoHighlightsRef.current = videoHighlights;
    videoEditSegmentsRef.current = videoEditSegments;
  });

  const updateSelectedSubtitleId = useCallback((nextSubtitleId: string) => {
    selectedSubtitleIdRef.current = nextSubtitleId;
    setSelectedSubtitleId(nextSubtitleId);
  }, []);

  /** 只保留仍配置在媒体库里的影片：库被移除后缓存里可能还留着它的条目。 */
  const getLibraryVideos = useCallback((items: VideoItem[]) => {
    const libraryRootIds = new Set((localConfigRef.current?.mediaRoots ?? []).map((root) => root.id));
    return items.filter((item) => Boolean(item.mediaRootId && libraryRootIds.has(item.mediaRootId)));
  }, []);

  const activateDuplicateDetectionResult = useCallback((
    items: VideoItem[],
    persisted: PlayerDataStore["duplicateDetection"] = duplicateDetectionRef.current,
  ) => {
    const libraryVideos = getLibraryVideos(items);
    const currentScopeKey = createDuplicateDetectionScopeKey(libraryVideos);
    const applyGroups = (groups: DuplicateVideoGroup[], message: string) => {
      duplicateDetectionRef.current = groups.length
        ? createPersistedDuplicateDetectionResult(groups, message, currentScopeKey)
        : null;
      duplicateVideoGroupsRef.current = groups;
      duplicateDetectionResultScopeKeyRef.current = currentScopeKey;
      duplicateDetectionMessageRef.current = message;
      setDuplicateVideoGroups(groups);
      setDuplicateDetectionResultScopeKey(currentScopeKey);
      setDuplicateDetectionProgress(null);
      setPlaylistPage(1);
      setIsDuplicatePlaylistActive(false);
      setRatingPlaylistMode(null);
      setDuplicateDetectionMessage(message);
    };
    if (!persisted || persisted.scopeKey !== currentScopeKey) {
      applyGroups([], "尚未检测重复视频。");
      return;
    }

    const restoredGroups = rebuildDuplicateVideoGroups(libraryVideos, [{
      id: "persisted",
      severity: "suspicious",
      score: 0,
      reasons: [],
      videos: [],
      pairs: persisted.pairs,
    }]);
    if (!restoredGroups.length) {
      applyGroups([], "尚未检测重复视频。");
      return;
    }

    applyGroups(
      restoredGroups,
      persisted.message || `已恢复上次重复检测结果，发现 ${restoredGroups.length} 组重复或疑似重复视频。`,
    );
  }, [getLibraryVideos]);

  const resetPhotoAlbumObjectUrls = useCallback(() => {
    photoAlbumsRef.current.forEach((album) => {
      album.images.forEach((image) => revokeObjectUrl(image.url));
    });
    revokeObjectUrls(Object.values(photoObjectUrlsStore.read()));
    photoObjectUrlAccessRef.current = {};
    photoObjectUrlMetadataRef.current = {};
    photoImageFilePromisesRef.current = {};
    decodedPhotoImageIdsRef.current.clear();
    photoObjectUrlsStore.apply({});
  }, []);

  const applyCachedPhotoAlbumScan = useCallback((
    cache: CachedPhotoAlbumScan,
    roots: PhotoAlbumLibraryRoot[],
    readableRootIds: ReadonlySet<string>,
  ) => {
    const isServerCache = cache.rootId === serverPhotoAlbumCacheRootId;
    const configuredRootIds = new Set(roots.map((root) => root.id));
    const albums = isServerCache
      ? cache.albums
      : cache.albums.filter((album) => configuredRootIds.has(album.mediaRootId) && readableRootIds.has(album.mediaRootId));
    photoAlbumsRef.current = albums;
    setPhotoAlbums(albums);
    setPhotoAlbumPage(1);
    setPhotoRootStatuses(isServerCache
      ? [{
          id: cache.rootId,
          label: cache.rootName,
          source: "local",
          status: "ready",
          videoCount: albums.length,
          scannedFiles: cache.scannedFiles,
          updatedAt: cache.updatedAt,
        }]
      : roots.map((root) => createPhotoAlbumLibraryRootStatus(
          root,
          albums,
          readableRootIds.has(root.id) ? "ready" : "needsAccess",
          readableRootIds.has(root.id) ? undefined : "需要重新授权浏览器目录。",
        )));
    setHasLoadedPhotoAlbums(true);
    if (isServerCache) {
      setPhotoAlbumMessage(`已加载媒体库缓存，共 ${albums.length} 本相册，正在后台刷新`);
      return;
    }
    const needsAccessCount = roots.length - readableRootIds.size;
    setPhotoAlbumMessage(needsAccessCount
      ? `已加载 ${albums.length} 本相册；${needsAccessCount} 个看图媒体库需要重新授权`
      : `已加载 ${albums.length} 本相册，未重新扫描磁盘`);
  }, []);

  const applyServerPhotoAlbumScan = useCallback((scan: PhotoAlbumScanResponse) => {
    resetPhotoAlbumObjectUrls();
    photoAlbumDirectoriesRef.current = {};
    photoAlbumsRef.current = scan.albums;
    setPhotoAlbums(scan.albums);
    setPhotoAlbumPage(1);
    setPhotoRootStatuses(scan.metadata.mediaRoots);
    setHasLoadedPhotoAlbums(true);
    setPhotoAlbumMessage(scan.albums.length
      ? `已从媒体库加载 ${scan.albums.length} 本相册，扫描 ${scan.scannedFiles} 张图片`
      : "已扫描媒体库，未找到包含图片的图集");
  }, [photoAlbumDirectoriesRef, resetPhotoAlbumObjectUrls]);

  const applyPlayerDataStore = useApplyPlayerDataStore({
    actorProfilesRef,
    actorTagDefinitionsRef,
    activateDuplicateDetectionResult,
    duplicateDetectionRef,
    favoriteVideoIdsRef,
    hasLoadedPlayerDataStoreRef,
    libraryMetadataRef,
    playerPreferencesRef,
    playerSettingsRef,
    progressStoreRef,
    setActorProfiles,
    setActorTagDefinitions,
    setFavoriteVideoIds,
    setHiddenVideoTags,
    setHoldPlaybackRate,
    setIsCinemaMode,
    setIsPlaylistSortReversed,
    setPlaylistPage,
    setPlaylistPageSize,
    setPlaylistSortMode,
    setPlaybackMode,
    setProgressStore,
    setSeekStep,
    setShortcuts,
    setSkipFolderAccessPrompt,
    setStartFromHighEnergy,
    setSubtitleStyle,
    setTagMergeDecisions,
    setTheme,
    setVideoComments,
    setVideoEditSegments,
    setVideoHighlights,
    setVideoRatings,
    setVideoTags,
    setVideoActorOverrides,
    setMuted,
    setVolume,
    setWatchActivityRevision,
    tagMergeDecisionsRef,
    videoCommentsRef,
    videoEditSegmentsRef,
    videoHighlightsRef,
    videoRatingsRef,
    videosRef,
    videoStatsRef,
    videoTagsRef,
    videoActorOverridesRef,
    watchActivityRef,
  });

  const hydrateDeferredPlayerData = useCallback(async () => {
    if (libraryIdRef.current !== "global" || hasHydratedDeferredPlayerDataRef.current) return;
    deferredPlayerDataPromiseRef.current ??= (async () => {
      const deferred = await loadGlobalPlayerDeferredData();
      if (libraryIdRef.current !== "global" || hasHydratedDeferredPlayerDataRef.current) return;

      videoHighlightsRef.current = deferred.videoHighlights;
      videoEditSegmentsRef.current = deferred.videoEditSegments;
      duplicateDetectionRef.current = deferred.duplicateDetection ?? null;
      setVideoHighlights(deferred.videoHighlights);
      setVideoEditSegments(deferred.videoEditSegments);
      activateDuplicateDetectionResult(videosRef.current, deferred.duplicateDetection ?? null);

      const restoredEmbeddedSubtitles = await restoreCachedEmbeddedSubtitles(
        deferred.embeddedSubtitles,
        videosRef.current,
        null,
        fetchJson,
      );
      if (restoredEmbeddedSubtitles.length) {
        const restoredIds = new Set(restoredEmbeddedSubtitles.map((subtitle) => subtitle.id));
        const mergedSubtitles = [
          ...subtitlesRef.current.filter((subtitle) => !restoredIds.has(subtitle.id)),
          ...restoredEmbeddedSubtitles,
        ];
        subtitlesRef.current = mergedSubtitles;
        setSubtitles(mergedSubtitles);
      }
      hasHydratedDeferredPlayerDataRef.current = true;
      performance.mark("startup:deferred-data-ready");
    })();
    await deferredPlayerDataPromiseRef.current;
  }, [activateDuplicateDetectionResult, duplicateDetectionRef, libraryIdRef, subtitlesRef, videoEditSegmentsRef, videoHighlightsRef, videosRef]);

  const scanPhotoLibraryRoots = useCallback(async (
    roots: PhotoAlbumLibraryRoot[],
    options?: { background?: boolean; retainExisting?: boolean; preserveExistingOnFailure?: boolean },
  ) => {
    const scannedRootIds = new Set(roots.map((root) => root.id));
    if (!options?.background) setIsPhotoAlbumsLoading(true);
    setPhotoAlbumMessage(roots.length > 1 ? "正在刷新全部看图媒体库..." : "正在扫描看图媒体库...");
    const fullCachedScan = options?.retainExisting
      ? await loadCachedPhotoAlbumScan({ includeImages: true })
      : null;
    const retainedAlbums = options?.retainExisting
      ? (fullCachedScan?.albums ?? photoAlbumsRef.current).filter((album) => !scannedRootIds.has(album.mediaRootId))
      : [];
    const retainedStatuses = options?.retainExisting
      ? photoRootStatuses.filter((status) => !scannedRootIds.has(status.id))
      : [];
    const nextAlbums = [...retainedAlbums];
    const nextStatuses = [...retainedStatuses];
    const nextDirectories = options?.retainExisting ? { ...photoAlbumDirectoriesRef.current } : {};
    const rootsWithoutWriteAccess = new Set<string>();
    scannedRootIds.forEach((rootId) => delete nextDirectories[rootId]);

    try {
      // 多 root 并行扫描（限 3 路），按 root 原顺序汇总结果；单 root 失败不影响其他
      const photoRootScanConcurrency = 3;
      const rootScanResults = new Array<{ scan?: Awaited<ReturnType<typeof collectPhotoAlbumsFromDirectory>>; status: PlayerMediaRootStatus }>(roots.length);
      let nextRootIndex = 0;
      const rootScanWorker = async () => {
        while (nextRootIndex < roots.length) {
          const index = nextRootIndex;
          nextRootIndex += 1;
          const root = roots[index];
          if (!root.directory || !(await hasDirectoryWritePermission(root.directory))) {
            if (root.directory) rootsWithoutWriteAccess.add(root.id);
            rootScanResults[index] = {
              status: createPhotoAlbumLibraryRootStatus(root, [], "needsAccess", "需要重新授权浏览器目录。"),
            };
            continue;
          }
          nextDirectories[root.id] = root.directory;
          try {
            const scan = await collectPhotoAlbumsFromDirectory(root.directory, {
              rootId: root.id,
              rootLabel: root.label,
            });
            rootScanResults[index] = {
              scan,
              status: createPhotoAlbumLibraryRootStatus(root, scan.albums, "ready"),
            };
          } catch (error) {
            rootScanResults[index] = {
              status: createPhotoAlbumLibraryRootStatus(
                root,
                [],
                "error",
                error instanceof Error ? error.message : "扫描看图文件夹失败。",
              ),
            };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(photoRootScanConcurrency, roots.length) }, () => rootScanWorker()));
      for (let index = 0; index < rootScanResults.length; index += 1) {
        const result = rootScanResults[index];
        if (result.scan) nextAlbums.push(...result.scan.albums);
        else if (options?.preserveExistingOnFailure) {
          nextAlbums.push(...(fullCachedScan?.albums ?? photoAlbumsRef.current)
            .filter((album) => album.mediaRootId === roots[index].id));
        }
        nextStatuses.push(result.status);
      }

      nextAlbums.sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, "zh-Hans-CN", { numeric: true }));
      if (rootsWithoutWriteAccess.size) {
        const storedRoots = await readPhotoAlbumLibraryRoots();
        const nextStoredRoots = storedRoots.map((root) => rootsWithoutWriteAccess.has(root.id)
          ? { ...root, directory: undefined }
          : root);
        await writePhotoAlbumLibraryRoots(nextStoredRoots).catch(() => undefined);
        setPhotoLibraryRoots(nextStoredRoots);
      }
      resetPhotoAlbumObjectUrls();
      photoAlbumDirectoriesRef.current = nextDirectories;
      photoAlbumsRef.current = nextAlbums;
      setPhotoAlbums(nextAlbums);
      setPhotoRootStatuses(nextStatuses);
      setPhotoAlbumPage(1);
      setHasLoadedPhotoAlbums(true);
      await saveCachedPhotoAlbumScan(createCachedPhotoAlbumLibraryScan(nextAlbums)).catch(() => undefined);
      const failedCount = nextStatuses.filter((status) => status.status !== "ready").length;
      setPhotoAlbumMessage(failedCount
        ? `已加载 ${nextAlbums.length} 本相册；${failedCount} 个看图媒体库不可用`
        : `已从 ${nextStatuses.length} 个看图媒体库加载 ${nextAlbums.length} 本相册`);
    } finally {
      if (!options?.background) setIsPhotoAlbumsLoading(false);
    }
  }, [photoAlbumDirectoriesRef, photoRootStatuses, resetPhotoAlbumObjectUrls]);

  const choosePhotoAlbumDirectory = useCallback(async () => {
    if (isPhotoAlbumsLoading) return;
    if (!window.showDirectoryPicker) {
      setPhotoAlbumMessage("当前浏览器不支持无上传确认的文件夹选择，请使用支持 File System Access API 的浏览器。");
      return;
    }

    try {
      const directory = await window.showDirectoryPicker({ mode: "readwrite" });
      if (!(await hasDirectoryWritePermission(directory))) {
        setPhotoAlbumMessage("看图媒体库需要文件夹写入权限，以支持删除图片。");
        return;
      }

      let existingRoot: PhotoAlbumLibraryRoot | undefined;
      for (const root of photoLibraryRoots) {
        if (root.directory === directory || (root.directory?.isSameEntry && await root.directory.isSameEntry(directory).catch(() => false))) {
          existingRoot = root;
          break;
        }
      }
      if (existingRoot) {
        const shouldRescan = await requestExistingMediaRootRescan(directory.name, existingRoot.label, "photo");
        if (!shouldRescan) {
          setPhotoAlbumMessage("已取消重新扫描看图媒体库");
          return;
        }
        const nextRoot = { ...existingRoot, basename: directory.name, directory };
        const nextRoots = photoLibraryRoots.map((root) => root.id === nextRoot.id ? nextRoot : root);
        setPhotoLibraryRoots(nextRoots);
        await writePhotoAlbumLibraryRoots(nextRoots);
        await scanPhotoLibraryRoots([nextRoot], { retainExisting: true });
        return;
      }

      const label = (await requestMediaRootLabel(directory.name, "photo"))?.trim();
      if (!label) {
        setPhotoAlbumMessage("已取消添加看图媒体库");
        return;
      }
      const nextRoot = createPhotoAlbumLibraryRoot(directory, label);
      const nextRoots = [...photoLibraryRoots, nextRoot];
      setPhotoLibraryRoots(nextRoots);
      await writePhotoAlbumLibraryRoots(nextRoots);
      await scanPhotoLibraryRoots([nextRoot], { retainExisting: true });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setPhotoAlbumMessage("已取消选择看图文件夹。");
      } else {
        setPhotoAlbumMessage("选择看图文件夹失败，请确认浏览器权限后重试。");
      }
    }
  }, [
    isPhotoAlbumsLoading,
    photoLibraryRoots,
    requestExistingMediaRootRescan,
    requestMediaRootLabel,
    scanPhotoLibraryRoots,
  ]);

  const refreshPhotoAlbumDirectory = useCallback(async () => {
    if (isPhotoAlbumsLoading) return;
    if (!photoLibraryRoots.length) {
      setIsPhotoAlbumsLoading(true);
      setPhotoAlbumMessage("正在扫描媒体库看图资源...");
      try {
        const scan = await loadServerPhotoAlbumScan(fetchJson);
        if (hasReadyPhotoAlbumRoot(scan)) applyServerPhotoAlbumScan(scan);
        else {
          setPhotoRootStatuses(scan.metadata.mediaRoots);
          setPhotoAlbumMessage("媒体库暂无可直接访问的看图目录，请新增看图媒体库。");
        }
      } catch (error) {
        setPhotoAlbumMessage(error instanceof Error ? error.message : "扫描媒体库看图资源失败。");
      } finally {
        setIsPhotoAlbumsLoading(false);
      }
      return;
    }
    await scanPhotoLibraryRoots(photoLibraryRoots);
  }, [applyServerPhotoAlbumScan, isPhotoAlbumsLoading, photoLibraryRoots, scanPhotoLibraryRoots]);

  const reauthorizePhotoLibraryRoot = useCallback(async (root: PhotoAlbumLibraryRoot) => {
    if (isPhotoAlbumsLoading) return;
    if (!window.showDirectoryPicker) {
      setPhotoAlbumMessage("当前浏览器不支持文件夹重新授权，请使用支持 File System Access API 的浏览器。");
      return;
    }
    try {
      const directory = await window.showDirectoryPicker({ mode: "readwrite" });
      const isSameDirectory = root.directory?.isSameEntry
        ? await root.directory.isSameEntry(directory).catch(() => false)
        : directory.name === root.basename;
      if (!isSameDirectory) {
        setPhotoAlbumMessage(`请选择原文件夹“${root.basename}”。`);
        return;
      }
      if (!(await hasDirectoryWritePermission(directory))) {
        setPhotoAlbumMessage(`“${root.label}”仍缺少写入权限。`);
        return;
      }
      const nextRoot = { ...root, basename: directory.name, directory };
      const nextRoots = photoLibraryRoots.map((item) => item.id === root.id ? nextRoot : item);
      setPhotoLibraryRoots(nextRoots);
      await writePhotoAlbumLibraryRoots(nextRoots);
      await scanPhotoLibraryRoots([nextRoot], { retainExisting: true });
    } catch (error) {
      setPhotoAlbumMessage(error instanceof DOMException && error.name === "AbortError"
        ? "已取消重新授权看图媒体库。"
        : "重新授权看图媒体库失败，请重试。");
    }
  }, [isPhotoAlbumsLoading, photoLibraryRoots, scanPhotoLibraryRoots]);

  const confirmRemovePhotoLibraryRoot = useCallback(async () => {
    if (!photoMediaRootRemoveCandidate || isPhotoMediaRootRemovePending) return;
    setIsPhotoMediaRootRemovePending(true);
    try {
      const removedRoot = photoMediaRootRemoveCandidate;
      const removedSelectedAlbum = photoAlbumsRef.current.find((album) => album.id === selectedPhotoAlbumId);
      const nextRoots = photoLibraryRoots.filter((root) => root.id !== removedRoot.id);
      const nextAlbums = photoAlbumsRef.current.filter((album) => album.mediaRootId !== removedRoot.id);
      const fullCachedScan = await loadCachedPhotoAlbumScan({ includeImages: true });
      const nextCachedAlbums = (fullCachedScan?.albums ?? photoAlbumsRef.current)
        .filter((album) => album.mediaRootId !== removedRoot.id);
      await writePhotoAlbumLibraryRoots(nextRoots);
      resetPhotoAlbumObjectUrls();
      const nextDirectories = { ...photoAlbumDirectoriesRef.current };
      delete nextDirectories[removedRoot.id];
      photoAlbumDirectoriesRef.current = nextDirectories;
      photoAlbumsRef.current = nextAlbums;
      setPhotoLibraryRoots(nextRoots);
      setPhotoAlbums(nextAlbums);
      setPhotoRootStatuses((current) => current.filter((status) => status.id !== removedRoot.id));
      setPhotoAlbumPage(1);
      if (removedSelectedAlbum?.mediaRootId === removedRoot.id) {
        setSelectedPhotoAlbumId(null);
        setCurrentPhotoIndex(0);
        navigateAppRoute({ kind: "photos" }, { replace: true });
      }
      await saveCachedPhotoAlbumScan(createCachedPhotoAlbumLibraryScan(nextCachedAlbums)).catch(() => undefined);
      setPhotoMediaRootRemoveCandidate(null);
      setPhotoAlbumMessage(`已移除看图媒体库“${removedRoot.label}”，未删除本地文件。`);
    } catch (error) {
      setPhotoAlbumMessage(error instanceof Error ? error.message : "移除看图媒体库失败。");
    } finally {
      setIsPhotoMediaRootRemovePending(false);
    }
  }, [
    isPhotoMediaRootRemovePending,
    photoAlbumDirectoriesRef,
    photoLibraryRoots,
    photoMediaRootRemoveCandidate,
    resetPhotoAlbumObjectUrls,
    selectedPhotoAlbumId,
    navigateAppRoute,
  ]);

  useEffect(() => {
    const shouldLoadForPhotoView = activeView === "photos" || activeView === "photoViewer";
    if (!shouldLoadForPhotoView || hasLoadedPhotoAlbums || isPhotoAlbumsLoading || photoAlbumAutoLoadAttemptedRef.current) return;
    photoAlbumAutoLoadAttemptedRef.current = true;
    setIsPhotoAlbumsLoading(true);
    setPhotoAlbumMessage("正在恢复看图媒体库...");
    void (async () => {
      try {
        const rootsPromise = readPhotoAlbumLibraryRoots();
        const cachedScanPromise = loadCachedPhotoAlbumScan();
        const storePromise = loadPhotoAlbumStore().catch(() => ({
          version: 1,
          favorites: [],
          progress: {},
          coverImageByAlbumId: {},
          albumTags: {},
          preferences: defaultPhotoAlbumPreferences,
        }));
        const [roots, cachedScan] = await Promise.all([rootsPromise, cachedScanPromise]);
        const configuredRootIds = new Set(roots.map((root) => root.id));
        const isServerCache = cachedScan?.rootId === serverPhotoAlbumCacheRootId;
        const hasConfiguredCache = Boolean(cachedScan && (
          isServerCache
          || cachedScan.rootId === "browser-photo-libraries"
          || roots.some((root) => root.id === cachedScan.rootId)
          || cachedScan.albums.some((album) => configuredRootIds.has(album.mediaRootId))
        ));
        if (cachedScan && hasConfiguredCache) {
          applyCachedPhotoAlbumScan(cachedScan, roots, configuredRootIds);
        }
        const [permissionResults, store] = await Promise.all([Promise.all(roots.map(async (root) => ({
          root,
          canRead: Boolean(root.directory && await hasDirectoryWritePermission(root.directory)),
        }))), storePromise]);
        applyPhotoAlbumStore(store);
        const restoredRoots = permissionResults.map(({ root, canRead }) => canRead ? root : { ...root, directory: undefined });
        if (restoredRoots.some((root, index) => root.directory !== roots[index].directory)) {
          await writePhotoAlbumLibraryRoots(restoredRoots).catch(() => undefined);
        }
        setPhotoLibraryRoots(restoredRoots);
        const readableRootIds = new Set(permissionResults.filter((item) => item.canRead).map((item) => item.root.id));
        photoAlbumDirectoriesRef.current = Object.fromEntries(permissionResults.flatMap(({ root, canRead }) =>
          canRead && root.directory ? [[root.id, root.directory]] : []));
        if (!roots.length) {
          photoAlbumDirectoriesRef.current = {};
          if (cachedScan && isServerCache) {
            window.requestAnimationFrame(() => {
              window.setTimeout(() => {
                void loadServerPhotoAlbumScan(fetchJson).then((scan) => {
                  if (hasReadyPhotoAlbumRoot(scan)) applyServerPhotoAlbumScan(scan);
                }).catch(() => undefined);
              }, 0);
            });
            return;
          }
          const serverScan = await loadServerPhotoAlbumScan(fetchJson).catch(() => null);
          if (serverScan && hasReadyPhotoAlbumRoot(serverScan)) {
            applyServerPhotoAlbumScan(serverScan);
            return;
          }
          setPhotoRootStatuses(serverScan?.metadata.mediaRoots ?? []);
          setHasLoadedPhotoAlbums(true);
          setPhotoAlbumMessage("新增一个看图媒体库后开始扫描图片。");
          return;
        }
        if (cachedScan && hasConfiguredCache) {
          setPhotoRootStatuses(restoredRoots.map((root) => createPhotoAlbumLibraryRootStatus(
            root,
            cachedScan.albums,
            readableRootIds.has(root.id) ? "ready" : "needsAccess",
            readableRootIds.has(root.id) ? undefined : "需要重新授权浏览器目录。",
          )));
          window.requestAnimationFrame(() => {
            window.setTimeout(() => {
              void scanPhotoLibraryRoots(restoredRoots, {
                background: true,
                preserveExistingOnFailure: true,
              }).catch((error) => {
                setPhotoAlbumMessage(error instanceof Error ? error.message : "后台刷新看图媒体库失败，请重试。");
              });
            }, 0);
          });
          return;
        }
        await scanPhotoLibraryRoots(restoredRoots);
      } catch (error) {
        setPhotoAlbumMessage(error instanceof Error ? error.message : "读取已保存的看图媒体库失败，请重新选择。");
      } finally {
        setIsPhotoAlbumsLoading(false);
      }
    })();
  }, [
    activeView,
    applyCachedPhotoAlbumScan,
    applyPhotoAlbumStore,
    applyServerPhotoAlbumScan,
    hasLoadedPhotoAlbums,
    isPhotoAlbumsLoading,
    scanPhotoLibraryRoots,
  ]);

  const configuredMediaRoots = useMemo(
    () => localConfig?.mediaRoots ?? [],
    [localConfig],
  );
  const mediaRootLabelsById = useMemo(
    () => Object.fromEntries((localConfig?.mediaRoots ?? []).map((root) => [root.id, root.label])),
    [localConfig],
  );
  const videoById = useMemo(() => new Map(videos.map((video) => [video.id, video])), [videos]);
  const configuredMediaRootIds = useMemo(
    () => createMediaRootIdSet(configuredMediaRoots),
    [configuredMediaRoots],
  );
  const libraryVideos = useMemo(
    () => filterVideosByMediaRootIds(videos, configuredMediaRootIds),
    [configuredMediaRootIds, videos],
  );
  const currentDuplicateDetectionScopeKey = useMemo(
    () => createDuplicateDetectionScopeKey(libraryVideos),
    [libraryVideos],
  );
  const isDuplicateDetectionResultCurrent = Boolean(
    duplicateDetectionResultScopeKey && duplicateDetectionResultScopeKey === currentDuplicateDetectionScopeKey,
  );
  const activeDuplicateVideoGroups = useMemo(
    () => (isDuplicateDetectionResultCurrent ? duplicateVideoGroups : []),
    [duplicateVideoGroups, isDuplicateDetectionResultCurrent],
  );
  const libraryMediaRootStatuses = useMemo(
    () => filterMediaRootStatusesByMediaRootIds(mediaRootStatuses, configuredMediaRootIds),
    [configuredMediaRootIds, mediaRootStatuses],
  );
  // 首页媒体库卡片那一行「库外文件 N 个」：数字来自最近一次扫描结果。
  // 没扫过就没有这个字段——显示「扫描后可见」，不能拿 0 冒充"没有库外文件"。
  const cleanupEntry = useMemo(() => {
    const statuses = libraryMediaRootStatuses.filter((status) => typeof status.outOfLibrary?.count === "number");
    if (!statuses.length) return null;
    const count = statuses.reduce((sum, status) => sum + (status.outOfLibrary?.count ?? 0), 0);
    const bytes = statuses.reduce((sum, status) => sum + (status.outOfLibrary?.bytes ?? 0), 0);
    return {
      count,
      bytes,
      isComplete: statuses.every((status) => status.status === "ready"),
      formattedBytes: formatCleanupBytes(bytes),
    };
  }, [libraryMediaRootStatuses]);
  // 演员元数据逐视频缓存：大媒体库上每次收藏/标签变化都会触发全量重算
  // （2 万视频约 1 秒），缓存命中后同一依赖变化的遍历只需约 12ms。
  // 失效口径按数据源**引用**比较（见 actorUtils 的 identity），
  // 不再在渲染期维护自增版本号——那是渲染期副作用（审计文档 E-2）。
  const actorMetadataResolverRef = useRef(createVideoActorMetadataResolver());
  const actorMetadataIdentity = useMemo(
    () => [actorProfiles, actorTagDefinitions, videoActorOverrides] as const,
    [actorProfiles, actorTagDefinitions, videoActorOverrides],
  );

  const resolveVideoActorMetadata = useCallback(
    (video: VideoItem) => actorMetadataResolverRef.current({
      video,
      profiles: actorProfiles,
      tagDefinitions: actorTagDefinitions,
      overrides: videoActorOverrides,
      tags: videoTags[video.id] ?? [],
      identity: actorMetadataIdentity,
    }),
    [actorMetadataIdentity, actorProfiles, actorTagDefinitions, videoActorOverrides, videoTags],
  );
  /** 单部影片的演员归属：播放器、标签编辑与"自动演员"预览共用同一份解析参数。 */
  const resolveActorsForVideo = useCallback(
    (video: VideoItem | null, overrides: VideoActorOverrideStore = {}) => (
      video
        ? resolveVideoActors({
          video,
          profiles: actorProfiles,
          videoTags,
          actorTagDefinitions,
          videoActorOverrides: overrides,
        })
        : { actorIds: [] as string[], source: null }
    ),
    [actorProfiles, actorTagDefinitions, videoTags],
  );

  const videoActorSearchMetadata = useMemo(() => {
    const metadata: Record<string, VideoActorMetadata> = {};
    libraryVideos.forEach((video) => {
      metadata[video.id] = resolveVideoActorMetadata(video);
    });
    return metadata;
  }, [libraryVideos, resolveVideoActorMetadata]);
  const videoActorTags = useMemo(
    () => Object.fromEntries(Object.entries(videoActorSearchMetadata).map(([videoId, metadata]) => [videoId, metadata.names])),
    [videoActorSearchMetadata],
  );
  // “演员名称”排序与分组只看第一位演员：同一影片不会在播放列表里出现多次，
  // 列表索引、播放队列与分页计数才能保持一份唯一的影片清单。
  const primaryActorNameByVideoId = useMemo(
    () => {
      const map = new Map<string, string>();
      Object.entries(videoActorTags).forEach(([videoId, names]) => {
        const primaryName = names[0];
        if (primaryName) map.set(videoId, primaryName);
      });
      return map;
    },
    [videoActorTags],
  );
  const playlistVideos = useMemo(
    () =>
      getSortedVideos(
        libraryVideos,
        playlistSortMode,
        isPlaylistSortReversed,
        videoStatsRef.current,
        primaryActorNameByVideoId,
        videoRatings,
      ),
    [isPlaylistSortReversed, libraryVideos, playlistSortMode, primaryActorNameByVideoId, videoRatings, videoStatsRevision],
  );
  const ratingFilterLabel = getRatingFilterLabel(ratingFilterOperator, ratingFilterThreshold);
  const ratingPlaylistVideos = useMemo(
    () =>
      filterRatingPlaylistVideos(
        playlistVideos,
        videoRatings,
        ratingPlaylistMode,
        ratingFilterOperator,
        ratingFilterThreshold,
      ),
    [playlistVideos, ratingFilterOperator, ratingFilterThreshold, ratingPlaylistMode, videoRatings],
  );
  // 系列标题索引在播放期间必须保持身份稳定：播放进度每 5 秒落一次库会让 playlistVideos 换新数组，
  // 索引跟着换身份就会一路推到搜索记录集与 worker（右侧搜索结果于是周期性重建）。值没变就沿用旧 Map。
  //
  // 这里**故意**在 useMemo 体内回写 ref（审计文档 E-2 的唯一例外）：回写是"下一轮比较"的输入，
  // 是这个身份稳定机制的组成部分；挪出 memo 也只是把渲染期写入换个位置，并不会变得更纯。
  const seriesTitleByVideoIdRef = useRef<Map<string, string> | null>(null);
  const seriesTitleByVideoId = useMemo(() => {
    const titles = createStableSeriesTitleByVideoId(libraryVideos, seriesTitleByVideoIdRef.current);
    seriesTitleByVideoIdRef.current = titles;
    return titles;
  }, [libraryVideos]);
  const currentVideo = useMemo(
    () => (currentVideoId ? videoById.get(currentVideoId) ?? null : null),
    [currentVideoId, videoById],
  );
  const systemVideoTags = useMemo(
    () => buildSubtitleSystemVideoTags(videos, subtitles),
    [subtitles, videos],
  );
  const hiddenVideoTagKeys = useMemo(() => createHiddenTagKeySet(hiddenVideoTags), [hiddenVideoTags]);
  // 已删除标签的过滤只做一次（用户标签那一层），系统标签（中文字幕）不参与隐藏：
  // 所有展示/统计/搜索都读 effectiveVideoTags，因此一处过滤即可全站生效。
  const visibleVideoTags = useMemo(
    () => filterHiddenVideoTags(videoTags, hiddenVideoTagKeys),
    [hiddenVideoTagKeys, videoTags],
  );
  const effectiveVideoTags = useMemo(
    () => mergeVideoTagStores(visibleVideoTags, systemVideoTags),
    [systemVideoTags, visibleVideoTags],
  );
  const currentVideoSourceChoice = currentVideo?.playability?.compatibleUrl
    ? playbackSourceChoices[currentVideo.id] ?? "compatible"
    : "original";
  const currentVideoPlaybackUrl = currentVideo ? getPlayableVideoUrl(currentVideo, currentVideoSourceChoice) : "";
  const currentVideoHasCompatibleMedia = Boolean(currentVideo?.playability?.compatibleUrl);
  const currentVideoEffectiveTags = currentVideo ? effectiveVideoTags[currentVideo.id] ?? [] : [];
  const currentVideoRating = currentVideo ? videoRatings[currentVideo.id] : undefined;
  const currentVideoResolvedActors = useMemo(
    () => resolveActorsForVideo(currentVideo, videoActorOverrides),
    [currentVideo, resolveActorsForVideo, videoActorOverrides],
  );
  const tagEditorVideo = tagEditorVideoId ? videoById.get(tagEditorVideoId) ?? null : currentVideo;
  const tagEditorTags = tagEditorVideo ? videoTags[tagEditorVideo.id] ?? [] : [];
  const tagEditorSystemTags = tagEditorVideo ? systemVideoTags[tagEditorVideo.id] ?? [] : [];
  const tagEditorResolvedActors = useMemo(
    () => resolveActorsForVideo(tagEditorVideo, videoActorOverrides),
    [resolveActorsForVideo, tagEditorVideo, videoActorOverrides],
  );
  const tagEditorAutomaticActors = useMemo(
    () => resolveActorsForVideo(tagEditorVideo),
    [resolveActorsForVideo, tagEditorVideo],
  );
  const tagDialogDraft = useTagDialogDraft({
    actorProfiles,
    actorTagDefinitions,
    automaticActorIds: tagEditorAutomaticActors.actorIds,
    currentActorIds: tagEditorResolvedActors.actorIds,
    currentActorMode: tagEditorVideo && videoActorOverrides[tagEditorVideo.id] ? "manual" : "automatic",
    currentTags: tagEditorTags,
    isOpen: isTagDialogOpen,
    systemTags: tagEditorSystemTags,
    videoId: tagEditorVideo?.id ?? "",
  });
  const tagEditorDraftTags = useMemo(
    () => tagDialogDraft.draftUserTags.map((tag) => tag.label),
    [tagDialogDraft.draftUserTags],
  );
  const tagEditorNfoActorIds = useMemo(() => {
    if (!tagEditorVideo) return [];
    const aliasIndex = createActorAliasIndex(tagDialogDraft.draftActorProfiles);
    return Array.from(new Set((tagEditorVideo.actorHints?.names ?? [])
      .map((name) => aliasIndex.get(normalizeActorKey(name)))
      .filter((actorId): actorId is string => Boolean(actorId))));
  }, [tagDialogDraft.draftActorProfiles, tagEditorVideo]);
  const nfoTagCandidates = useMemo(() => createNfoTagCandidates({
    metadata: tagEditorVideo?.nfoMetadata,
    currentTags: tagEditorDraftTags,
    systemTags: tagEditorSystemTags,
  }), [tagEditorDraftTags, tagEditorSystemTags, tagEditorVideo]);
  const currentActorAliasIndex = useMemo(() => createActorAliasIndex(tagDialogDraft.draftActorProfiles), [tagDialogDraft.draftActorProfiles]);
  const isKnownActorName = useCallback(
    (name: string) => currentActorAliasIndex.has(normalizeActorKey(name)),
    [currentActorAliasIndex],
  );
  const persistActorState = useCallback((
    nextProfiles: ActorProfileStore,
    nextDefinitions: ActorTagDefinitionStore,
    nextOverrides: VideoActorOverrideStore,
  ) => {
    actorProfilesRef.current = nextProfiles;
    actorTagDefinitionsRef.current = nextDefinitions;
    videoActorOverridesRef.current = nextOverrides;
    setActorProfiles(nextProfiles);
    setActorTagDefinitions(nextDefinitions);
    setVideoActorOverrides(nextOverrides);
    // 返回是否真的落盘：批量指定失败时要保留用户的选择，不能清空后再让用户重选一遍。
    return saveCurrentPlayerDataStore({
      actorProfiles: nextProfiles,
      actorTagDefinitions: nextDefinitions,
      videoActorOverrides: nextOverrides,
    }).then(() => true).catch(() => {
      setMessage("演员数据保存失败。", "error");
      return false;
    });
  }, [actorProfilesRef, actorTagDefinitionsRef, saveCurrentPlayerDataStore, videoActorOverridesRef]);
  const actorProfileSync = useActorProfileSync({
    enabled: hasInitialMediaLoadSettled,
    profilesRef: actorProfilesRef,
    onProfilesMerged: (nextProfiles) => persistActorState(
      nextProfiles,
      actorTagDefinitionsRef.current,
      videoActorOverridesRef.current,
    ),
  });
  const addTagEditorActorTags = useCallback((tags: string[], force = false) => {
    if (!tagEditorVideo) return;
    const actorTags = force
      ? tags
      : tags.filter(isKnownActorName);
    if (!actorTags.length) return;
    tagDialogDraft.addActorNames(actorTags);
  }, [isKnownActorName, tagDialogDraft, tagEditorVideo]);
  const {
    activeTagInputSegment,
    activeTagSuggestionId,
    addTagsToCurrentVideo,
    addNfoTagsToCurrentVideo,
    allTags,
    applyTagMergeSuggestion,
    commonTags,
    hasActorTagSuggestions,
    keepTagMergeSuggestion,
    recentTags,
    removeTagFromCurrentVideo,
    resolvedActiveTagSuggestionIndex,
    submitActorNameAsNewTag,
    submitActorNameSuggestion,
    submitTagInput,
    submitTagInputSuggestion,
    tagInputSuggestions,
  } = useVideoTagController({
    activeTagSuggestionIndex,
    actorProfiles: tagDialogDraft.draftActorProfiles,
    currentVideo: tagEditorVideo,
    currentVideoTags: tagEditorDraftTags,
    isTagDialogOpen,
    isTagInputActor,
    isTagSuggestionLoading,
    isKnownActorName,
    localConfig,
    onMarkActorTags: addTagEditorActorTags,
    onRemoveDraftTag: tagDialogDraft.removeTag,
    onReplaceDraftTags: tagDialogDraft.replaceUserTags,
    playerPreferencesRef,
    setActiveTagSuggestionIndex,
    setIsTagSuggestionLoading,
    setTagInput,
    setTagMergeDecisions,
    setTagMergePrompt,
    setTagMessage,
    tagInput,
    tagMergeDecisionsRef,
    tagMergePrompt,
    tagUsageVideoTags: effectiveVideoTags,
    videoTags,
    videoTagsRef,
  });
  const saveTagDialogChanges = useCallback(async () => {
    if (!tagEditorVideo || isTagDialogSaving || tagMergePrompt) {
      if (tagMergePrompt) setTagMessage("请先处理相近标签建议，再保存更改。");
      return;
    }
    const { diff } = tagDialogDraft;
    if (!tagDialogDraft.dirty) return;
    setIsTagDialogSaving(true);
    try {
      const nextVideoTags = { ...videoTagsRef.current };
      const nextTags = tagDialogDraft.draftUserTags.map((tag) => tag.label);
      if (nextTags.length) nextVideoTags[tagEditorVideo.id] = nextTags;
      else delete nextVideoTags[tagEditorVideo.id];
      const incomingRecentTags = diff.addedTags.map((tag, index) => ({
        key: tag.key,
        label: tag.label,
        usedAt: Date.now() - index,
      }));
      const incomingRecentKeys = new Set(incomingRecentTags.map((tag) => tag.key));
      const nextRecentVideoTags = [...incomingRecentTags, ...playerPreferencesRef.current.recentVideoTags
        .filter((entry) => !incomingRecentKeys.has(entry.key))].slice(0, 20);
      // 手动加回一个被软删除的标签，就等于"我要它重新显示"：同一笔保存里把它移出隐藏清单。
      const nextHiddenVideoTags = incomingRecentKeys.size
        ? hiddenVideoTags.filter((entry) => !incomingRecentKeys.has(entry.key))
        : hiddenVideoTags;
      const hasHiddenTagChanges = nextHiddenVideoTags.length !== hiddenVideoTags.length;
      const nextPreferences = incomingRecentTags.length || hasHiddenTagChanges
        ? {
            ...playerPreferencesRef.current,
            recentVideoTags: nextRecentVideoTags,
            hiddenVideoTags: nextHiddenVideoTags,
          }
        : playerPreferencesRef.current;
      const hasTagChanges = diff.addedTags.length > 0 || diff.removedTags.length > 0;
      if (hasTagChanges) {
        await saveCurrentPlayerDataStore({ videoTags: nextVideoTags, preferences: nextPreferences });
        videoTagsRef.current = nextVideoTags;
        playerPreferencesRef.current = nextPreferences;
        setVideoTags(nextVideoTags);
        if (hasHiddenTagChanges) setHiddenVideoTags(nextHiddenVideoTags);
        tagDialogDraft.commitTags();
      }

      const hasActorChanges = diff.addedActorIds.length > 0
        || diff.removedActorIds.length > 0
        || diff.actorModeChanged
        || tagDialogDraft.actorDataDirty;
      if (hasActorChanges) {
        const nextOverrides = { ...videoActorOverridesRef.current };
        if (tagDialogDraft.draftActorMode === "manual") {
          nextOverrides[tagEditorVideo.id] = { actorIds: tagDialogDraft.draftActorIds, updatedAt: Date.now() };
        } else {
          delete nextOverrides[tagEditorVideo.id];
        }
        await saveCurrentPlayerDataStore({
          actorProfiles: tagDialogDraft.draftActorProfiles,
          actorTagDefinitions: tagDialogDraft.draftActorTagDefinitions,
          videoActorOverrides: nextOverrides,
        });
        actorProfilesRef.current = tagDialogDraft.draftActorProfiles;
        actorTagDefinitionsRef.current = tagDialogDraft.draftActorTagDefinitions;
        videoActorOverridesRef.current = nextOverrides;
        setActorProfiles(tagDialogDraft.draftActorProfiles);
        setActorTagDefinitions(tagDialogDraft.draftActorTagDefinitions);
        setVideoActorOverrides(nextOverrides);
        tagDialogDraft.commitActors();
      }
      setTagMessage("");
      // 弹窗一关就没有别的回执了：保存成功必须说一声，否则用户分不清"保存成功"和"点空了"。
      const savedParts = [hasTagChanges ? "标签" : "", hasActorChanges ? "演员" : ""].filter(Boolean);
      if (savedParts.length) setMessage(`已保存《${tagEditorVideo.name}》的${savedParts.join("与")}。`);
      setTagInput("");
      setIsTagInputActor(false);
      setTagMergePrompt(null);
      setIsTagDialogOpen(false);
    } catch {
      setTagMessage("保存未完成，请检查项目数据目录后重试。已成功的更改已保留在草稿中。");
    } finally {
      setIsTagDialogSaving(false);
    }
  }, [
    actorProfilesRef,
    actorTagDefinitionsRef,
    hiddenVideoTags,
    isTagDialogSaving,
    playerPreferencesRef,
    saveCurrentPlayerDataStore,
    setActorProfiles,
    setActorTagDefinitions,
    setTagInput,
    setTagMessage,
    setMessage,
    setTagMergePrompt,
    setIsTagInputActor,
    setVideoActorOverrides,
    setVideoTags,
    tagDialogDraft,
    tagEditorVideo,
    tagMergePrompt,
    videoActorOverridesRef,
    videoTagsRef,
  ]);
  // 标签管理里重命名后，正在按这个标签筛出来的播放列表要跟着换 key，
  // 否则播放列表会因为找不到旧 key 而被判成空并自动清掉筛选。
  const handleManagedTagRenamed = useCallback((fromKey: string, toLabel: string) => {
    const toKey = normalizeTagKey(toLabel);
    if (!toKey) return;
    const remap = (entries: TagExplorerSelection["included"]) =>
      entries.map((entry) => (entry.key === fromKey ? { key: toKey, label: toLabel } : entry));
    setTagPlaylistSelection((current) => {
      if (!current) return current;
      const hit = current.included.some((entry) => entry.key === fromKey)
        || current.excluded.some((entry) => entry.key === fromKey);
      if (!hit) return current;
      return { included: remap(current.included), excluded: remap(current.excluded) };
    });
  }, []);
  const tagManager = useVideoTagManager({
    actorTagDefinitions,
    hiddenVideoTags,
    notifyNotice: (text, action) => notify(text, "info", action),
    onTagRenamed: handleManagedTagRenamed,
    playerPreferencesRef,
    saveCurrentPlayerDataStore,
    setHiddenVideoTags,
    setMessage,
    setVideoTags,
    videoTags,
    videoTagsRef,
  });
  const currentVideoSourceAspectRatio = currentVideo?.width && currentVideo.height ? currentVideo.width / currentVideo.height : 9 / 16;
  const normalizedVideoRotation = ((videoRotation % 360) + 360) % 360;
  const isVideoSideways = normalizedVideoRotation === 90 || normalizedVideoRotation === 270;
  const favoritePlaylistVideos = useMemo(
    () => getFavoritePlaylistVideos(playlistVideos, favoriteVideoIds),
    [favoriteVideoIds, playlistVideos],
  );
  const duplicatePlaylistVideos = useMemo(
    () => getDuplicatePlaylistVideos(videos, activeDuplicateVideoGroups),
    [activeDuplicateVideoGroups, videos],
  );
  const duplicatePlaylistMetaByVideoId = useMemo(
    () => createDuplicatePlaylistMetaByVideoId(videos, activeDuplicateVideoGroups),
    [activeDuplicateVideoGroups, videos],
  );
  const resolvedVideoVersionRelationGroups = useMemo(
    () => mergeVideoVersionRelationGroups(videos, videoVersionRelationGroups, activeDuplicateVideoGroups),
    [activeDuplicateVideoGroups, videoVersionRelationGroups, videos],
  );
  const videoVersionRelationIndex = useMemo(
    () => createVideoVersionRelationIndex(resolvedVideoVersionRelationGroups),
    [resolvedVideoVersionRelationGroups],
  );
  const currentVideoVersionGroup = useMemo(() => {
    if (!currentVideo) return null;
    const groupId = videoVersionRelationIndex.groupIdByVideoId.get(currentVideo.id);
    return groupId ? videoVersionRelationIndex.groupById.get(groupId) ?? null : null;
  }, [currentVideo, videoVersionRelationIndex]);
  const currentVersionSwitcherItems = useMemo<PlayerVersionSwitcherItem[]>(() => {
    if (!currentVideoVersionGroup) return [];
    return currentVideoVersionGroup.members
      .map((member) => {
        const video = videoById.get(member.videoId);
        return video ? { ...member, name: video.name } : null;
      })
      .filter((item): item is PlayerVersionSwitcherItem => Boolean(item));
  }, [currentVideoVersionGroup, videoById]);

  useEffect(() => {
    if (!isVideoVersionRelationsReady || !videos.length) return;
    const nextGroups = mergeVideoVersionRelationGroups(videos, videoVersionRelationGroupsRef.current, activeDuplicateVideoGroups);
    const isSame = nextGroups.length === videoVersionRelationGroupsRef.current.length
      && nextGroups.every((group) => !hasVideoVersionRelationChanges(
        videoVersionRelationGroupsRef.current.find((current) => current.id === group.id),
        group,
      ));
    if (!isSame) updateVideoVersionRelationGroups(nextGroups);

    nextGroups.forEach((group) => {
      const key = JSON.stringify({
        id: group.id,
        sourceVideoId: group.sourceVideoId,
        confidence: group.confidence,
        members: group.members,
      });
      if (videoVersionRelationPersistedKeysRef.current.has(key)) return;
      videoVersionRelationPersistedKeysRef.current.add(key);
      void saveVideoVersionRelation(group).catch(() => undefined);
    });
  }, [activeDuplicateVideoGroups, isVideoVersionRelationsReady, updateVideoVersionRelationGroups, videoVersionRelationGroups, videos]);
  const videoVersionGroups = useMemo(
    () => createVideoVersionGroups(libraryVideos),
    [libraryVideos],
  );
  const versionPlaylistVideos = useMemo(
    () => videoVersionGroups.flatMap((group) => group.videos),
    [videoVersionGroups],
  );
  const versionPlaylistMetaByVideoId = useMemo(
    () => createVideoVersionPlaylistMetaFromRelationGroups(resolvedVideoVersionRelationGroups),
    [resolvedVideoVersionRelationGroups],
  );
  const tagPlaylistVideos = useMemo(
    () => tagPlaylistSelection
      ? playlistVideos.filter((video) => matchesTagExplorerSelection(effectiveVideoTags[video.id] ?? [], tagPlaylistSelection))
      : [],
    [effectiveVideoTags, playlistVideos, tagPlaylistSelection],
  );
  const playlistScopeVideos = useMemo(
    () => {
      const resolvedVideos = resolveVisiblePlaylistVideos({
        isDuplicatePlaylistActive, duplicatePlaylistVideos, isVersionPlaylistActive, versionPlaylistVideos, ratingPlaylistMode, ratingPlaylistVideos, playlistFilter, favoritePlaylistVideos, playlistVideos,
      });
      if (isDuplicatePlaylistActive || isVersionPlaylistActive || ratingPlaylistMode) return resolvedVideos;
      return tagPlaylistSelection ? tagPlaylistVideos : resolvedVideos;
    },
    [duplicatePlaylistVideos, favoritePlaylistVideos, isDuplicatePlaylistActive, isVersionPlaylistActive, playlistFilter, playlistVideos, ratingPlaylistMode, ratingPlaylistVideos, tagPlaylistSelection, tagPlaylistVideos, versionPlaylistVideos],
  );
  // 首页统一剪贴板入口的识别结果。识别是纯计算，放在搜索态判断之前；
  // 非关键词意图（磁力/番号/路径/网址）不进入全文搜索，避免粘贴磁力时先闪一次“没有找到”。
  const clipboardIntentAvidIndex = useMemo(
    () => createAvidLibraryIndex(libraryVideos),
    [libraryVideos],
  );
  const clipboardIntentMediaRoots = useMemo(
    () => configuredMediaRoots
      .map((root) => ({
        id: root.id,
        label: root.label,
        localPath: localRootPathForMediaRoot(root) ?? "",
      }))
      .filter((root) => root.localPath),
    [configuredMediaRoots],
  );
  const clipboardIntentInputText = videoSearchQuery.trim()
    ? (clipboardIntentText || videoSearchQuery)
    : "";
  const clipboardIntentAnalysis = useMemo(
    () => analyzeClipboardInput({
      text: clipboardIntentInputText,
      videos: libraryVideos,
      mediaRoots: clipboardIntentMediaRoots,
      avidIndex: clipboardIntentAvidIndex,
      forceKeyword: clipboardIntentKeywordMode,
    }),
    [
      clipboardIntentAvidIndex,
      clipboardIntentInputText,
      clipboardIntentKeywordMode,
      clipboardIntentMediaRoots,
      libraryVideos,
    ],
  );
  const isClipboardIntentActive = activeView === "home"
    && clipboardIntentAnalysis.primaryKind !== "keyword"
    && clipboardIntentAnalysis.primaryKind !== "empty";
  /**
   * 粘贴的是普通关键词时不接管，交给浏览器原生插入。
   *
   * 原先任何非空粘贴都会整段替换查询，用户在已有查询里追加一个词也会丢掉前半段。
   * 多行原文仍然必须接管（input 会折叠换行），磁力/路径/URL/精确番号也都保留识别；
   * 其余内容让默认粘贴发生，再由 onChange 同步查询。
   */
  const shouldTakeOverSearchPaste = useCallback((text: string) => {
    const raw = String(text ?? "");
    if (!raw.trim()) return false;
    if (/\r?\n/u.test(raw)) return true;
    const analysis = analyzeClipboardInput({
      text: raw,
      videos: libraryVideos,
      mediaRoots: clipboardIntentMediaRoots,
      avidIndex: clipboardIntentAvidIndex,
    });
    return analysis.primaryKind !== "keyword" && analysis.primaryKind !== "empty";
  }, [clipboardIntentAvidIndex, clipboardIntentMediaRoots, libraryVideos]);
  /**
   * 意图面板里 Enter 的行为。
   *
   * 下载链接（磁力 / ed2k）按 Enter 直接执行面板主操作：单条交给迅雷，多条打开勾选弹窗。
   * 用户已经粘贴了一条完整链接并看到识别结果，再把“按一次回车只聚焦按钮”当成回执，
   * 表现就是“敲回车没反应”；拉起前的查重弹窗仍然是真正下载前的确认闸门。
   * 打开外部网址 / 定位资源管理器属于离开应用的动作，仍只聚焦主按钮，避免一次回车
   * 就把窗口切走；播放与打开番号命中是应用内可逆动作，保留一键 Enter。
   */
  const clipboardIntentEnterAction: "activate" | "focusPrimary" =
    clipboardIntentAnalysis.primaryKind === "avid"
      ? ((clipboardIntentAnalysis.avid?.found.length ?? 0) > 0 ? "activate" : "focusPrimary")
      : clipboardIntentAnalysis.primaryKind === "path" && clipboardIntentAnalysis.path?.videoId
        ? "activate"
        : clipboardIntentAnalysis.primaryKind === "download"
          ? "activate"
          : "focusPrimary";
  // 片库是独立页面：隐私模式 / 影院模式 / 全屏时和首页一样让出主区域。
  // 必须在搜索记录构建前定义——片库搜索与播放器侧栏共用同一份搜索记录。
  const isLibraryViewVisible = activeView === "library" && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  // 搜索未激活时不构建搜索记录（避免每次依赖变化都全量重算并向 worker 推更新）；
  // 激活后构建并按内容缓存：只有记录内容真的变了才换身份，否则播放中的周期性重算
  // （进度落库 → 排序 → 系列标题索引）会一路把 worker 索引重建一遍，右侧列表跟着闪。
  const isVideoSearchActive = Boolean(videoSearchQuery.trim()) && !isClipboardIntentActive;
  const keywordSearchQuery = isVideoSearchActive ? videoSearchQuery : "";
  const playlistSearchRecordsRef = useRef<PlaylistSearchRecordCache>({ records: [], signature: "" });
  const playlistSearchRecords = useMemo<PlaylistSearchRecord[]>(
    () => {
      if (!isVideoSearchActive && !isLibraryViewVisible) return playlistSearchRecordsRef.current.records;
      const libraryLabelByVideoId: Record<string, string> = {};
      const seriesByVideoId = new Map<string, string>();
      libraryVideos.forEach((video) => {
        libraryLabelByVideoId[video.id] = (video.mediaRootId ? mediaRootLabelsById[video.mediaRootId] : "") || fallbackMediaRootLabelForVideo(video);
        seriesByVideoId.set(video.id, seriesTitleByVideoId.get(video.id) ?? inferSeriesTitle(video));
      });
      const cache = createStablePlaylistSearchRecords(
        createPlaylistSearchRecordInputs({
          videos: libraryVideos,
          tagsByVideoId: effectiveVideoTags,
          scoreByVideoId: videoRatings,
          seriesByVideoId,
          actorMetadataByVideoId: videoActorSearchMetadata,
          commentByVideoId: videoComments,
          highlightsByVideoId: videoHighlights,
          libraryLabelByVideoId,
        }),
        playlistSearchRecordsRef.current,
      );
      playlistSearchRecordsRef.current = cache;
      return cache.records;
    },
    // 同上：ref 回写是这个"记录集身份稳定"缓存的组成部分，故意留在 memo 体内。
    [effectiveVideoTags, isLibraryViewVisible, isVideoSearchActive, mediaRootLabelsById, libraryVideos, seriesTitleByVideoId, videoActorSearchMetadata, videoComments, videoHighlights, videoRatings],
  );
  const deferredVideoSearchQuery = useDeferredValue(videoSearchQuery);
  const effectiveVideoSearchQuery = isVideoSearchActive ? deferredVideoSearchQuery : "";
  const isDeferredVideoSearchPending = isVideoSearchActive
    && deferredVideoSearchQuery !== videoSearchQuery;
  const videoSearchResult = useLibrarySearch(
    libraryVideos,
    playlistSearchRecords,
    effectiveVideoSearchQuery,
  );
  const isVideoSearchPending = isVideoSearchActive
    && (isDeferredVideoSearchPending || videoSearchResult.isPending);
  const searchResultVideos = isVideoSearchActive ? videoSearchResult.videos : [];
  const visibleVideos = isVideoSearchActive ? searchResultVideos : playlistScopeVideos;
  const videoSearchScope = useMemo(
    () => createVideoSearchScope("全部影片", libraryVideos),
    [libraryVideos],
  );
  const videoSearchPagination = useMemo(
    () => createVideoSearchPagination(searchResultVideos.length, videoSearchPage, videoSearchPageSize),
    [searchResultVideos.length, videoSearchPage, videoSearchPageSize],
  );
  // pending 时继续展示上一页结果：查询结果清空再重建会让浮层从 560px 缩成一条摘要，
  // 每敲一个字符都跳一下。旧结果在 UI 上只做低透明度提示，并由 isPending 禁用点击，
  // 真正的“新结果是否回来”仍由 worker 的 request id 决定。
  const videoSearchResults = useMemo<VideoSearchResultViewModel[]>(
    () => paginateVideoSearchResults(searchResultVideos, videoSearchPagination.page, videoSearchPageSize).items.map((video) => ({
      video,
      tags: effectiveVideoTags[video.id] ?? [],
      actorTags: videoActorTags[video.id] ?? [],
      systemTags: systemVideoTags[video.id] ?? [],
      rating: videoRatings[video.id],
      comment: videoComments[video.id],
      libraryLabel: (video.mediaRootId ? mediaRootLabelsById[video.mediaRootId] : "") || fallbackMediaRootLabelForVideo(video),
      searchMatch: videoSearchResult.matchesByVideoId.get(video.id),
    })),
    [effectiveVideoTags, mediaRootLabelsById, searchResultVideos, systemVideoTags, videoActorTags, videoComments, videoRatings, videoSearchPagination.page, videoSearchPageSize, videoSearchResult.matchesByVideoId],
  );
  const playbackQueueVideos = useMemo(
    () => isVideoSearchActive
      ? searchResultVideos
      : playbackMode === "favorites-only" ? getFavoritePlaylistVideos(visibleVideos, favoriteVideoIds) : visibleVideos,
    [favoriteVideoIds, isVideoSearchActive, playbackMode, searchResultVideos, visibleVideos],
  );
  const isRatingPlaylistActive = Boolean(ratingPlaylistMode);
  const isTagPlaylistActive = Boolean(
    tagPlaylistSelection && !isDuplicatePlaylistActive && !isVersionPlaylistActive && !isRatingPlaylistActive,
  );
  const activeRatingPlaylistLabel = getActiveRatingPlaylistLabel(ratingPlaylistMode, ratingFilterLabel);
  const playlistIndexById = useMemo(
    () => createVideoIndexById(
      isTagPlaylistActive
        ? tagPlaylistVideos
        : resolvePlaylistIndexVideos({
            isDuplicatePlaylistActive, isVersionPlaylistActive, isRatingPlaylistActive, duplicatePlaylistVideos, versionPlaylistVideos, ratingPlaylistVideos, playlistVideos,
          }),
    ),
    [duplicatePlaylistVideos, isDuplicatePlaylistActive, isRatingPlaylistActive, isTagPlaylistActive, isVersionPlaylistActive, playlistVideos, ratingPlaylistVideos, tagPlaylistVideos, versionPlaylistVideos],
  );
  const visibleVideoIndexById = useMemo(() => createVideoIndexById(playlistScopeVideos), [playlistScopeVideos]);
  const playlistPageCount = Math.max(1, Math.ceil(playlistScopeVideos.length / playlistPageSize));
  const visiblePlaylistPage = preservedPlaylistPageRef.current !== null
    ? preservedPlaylistPageRef.current
    : Math.min(Math.max(playlistPage, 1), playlistPageCount);
  const pagedPlaylistStartIndex = playlistScopeVideos.length ? (visiblePlaylistPage - 1) * playlistPageSize : 0;
  const pagedPlaylistVideos = useMemo(
    () => playlistScopeVideos.slice(pagedPlaylistStartIndex, pagedPlaylistStartIndex + playlistPageSize),
    [pagedPlaylistStartIndex, playlistPageSize, playlistScopeVideos],
  );
  // 分组在完整播放列表范围内计算，再按页切片：同系列/重复组/同演员不会被分页切线拆成两组，
  // 跨页的续段由 PlaylistVideoList 显示“（续）”和整组数量。
  // 排序口径跟随 playlistVideos：分组判定必须与列表排序一致，否则会出现“排好序却不分组”的空档。
  const playlistVideoGroups = useMemo(
    () => createPlaylistVideoGroups(
      playlistScopeVideos,
      playlistSortMode,
      isDuplicatePlaylistActive,
      duplicatePlaylistMetaByVideoId,
      primaryActorNameByVideoId,
    ),
    [duplicatePlaylistMetaByVideoId, isDuplicatePlaylistActive, playlistScopeVideos, playlistSortMode, primaryActorNameByVideoId],
  );
  const pagedPlaylistGroupSegments = useMemo(
    () => slicePlaylistGroupsForPage(playlistVideoGroups, pagedPlaylistStartIndex, pagedPlaylistStartIndex + playlistPageSize),
    [pagedPlaylistStartIndex, playlistPageSize, playlistVideoGroups],
  );
  const { startLabel: playlistPageStartLabel, endLabel: playlistPageEndLabel } = createPlaylistPageLabels({ totalCount: playlistScopeVideos.length, startIndex: pagedPlaylistStartIndex, pageCount: pagedPlaylistVideos.length });
  const syncPlaylistPageInput = useCallback((page: number) => {
    const nextPage = Math.min(Math.max(page, 1), playlistPageCount);
    setPlaylistPage(nextPage);
    setPlaylistPageInput(String(nextPage));
  }, [playlistPageCount]);
  const commitPlaylistPageInput = useCallback(() => {
    const parsedPage = Number.parseInt(playlistPageInput, 10);
    if (!Number.isFinite(parsedPage)) {
      setPlaylistPageInput(String(visiblePlaylistPage));
      return;
    }
    syncPlaylistPageInput(parsedPage);
  }, [playlistPageInput, syncPlaylistPageInput, visiblePlaylistPage]);
  const playlistVisibleCountLabel = formatPlaylistVisibleCountLabel({ totalCount: playlistScopeVideos.length, pageSize: playlistPageSize, startLabel: playlistPageStartLabel, endLabel: playlistPageEndLabel });
  const playlistPageSizeSelectOptions = useMemo(
    () => createPlaylistPageSizeSelectOptions(),
    [],
  );
  const {
    markPlaylistUserScroll,
    playlistViewport,
    scrollPlaylistToTop,
    scrollToCurrentPlaylistItem,
  } = usePlaylistScrollController({
    currentVideoId,
    isScanning,
    playlistPageSize,
    playlistRef,
    skipNextAutoScrollRef: skipNextPlaylistAutoScrollRef,
    setPlaylistPage,
    visibleVideoIndexById,
  });
  const isCurrentVideoVisible = useMemo(
    () => isVideoVisible(currentVideoId, visibleVideos),
    [currentVideoId, visibleVideos],
  );
  useEffect(() => {
    if (preservedPlaylistPageRef.current !== null) return;
    setPlaylistPage((page) => Math.min(Math.max(page, 1), playlistPageCount));
  }, [playlistPageCount]);
  useEffect(() => {
    setPlaylistPageInput(String(visiblePlaylistPage));
  }, [visiblePlaylistPage]);
  useEffect(() => {
    if (isDuplicatePlaylistActive && !duplicatePlaylistVideos.length) {
      setIsDuplicatePlaylistActive(false);
    }
  }, [duplicatePlaylistVideos.length, isDuplicatePlaylistActive]);
  useEffect(() => {
    if (isVersionPlaylistActive && !versionPlaylistVideos.length) {
      setIsVersionPlaylistActive(false);
    }
  }, [isVersionPlaylistActive, versionPlaylistVideos.length]);
  useEffect(() => {
    if (ratingPlaylistMode && !ratingPlaylistVideos.length) {
      setRatingPlaylistMode(null);
    }
  }, [ratingPlaylistMode, ratingPlaylistVideos.length]);
  useEffect(() => {
    if (!tagPlaylistSelection || tagPlaylistVideos.length) return;
    setTagPlaylistSelection(null);
    setVideoSearchQuery("");
  }, [tagPlaylistSelection, tagPlaylistVideos.length]);
  const createHomeVideoCard = useCallback(
    (video: VideoItem): HomeVideoCard =>
      buildHomeVideoCard(video, {
        progressStore,
        seriesTitleByVideoId,
        mediaRootLabelsById,
        effectiveVideoTags,
        videoActorTags,
        systemVideoTags,
        videoRatings,
        videoComments,
      }),
    [effectiveVideoTags, mediaRootLabelsById, progressStore, seriesTitleByVideoId, systemVideoTags, videoActorTags, videoComments, videoRatings],
  );
  // 首页卡片候选"先筛后建卡"：进度保存（播放中每 5s 一次）会重建这些 memo，
  // 只对候选视频构建卡片对象，避免对全库 2 万视频建卡后丢弃（实测单次约 23ms → 亚毫秒级）。
  const primaryResumeVideo = useMemo(
    () => findPrimaryResumableVideo(libraryVideos, progressStore, isResumableProgress),
    [libraryVideos, progressStore],
  );
  const primaryResumeCard = useMemo(
    () => (primaryResumeVideo ? createHomeVideoCard(primaryResumeVideo) : null),
    [createHomeVideoCard, primaryResumeVideo],
  );
  const recentHomeCards = useMemo(
    () => getRecentHomeCandidateVideos(libraryVideos, progressStore).map(createHomeVideoCard),
    [createHomeVideoCard, libraryVideos, progressStore],
  );
  const favoriteHomeCards = useMemo(
    () => getFavoriteHomeCandidateVideos(libraryVideos, favoriteVideoIds, progressStore, favoriteHomeLimit).map(createHomeVideoCard),
    [createHomeVideoCard, favoriteHomeLimit, favoriteVideoIds, libraryVideos, progressStore],
  );
  const isHomeViewVisible = activeView === "home" && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  const isExploreViewVisible = activeView === "explore" && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  /**
   * 探索使用计数：只在本机聚合，用来回答"演员视图有没有被用起来"。
   * 事件到就重读一次，概览里的"本周探索"不需要轮询。
   */
  const [exploreUsageRevision, setExploreUsageRevision] = useState(0);
  useEffect(() => {
    const handleExploreUsageChange = () => setExploreUsageRevision((revision) => revision + 1);
    window.addEventListener(exploreUsageEventName, handleExploreUsageChange);
    return () => window.removeEventListener(exploreUsageEventName, handleExploreUsageChange);
  }, []);
  const exploreActorViewRecordRef = useRef(false);
  useEffect(() => {
    const isActorSectionVisible = isExploreViewVisible && specialHomeSection === "actors";
    if (!isActorSectionVisible) {
      exploreActorViewRecordRef.current = false;
      return;
    }
    // StrictMode 的挂载-卸载-再挂载不能记两次；真正切走再回来才重新计。
    if (exploreActorViewRecordRef.current) return;
    exploreActorViewRecordRef.current = true;
    recordExploreUsage("actorViewOpened");
  }, [isExploreViewVisible, specialHomeSection]);
  const exploreUsageSummary = useMemo(
    () => summarizeExploreUsage(readExploreUsageStore(), Date.now(), 7),
    [exploreUsageRevision, isExploreViewVisible, specialHomeSection],
  );
  const isRecommendationFeedVisible = activeView === "feed" && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  const shouldLoadWatchActivity = isExploreViewVisible
    && specialHomeSection === "overview";
  const shouldLoadSpecialInsights = isExploreViewVisible
    && specialHomeSection === "overview";
  const isPhotoAlbumViewVisible =
    (activeView === "photos" || activeView === "photoViewer") && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  const isThumbnailDashboardVisible = isHomeViewVisible || isExploreViewVisible || isLibraryViewVisible;
  const isIdleVisible = activeView === "idle";
  const isCleanupViewVisible = activeView === "cleanup" && !isPrivacyMode && !isCinemaMode && !isFullscreen;
  const isNonPlayerViewVisible = isHomeViewVisible || isLibraryViewVisible || isExploreViewVisible || isRecommendationFeedVisible || isPhotoAlbumViewVisible || isIdleVisible || isCleanupViewVisible;
  const firstPlayableHomeCard = playlistVideos[0] ? createHomeVideoCard(playlistVideos[0]) : null;
  const primaryHomeCard = createPrimaryHomeCard(primaryResumeCard, firstPlayableHomeCard);
  // 仅首页可见时统计：播放器/看图视图下每次进度保存都会触发 O(20k) 统计重算，属于纯浪费
  // （统计只被首页 JSX 消费，非首页时返回 null 不会被读取）。
  const libraryStats = useMemo(
    () => (isHomeViewVisible
      ? createLibraryStats({ videos: libraryVideos, progressStore, favoriteVideoIds })
      : null),
    [favoriteVideoIds, isHomeViewVisible, libraryVideos, progressStore],
  );
  const homeTagStats = useMemo(() => {
    const stats = createTagCoverageStats(
      libraryVideos,
      (video) => effectiveVideoTags[video.id] ?? [],
      { limit: 10, trimLabel: true },
    );
    return {
      coverage: stats.coverage,
      taggedVideos: stats.taggedItems,
      totalTags: stats.totalTags,
      tags: stats.tags.map((entry) => ({ key: entry.key, label: entry.label, videoCount: entry.count })),
    };
  }, [effectiveVideoTags, libraryVideos]);
  const homeTagExplorerVideos = useMemo(
    () => libraryVideos.map(createHomeVideoCard),
    [createHomeVideoCard, libraryVideos],
  );
  // 片库页的筛选 / 搜索 / 排序 / 分页状态。只在片库可见时做全库计算；
  // 离开页面的筛选条件保留，回来不用重新选。
  const libraryBrowse = useLibraryBrowseController({
    isActive: isLibraryViewVisible,
    videos: libraryVideos,
    tagsByVideoId: effectiveVideoTags,
    actorNamesByVideoId: videoActorTags,
    progressStore,
    favoriteVideoIds,
    ratings: videoRatings,
    videoStats: videoStatsRef.current,
    videoStatsRevision,
    primaryActorNameByVideoId,
    searchRecords: playlistSearchRecords,
  });
  const libraryUnreadableRoots = useMemo(
    () => unreadableRootLabels(libraryMediaRootStatuses),
    [libraryMediaRootStatuses],
  );
  const libraryDetailCard = useMemo(
    () => (libraryBrowse.detailVideo ? createHomeVideoCard(libraryBrowse.detailVideo) : null),
    [createHomeVideoCard, libraryBrowse.detailVideo],
  );
  // 离开片库时收起详情抽屉：否则从顶栏进播放器后抽屉仍盖在画面上。
  useEffect(() => {
    if (activeView !== "library") libraryBrowse.closeDetail();
  }, [activeView, libraryBrowse.closeDetail]);
  // 近期新增：仅探索概览可见时计算。数量与未看数按整个时间线范围统计，卡片只取最新 6 部，
  // 避免"本期新增"再次变成"最近 12 部"的错标签，也避免首屏被长列表占满。
  const recentlyAddedState = useMemo(
    () => {
      if (!isExploreViewVisible || specialHomeSection !== "overview") {
        return { cards: [] as HomeVideoCard[], totalCount: 0, unwatchedCount: 0 };
      }
      const rangeStart = new Date();
      rangeStart.setHours(0, 0, 0, 0);
      rangeStart.setDate(rangeStart.getDate() - (watchActivityRange - 1));
      const rangeStartTime = rangeStart.getTime();
      const arrivals: VideoItem[] = [];
      let unwatchedCount = 0;
      for (const video of libraryVideos) {
        if (!(video.lastModified >= rangeStartTime)) continue;
        arrivals.push(video);
        if (!progressStore[video.id]) unwatchedCount += 1;
      }
      arrivals.sort((a, b) => b.lastModified - a.lastModified);
      return {
        cards: arrivals.slice(0, 6).map(createHomeVideoCard),
        totalCount: arrivals.length,
        unwatchedCount,
      };
    },
    [
      createHomeVideoCard,
      isExploreViewVisible,
      libraryVideos,
      progressStore,
      specialHomeSection,
      watchActivityRange,
    ],
  );
  const exploreWeekMomentum = useMemo(
    () => (shouldLoadWatchActivity
      ? buildExploreWeekMomentum(watchActivityRef.current, libraryVideos)
      : null),
    [libraryVideos, shouldLoadWatchActivity, watchActivityRevision],
  );
  const exploreActionCandidates = useMemo(
    () => (shouldLoadWatchActivity
      ? buildExploreActionCandidates({
          videos: libraryVideos,
          progressStore,
          ratings: videoRatings,
        })
      : createEmptyExploreActionCandidates()),
    [libraryVideos, progressStore, shouldLoadWatchActivity, videoRatings],
  );
  const exploreActionListEntries = useMemo(() => {
    if (!exploreActionListMode) return [];
    return exploreActionListMode === "continue"
      ? listExploreContinueVideos({ videos: libraryVideos, progressStore, limit: 50 })
      : listExploreRewatchVideos({ videos: libraryVideos, progressStore, ratings: videoRatings, limit: 50 });
  }, [exploreActionListMode, libraryVideos, progressStore, videoRatings]);
  // 侧边条“最近添加”迷你卡：按文件时间倒序取最近 5 部（同样先筛后建卡）。
  const homeRecentAddsCards = useMemo(
    () => {
      if (!isHomeViewVisible) return [];
      return [...libraryVideos]
        .filter((video) => video.lastModified > 0)
        .sort((a, b) => b.lastModified - a.lastModified)
        .slice(0, 5)
        .map(createHomeVideoCard);
    },
    [createHomeVideoCard, isHomeViewVisible, libraryVideos],
  );
  const specialModeInsights = useMemo(
    () => {
      if (shouldLoadSpecialInsights) {
        return buildSpecialModeInsights(libraryVideos, videoStatsRef.current, effectiveVideoTags, progressStore);
      }
      return {
        summary: {
          totalVideos: libraryVideos.length,
          taggedVideos: 0,
          tagCoverage: 0,
          totalPlayedSeconds: 0,
          playCount: 0,
          emissionCount: 0,
          lastEmissionAt: null,
        },
        videosByPlayedDuration: [],
        videosByPlayCount: [],
        videosByEmissionCount: [],
        videosByRecentActivity: [],
        tagsByVideoCount: [],
        tagsByPlayedDuration: [],
        tagsByEmissionCount: [],
      };
    },
    [effectiveVideoTags, libraryVideos, progressStore, shouldLoadSpecialInsights, videoStatsRevision],
  );
  useEffect(() => {
    const nextProfiles = reconcileActorProfiles({
      profiles: actorProfilesRef.current,
      videos,
      videoTags: videoTagsRef.current,
      actorTagDefinitions: actorTagDefinitionsRef.current,
    });
    if (JSON.stringify(nextProfiles) === JSON.stringify(actorProfilesRef.current)) return;
    persistActorState(nextProfiles, actorTagDefinitionsRef.current, videoActorOverridesRef.current);
  }, [actorProfilesRef, actorTagDefinitionsRef, persistActorState, videoActorOverridesRef, videoTags, videoTagsRef, videos]);

  const actorInsights = useMemo(() => buildActorInsights({
    videos: libraryVideos,
    profiles: actorProfiles,
    videoTags,
    visibleVideoTags,
    actorTagDefinitions,
    videoActorOverrides,
    videoStats: videoStatsRef.current,
    watchActivity: watchActivityRef.current,
    progressStore,
  }), [actorProfiles, actorTagDefinitions, libraryVideos, progressStore, videoActorOverrides, videoStatsRevision, videoTags, visibleVideoTags, watchActivityRevision]);
  /**
   * 演员视图与首页演员榜只浏览"非男性"档案；性别未知的保留。
   * 打开男演员的直达路由仍按完整 `actorInsights` 放行，详情页会说明已从列表过滤。
   */
  const browsableActorInsights = useMemo(
    () => actorInsights.actors.filter((entry) => isActorBrowsable(entry.actor)),
    [actorInsights.actors],
  );
  /**
   * 搜索框里的演员直达：只在命中演员时出现。
   * 搜索本身已经能按演员名匹配影片，但没有"这个人还有什么"的下一步。
   */
  const videoSearchActorMatch = useMemo(
    () => findActorSearchMatch(browsableActorInsights, videoSearchQuery),
    [browsableActorInsights, videoSearchQuery],
  );
  const refreshActorProfiles = actorProfileSync.refresh;
  const isActorRoute = appRoute.kind === "explore" && appRoute.section === "actors";
  useEffect(() => {
    if (!hasInitialMediaLoadSettled || !isActorRoute) return;
    // 进入演员视图时补一次（内部按 60 秒节流）：Amane 链式演员刮削可能晚于影片刮削完成。
    void refreshActorProfiles();
  }, [hasInitialMediaLoadSettled, isActorRoute, refreshActorProfiles]);
  useEffect(() => {
    if (
      appRoute.kind !== "explore"
      || appRoute.section !== "actors"
      || !appRoute.actorId
      || !hasInitialMediaLoadSettled
    ) {
      return;
    }
    if (!actorInsights.actors.some((entry) => entry.actor.id === appRoute.actorId)) {
      navigateAppRoute({ kind: "explore", section: "actors" }, { replace: true });
    }
  }, [actorInsights.actors, appRoute, hasInitialMediaLoadSettled, navigateAppRoute]);
  const actorEditVideo = actorEditVideoId ? videoById.get(actorEditVideoId) ?? null : null;
  const actorEditResolved = actorEditVideo ? resolveVideoActors({
    video: actorEditVideo,
    profiles: actorProfiles,
    videoTags,
    actorTagDefinitions,
    videoActorOverrides,
  }) : { actorIds: [], source: null };

  const saveVideoActorOverride = useCallback((actorIds: string[], newActorName?: string) => {
    if (!actorEditVideo) return;
    let nextProfiles = actorProfilesRef.current;
    const nextActorIds = [...actorIds];
    if (newActorName) {
      const created = addActorProfile(nextProfiles, newActorName);
      nextProfiles = created.profiles;
      if (created.actorId) nextActorIds.push(created.actorId);
    }
    const nextOverrides = {
      ...videoActorOverridesRef.current,
      [actorEditVideo.id]: { actorIds: Array.from(new Set(nextActorIds)), updatedAt: Date.now() },
    };
    persistActorState(nextProfiles, actorTagDefinitionsRef.current, nextOverrides);
    setActorEditVideoId(null);
  }, [actorEditVideo, actorProfilesRef, actorTagDefinitionsRef, persistActorState, videoActorOverridesRef]);

  const restoreVideoActorAutomatic = useCallback(() => {
    if (!actorEditVideo) return;
    const nextOverrides = { ...videoActorOverridesRef.current };
    delete nextOverrides[actorEditVideo.id];
    persistActorState(actorProfilesRef.current, actorTagDefinitionsRef.current, nextOverrides);
    setActorEditVideoId(null);
  }, [actorEditVideo, actorProfilesRef, actorTagDefinitionsRef, persistActorState, videoActorOverridesRef]);

  /**
   * 待归档片目的批量指定：一次写多部影片的人工名单。
   * 返回真实写入数，0 时由调用方保持弹窗打开（通常是没选到有效的演员）。
   */
  const assignActorsToVideos = useCallback(async (videoIds: string[], actorIds: string[], newActorName?: string) => {
    const result = buildBatchActorAssignment({
      videoIds,
      profiles: actorProfilesRef.current,
      overrides: videoActorOverridesRef.current,
      actorIds,
      newActorName,
    });
    if (!result.assignedVideoIds.length) {
      setMessage("请先选择一位演员。", "warning");
      return 0;
    }
    const didSave = await persistActorState(result.profiles, actorTagDefinitionsRef.current, result.overrides);
    if (!didSave) return 0;
    const actorNames = result.actorIds
      .map((actorId) => result.profiles[actorId]?.name)
      .filter((name): name is string => Boolean(name))
      .join("、");
    setMessage(`已为 ${result.assignedVideoIds.length} 部影片指定演员${actorNames ? `：${actorNames}` : ""}`);
    return result.assignedVideoIds.length;
  }, [actorProfilesRef, actorTagDefinitionsRef, persistActorState, setMessage, videoActorOverridesRef]);

  const watchActivityVideos = useMemo(
    () => (shouldLoadWatchActivity ? libraryVideos : []),
    [libraryVideos, shouldLoadWatchActivity],
  );
  const watchActivityInsights = useMemo(
    () => {
      if (!shouldLoadWatchActivity) {
        return {
          rangeDays: watchActivityRange,
          days: [],
          activeDays: 0,
          maxMetricValue: 0,
          totalWatchedSeconds: 0,
          totalPlayCount: 0,
          totalCompletedCount: 0,
          totalEmissionCount: 0,
          topTags: [],
        };
      }
      return buildWatchActivityInsights(watchActivityRef.current, watchActivityVideos, effectiveVideoTags, {
        rangeDays: watchActivityRange,
        metric: watchActivityMetric,
      });
    },
    [effectiveVideoTags, shouldLoadWatchActivity, watchActivityMetric, watchActivityRange, watchActivityRevision, watchActivityVideos],
  );
  const watchActivityMonthGroups = useMemo(
    () => (watchActivityRange === 365 ? [] : groupWatchActivityDaysByMonth(watchActivityInsights.days)),
    [watchActivityInsights.days, watchActivityRange],
  );
  const libraryVideoById = useMemo(() => new Map(libraryVideos.map((video) => [video.id, video])), [libraryVideos]);
  const watchActivityCarouselCardsByDate = useMemo(
    () => {
      // 365 天视图是热力图，不需要每天最多 5 张轮播缩略图；跳过能省掉上千张卡片。
      if (watchActivityRange === 365) return new Map<string, HomeVideoCard[]>();
      return createWatchActivityCarouselCardsByDate({
        days: watchActivityInsights.days,
        videoById: libraryVideoById,
        createCard: createHomeVideoCard,
      });
    },
    [createHomeVideoCard, libraryVideoById, watchActivityInsights.days, watchActivityRange],
  );
  const selectedWatchActivityDay = useMemo(
    () => resolveSelectedWatchActivityDay(watchActivityInsights.days, selectedWatchActivityDate),
    [selectedWatchActivityDate, watchActivityInsights.days],
  );
  const selectedWatchActivityCards = useMemo(
    () =>
      createSelectedWatchActivityCards({
        day: selectedWatchActivityDay,
        videos: libraryVideos,
        activityStore: watchActivityRef.current,
        createCard: createHomeVideoCard,
      }),
    [createHomeVideoCard, libraryVideos, selectedWatchActivityDay, watchActivityRevision],
  );
  const { cancelDuplicateVideoDetection, runDuplicateVideoDetection } = useDuplicateDetectionController({
    duplicateDetectionAbortRef,
    duplicateDetectionMessageRef,
    duplicateDetectionRef,
    duplicateDetectionResultScopeKeyRef,
    duplicateDetectionRunIdRef,
    duplicateFingerprintCacheRef,
    duplicateNameSimilarityCacheRef,
    duplicateVideoGroupsRef,
    localConfigRef,
    libraryVideos,
    saveCurrentPlayerDataStore,
    setDuplicateDetectionMessage,
    setDuplicateDetectionProgress,
    setDuplicateDetectionResultScopeKey,
    setDuplicateVideoGroups,
    setIsDuplicateDetectionRunning,
    setIsDuplicatePlaylistActive,
    setPlaylistPage,
    setRatingPlaylistMode,
  });
  const {
    editCurrentSegment: editCurrentHighEnergySegment,
    editSegment: editHighEnergySegment,
    markCurrentSegment: markCurrentHighEnergySegment,
    pendingStart: pendingHighEnergyStart,
    removeSegment: removeHighEnergySegment,
    saveTagPrompt: saveHighEnergyTagPrompt,
    setTagPrompt: setHighEnergyTagPrompt,
    tagPrompt: highEnergyTagPrompt,
  } = useHighEnergySegmentController({
    currentVideo,
    getPlaybackSnapshot: playbackRuntime.getSnapshot,
    setMessage,
    setVideoHighlights,
    videoHighlightsRef,
  });
  const {
    markCurrentSegment: markCurrentEditSegment,
    pendingStart: pendingEditSegmentStart,
    removeCurrentSegment: removeCurrentEditSegment,
  } = useVideoEditSegmentController({
    currentVideo,
    getPlaybackSnapshot: playbackRuntime.getSnapshot,
    setMessage,
    setVideoEditSegments,
    videoEditSegmentsRef,
  });
  const currentVideoHighlights = currentVideo ? videoHighlights[currentVideo.id] ?? [] : [];
  const currentVideoEditSegments = currentVideo ? videoEditSegments[currentVideo.id] ?? [] : [];
  const libraryPlaybackSegments = useMemo(() => createLibraryPlaybackSegments(playlistVideos.map((video) => ({
        id: video.id,
        duration: video.id === currentVideoId ? duration || video.duration : video.duration,
        highlights: videoHighlights[video.id] ?? [],
        editSegments: videoEditSegments[video.id] ?? [],
      })), playbackSegmentFilter), [currentVideoId, duration, playbackSegmentFilter, playlistVideos, videoEditSegments, videoHighlights]);
  const segmentPlayback = usePlaybackSegmentController({
    segments: libraryPlaybackSegments,
    selectVideoRef,
    setCurrentTime,
    setIsPlaying,
    setMessage,
    videoId: currentVideoId,
    videoRef,
  });
  const editPlaybackHighlight = useCallback((videoId: string, highlightId: string) => {
    const video = videosRef.current.find((item) => item.id === videoId);
    const highlight = videoHighlightsRef.current[videoId]?.find((item) => item.id === highlightId);
    if (!video || !highlight) return;
    editHighEnergySegment(videoId, video.name, highlight);
  }, [editHighEnergySegment, videoHighlightsRef, videosRef]);
  const requestPlaybackHighlightDelete = useCallback((videoId: string, highlightId: string) => {    const video = videosRef.current.find((item) => item.id === videoId);
    const highlight = videoHighlightsRef.current[videoId]?.find((item) => item.id === highlightId);
    if (!video || !highlight) return;
    setPlaybackHighlightDeleteCandidate({
      videoId,
      highlightId,
      videoName: video.name,
      tag: highlight.tag ?? "未命名高能片段",
      startTime: highlight.startTime,
      endTime: highlight.endTime,
    });
  }, [videoHighlightsRef, videosRef]);
  const confirmPlaybackHighlightDelete = useCallback(async () => {
    if (!playbackHighlightDeleteCandidate || isPlaybackHighlightDeletePending) return;
    const candidate = playbackHighlightDeleteCandidate;
    setIsPlaybackHighlightDeletePending(true);
    try {
      const activeSegment = libraryPlaybackSegments.find((segment) => segment.id === segmentPlayback.activeSegmentId);
      if (activeSegment?.videoId === candidate.videoId && activeSegment.highlightIds.includes(candidate.highlightId)) {
        segmentPlayback.skipActiveSegment();
      }
      removeHighEnergySegment(candidate.videoId, candidate.highlightId);
      setPlaybackHighlightDeleteCandidate(null);
      setMessage(`已删除高能片段“${candidate.tag}”。`);
    } finally {
      setIsPlaybackHighlightDeletePending(false);
    }
  }, [isPlaybackHighlightDeletePending, libraryPlaybackSegments, playbackHighlightDeleteCandidate, removeHighEnergySegment, segmentPlayback, setMessage]);
  /** 时间轴上的剪辑保留片段：删除前先确认（与高能片段保持一致）。 */
  const requestEditSegmentDelete = useCallback((segmentId: string) => {
    const segment = currentVideo
      ? (videoEditSegmentsRef.current[currentVideo.id] ?? []).find((item) => item.id === segmentId)
      : null;
    if (!segment) {
      // 找不到区间就没法在弹窗里说明删的是哪一段，直接删（原行为）。
      removeCurrentEditSegment(segmentId);
      return;
    }
    setPlaybackEditSegmentDeleteCandidate({ segmentId, startTime: segment.startTime, endTime: segment.endTime });
  }, [currentVideo, removeCurrentEditSegment, videoEditSegmentsRef]);
  const confirmEditSegmentDelete = useCallback(() => {
    if (!playbackEditSegmentDeleteCandidate) return;
    removeCurrentEditSegment(playbackEditSegmentDeleteCandidate.segmentId);
    setPlaybackEditSegmentDeleteCandidate(null);
    setMessage("已删除剪辑保留片段。");
  }, [playbackEditSegmentDeleteCandidate, removeCurrentEditSegment, setMessage]);
  const selectedPhotoAlbum = useMemo(
    () => photoAlbums.find((album) => album.id === selectedPhotoAlbumId) ?? null,
    [photoAlbums, selectedPhotoAlbumId],
  );
  const isPhotoContinuousReading = photoAlbumReadingMode === "continuous";
  const updatePhotoAlbumReadingMode = useCallback((isContinuous: boolean) => {
    const readingMode: PhotoAlbumReadingMode = isContinuous ? "continuous" : "single";
    const nextPreferences = { ...photoAlbumPreferencesRef.current, readingMode };
    photoAlbumPreferencesRef.current = nextPreferences;
    setPhotoAlbumReadingMode(readingMode);
    void saveCurrentPhotoAlbumStore({ preferences: nextPreferences }).catch(() => {
      setPhotoAlbumMessage("阅读模式保存失败。");
    });
  }, [photoAlbumPreferencesRef, saveCurrentPhotoAlbumStore]);
  const updatePhotoReaderBackground = useCallback((background: PhotoReaderBackground) => {
    const backgroundKey = photoAlbumReadingMode === "continuous"
      ? "continuousReaderBackground"
      : "singleReaderBackground";
    const nextPreferences = { ...photoAlbumPreferencesRef.current, [backgroundKey]: background };
    photoAlbumPreferencesRef.current = nextPreferences;
    if (photoAlbumReadingMode === "continuous") setPhotoContinuousReaderBackground(background);
    else setPhotoSingleReaderBackground(background);
    void saveCurrentPhotoAlbumStore({ preferences: nextPreferences }).catch(() => {
      setPhotoAlbumMessage("阅读背景保存失败。");
    });
  }, [photoAlbumPreferencesRef, photoAlbumReadingMode, saveCurrentPhotoAlbumStore]);
  const updatePhotoContinuousPageGap = useCallback((pageGap: PhotoContinuousPageGap) => {
    const nextPreferences = { ...photoAlbumPreferencesRef.current, continuousPageGap: pageGap };
    photoAlbumPreferencesRef.current = nextPreferences;
    setPhotoContinuousPageGap(pageGap);
    void saveCurrentPhotoAlbumStore({ preferences: nextPreferences }).catch(() => {
      setPhotoAlbumMessage("图片间距保存失败。");
    });
  }, [photoAlbumPreferencesRef, saveCurrentPhotoAlbumStore]);
  const photoDisplayPreferenceSaveTimerRef = useRef<number | null>(null);
  const updatePhotoReaderZoom = useCallback((zoom: number) => {
    const zoomKey = photoAlbumReadingMode === "continuous" ? "continuousZoom" : "singleZoom";
    const nextPreferences = { ...photoAlbumPreferencesRef.current, [zoomKey]: zoom };
    photoAlbumPreferencesRef.current = nextPreferences;
    if (photoAlbumReadingMode === "continuous") setPhotoContinuousZoom(zoom);
    else setPhotoSingleZoom(zoom);
    if (photoDisplayPreferenceSaveTimerRef.current !== null) window.clearTimeout(photoDisplayPreferenceSaveTimerRef.current);
    photoDisplayPreferenceSaveTimerRef.current = window.setTimeout(() => {
      photoDisplayPreferenceSaveTimerRef.current = null;
      void saveCurrentPhotoAlbumStore({ preferences: photoAlbumPreferencesRef.current }).catch(() => {
        setPhotoAlbumMessage("阅读缩放保存失败。");
      });
    }, 300);
  }, [photoAlbumPreferencesRef, photoAlbumReadingMode, saveCurrentPhotoAlbumStore]);
  const updatePhotoSingleFitMode = useCallback((singleFitMode: PhotoSingleFitMode) => {
    const nextPreferences = { ...photoAlbumPreferencesRef.current, singleFitMode };
    photoAlbumPreferencesRef.current = nextPreferences;
    setPhotoSingleFitMode(singleFitMode);
    void saveCurrentPhotoAlbumStore({ preferences: nextPreferences }).catch(() => {
      setPhotoAlbumMessage("单页显示方式保存失败。");
    });
  }, [photoAlbumPreferencesRef, saveCurrentPhotoAlbumStore]);
  const resetPhotoReaderDisplaySettings = useCallback(() => {
    const nextPreferences = {
      ...photoAlbumPreferencesRef.current,
      singleReaderBackground: defaultPhotoAlbumPreferences.singleReaderBackground,
      continuousReaderBackground: defaultPhotoAlbumPreferences.continuousReaderBackground,
      continuousPageGap: defaultPhotoAlbumPreferences.continuousPageGap,
      singleFitMode: defaultPhotoAlbumPreferences.singleFitMode,
      singleZoom: defaultPhotoAlbumPreferences.singleZoom,
      continuousZoom: defaultPhotoAlbumPreferences.continuousZoom,
    };
    photoAlbumPreferencesRef.current = nextPreferences;
    setPhotoSingleReaderBackground(nextPreferences.singleReaderBackground);
    setPhotoContinuousReaderBackground(nextPreferences.continuousReaderBackground);
    setPhotoContinuousPageGap(nextPreferences.continuousPageGap);
    setPhotoSingleFitMode(nextPreferences.singleFitMode);
    setPhotoSingleZoom(nextPreferences.singleZoom);
    setPhotoContinuousZoom(nextPreferences.continuousZoom);
    void saveCurrentPhotoAlbumStore({ preferences: nextPreferences }).catch(() => {
      setPhotoAlbumMessage("阅读显示设置保存失败。");
    });
  }, [photoAlbumPreferencesRef, saveCurrentPhotoAlbumStore]);
  const {
    activeSuggestionIndex: photoAlbumTagSuggestionIndex,
    addTags: addTagsToPhotoAlbum,
    allTags: allPhotoAlbumTags,
    applyMergeSuggestion: applyPhotoAlbumTagMergeSuggestion,
    closeEditor: closePhotoAlbumTagEditor,
    commonTags: commonPhotoAlbumTags,
    editorAlbum: photoAlbumTagEditorAlbum,
    isSuggestionLoading: isPhotoAlbumTagSuggestionLoading,
    keepMergeSuggestion: keepPhotoAlbumTagMergeSuggestion,
    mergePrompt: photoAlbumTagMergePrompt,
    message: photoAlbumTagMessage,
    openEditor: openPhotoAlbumTagEditor,
    recentTags: recentPhotoAlbumTags,
    removeTag: removeTagFromPhotoAlbum,
    selectSuggestion: selectPhotoAlbumTagSuggestion,
    setActiveSuggestionIndex: setPhotoAlbumTagSuggestionIndex,
    setMergePrompt: setPhotoAlbumTagMergePrompt,
    setTagInput: setPhotoAlbumTagInput,
    tagInput: photoAlbumTagInput,
    tagInputSuggestions: photoAlbumTagInputSuggestions,
  } = usePhotoAlbumTagEditor({
    localConfig,
    photoAlbumPreferencesRef,
    photoAlbumTagsRef,
    photoAlbums,
    setPhotoAlbumTags,
  });
  const visiblePhotoAlbums = useMemo(
    () => getVisiblePhotoAlbums({ albums: photoAlbums, favoriteAlbumIds: favoritePhotoAlbumIds, filter: photoAlbumFilter, searchQuery: photoAlbumAppliedSearchQuery, tagFilterKey: photoAlbumTagFilter ?? undefined, sortDirection: photoAlbumSortDirection, sortMode: photoAlbumSortMode, albumTags: photoAlbumTags }),
    [favoritePhotoAlbumIds, photoAlbumAppliedSearchQuery, photoAlbumFilter, photoAlbumSortDirection, photoAlbumSortMode, photoAlbumTagFilter, photoAlbumTags, photoAlbums],
  );
  const selectedVisiblePhotoAlbumIndex = selectedPhotoAlbum
    ? visiblePhotoAlbums.findIndex((album) => album.id === selectedPhotoAlbum.id)
    : -1;
  const { pageCount: photoAlbumPageCount, start: photoAlbumPageStart, end: photoAlbumPageEnd } = getPhotoAlbumPageBounds(visiblePhotoAlbums.length, photoAlbumPage, photoAlbumPageSize);
  const pagedPhotoAlbums = useMemo(
    () => getPagedPhotoAlbums(visiblePhotoAlbums, photoAlbumPage, photoAlbumPageSize),
    [photoAlbumPage, photoAlbumPageSize, visiblePhotoAlbums],
  );
  const matchedPhotoAlbums = useMemo(
    () => photoAlbumSearchQuery.trim()
      ? getVisiblePhotoAlbums({ albums: photoAlbums, favoriteAlbumIds: favoritePhotoAlbumIds, filter: photoAlbumFilter, searchQuery: photoAlbumSearchQuery, tagFilterKey: photoAlbumTagFilter ?? undefined, sortDirection: photoAlbumSortDirection, sortMode: photoAlbumSortMode, albumTags: photoAlbumTags })
      : [],
    [favoritePhotoAlbumIds, photoAlbumFilter, photoAlbumSearchQuery, photoAlbumSortDirection, photoAlbumSortMode, photoAlbumTagFilter, photoAlbumTags, photoAlbums],
  );
  const photoAlbumSearchResults = useMemo(() => matchedPhotoAlbums.slice(0, 8), [matchedPhotoAlbums]);
  const photoAlbumCoverAlbums = useMemo(
    () => Array.from(new Map([...pagedPhotoAlbums, ...photoAlbumSearchResults].map((album) => [album.id, album])).values()),
    [pagedPhotoAlbums, photoAlbumSearchResults],
  );
  const isPhotoAlbumGridCompact = pagedPhotoAlbums.length <= 5;
  const photoAlbumStats = useMemo(() => createPhotoAlbumStats(photoAlbums, favoritePhotoAlbumIds, photoAlbumProgress), [favoritePhotoAlbumIds, photoAlbumProgress, photoAlbums]);
  const photoAlbumTagStats = useMemo(() => {
    const stats = createTagCoverageStats(
      photoAlbums,
      (album) => photoAlbumTags[album.id] ?? [],
      { limit: 20 },
    );
    return {
      coverage: stats.coverage,
      taggedAlbums: stats.taggedItems,
      totalTags: stats.totalTags,
      tags: stats.tags.map((entry) => ({ key: entry.key, label: entry.label, albumCount: entry.count })),
    };
  }, [photoAlbumTags, photoAlbums]);
  const visiblePhotoThumbnails = useMemo(
    () => getVisiblePhotoThumbnails(selectedPhotoAlbum, currentPhotoIndex, photoThumbnailWindowSize),
    [currentPhotoIndex, selectedPhotoAlbum],
  );
  // 每次自增都会让 usePhotoObjectUrls 重新读取当前图片：读不到时可以点"重新加载"，不必整页刷新。
  const [photoUrlRetryToken, setPhotoUrlRetryToken] = useState(0);
  const { photoImageLoadFailures } = usePhotoObjectUrls({
    activeView,
    currentPhotoIndex,
    decodedPhotoImageIdsRef,
    pagedPhotoAlbums: photoAlbumCoverAlbums,
    photoAlbumCoverPreferences,
    photoAlbumDirectoriesRef,
    photoImageFilePromisesRef,
    photoObjectUrlAccessRef,
    photoObjectUrlMetadataRef,
    objectUrls: photoObjectUrlsStore,
    retryToken: photoUrlRetryToken,
    selectedPhotoAlbum,
    viewerScrollDirectionRef: photoViewerScrollDirectionRef,
  });
  useEffect(() => {
    setPhotoAlbumPage((page) => Math.min(Math.max(page, 1), photoAlbumPageCount));
  }, [photoAlbumPageCount]);
  useEffect(() => {
    const previousPageSize = previousPhotoAlbumPageSizeRef.current;
    if (previousPageSize === photoAlbumPageSize) return;
    const previousPageStart = (photoAlbumPage - 1) * previousPageSize;
    previousPhotoAlbumPageSizeRef.current = photoAlbumPageSize;
    setPhotoAlbumPage(Math.floor(previousPageStart / photoAlbumPageSize) + 1);
  }, [photoAlbumPage, photoAlbumPageSize]);
  const currentVideoSubtitles = useMemo(() => {
    if (!currentVideo) return [];
    return subtitles
      .map((subtitle) => {
        if (subtitle.isManual) return { subtitle, priority: 3 };
        const hasCompatibleRoot = subtitle.mediaRootId === undefined || subtitle.mediaRootId === currentVideo.mediaRootId;
        const pathPriority = hasCompatibleRoot
          ? getSubtitlePathMatchPriority(currentVideo.relativePath, subtitle.relativePath)
          : null;
        return { subtitle, priority: pathPriority ?? (subtitle.videoId === currentVideo.id ? 2 : null) };
      })
      .filter((match): match is { subtitle: SubtitleItem; priority: number } => match.priority !== null)
      .sort((left, right) => left.priority - right.priority)
      .map((match) => match.subtitle);
  }, [currentVideo, subtitles]);
  const subtitleControlOptions = useMemo(
    () => createSubtitleControlOptions(currentVideoSubtitles),
    [currentVideoSubtitles],
  );
  const selectedSubtitle = currentVideoSubtitles.find((subtitle) => subtitle.id === selectedSubtitleId) ?? null;
  useEffect(() => {
    if (
      !selectedSubtitle ||
      !selectedSubtitle.url ||
      isObjectUrl(selectedSubtitle.url) ||
      selectedSubtitle.format === "vtt" ||
      selectedSubtitle.relativePath.toLowerCase().endsWith(".vtt")
    ) {
      return;
    }

    let isCancelled = false;
    let createdUrl = "";
    let didApplyUrl = false;
    void createSubtitleUrl(selectedSubtitle)
      .then((url) => {
        createdUrl = url;
        if (isCancelled) {
          revokeObjectUrl(url);
          return;
        }
        // 从 ref 算好再 setState：updater 里改 ref 不是纯函数（AGENTS / 审计文档 E-3）。
        let didChange = false;
        const nextSubtitles = subtitlesRef.current.map((subtitle) => {
          if (subtitle.id !== selectedSubtitle.id) return subtitle;
          didChange = true;
          return { ...subtitle, url };
        });
        if (didChange) {
          didApplyUrl = true;
          subtitlesRef.current = nextSubtitles;
          setSubtitles(nextSubtitles);
        }
      })
      .catch(() => {
        if (!isCancelled) setMessage("无法读取字幕文件，请确认字幕格式后重试。", "error");
      });

    return () => {
      isCancelled = true;
      if (!didApplyUrl) revokeObjectUrl(createdUrl);
    };
  }, [selectedSubtitle]);
  const effectivePlaybackRate = isHoldSpeedActive ? holdPlaybackRate : playbackRate;
  const playbackRateOptions = useMemo(() => createPlaybackRateOptions(effectivePlaybackRate), [effectivePlaybackRate]);
  const playbackRateSelectOptions = useMemo(
    () => createRateSelectOptions(playbackRateOptions),
    [playbackRateOptions],
  );
  const holdRateSelectOptions = useMemo(
    () => createRateSelectOptions(holdRates),
    [],
  );
  const seekStepSelectOptions = useMemo(
    () => createSeekStepSelectOptions(),
    [],
  );
  const shellStyle = useMemo(
    () =>
      ({
        "--player-column-width": adaptiveColumns ? `${adaptiveColumns.playerWidth}px` : "1fr",
        "--player-frame-height": adaptiveColumns ? `${adaptiveColumns.playerHeight}px` : "100%",
        "--playlist-width": `${
          adaptiveColumns?.playlistWidth ?? playlistWidthOverride ?? playlistResizeDefaultWidth
        }px`,
      }) as CSSProperties,
    [adaptiveColumns, playlistWidthOverride],
  );
  const updatePlaylistWidthFromPointer = useCallback((clientX: number) => {
    const shell = appShellRef.current;
    if (!shell) return;

    const shellRect = shell.getBoundingClientRect();
    const shellStyles = window.getComputedStyle(shell);
    const paddingLeft = parseCssNumber(shellStyles.paddingLeft, 0);
    const paddingRight = parseCssNumber(shellStyles.paddingRight, 0);
    const columnGap = parseCssNumber(shellStyles.columnGap, 12);
    const availableWidth = shell.clientWidth - paddingLeft - paddingRight;
    // 与自适应分配共用同一份上限口径（以前两处各写一遍，兜底值还不一样）。
    const maxWidth = resolvePlaylistMaxWidth({ availableWidth, columnGap });
    const pointerWidth = shellRect.right - clientX - paddingRight;
    setPlaylistWidthOverride(Math.round(clamp(pointerWidth, playlistResizeMinWidth, maxWidth)));
  }, []);
  const handlePlaylistResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || window.innerWidth <= 980) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      updatePlaylistWidthFromPointer(event.clientX);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        updatePlaylistWidthFromPointer(moveEvent.clientX);
      };
      // pointercancel 也要收：触摸/笔被系统取消时不会再有 pointerup，
      // 只挂 pointerup 会把 pointermove 永久留在 document 上，之后每次拖拽再叠一层。
      const handlePointerEnd = () => {
        document.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("pointerup", handlePointerEnd);
        document.removeEventListener("pointercancel", handlePointerEnd);
      };

      document.addEventListener("pointermove", handlePointerMove);
      document.addEventListener("pointerup", handlePointerEnd, { once: true });
      document.addEventListener("pointercancel", handlePointerEnd, { once: true });
    },
    [updatePlaylistWidthFromPointer],
  );
  const currentMediaRootId = currentVideo?.mediaRootId ?? mediaRootId;
  const currentMediaLibraryRoot = useMemo(() => {
    const roots = localConfig?.mediaRoots ?? [];
    if (currentMediaRootId) {
      return roots.find((root) => root.id === currentMediaRootId) ?? null;
    }

    const currentDirectoryName = directoryRef.current?.name;
    if (!currentDirectoryName) return null;
    const matches = roots.filter((root) => root.basename === currentDirectoryName);
    return matches.length === 1 ? matches[0] : null;
  }, [currentMediaRootId, localConfig]);
  useEffect(() => {
    if (!currentVideo || !currentMediaRootId || !supportsServerFileAccess(currentMediaLibraryRoot)) return;

    let isCancelled = false;
    void fetchTranslatedSubtitle({ rootId: currentMediaRootId, relativePath: currentVideo.relativePath })
      .then((subtitle) => {
        if (isCancelled) return;
        if (!subtitle) {
          const removedSubtitles = subtitlesRef.current.filter((item) =>
            !item.isManual &&
            (item.mediaRootId === undefined || item.mediaRootId === currentMediaRootId) &&
            getSubtitlePathMatchPriority(currentVideo.relativePath, item.relativePath) === 0,
          );
          if (!removedSubtitles.length) return;
          removedSubtitles.forEach((item) => revokeObjectUrl(item.url));
          const nextSubtitles = subtitlesRef.current.filter((item) => !removedSubtitles.includes(item));
          subtitlesRef.current = nextSubtitles;
          setSubtitles(nextSubtitles);
          return;
        }
        if (subtitlesRef.current.some((item) => item.id === subtitle.id)) return;
        const isSameSubtitlePath = (item: SubtitleItem) =>
          item.mediaRootId === subtitle.mediaRootId &&
          item.relativePath.toLowerCase() === subtitle.relativePath.toLowerCase();
        subtitlesRef.current
          .filter(isSameSubtitlePath)
          .forEach((item) => revokeObjectUrl(item.url));
        const nextSubtitles = [
          ...subtitlesRef.current.filter((item) => !isSameSubtitlePath(item)),
          { ...subtitle, videoId: currentVideo.id },
        ];
        subtitlesRef.current = nextSubtitles;
        autoSubtitleSelectionVideoIdRef.current = currentVideo.id;
        setSubtitles(nextSubtitles);
      })
      .catch((error) => {
        // 同目录 -translated 字幕是即时检查出来的；失败必须说清楚，
        // 否则用户只会看到"字幕下拉里没有中文字幕"，不知道是没有还是没读到。
        if (isCancelled) return;
        setMessage(
          `未能加载同目录中文字幕（-translated）：${error instanceof Error ? error.message : "请求失败"}`,
          "warning",
        );
      });

    return () => {
      isCancelled = true;
    };
  }, [currentMediaLibraryRoot, currentMediaRootId, currentVideo, subtitlesRef]);
  const canUseEmbeddedSubtitles = Boolean(
    currentVideo &&
      currentMediaRootId &&
      supportsServerFileAccess(currentMediaLibraryRoot) &&
      localConfig?.ffmpeg.ffmpeg &&
      localConfig.ffmpeg.ffprobe,
  );
  const canUseServerMediaTools = Boolean(
    currentVideo &&
      currentMediaRootId &&
      supportsServerFileAccess(currentMediaLibraryRoot) &&
      localConfig?.ffmpeg.ffmpeg &&
      localConfig.ffmpeg.ffprobe,
  );
  // 兼容 MP4 入口由 ffprobe 探测结果决定，不按扩展名猜：编码本身兼容时无损转封装，
  // VC-1/WMV3/MPEG-4 ASP 等不兼容编码则按需转成 H.264/AAC。
  const compatibleMediaAction = useMemo(
    () => getCompatibleMediaAction(currentVideo, { canUseServerTools: canUseServerMediaTools }),
    [canUseServerMediaTools, currentVideo],
  );
  const compatibleMediaDisabledReason = !currentVideo
    ? "请先选择影片。"
    : currentMediaLibraryRoot?.source === "browser" && !currentMediaLibraryRoot.localPath
      ? "请先在首页媒体库管理中配置本机路径。"
    : !canUseServerMediaTools
      ? "需要本机路径与 ffmpeg/ffprobe 才能生成或转码兼容 MP4。"
      : currentVideo.playability?.compatibleUrl
        ? "当前影片已经使用兼容 MP4。"
        : currentVideo.playability?.reason || "当前影片不需要生成兼容 MP4。";
  // direct + canRemux 是「文件本来能播，只是索引/时间戳可能有问题」的维护动作：它属于播放设置，
  // 和"这个格式根本播不了"不是同一件事（后者在画面区中央提示）。
  const isCompatibleMediaRepair = compatibleMediaAction.canCreate && currentVideo?.playability?.status === "direct";
  // 文件格式浏览器播不了（容器不解封装）时，提示与"生成兼容 MP4"按钮放在画面区中央，
  // 和投屏/画中画提示同一套卡片——放进播放设置里等于把原因藏起来，用户只看到黑屏。
  //
  // `videoTrackUndecoded` 是第三个口径：容器能解封装、媒体元素又不报错（Chromium 播 mpeg4 就是
  // 这样：error 为 null、音频照放、一帧画面都没有），前两条路都盖不住，只能靠引擎实测的事实。
  const videoTrackUndecoded = useMemo(
    () => Boolean(
      currentVideo &&
      videoElementPicture?.videoId === currentVideo.id &&
      isVideoTrackUndecoded({
        readyState: videoElementPicture.readyState,
        videoWidth: videoElementPicture.videoWidth,
        probedVideoCodec: currentVideo.playability?.videoCodec,
      }),
    ),
    [currentVideo, videoElementPicture],
  );
  const unplayableMediaNotice = useMemo(
    () => describeUnplayableMediaNotice({
      videoName: currentVideo?.name ?? "",
      containerUndemuxable: Boolean(currentVideo?.playability?.containerUndemuxable),
      videoTrackUndecoded,
      hasCompatibleMedia: Boolean(currentVideo?.playability?.compatibleUrl),
      detail: !canUseServerMediaTools && currentMediaLibraryRoot?.source === "browser" && !currentMediaLibraryRoot.localPath
        ? "请先在首页媒体库管理中配置本机路径，再检测并生成兼容 MP4。"
        : !canUseServerMediaTools && (!localConfig?.ffmpeg.ffmpeg || !localConfig.ffmpeg.ffprobe)
          ? "需要安装并配置 ffmpeg/ffprobe，才能生成或转码兼容 MP4。"
          : currentVideo?.playability?.reason ?? "",
      actionLabel: compatibleMediaVideoId ? "查看生成进度" : compatibleMediaAction.label,
    }),
    [canUseServerMediaTools, compatibleMediaAction.label, compatibleMediaVideoId, currentMediaLibraryRoot, currentVideo, localConfig, videoTrackUndecoded],
  );
  // 浏览器**真的**报了错（解码失败、读不到文件）时，画面是黑的而探测层面可能毫无预判
  // （例如浏览器媒体库没有本机路径、或编码层面 unsupported）。这种情况必须把实测结果放到画面区，
  // 否则用户只看到一块没有任何说明的黑屏。有容器层面的预判时由 PlayerStage 优先显示那张卡。
  const mediaErrorNotice = useMemo(
    () => currentVideo && videoElementError?.videoId === currentVideo.id
      ? describeMediaElementErrorNotice({
          videoName: currentVideo.name,
          errorCode: videoElementError.code,
          actionLabel: compatibleMediaAction.canCreate ? compatibleMediaAction.label : "",
          // 卡片上的说明必须和按钮说的是同一件事：换封装与转码的代价差一个量级。
          actionMode: compatibleMediaAction.mode,
          detail: !canUseServerMediaTools && currentMediaLibraryRoot?.source === "browser" && !currentMediaLibraryRoot.localPath
            ? "浏览器没能播放这个文件；请先在首页媒体库管理中配置本机路径，再由 ffprobe 判断能否无损生成兼容 MP4。"
            : !canUseServerMediaTools && (!localConfig?.ffmpeg.ffmpeg || !localConfig.ffmpeg.ffprobe)
              ? "浏览器没能播放这个文件；需要安装并配置 ffmpeg/ffprobe，才能生成或转码兼容 MP4。"
              : undefined,
        })
      : null,
    [
      canUseServerMediaTools,
      compatibleMediaAction.canCreate,
      compatibleMediaAction.label,
      compatibleMediaAction.mode,
      currentMediaLibraryRoot,
      currentVideo,
      localConfig,
      videoElementError,
    ],
  );
  // 只有"还在跑/正在取消"的任务才占住"同一部影片再发起一次"的入口：失败、取消、中断的记录留在后台任务里是为了留痕，
  // 服务端其实已经空闲，拿 task 是否存在去禁用按钮就会变成"留着上次失败的行，这次再也跑不了"。
  // 排队中的任务同样不占入口——队列的用法就是"先排上，回头再来看"。
  const hasActiveMediaProcessingTask = mediaProcessingTasks.some((task) => isActiveMediaProcessingTask(task));
  const hasQueuedMediaProcessingTask = mediaProcessingTasks.some((task) => isQueuedMediaProcessingTask(task));
  const hasUnfinishedMediaProcessingTask = hasUnfinishedMediaProcessingTasks(mediaProcessingTasks);
  // 详情弹窗总要看一条：优先"用户正在看的"，其次真正在跑的，再次排在队首的，最后才是留痕的结束记录。
  const mediaProcessingTask = useMemo(() => (
    mediaProcessingTasks.find((task) => task.isDialogOpen)
    ?? mediaProcessingTasks.find((task) => isActiveMediaProcessingTask(task))
    ?? mediaProcessingTasks.find((task) => isQueuedMediaProcessingTask(task))
    ?? mediaProcessingTasks.at(-1)
    ?? null
  ), [mediaProcessingTasks]);
  // 队列现在支持并发与排队，所以"已有任务在跑"不再禁用发起入口，只提示新任务会排到队尾。
  const mediaProcessingQueueHint = hasUnfinishedMediaProcessingTask
    ? `后台任务队列：${mediaProcessingTasks.filter((task) => isActiveMediaProcessingTask(task)).length} 个正在运行，${mediaProcessingTasks.filter((task) => isQueuedMediaProcessingTask(task)).length} 个等待中。新发起的任务会排到队尾，前一个跑完自动开始。`
    : "";  const highlightMontageDisabledReason = !currentVideo
      ? "请先选择影片。"
      : !currentVideoEditSegments.length
        ? "请先用剪刀标记要保留的片段。"
        : !currentMediaRootId || !currentMediaLibraryRoot
          ? "当前影片没有可解析的媒体根目录。"
          : !supportsServerFileAccess(currentMediaLibraryRoot)
            ? "浏览器添加的媒体库需要先配置本机路径。"
            : !localConfig?.ffmpeg.ffmpeg || !localConfig.ffmpeg.ffprobe
              ? "需要先安装 ffmpeg 和 ffprobe。"
              : "";
  const canGenerateHighlightMontage = !highlightMontageDisabledReason;
  const ladaRestorationDisabledReason = !currentVideo
      ? "请先选择影片。"
      : !currentMediaRootId || !currentMediaLibraryRoot
        ? "当前影片没有可解析的媒体根目录。"
        : !supportsServerFileAccess(currentMediaLibraryRoot)
          ? "浏览器添加的媒体库需要先配置本机路径。"
          : !localConfig?.lada.available
            ? "未检测到 D:\\lada\\lada-cli.exe。"
            : "";
  const canRestoreWithLada = !ladaRestorationDisabledReason;
  // 发射（打点）统计对全部影片生效：媒体模式移除后不再按媒体库分类。
  const canRecordEmission = Boolean(currentVideo);
  const currentVideoSpecialStats = useMemo(() => {
    if (!currentVideo) {
      return {
        emissionCount: 0,
        playCount: 0,
        playIntensity: null as number | null,
        lastEmissionLabel: "暂无",
      };
    }
    const stats = videoStatsRef.current[createVideoStatsKey(currentVideo)];
    const durationSeconds = stats?.durationSeconds || currentVideo.duration || 0;
    return {
      emissionCount: stats?.emissionCount ?? 0,
      playCount: stats?.playCount ?? 0,
      playIntensity: durationSeconds > 0 && stats?.totalPlayedSeconds
        ? stats.totalPlayedSeconds / durationSeconds
        : null,
      lastEmissionLabel: stats?.lastEmissionAt ? formatRelativeTime(stats.lastEmissionAt) : "暂无",
    };
  }, [currentVideo, videoStatsRevision]);

  const {
    recordPlaybackEndedForActivity,
    recordPlaybackEndedForStats,
    recordPlaybackProgressForActivity,
    recordPlaybackProgressForStats,
    recordPlaybackStartForActivity,
    recordPlaybackStartForStats,
    resetPlaybackProgressClock,
    updateSpecialVideoStats,
    updateWatchActivity,
  } = usePlaybackActivityController({
    currentVideoId,
    localConfigRef,
    playbackActivitySessionRef,
    playbackStatsSessionRef,
    setMessage,
    setVideoStatsRevision,
    setWatchActivityRevision,
    videoRef,
    videoStatsRef,
    watchActivityRef,
  });

  const recordEmissionForCurrentVideo = useCallback(() => {
    if (!currentVideo || !canRecordEmission) return;
    setLaunchEffectKey((key) => key + 1);
    if (launchEffectTimerRef.current !== null) {
      window.clearTimeout(launchEffectTimerRef.current);
    }
    launchEffectTimerRef.current = window.setTimeout(() => {
      setLaunchEffectKey(0);
      launchEffectTimerRef.current = null;
    }, ROCKET_LAUNCH_EFFECT_DURATION_MS);
    updateSpecialVideoStats(
      currentVideo,
      (stats) => ({
        ...stats,
        emissionCount: stats.emissionCount + 1,
        lastEmissionAt: Date.now(),
        durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : stats.durationSeconds,
        updatedAt: Date.now(),
      }),
      { saveMessage: "已记录一次发射。" },
    );
    updateWatchActivity(currentVideo, { emissionCount: 1 });
  }, [canRecordEmission, currentVideo, duration, updateSpecialVideoStats, updateWatchActivity]);

  useEffect(() => {
    return () => {
      if (launchEffectTimerRef.current !== null) {
        window.clearTimeout(launchEffectTimerRef.current);
      }
    };
  }, []);

  const resolveMediaRootId = useCallback((directoryName: string) => {
    const matches = findMediaRootsByDirectoryName(localConfigRef.current?.mediaRoots ?? [], directoryName);
    return matches.length === 1 ? matches[0].id : null;
  }, []);

  /**
   * 目录 → 媒体根：先看句柄证据，再退回目录名。
   *
   * 目录名不是身份（`F:\学习资料` 与 `G:\学习资料` 同名），所以句柄 `isSameEntry`
   * 证明成立时优先采信；证明不了才退回"同名且唯一"的老口径。
   */
  const resolveMediaRootIdForDirectory = useCallback(
    async (directory: FileSystemDirectoryHandle) => {
      const roots = localConfigRef.current?.mediaRoots ?? [];
      const handleMatchedRootId = await findMediaRootIdByDirectory(
        directory,
        roots.map((root) => root.id),
      ).catch(() => null);
      if (handleMatchedRootId) return handleMatchedRootId;
      return resolveMediaRootId(directory.name);
    },
    [resolveMediaRootId],
  );

  const ensureMediaRootForDirectory = useCallback(
    async (directory: FileSystemDirectoryHandle): Promise<{ id: string; note: string } | null> => {
      const roots = localConfigRef.current?.mediaRoots ?? [];
      const handleMatchedRootId = await findMediaRootIdByDirectory(
        directory,
        roots.map((root) => root.id),
      ).catch(() => null);
      const decision = resolveMediaRootAddDecision({
        roots,
        directoryName: directory.name,
        handleMatchedRootId,
      });

      // 句柄已经证明这个目录就是某个已有库：这才是"该媒体库已添加"。
      if (decision.kind === "existing") {
        const shouldRescan = await requestExistingMediaRootRescan(directory.name, decision.root.label);
        return shouldRescan ? { id: decision.root.id, note: "" } : null;
      }

      // 有同名库但句柄证明不了是不是同一个目录（旧配置没有句柄）：交给用户裁决。
      // 以前这里按目录名直接判定"已添加"，于是 F:\学习资料 挡掉了 G:\学习资料，
      // 点"重新扫描"还会拿前者的 rootId 去装后者的文件。
      let allowDuplicatePath = false;
      if (decision.kind === "ambiguous") {
        const resolution = await requestAmbiguousMediaRootResolution(directory.name, decision.candidates);
        if (resolution === "existing" && decision.candidates.length === 1) {
          // 用户说"就是这个库"只对本次生效：用户判断不是句柄证据，写进身份表以后
          // 再选同一个目录就会被判成"已添加"，反而又加不进去了。
          return { id: decision.candidates[0].id, note: "" };
        }
        if (resolution !== "new") return null;
        allowDuplicatePath = true;
      }

      const label = (await requestMediaRootLabel(directory.name))?.trim();
      if (!label) return null;

      const response = await upsertLocalMediaRoot({
        label,
        path: directory.name,
        source: "browser",
        ...(allowDuplicatePath ? { allowDuplicatePath: true } : {}),
      });
      const nextConfig = normalizeClientLocalConfig(response);
      setLocalConfig(nextConfig);
      localConfigRef.current = nextConfig;
      await rememberMediaRootDirectory(response.mediaRoot.id, directory).catch(() => undefined);
      return {
        id: response.mediaRoot.id,
        // 同名新增出来的库在列表里只能靠本机路径区分，而且没有本机路径时服务端扫描、
        // 缩略图、清理都不生效。这条提醒挂在扫描结束的回执上（扫描中的进度文案会覆盖提示条）。
        note: allowDuplicatePath
          ? `；「${label}」与同名的媒体库在列表里按本机路径区分，请为它配置本机路径，服务端扫描、缩略图和清理才会生效`
          : "",
      };
    },
    [requestAmbiguousMediaRootResolution, requestExistingMediaRootRescan, requestMediaRootLabel],
  );

  const {
    areControlsVisible,
    handlePlayerPointerMove,
    hideControls,
    keepControlsVisible,
    revealControls,
    scheduleControlsHide,
    showControls,
  } = usePlayerControlsVisibility({
    currentVideo,
    isCinemaMode,
    isFullscreen,
    isPlaying,
    playerRef,
    controlBarRef,
  });

  const {
    autoNextPrompt,
    canPlayNext,
    canPlayPrevious,
    cancelAutoNextPrompt,
    confirmAutoNext,
    getNextVideoId,
    playNext,
    playPrevious,
    startAutoNextPrompt,
  } = useAutoNextController({
    currentVideoId,
    isFavoriteQueue: playbackMode === "favorites-only" || playlistFilter === "favorites",
    playbackMode,
    playbackQueueVideos,
    selectVideoRef,
    setMessage,
    videosRef,
  });

  const playNextInCurrentContext = useCallback(() => {
    if (segmentPlayback.isActive) segmentPlayback.playNext();
    else playNext();
  }, [playNext, segmentPlayback.isActive, segmentPlayback.playNext]);
  const playPreviousInCurrentContext = useCallback(() => {
    if (segmentPlayback.isActive) segmentPlayback.playPrevious();
    else playPrevious();
  }, [playPrevious, segmentPlayback.isActive, segmentPlayback.playPrevious]);

  useEffect(() => {
    let isCancelled = false;
    loadLocalConfig()
      .then((config) => {
        if (isCancelled) return;
        const normalizedConfig = normalizeClientLocalConfig(config);
        setLocalConfig(normalizedConfig);
        localConfigRef.current = normalizedConfig;
      })
      .catch(() => {
        if (isCancelled) return;
        setLocalConfig({
          mediaRoots: [],
          casting: { enabled: true, gatewayPort: 3002 },
          ffmpeg: { ffmpeg: false, ffprobe: false },
          lada: { available: false },
          ai: { configured: false, model: "deepseek-chat" },
        });
      });
    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;
    loadVideoVersionRelations()
      .then((response) => {
        if (isCancelled) return;
        updateVideoVersionRelationGroups(response.groups);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!isCancelled) setIsVideoVersionRelationsReady(true);
      });
    return () => {
      isCancelled = true;
    };
  }, [updateVideoVersionRelationGroups]);

  useEffect(() => {
    if (!localConfig || mediaRootId || !directoryRef.current) return;
    const nextMediaRootId = resolveMediaRootId(directoryRef.current.name);
    if (!nextMediaRootId) return;
    setMediaRootId(nextMediaRootId);
    // 整库补 mediaRootId：从 ref 算好再 setState（updater 里改 ref 不是纯函数）。
    const nextVideos = videosRef.current.map((video) => ({ ...video, mediaRootId: nextMediaRootId }));
    videosRef.current = nextVideos;
    setVideos(nextVideos);
  }, [localConfig, mediaRootId, resolveMediaRootId]);

  const focusPlayer = useCallback(() => {
    playerRef.current?.focus({ preventScroll: true });
  }, []);

  const revokeVideoUrls = useCallback((items: VideoItem[]) => {
    items.forEach((video) => {
      revokeObjectUrl(video.url);
      revokeObjectUrl(video.thumbnailUrl);
    });
  }, []);

  const revokeReplacedMediaRootVideoUrls = useCallback((replacedVideos: VideoItem[], nextVideos: VideoItem[]) => {
    const retainedVideoIds = new Set(nextVideos.map((video) => video.id));
    replacedVideos.forEach((video) => {
      revokeObjectUrl(video.url);
      if (!retainedVideoIds.has(video.id) && video.thumbnailUrl && isObjectUrl(video.thumbnailUrl)) {
        revokeObjectUrl(video.thumbnailUrl);
      }
    });
  }, []);

  const importLegacyStoreForScannedRoot = useCallback(
    async (root: LocalMediaRoot, rootVideos: ScannedServerVideo[], baseStore: PlayerDataStore) => {
      if (!rootVideos.length) return baseStore;
      const legacyMedia: MediaCollection = {
        videos: rootVideos,
        subtitles: [],
        scannedFiles: rootVideos.length,
        filteredSmallVideos: 0,
      };
      const legacyMetadata = createLibraryMetadata({ name: root.basename } as FileSystemDirectoryHandle, legacyMedia);
      const legacyStore = await loadPlayerDataStore(legacyMetadata.id, legacyMetadata).catch(() => null);
      if (!legacyStore || !hasStoredData(legacyStore)) return baseStore;
      const legacyToGlobalId = new Map(rootVideos.map((video) => [video.legacyId ?? createLegacyVideoId(video.relativePath, video), video.id]));
      // 迁移口径只有一份（src/legacyStoreMigration.ts）：loadDirectoryMedia 那条路径也走它。
      return mergeLegacyPlayerDataStore({ baseStore, legacyStore, legacyToGlobalId }).store;
    },
    [],
  );

  const restoreCachedGlobalMediaLibrary = useCallback(async () => {
    const currentConfig = localConfigRef.current;
    if (!currentConfig || videosRef.current.length) return;
    performance.mark("startup:restore-start");
    const [storedCache, startupData] = await Promise.all([
      loadCachedMediaRootScan(),
      loadGlobalPlayerStartupData().catch(() => null),
    ]);
    if (!storedCache || !storedCache.videos.length) return;
    const cache = alignCachedMediaRootScanWithConfig(storedCache, currentConfig);
    if (!cache.videos.length) return;

    const nextDataStore = startupData
      ? { ...createDefaultPlayerDataStore(cache.metadata), ...startupData, metadata: cache.metadata }
      : await loadGlobalPlayerDataStore(cache.metadata).catch(() => createDefaultPlayerDataStore(cache.metadata));
    const nextVideos = mergeVideoRuntimeState(cache.videos, videosRef.current);
    videosRef.current = nextVideos;
    subtitlesRef.current = cache.subtitles;
    libraryIdRef.current = "global";
    libraryMetadataRef.current = cache.metadata;
    setLibraryId("global");
    setMediaRootId(null);
    setMediaRootStatuses(cache.metadata.mediaRoots);
    setVideos(nextVideos);
    setSubtitles(cache.subtitles);
    const applyStartedAt = performance.now();
    applyPlayerDataStore({
      ...nextDataStore,
      metadata: cache.metadata,
    });
    performance.measure("startup:react-state-apply", { start: applyStartedAt, end: performance.now() });

    setCurrentVideoId((currentId) => currentId ?? pickInitialVideoId(nextVideos, nextDataStore));
    setMessage(`已加载上次媒体库结果：${nextVideos.length} 个视频，未重新扫描磁盘`);
    requestAnimationFrame(() => {
      performance.mark("startup:home-interactive");
      performance.measure("startup:home-interactive", "startup:restore-start", "startup:home-interactive");
    });
  }, [applyPlayerDataStore]);

  const loadGlobalMediaLibrary = useCallback(async () => {
    if (!localConfigRef.current) return;
    performance.mark("startup:scan-start");
    beginMediaScan();
    setVideoSearchQuery("");
    setMessage("正在扫描全局媒体库...", "progress");
    try {
      const [scan, storedData] = await Promise.all([
        scanMediaRoots(),
        loadGlobalPlayerDataStore().catch(() => null),
      ]);
      let nextDataStore = storedData ?? createDefaultPlayerDataStore(scan.metadata);
      nextDataStore = {
        ...nextDataStore,
        metadata: scan.metadata,
      };

      for (const rootResult of scan.roots) {
        if (rootResult.status.status !== "ready") continue;
        nextDataStore = await importLegacyStoreForScannedRoot(rootResult.root, rootResult.videos, nextDataStore);
        nextDataStore = migrateMovedVideoData(nextDataStore, rootResult.videos);
      }

      // 读不到的媒体根本次返回 0 个视频：直接换成 scan.videos 会把用户正在用的媒体库静默清空，
      // 所以保留这些媒体根的既有条目并说明原因。
      const preservedVideos = preserveUnreadableRootItems(scan.videos, videosRef.current, scan.metadata.mediaRoots);
      const preservedSubtitles = preserveUnreadableRootItems(scan.subtitles, subtitlesRef.current, scan.metadata.mediaRoots);
      const nextVideos = mergeVideoRuntimeState([...scan.videos, ...preservedVideos], videosRef.current);
      const nextSubtitles = await Promise.all(
        [...scan.subtitles, ...preservedSubtitles].map(async (subtitle) => ({
          ...subtitle,
          url: await createSubtitleUrl(subtitle),
        })),
      );
      videosRef.current = nextVideos;
      subtitlesRef.current = nextSubtitles;
      libraryIdRef.current = "global";
      libraryMetadataRef.current = scan.metadata;
      setLibraryId("global");
      setMediaRootId(null);
      setMediaRootStatuses(scan.metadata.mediaRoots);
      setVideos(nextVideos);
      setSubtitles(nextSubtitles);
      const applyStartedAt = performance.now();
      applyPlayerDataStore(nextDataStore);
      performance.measure("startup:react-state-apply", { start: applyStartedAt, end: performance.now() });
      hasHydratedDeferredPlayerDataRef.current = true;

      const restoredEmbeddedSubtitles = await restoreCachedEmbeddedSubtitles(nextDataStore.embeddedSubtitles, nextVideos, null, fetchJson);
      if (restoredEmbeddedSubtitles.length) {
        const restoredIds = new Set(restoredEmbeddedSubtitles.map((subtitle) => subtitle.id));
        const mergedSubtitles = [
          ...nextSubtitles.filter((subtitle) => !restoredIds.has(subtitle.id)),
          ...restoredEmbeddedSubtitles,
        ];
        subtitlesRef.current = mergedSubtitles;
        setSubtitles(mergedSubtitles);
      }

      await saveGlobalPlayerDataStore({
        ...nextDataStore,
        metadata: scan.metadata,
        embeddedSubtitles: createPersistedEmbeddedSubtitles(subtitlesRef.current),
      }).catch(() => undefined);
      await saveCachedMediaRootScan(createCachedMediaRootScan(scan, nextVideos, scan.subtitles)).catch(() => undefined);

      const firstVideo = getFirstSortedVideo(
        nextVideos,
        nextDataStore.preferences.playlistSortMode,
        nextDataStore.preferences.isPlaylistSortReversed,
        {},
        new Map(),
        nextDataStore.videoRatings,
      );
      const resumeTarget = getLatestResumableVideo(nextVideos, nextDataStore.progress);
      setCurrentVideoId((currentId) => currentId ?? resumeTarget?.video.id ?? firstVideo?.id ?? null);
      requestAnimationFrame(() => {
        performance.mark("startup:home-interactive");
        performance.measure("startup:home-interactive", "startup:scan-start", "startup:home-interactive");
      });
      setMessage(
        preservedVideos.length
          ? `已加载全局媒体库 ${nextVideos.length} 个视频；其中 ${preservedVideos.length} 个来自读不到的媒体库，已保留列表条目（需配置本机路径或重新授权）。`
          : nextVideos.length
            ? `已加载全局媒体库 ${nextVideos.length} 个视频，已过滤 ${scan.filteredSmallVideos} 个小文件或特殊命名视频`
            : "没有可自动扫描的媒体文件；浏览器媒体库可能需要配置本机路径或重新授权。",
        preservedVideos.length || nextVideos.length ? "info" : "warning",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "扫描全局媒体库失败。", "error");
    } finally {
      endMediaScan();
    }
  }, [applyPlayerDataStore, importLegacyStoreForScannedRoot]);

  const metadataScrape = useMetadataScrapeController({
    currentVideoId,
    notify: (text, tone) => notify(text, tone === "progress" ? "info" : tone),
    onTaskSettled: (task) => {
      if (task.state === "done") {
        void loadGlobalMediaLibrary();
      }
    },
  });

  const openMetadataScrapeDialog = useCallback((video: VideoItem) => {
    setMetadataScrapeError("");
    setMetadataScrapeCandidate(video);
  }, []);

  const closeMetadataScrapeDialog = useCallback(() => {
    if (metadataScrape.isStarting) return;
    setMetadataScrapeCandidate(null);
    setMetadataScrapeError("");
  }, [metadataScrape.isStarting]);

  const confirmMetadataScrape = useCallback(async () => {
    if (!metadataScrapeCandidate) return;
    setMetadataScrapeError("");
    try {
      await metadataScrape.startTask(metadataScrapeCandidate);
    } catch (error) {
      setMetadataScrapeError(error instanceof Error ? error.message : "启动刮削失败。");
    }
  }, [metadataScrape, metadataScrapeCandidate]);

  const metadataScrapeTaskForCandidate = metadataScrapeCandidate
    ? [...metadataScrape.tasks].reverse().find((task) => task.videoId === metadataScrapeCandidate.id) ?? null
    : null;

  const metadataTaskBadgeByVideoId = useMemo(() => {
    const badges = new Map<string, { label: string; tone: "active" | "deferred" | "failed" }>();
    for (const task of metadataScrape.tasks) {
      if (task.state === "deferred" || task.state === "scraped") {
        badges.set(task.videoId, { label: "待整理", tone: "deferred" });
      } else if (task.state === "failed") {
        badges.set(task.videoId, { label: "刮削失败", tone: "failed" });
      } else if (["queued", "scraping", "organizing", "migrating", "cancelling"].includes(task.state)) {
        badges.set(task.videoId, { label: "刮削中", tone: "active" });
      }
    }
    return badges;
  }, [metadataScrape.tasks]);

  /**
   * 下载完成：先强制刷新媒体库，再把"刚消失的下载条目"映射成刷新后的影片。
   *
   * 不能只凭「条目消失」就提示完成——用户在迅雷里删任务也会让条目消失。
   * 这里同时看条目最后状态和影片是不是本轮新出现：切到后台期间完成、回来时
   * 条目直接从 downloading 消失的情况也能识别。
   */
  const handleDownloadItemsRemoved = useCallback(async (removedItems: MediaDownloadItem[]) => {
    const previousVideos = videosRef.current;
    await loadGlobalMediaLibrary();
    if (!removedItems.length) return;
    const importedVideos = resolveDownloadCompletionVideos({
      removedItems,
      previousVideos,
      nextVideos: videosRef.current,
    });
    const first = importedVideos[0];
    if (!first) return;
    const extra = importedVideos.length > 1 ? `（另有 ${importedVideos.length - 1} 部）` : "";
    notify(
      isPrivacyMode ? `下载完成，已加入媒体库${extra}` : `下载完成：${first.name}${extra}`,
      "info",
      {
        label: "立即播放",
        run: () => { openDownloadedVideoRef.current(first.id); },
      },
    );
  }, [isPrivacyMode, loadGlobalMediaLibrary, notify]);

  const mediaDownloadRoots = useMemo(
    () => (localConfig?.mediaRoots ?? []).filter((root) => supportsServerFileAccess(root)),
    [localConfig?.mediaRoots],
  );
  const mediaDownloadMonitor = useMediaDownloadMonitor({
    enabled: Boolean(localConfig),
    mediaRoots: mediaDownloadRoots,
    fetchJson,
    onItemsRemoved: handleDownloadItemsRemoved,
    // 迅雷里刚建立的任务如果库里已经有同名影片，只在它第一次出现时提示一次：
    // 用户下载时不会先来应用里查，这条提示是他唯一能在下完之前取消迅雷任务的机会。
    // 提示条只放得下一句话，多条命中时其余只报条数，完整内容在后台任务卡片那一行。
    onNewDownloadMatches: (items) => {
      const first = items[0];
      if (!first?.libraryMatch) return;
      const extra = items.length > 1 ? `（另有 ${items.length - 1} 个新任务也命中媒体库）` : "";
      notify(
        `${describeDownloadLibraryMatch(first.libraryMatch, formatFileSize, formatTime)}${extra}`,
        "warning",
      );
    },
  });

  useEffect(() => {
    if (!localConfig) return;
    if (mediaRootCacheLoadAttemptedRef.current) return;
    mediaRootCacheLoadAttemptedRef.current = true;
    if (shouldAutoScanGlobalMediaLibrary(localConfig)) {
      void loadGlobalMediaLibrary().finally(() => setHasInitialMediaLoadSettled(true));
      return;
    }
    void restoreCachedGlobalMediaLibrary().finally(() => setHasInitialMediaLoadSettled(true));
  }, [loadGlobalMediaLibrary, localConfig, restoreCachedGlobalMediaLibrary]);

  useEffect(() => {
    if (libraryId !== "global" || hasHydratedDeferredPlayerDataRef.current) return;
    const timer = window.setTimeout(() => {
      void hydrateDeferredPlayerData().catch(() => {
        deferredPlayerDataPromiseRef.current = null;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeView, hydrateDeferredPlayerData, libraryId]);

  const requestRemoveMediaRoot = useCallback((root: LocalMediaRoot) => {
    setMediaRootRemoveCandidate(root);
  }, []);
  const confirmRemoveMediaRoot = useCallback(async () => {
    const candidate = mediaRootRemoveCandidate;
    if (!candidate || isMediaRootRemovePending) return;
    setIsMediaRootRemovePending(true);
    try {
      const response = await removeLocalMediaRoot(candidate.id);
      const nextConfig = normalizeClientLocalConfig(response);
      setLocalConfig(nextConfig);
      localConfigRef.current = nextConfig;
      // 句柄是媒体库的身份证据，库没了就一起丢掉，避免它继续参与同目录判定。
      await forgetMediaRootDirectory(candidate.id).catch(() => undefined);
      setMediaRootRemoveCandidate(null);
      setMessage(`已移除媒体库「${candidate.label}」，磁盘上的文件没有被改动。`);
      // 媒体库内容变了，刷新一次让列表与服务端的根状态一致。
      await loadGlobalMediaLibrary();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "移除媒体库失败。", "error");
    } finally {
      setIsMediaRootRemovePending(false);
    }
  }, [isMediaRootRemovePending, loadGlobalMediaLibrary, mediaRootRemoveCandidate, setMessage]);

  const updateVideoMetadata = useCallback(
    (videoId: string, metadata: VideoMetadata) => {
      const nextDuration = metadata.duration && Number.isFinite(metadata.duration) ? metadata.duration : undefined;
      const nextWidth = metadata.width && metadata.width > 0 ? metadata.width : undefined;
      const nextHeight = metadata.height && metadata.height > 0 ? metadata.height : undefined;
      // 早退：多数缩略图元数据与扫描结果一致（时长/分辨率已知），
      // 直接 Map 命中判断，避免 2 万级整表 map + 新数组分配 + setVideos。
      const current = videoById.get(videoId);
      if (!current || (current.duration === nextDuration && current.width === nextWidth && current.height === nextHeight)) {
        return;
      }
      const nextVideos = updateVideoInList(videosRef.current, videoId, (video) => (
        video.duration === nextDuration && video.width === nextWidth && video.height === nextHeight
          ? null
          : { ...video, duration: nextDuration, width: nextWidth, height: nextHeight }
      ));
      if (nextVideos === videosRef.current) return;
      videosRef.current = nextVideos;
      setVideos(nextVideos);
    },
    [videoById],
  );

  // 缩略图需求由各组件在渲染时登记（useVideoThumbnail），App 只负责把媒体库、
  // 尺寸口径和元数据回写出口交给调度器；不再维护"哪些视频要缩略图"的清单。
  const thumbnailQueueProgress = useThumbnailScheduler({
    libraryId,
    variant: isThumbnailDashboardVisible ? "standard" : "playlist",
    onMetadata: updateVideoMetadata,
  });

  const saveActorCoverFromVideo = useCallback(async (actorId: string, video: VideoItem) => {
    setActorCoverPendingAction(`set:${video.id}`);
    try {
      let thumbnailUrl = playlistThumbnailStore.get(video.id)?.url;
      if (!thumbnailUrl) {
        const loaded = await loadVideoThumbnail(libraryIdRef.current, video);
        thumbnailUrl = loaded.thumbnailUrl;
        if (loaded.metadata) updateVideoMetadata(video.id, loaded.metadata);
        playlistThumbnailStore.setMany([{ videoId: video.id, status: "ready", url: thumbnailUrl }]);
      }
      await writeActorCover(libraryIdRef.current, actorId, await fetchThumbnailBlob(thumbnailUrl));
      setActorCoverVersions((versions) => ({ ...versions, [actorId]: (versions[actorId] ?? 0) + 1 }));
      setMessage("演员独立封面已保存。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "演员封面保存失败。", "error");
    } finally {
      setActorCoverPendingAction(null);
    }
  }, [libraryIdRef, updateVideoMetadata]);

  const removeStoredActorCover = useCallback(async (actorId: string) => {
    setActorCoverPendingAction(`remove:${actorId}`);
    try {
      await deleteActorCover(libraryIdRef.current, actorId);
      setActorCoverVersions((versions) => ({ ...versions, [actorId]: (versions[actorId] ?? 0) + 1 }));
      setMessage("演员独立封面已移除。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "演员封面移除失败。", "error");
    } finally {
      setActorCoverPendingAction(null);
    }
  }, [libraryIdRef]);

  const saveUploadedActorCover = useCallback(async (actorId: string, file: File) => {
    setActorCoverPendingAction(`upload:${actorId}`);
    try {
      await writeActorCover(libraryIdRef.current, actorId, await createUploadedActorCoverBlob(file));
      setActorCoverVersions((versions) => ({ ...versions, [actorId]: (versions[actorId] ?? 0) + 1 }));
      setMessage("上传的演员独立封面已保存。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "演员封面上传失败。", "error");
    } finally {
      setActorCoverPendingAction(null);
    }
  }, [libraryIdRef]);

  const updateVideoPlayability = useCallback((videoId: string, playability: NonNullable<VideoItem["playability"]>) => {
    const nextVideos = updateVideoInList(videosRef.current, videoId, (video) => ({ ...video, playability }));
    if (nextVideos === videosRef.current) return;
    videosRef.current = nextVideos;
    setVideos(nextVideos);
  }, []);

  const removeVideoCompatibleMediaUrl = useCallback((videoId: string) => {
    const nextVideos = updateVideoInList(videosRef.current, videoId, (video) => {
      if (!video.playability?.compatibleUrl) return null;
      const { compatibleUrl: _removedCompatibleUrl, ...nextPlayability } = video.playability;
      return { ...video, playability: nextPlayability };
    });
    if (nextVideos === videosRef.current) return;
    videosRef.current = nextVideos;
    setVideos(nextVideos);
  }, []);

  useMediaProbeController({
    canUseServerMediaTools,
    currentMediaRootId,
    currentVideo,
    mediaProbeVideoIdRef,
    setMediaProbeVideoId,
    updateVideoMetadata,
    updateVideoPlayability,
  });

  const {
    resetVideoProgress,
    setVideoCompleted,
    toggleCurrentFavorite,
    toggleFavorite,
    updateProgress,
  } = useProgressFavoritesController({
    clearedProgressVideoIdsRef,
    currentVideo,
    currentVideoId,
    favoriteVideoIdsRef,
    isPrivacyMode,
    progressStoreRef,
    setCurrentTime,
    setFavoriteVideoIds,
    setMessage,
    setProgressStore,
    updateWatchActivity,
    videoRef,
  });

  const markCurrentVideoCompleted = useCallback((completed: boolean) => {
    if (currentVideo) setVideoCompleted(currentVideo, completed);
  }, [currentVideo, setVideoCompleted]);

  const handleRemoteCastProgress = useCallback((session: CastSession) => {
    const video = videosRef.current.find((item) => item.id === session.videoId);
    if (!video || isPrivacyMode) return;
    const remoteDuration = session.duration || video.duration || 0;
    // 投屏时以会话状态为准上报心跳：电视暂停/断开就不能再算"正在播放"。
    updateProgress(video, session.currentTime, remoteDuration, { playing: isRemotePlaying(session) });
    recordPlaybackProgressForActivity(video, session.currentTime);
    recordPlaybackProgressForStats(video, session.currentTime, remoteDuration);
  }, [isPrivacyMode, recordPlaybackProgressForActivity, recordPlaybackProgressForStats, updateProgress, videosRef]);

  const castController = useCastController({
    currentVideo,
    currentMediaRootId,
    sourceChoice: currentVideoSourceChoice,
    playbackRuntime,
    videoRef,
    setMessage,
    onRemoteProgress: handleRemoteCastProgress,
  });

  const castDisabledReason = getCastDisabledReason({
    castingEnabled: localConfig?.casting?.enabled !== false,
    hasCurrentVideo: Boolean(currentVideo),
    isSegmentPlaybackActive: segmentPlayback.isActive,
    hasServerMediaAccess: Boolean(currentMediaRootId && supportsServerFileAccess(currentMediaLibraryRoot)),
  });
  const castEnhancementCommandDisabledReason = castController.enhancementDisabledReason
    ?? (currentVideo && castDisabledReason ? castDisabledReason : undefined)
    ?? (currentVideo && ((currentVideo.width ?? 0) >= 3840 || (currentVideo.height ?? 0) >= 2160)
      ? "当前影片分辨率已达 4K"
      : undefined);

  const mediaRootLocalPathByRootId = useMemo(() => {
    const map = new Map<string, string>();
    for (const root of localConfig?.mediaRoots ?? []) {
      // 本机路径口径只有一份（browser 源取 localPath、local 源取 path）：见 mediaPathUtils.ts。
      const localPath = localRootPathForMediaRoot(root);
      if (root.id && localPath) map.set(root.id, localPath);
    }
    return map;
  }, [localConfig]);

  const openTagEditorFor = useCallback((video: VideoItem) => {
    setTagEditorVideoId(video.id);
    setIsTagDialogOpen(true);
  }, []);

  // 侧边播放列表的「打开所在文件夹」：路径由服务端拼（browser 源媒体库的本机路径在服务端），
  // 再按平台拉起系统文件管理器。回执说清**实际打开的目录**，别拿文件路径冒充目录。
  const revealVideoInFolder = useCallback(async (video: VideoItem) => {
    if (!video.mediaRootId) {
      setMessage(`《${video.name}》没有关联媒体库，无法定位本地路径。`, "warning");
      return;
    }
    try {
      const { absolutePath, directory } = await requestRevealMediaPath(video.mediaRootId, video.relativePath);
      const openedDirectory = directory || absolutePath;
      setMessage(openedDirectory
        ? `已在文件管理器中打开《${video.name}》所在文件夹：${openedDirectory}`
        : `已打开《${video.name}》所在文件夹。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "打开所在文件夹失败。", "warning");
    }
  }, [setMessage]);

  const clearCurrentLibraryRuntimeData = useCallback(() => {
    progressStoreRef.current = {};
    favoriteVideoIdsRef.current = new Set();
    videoRatingsRef.current = {};
    videoCommentsRef.current = {};
    videoTagsRef.current = {};
    actorProfilesRef.current = {};
    actorTagDefinitionsRef.current = {};
    videoActorOverridesRef.current = {};
    videoStatsRef.current = {};
    watchActivityRef.current = {};
    tagMergeDecisionsRef.current = {};
    clearedProgressVideoIdsRef.current = new Set(videosRef.current.map((video) => video.id));
    playbackStatsSessionRef.current = null;
    playbackActivitySessionRef.current = null;
    setProgressStore({});
    setFavoriteVideoIds(new Set());
    setVideoRatings({});
    setVideoComments({});
    setVideoTags({});
    setActorProfiles({});
    setActorTagDefinitions({});
    setVideoActorOverrides({});
    setWatchActivityRevision((revision) => revision + 1);
    setTagMergeDecisions({});

    const element = activeVideoElement();
    if (element && Number.isFinite(element.duration)) {
      element.currentTime = 0;
    }
    setCurrentTime(0);
  }, []);

  const {
    replacePlayerPreferences,
    toggleCinemaMode,
    togglePlaylistSortDirection,
    toggleStartFromHighEnergy,
    toggleTheme,
    updateHoldPlaybackRate,
    updatePlaybackMode,
    updatePlaylistPageSize,
    updatePlaylistSortMode,
    updateSeekStep,
  } = usePlayerPreferencesController({
    focusPlayer,
    playerPreferencesRef,
    playerSettingsRef,
    setHoldPlaybackRate,
    setIsCinemaMode,
    setIsPlaylistSortReversed,
    setMessage,
    setPlaylistPage,
    setPlaylistPageSize,
    setPlaylistSortMode,
    setPlaybackMode,
    setSeekStep,
    setShortcuts,
    setStartFromHighEnergy,
    setSubtitleStyle,
    setTheme,
    theme,
  });

  const updateSubtitleStyle = useCallback((nextStyle: SubtitleStylePreferences) => {
    replacePlayerPreferences({
      ...playerPreferencesRef.current,
      subtitleStyle: nextStyle,
    });
  }, [playerPreferencesRef, replacePlayerPreferences]);

  const {
    closeShortcutDialog,
    handleShortcutCapture,
    isShortcutDialogOpen,
    recordingShortcutAction,
    resetShortcuts,
    shortcutMessage,
    startShortcutRecording,
    toggleShortcutDialog,
  } = useShortcutSettings({
    playerPreferencesRef,
    replacePlayerPreferences,
  });

  const requestDeleteVideo = useCallback((video: VideoItem) => {
    setVideoDeleteCandidate(video);
    setVideoDeleteError("");
  }, []);

  const requestRenameVideo = useCallback((video: VideoItem) => {
    setVideoRenameCandidate(video);
    setVideoRenameValue(video.name);
    setVideoRenameError("");
  }, []);

  const clearPendingProgressSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    saveTimerVideoIdRef.current = null;
  }, []);

  const persistCurrentProgress = useCallback(
    (completed = false, options: { playing?: boolean } = {}) => {
      const element = activeVideoElement();
      if (!currentVideo) return;
      const remoteSession = castController.session?.videoId === currentVideo.id ? castController.session : null;
      if (!element && !remoteSession) return;
      clearPendingProgressSave();
      updateProgress(
        currentVideo,
        remoteSession?.currentTime ?? element?.currentTime ?? 0,
        selectTrustedDuration([remoteSession?.duration, currentVideo.duration, element?.duration, duration]) || 0,
        {
          completed,
          // 心跳必须报"这一刻是否真的在播"：投屏看会话状态，本机看元素。
          // 调用点大多紧跟着暂停/离开播放器，顺序上要先停画面再走这里（否则会把已经停掉的播放又续成"正在播放"）。
          playing: options.playing ?? (remoteSession ? isRemotePlaying(remoteSession) : isVideoElementPlaying(element)),
        },
      );
    },
    [castController.session, clearPendingProgressSave, currentVideo, duration, updateProgress],
  );

  const confirmRenameVideo = useCallback(async (override?: { video: VideoItem; value: string; roleLabel: string }) => {
    const video = override?.video ?? videoRenameCandidate;
    const nextName = (override?.value ?? videoRenameValue).trim();
    if (!video || isVideoRenamePending || !nextName) return;
    const playlistPageBeforeRename = visiblePlaylistPage;
    setVideoRenameError("");
    setIsVideoRenamePending(true);
    preservedPlaylistPageRef.current = playlistPageBeforeRename;
    preservePlaylistPageDuringDataApplyRef.current = true;
    skipNextPlaylistAutoScrollRef.current = true;
    try {
      if (!video.mediaRootId) throw new Error("当前视频缺少媒体库信息，无法定位磁盘文件。");
      const result = await renameMediaVideo({ rootId: video.mediaRootId, relativePath: video.relativePath, newName: nextName });
      if (!result.relativePath) throw new Error("重命名结果缺少影片路径。");
      const isRenamingCurrentVideo = currentVideoIdRef.current === video.id;
      const element = activeVideoElement();
      const playbackSnapshot = isRenamingCurrentVideo && element && Number.isFinite(element.currentTime)
        ? {
            currentTime: element.currentTime,
            duration: selectTrustedDuration([video.duration, element.duration, duration]) || 0,
            shouldResume: !element.paused && !element.ended,
          }
        : null;
      const renamedAt = Date.now();
      const renamedVideo: VideoItem = {
        ...video,
        id: createGlobalVideoId(video.mediaRootId, result.relativePath, video),
        name: nextName,
        relativePath: result.relativePath,
        url: `/api/media/${encodeURIComponent(video.mediaRootId)}/${result.relativePath.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`,
      };
      pendingRenamedVideoRef.current = { rootId: video.mediaRootId, relativePath: result.relativePath };
      if (isRenamingCurrentVideo) {
        if (playbackSnapshot) {
          clearPendingProgressSave();
          updateProgress(video, playbackSnapshot.currentTime, playbackSnapshot.duration, {
            playing: playbackSnapshot.shouldResume,
          });
        }
        pendingRenamePlaybackRestoreRef.current = playbackSnapshot
          ? {
              videoId: renamedVideo.id,
              currentTime: playbackSnapshot.currentTime,
              shouldResume: playbackSnapshot.shouldResume,
            }
          : null;
        pendingAutoPlayVideoIdRef.current = playbackSnapshot?.shouldResume ? renamedVideo.id : null;
      }
      const nextVideos = videosRef.current.map((item) => item.id === video.id ? renamedVideo : item);
      const nextVersionRelations = replaceVideoVersionRelationVideoId(videoVersionRelationGroupsRef.current, video.id, renamedVideo.id);
      updateVideoVersionRelationGroups(nextVersionRelations);
      videosRef.current = nextVideos;
      setVideos(nextVideos);
      if (isRenamingCurrentVideo) {
        currentVideoIdRef.current = renamedVideo.id;
        setCurrentVideoId(renamedVideo.id);
        navigateAppRoute({ kind: "player", videoId: renamedVideo.id }, { replace: true });
      }
      setVideoRenameCandidate(null);
      setMessage(override ? `已标记为${override.roleLabel}并重命名为《${nextName}》` : `已重命名为《${nextName}》`);
      if (skipNextPlaylistAutoScrollTimerRef.current !== null) window.clearTimeout(skipNextPlaylistAutoScrollTimerRef.current);
      skipNextPlaylistAutoScrollTimerRef.current = window.setTimeout(() => {
        skipNextPlaylistAutoScrollRef.current = false;
        skipNextPlaylistAutoScrollTimerRef.current = null;
      }, 1000);
      const migratedStore = migrateVideoDataById(buildPlayerDataStore(), video.id, renamedVideo.id);
      applyPlayerDataStore(migratedStore);
      await Promise.all([
        saveCurrentPlayerDataStore(migratedStore),
        ...nextVersionRelations.map((group) => saveVideoVersionRelation(group).catch(() => undefined)),
        loadCachedMediaRootScan()
          .then((cache) => {
            if (!cache?.videos.some((item) => item.id === video.id)) return undefined;
            return saveCachedMediaRootScan({
              ...cache,
              videos: cache.videos.map((item) => item.id === video.id ? {
                ...item,
                id: renamedVideo.id,
                legacyId: createLegacyVideoId(renamedVideo.relativePath, renamedVideo),
                name: renamedVideo.name,
                relativePath: renamedVideo.relativePath,
                url: renamedVideo.url,
              } : item),
              subtitles: cache.subtitles.map((subtitle) => subtitle.videoId === video.id ? { ...subtitle, videoId: renamedVideo.id } : subtitle),
              metadata: { ...cache.metadata, updatedAt: renamedAt },
              updatedAt: renamedAt,
            });
          })
          .catch(() => undefined),
      ]);
      setPlaylistPage(playlistPageBeforeRename);
      setPlaylistPageInput(String(playlistPageBeforeRename));
      preservedPlaylistPageRef.current = null;
      preservePlaylistPageDuringDataApplyRef.current = false;
    } catch (error) {
      const message = error instanceof Error ? error.message : "重命名失败。";
      if (override) {
        setVideoRenameCandidate(video);
        setVideoRenameValue(nextName);
      }
      setVideoRenameError(message);
      preservedPlaylistPageRef.current = null;
      preservePlaylistPageDuringDataApplyRef.current = false;
      skipNextPlaylistAutoScrollRef.current = false;
      if (skipNextPlaylistAutoScrollTimerRef.current !== null) window.clearTimeout(skipNextPlaylistAutoScrollTimerRef.current);
      skipNextPlaylistAutoScrollTimerRef.current = null;
    } finally {
      setIsVideoRenamePending(false);
    }
  }, [applyPlayerDataStore, buildPlayerDataStore, clearPendingProgressSave, duration, fetchJson, isVideoRenamePending, navigateAppRoute, saveCurrentPlayerDataStore, updateProgress, updateVideoVersionRelationGroups, videoRenameCandidate, videoRenameValue, visiblePlaylistPage]);

  const markVideoVersion = useCallback((video: VideoItem, role: VideoVersionRole) => {
    const nextName = createVideoVersionFileName(video.name, role);
    const roleLabel = role === "edit" ? "剪辑版" : role === "restored" ? "修复版" : "原版";
    if (nextName === video.name) {
      setMessage(`《${video.name}》已经是${roleLabel}命名。`);
      return;
    }
    void confirmRenameVideo({ video, value: nextName, roleLabel });
  }, [confirmRenameVideo]);

  const {
    hideTimelinePreview,
    resetTimelinePreview,
    stopTimelineDragPreview,
    timelinePreview,
    updateTimelinePreview,
    updateTimelinePreviewFromTime,
  } = useTimelinePreviewController({
    currentVideo,
    duration,
    isPrivacyMode,
    previewCanvasRef,
    previewVideoRef,
    timelineRef,
  });

  const resetHoldSpeedState = useCallback(() => {
    if (rightKeyHoldTimerRef.current) {
      window.clearTimeout(rightKeyHoldTimerRef.current);
      rightKeyHoldTimerRef.current = null;
    }
    if (rightMouseHoldTimerRef.current) {
      window.clearTimeout(rightMouseHoldTimerRef.current);
      rightMouseHoldTimerRef.current = null;
    }
    isRightKeyDownRef.current = false;
    didRightKeyHoldRef.current = false;
    isRightMouseDownRef.current = false;
    didRightMouseHoldRef.current = false;
    didHoldSpeedStartPlaybackRef.current = false;
    wasHoldSpeedPlaybackPausedRef.current = false;
    rightMousePointerIdRef.current = null;
    isHoldSpeedActiveRef.current = false;
    setIsHoldSpeedActive(false);
  }, []);

  const navigateToPlayerRoute = useCallback((videoId: string) => {
    const replace = getCurrentAppRoute().kind === "player";
    navigateAppRoute({ kind: "player", videoId }, { replace });
  }, [getCurrentAppRoute, navigateAppRoute]);
  const backgroundCastSession = castController.isActive ? castController.session : null;
  const backgroundCastTitle = backgroundCastSession
    ? (videoById.get(backgroundCastSession.videoId)?.name ?? "当前影片").replace(/\.[^.]+$/, "")
    : "";
  const openBackgroundCast = useCallback(() => {
    if (backgroundCastSession?.videoId) navigateToPlayerRoute(backgroundCastSession.videoId);
  }, [backgroundCastSession?.videoId, navigateToPlayerRoute]);
  const toggleBackgroundCast = useCallback(() => {
    void castController.togglePlay();
  }, [castController.togglePlay]);
  const stopBackgroundCast = useCallback(() => {
    void castController.stop();
  }, [castController.stop]);

  /**
   * 画面可以留在画中画里跨视图继续播的影片 id。
   *
   * 回首页 / 片库 / 探索时要保持非空：用户得边看边粘磁力、找下一部。
   * 多路播放、隐私模式、挂机、投屏返回 null，由相应流程先收掉小窗。
   */
  const pictureInPictureVideoId = shouldKeepPictureInPictureInBackground({
    hasCurrentVideo: Boolean(currentVideo),
    isMultiViewOpen,
    isPrivacyMode,
    isIdleVisible,
    isCasting: castController.isActive,
  })
    ? currentVideo?.id ?? null
    : null;

  const { selectVideo } = useVideoSelectionController({
    autoSubtitleSelectionVideoIdRef,
    cancelAutoNextPrompt,
    focusPlayer,
    isMainVideoLoadingRef,
    pendingAutoPlayVideoIdRef,
    persistCurrentProgress,
    resetTimelinePreview,
    resetHoldSpeedState,
    onNavigateToPlayer: navigateToPlayerRoute,
    setCurrentTime,
    setCurrentVideoId,
    setDuration,
    setIsDuplicatePlaylistActive,
    setIsVersionPlaylistActive,
    setIsMainVideoLoading,
    setIsPlaying,
    setPlaylistPage,
    setRatingPlaylistMode,
    setVideoAspectRatio,
    updateSelectedSubtitleId,
    videosRef,
  });

  useEffect(() => {
    selectVideoRef.current = (videoId) => {
      if (isVideoSearchActive) {
        selectVideo(videoId, { preservePlaylistContext: true });
      } else if (isDuplicatePlaylistActive) {
        selectVideo(videoId, { keepDuplicatePlaylist: true });
      } else if (isVersionPlaylistActive) {
        selectVideo(videoId, { keepVersionPlaylist: true });
      } else if (isRatingPlaylistActive) {
        selectVideo(videoId, { keepRatingPlaylist: true });
      } else {
        selectVideo(videoId);
      }
    };
    openDownloadedVideoRef.current = (videoId) => { selectVideo(videoId); };
  }, [isDuplicatePlaylistActive, isRatingPlaylistActive, isVideoSearchActive, isVersionPlaylistActive, selectVideo]);

  const openVideoSearchResult = useCallback((videoId: string) => {
    // 只有关键词搜索才记历史：磁力/番号列表/路径既不是关键词，也不该落 localStorage。
    if (keywordSearchQuery.trim()) rememberVideoSearchQuery(keywordSearchQuery);
    if (videoId === currentVideoId && !isHomeViewVisible) return;
    selectVideo(videoId, { preservePlaylistContext: true });
  }, [currentVideoId, isHomeViewVisible, keywordSearchQuery, rememberVideoSearchQuery, selectVideo]);

  // 番号核对命中后直接进播放器：与搜索结果同口径，保留当前播放列表上下文。
  const openAvidCheckVideo = useCallback((videoId: string) => {
    selectVideo(videoId, { preservePlaylistContext: true });
  }, [selectVideo]);
  const avidCheck = useAvidCheckController({
    videos: libraryVideos,
    setMessage,
    openVideo: openAvidCheckVideo,
  });
  const openClipboardInternalRoute = useCallback((hashRoute: string) => {
    navigateAppRoute(parseAppRoute(hashRoute));
  }, [navigateAppRoute]);
  const setClipboardSearchQuery = useCallback((value: string) => {
    setVideoSearchPage(1);
    setVideoSearchQuery(value);
  }, []);
  const clearClipboardSearch = useCallback(() => {
    setClipboardIntentText("");
    setClipboardIntentKeywordMode(false);
    setVideoSearchPage(1);
    setVideoSearchQuery("");
  }, []);
  // 从番号/路径结果进播放器时先清掉搜索框：否则切到播放器视图后，
  // 同一段番号会被当成关键词搜索，侧栏会冒出一个无意义的“搜索 · ABP-123”标签。
  const openClipboardVideo = useCallback((videoId: string) => {
    clearClipboardSearch();
    openAvidCheckVideo(videoId);
  }, [clearClipboardSearch, openAvidCheckVideo]);
  const clipboardIntent = useClipboardIntentController({
    analysis: clipboardIntentAnalysis,
    isPrivacyMode,
    setMessage,
    setQuery: setClipboardSearchQuery,
    setRawText: setClipboardIntentText,
    clearSearch: clearClipboardSearch,
    setKeywordMode: setClipboardIntentKeywordMode,
    openVideo: openClipboardVideo,
    requestReveal: requestRevealMediaPath,
    openFullAvidResult: avidCheck.openResult,
    openAvidManual: avidCheck.openManual,
    copyMissingAvids: avidCheck.copyMissingEntries,
    openDownloadSelection: (candidates) => thunderLink.openSelection(candidates),
    openDownloadManual: (text) => thunderLink.openManual(text),
    openInternalRoute: openClipboardInternalRoute,
    isThunderDialogBusy: thunderLink.isLaunching,
    shouldTakeOverPaste: shouldTakeOverSearchPaste,
  });

  const selectVideoVersion = useCallback((videoId: string) => {
    selectVideo(videoId, { keepVersionPlaylist: isVersionPlaylistActive });
  }, [isVersionPlaylistActive, selectVideo]);

  const openVideoVersionRelationDialog = useCallback(() => {
    if (!currentVideoVersionGroup) {
      setMessage("当前影片没有可管理的同源版本关系。");
      return;
    }
    setVideoVersionRelationError("");
    setVideoVersionRelationDialogGroupId(currentVideoVersionGroup.id);
  }, [currentVideoVersionGroup]);

  const saveVideoVersionRelationGroup = useCallback(async (group: VideoVersionRelationGroup) => {
    setIsVideoVersionRelationSaving(true);
    setVideoVersionRelationError("");
    try {
      const response = await saveVideoVersionRelation(group);
      const nextGroup = response.group ?? group;
      const nextGroups = videoVersionRelationGroupsRef.current.map((current) => current.id === nextGroup.id ? nextGroup : current);
      if (!nextGroups.some((current) => current.id === nextGroup.id)) nextGroups.push(nextGroup);
      updateVideoVersionRelationGroups(nextGroups);
      setVideoVersionRelationDialogGroupId(null);
      setMessage("已保存影片版本关系。");
    } catch (error) {
      setVideoVersionRelationError(error instanceof Error ? error.message : "保存影片版本关系失败。");
    } finally {
      setIsVideoVersionRelationSaving(false);
    }
  }, [updateVideoVersionRelationGroups]);

  const removeVideoVersionRelation = useCallback(async (videoId: string) => {
    const groupId = videoVersionRelationDialogGroupId;
    if (!groupId || isVideoVersionRelationSaving) return;
    setIsVideoVersionRelationSaving(true);
    setVideoVersionRelationError("");
    try {
      await removeVideoVersionRelationMember(groupId, videoId);
      const nextGroups = videoVersionRelationGroupsRef.current
        .map((group) => group.id === groupId
          ? {
              ...group,
              sourceVideoId: group.sourceVideoId === videoId ? null : group.sourceVideoId,
              members: group.members.filter((member) => member.videoId !== videoId),
              confidence: "manual" as const,
              updatedAt: Date.now(),
            }
          : group)
        .filter((group) => group.members.length);
      updateVideoVersionRelationGroups(nextGroups);
      const savedGroup = nextGroups.find((group) => group.id === groupId);
      if (savedGroup) void saveVideoVersionRelation(savedGroup).catch(() => undefined);
      if (!nextGroups.some((group) => group.id === groupId)) setVideoVersionRelationDialogGroupId(null);
      setMessage("已移除影片版本关系成员。");
    } catch (error) {
      setVideoVersionRelationError(error instanceof Error ? error.message : "移除影片版本关系成员失败。");
    } finally {
      setIsVideoVersionRelationSaving(false);
    }
  }, [isVideoVersionRelationSaving, updateVideoVersionRelationGroups, videoVersionRelationDialogGroupId]);

  const videoVersionRelationDialogGroup = videoVersionRelationDialogGroupId
    ? resolvedVideoVersionRelationGroups.find((group) => group.id === videoVersionRelationDialogGroupId) ?? null
    : null;

  useEffect(() => {
    const result = highlightMontageResult ?? ladaRestorationResult;
    const sourceVideoId = result?.sourceVideoId ?? null;
    const targetVideoId = result?.videoId ?? null;
    if (!result || !sourceVideoId || !targetVideoId || handledGeneratedVersionIdsRef.current.has(targetVideoId)) return;
    const relationGroupId = result.relationGroupId
      ?? videoVersionRelationGroupsRef.current.find((group) => group.sourceVideoId === sourceVideoId)?.id;
    if (!relationGroupId) return;
    handledGeneratedVersionIdsRef.current.add(targetVideoId);
    const currentGroup = videoVersionRelationGroupsRef.current.find((group) => group.id === relationGroupId);
    const role = result.role ?? (highlightMontageResult ? "edit" : "restored");
    const members = currentGroup?.members.slice() ?? [{ videoId: sourceVideoId, role: "original" as const, sequence: 1, source: "generated" as const }];
    if (!members.some((member) => member.videoId === sourceVideoId)) {
      members.push({ videoId: sourceVideoId, role: "original", sequence: 1, source: "generated" });
    }
    if (!members.some((member) => member.videoId === targetVideoId)) {
      const sequence = 1 + members.filter((member) => member.role === role).length;
      members.push({ videoId: targetVideoId, role, sequence, source: "generated" });
    }
    const nextGroup: VideoVersionRelationGroup = {
      id: relationGroupId,
      sourceVideoId: currentGroup?.sourceVideoId ?? sourceVideoId,
      members,
      confidence: currentGroup?.confidence === "manual" ? "manual" : "explicit",
      createdAt: currentGroup?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    updateVideoVersionRelationGroups([
      ...videoVersionRelationGroupsRef.current.filter((group) => group.id !== relationGroupId),
      nextGroup,
    ]);
    void saveVideoVersionRelation(nextGroup).catch(() => undefined);
  }, [highlightMontageResult, ladaRestorationResult, updateVideoVersionRelationGroups]);

  useEffect(() => {
    if (appRoute.kind !== "player" || !hasInitialMediaLoadSettled) return;
    if (!videos.some((video) => video.id === appRoute.videoId)) {
      const pendingRename = pendingRenamedVideoRef.current;
      const renamedVideo = pendingRename
        ? videos.find((video) => video.mediaRootId === pendingRename.rootId && video.relativePath === pendingRename.relativePath)
        : null;
      if (renamedVideo) {
        pendingRenamedVideoRef.current = null;
        setCurrentVideoId(renamedVideo.id);
        navigateAppRoute({ kind: "player", videoId: renamedVideo.id }, { replace: true });
        return;
      }
      setCurrentVideoId(null);
      navigateAppRoute({ kind: "home" }, { replace: true });
      return;
    }
    if (currentVideoId !== appRoute.videoId) {
      selectVideo(appRoute.videoId, {
        autoPlay: false,
        focus: false,
        updateRoute: false,
      });
    }
  }, [appRoute, currentVideoId, hasInitialMediaLoadSettled, navigateAppRoute, selectVideo, videos]);

  const removeDeletedVideoFromState = useCallback(
    async (video: VideoItem) => {
      const deletedAt = Date.now();
      // "从所有按影片存的数据里摘掉它"是一份可测的清单（src/videoStoreRemoval.ts）：
      // 漏一个 store 的后果是残留孤儿数据，在两百行命令式代码里看不出来。
      const removed = removeVideoFromPlayerStores({
        videoId: video.id,
        statsKey: createVideoStatsKey(video),
        videos: videosRef.current,
        progress: progressStoreRef.current,
        videoTags: videoTagsRef.current,
        videoActorOverrides: videoActorOverridesRef.current,
        videoRatings: videoRatingsRef.current,
        videoComments: videoCommentsRef.current,
        videoStats: videoStatsRef.current,
        watchActivity: watchActivityRef.current,
        videoHighlights: videoHighlightsRef.current,
        videoEditSegments: videoEditSegmentsRef.current,
        favoriteVideoIds: favoriteVideoIdsRef.current,
        subtitles: subtitlesRef.current,
        videoVersionRelationGroups: videoVersionRelationGroupsRef.current,
      });
      const nextVideos = removed.videos;
      const nextProgress = removed.progress;
      const nextVideoTags = removed.videoTags;
      const nextVideoActorOverrides = removed.videoActorOverrides;
      const nextVideoRatings = removed.videoRatings;
      const nextVideoComments = removed.videoComments;
      const nextVideoStats = removed.videoStats;
      const nextWatchActivity = removed.watchActivity;
      const nextVideoHighlights = removed.videoHighlights;
      const nextVideoEditSegments = removed.videoEditSegments;
      const nextFavorites = removed.favoriteVideoIds;
      const nextSubtitles = removed.subtitles;
      const nextVersionRelations = removed.videoVersionRelationGroups;

      revokeObjectUrl(video.thumbnailUrl);
      revokeObjectUrl(video.url);
      // 同时清除外部缩略图 store 中该视频的条目（setMany 会 revoke 旧 URL）
      playlistThumbnailStore.setMany([{ videoId: video.id, status: "idle" }]);

      videosRef.current = nextVideos;
      progressStoreRef.current = nextProgress;
      videoTagsRef.current = nextVideoTags;
      videoActorOverridesRef.current = nextVideoActorOverrides;
      videoRatingsRef.current = nextVideoRatings;
      videoCommentsRef.current = nextVideoComments;
      videoStatsRef.current = nextVideoStats;
      watchActivityRef.current = nextWatchActivity;
      videoHighlightsRef.current = nextVideoHighlights;
      videoEditSegmentsRef.current = nextVideoEditSegments;
      favoriteVideoIdsRef.current = nextFavorites;
      subtitlesRef.current = nextSubtitles;
      updateVideoVersionRelationGroups(nextVersionRelations);

      setVideos(nextVideos);
      setProgressStore(nextProgress);
      setVideoTags(nextVideoTags);
      setVideoActorOverrides(nextVideoActorOverrides);
      setVideoRatings(nextVideoRatings);
      setVideoComments(nextVideoComments);
      setVideoHighlights(nextVideoHighlights);
      setVideoEditSegments(nextVideoEditSegments);
      setVideoStatsRevision((revision) => revision + 1);
      setWatchActivityRevision((revision) => revision + 1);
      setFavoriteVideoIds(nextFavorites);
      setPlaybackSourceChoices((previous) => {
        if (!(video.id in previous)) return previous;
        const nextChoices = { ...previous };
        delete nextChoices[video.id];
        return nextChoices;
      });
      const libraryRootIds = new Set((localConfigRef.current?.mediaRoots ?? []).map((root) => root.id));
      const nextDuplicateVideos = nextVideos.filter((item) => Boolean(item.mediaRootId && libraryRootIds.has(item.mediaRootId)));
      if (duplicateDetectionResultScopeKeyRef.current) {
        const nextDuplicateGroups = rebuildDuplicateVideoGroups(nextDuplicateVideos, duplicateVideoGroupsRef.current);
        const nextMessage = nextDuplicateGroups.length ? "重复检测结果已根据删除操作更新。" : "重复列表已清空。";
        const nextScopeKey = createDuplicateDetectionScopeKey(nextDuplicateVideos);
        const nextPersistedResult = createPersistedDuplicateDetectionResult(nextDuplicateGroups, nextMessage, nextScopeKey);
        duplicateDetectionRef.current = nextPersistedResult;
        duplicateVideoGroupsRef.current = nextDuplicateGroups;
        duplicateDetectionResultScopeKeyRef.current = nextScopeKey;
        duplicateDetectionMessageRef.current = nextMessage;
        setDuplicateVideoGroups(nextDuplicateGroups);
        setDuplicateDetectionResultScopeKey(nextScopeKey);
        setDuplicateDetectionMessage(nextMessage);
      } else {
        duplicateDetectionRef.current = null;
      }
      setSubtitles(nextSubtitles);
      const currentGlobalMetadata = isPlayerGlobalMetadata(libraryMetadataRef.current) ? libraryMetadataRef.current : null;
      const nextMediaRootStatuses = decrementMediaRootVideoCount(
        currentGlobalMetadata?.mediaRoots ?? mediaRootStatuses,
        video.mediaRootId,
        deletedAt,
      );
      const nextScannedFiles = nextMediaRootStatuses.reduce((sum, status) => sum + status.scannedFiles, 0);
      if (currentGlobalMetadata) {
        libraryMetadataRef.current = {
          ...currentGlobalMetadata,
          videoCount: nextVideos.length,
          scannedFiles: nextScannedFiles,
          mediaRoots: nextMediaRootStatuses,
          updatedAt: deletedAt,
        };
      }
      setMediaRootStatuses(nextMediaRootStatuses);

      await Promise.all([
        // 含这部影片的版本关系分组要逐个把成员摘掉（服务端按分组 id 处理）。
        ...videoVersionRelationGroupsRef.current
          .filter((group) => group.members.some((member) => member.videoId === video.id))
          .map((group) => removeVideoVersionRelationMember(group.id, video.id).catch(() => undefined)),
        saveCurrentPlayerDataStore({
          ...(libraryMetadataRef.current ? { metadata: libraryMetadataRef.current } : {}),
          progress: nextProgress,
          favorites: Array.from(nextFavorites),
          videoTags: nextVideoTags,
          videoActorOverrides: nextVideoActorOverrides,
          videoRatings: nextVideoRatings,
          videoComments: nextVideoComments,
          videoStats: nextVideoStats,
          watchActivity: nextWatchActivity,
          videoHighlights: nextVideoHighlights,
          videoEditSegments: nextVideoEditSegments,
          embeddedSubtitles: createPersistedEmbeddedSubtitles(subtitlesRef.current),
          duplicateDetection: duplicateDetectionRef.current,
        }),
        loadCachedMediaRootScan()
          .then((cache) => {
            if (!cache?.videos.some((item) => item.id === video.id)) return undefined;
            const cachedMediaRoots = decrementMediaRootVideoCount(cache.metadata.mediaRoots, video.mediaRootId, deletedAt);
            const cachedVideos = cache.videos.filter((item) => item.id !== video.id);
            const cachedSubtitles = cache.subtitles.filter((subtitle) => subtitle.videoId !== video.id);
            const cachedScannedFiles = cachedMediaRoots.reduce((sum, status) => sum + status.scannedFiles, 0);
            return saveCachedMediaRootScan({
              ...cache,
              videos: cachedVideos,
              subtitles: cachedSubtitles,
              scannedFiles: cachedScannedFiles,
              metadata: {
                ...cache.metadata,
                videoCount: cachedVideos.length,
                scannedFiles: cachedScannedFiles,
                mediaRoots: cachedMediaRoots,
                updatedAt: deletedAt,
              },
              updatedAt: deletedAt,
            });
          })
          .catch(() => undefined),
      ]);
    },
    [duplicateDetectionRef, mediaRootStatuses, saveCurrentPlayerDataStore, updateVideoVersionRelationGroups],
  );

  const deleteBrowserVideoFile = useCallback(async (video: VideoItem) => {
    const fileName = video.relativePath.replace(/\\/g, "/").split("/").filter(Boolean).pop() || video.name;
    const parentDirectory =
      video.parentDirectory ??
      (directoryRef.current ? await resolveBrowserVideoParentDirectory(directoryRef.current, video.relativePath) : null);

    if (!parentDirectory?.removeEntry) {
      throw new Error("当前视频来源不支持直接删除，请重新选择媒体库文件夹或在文件管理器中删除。");
    }
    if (!(await hasDirectoryWritePermission(parentDirectory))) {
      throw new Error("浏览器没有这个目录的写入权限，请重新选择媒体库文件夹后再删除。");
    }

    await parentDirectory.removeEntry(fileName);
    if (await browserVideoFileExists(parentDirectory, fileName)) {
      throw new Error("浏览器没有删除这个本地文件，请确认文件未被占用，并重新选择媒体库文件夹授予写入权限。");
    }
  }, []);

  const confirmDeleteVideo = useCallback(async () => {
    if (!videoDeleteCandidate || isVideoDeletePending) return;
    const video = videoDeleteCandidate;
    if (!videosRef.current.some((item) => item.id === video.id)) {
      setVideoDeleteCandidate(null);
      setVideoDeleteError("");
      setMessage(`《${video.name}》已从播放列表移除`);
      return;
    }
    const root = video.mediaRootId ? localConfigRef.current?.mediaRoots.find((item) => item.id === video.mediaRootId) : null;
    const shouldUseBrowserDelete = video.playbackSource === "browser" || (root?.source === "browser" && !root.localPath);
    const currentVisibleIndex = playbackQueueVideos.findIndex((item) => item.id === video.id);
    const nextVideo =
      currentVisibleIndex >= 0
        ? playbackQueueVideos[currentVisibleIndex + 1] ?? playbackQueueVideos[currentVisibleIndex - 1] ?? null
        : playbackQueueVideos.find((item) => item.id !== video.id) ?? null;
    const isDeletingCurrentVideo = video.id === currentVideoIdRef.current;

    setVideoDeleteError("");
    setIsVideoDeletePending(true);

    try {
      if (isDeletingCurrentVideo) {
        clearPendingProgressSave();
        const element = activeVideoElement();
        element?.pause();
        if (element) {
          element.removeAttribute("src");
          element.load();
        }
      }

      if (shouldUseBrowserDelete) {
        await deleteBrowserVideoFile(video);
      } else {
        if (!video.mediaRootId) throw new Error("当前视频缺少媒体库信息，无法定位磁盘文件。");
        await deleteMediaVideo({ rootId: video.mediaRootId, relativePath: video.relativePath });
      }

      if (isDeletingCurrentVideo) {
        if (nextVideo) {
          navigateAppRoute({ kind: "player", videoId: nextVideo.id }, { replace: true });
          pendingAutoPlayVideoIdRef.current = nextVideo.id;
          autoSubtitleSelectionVideoIdRef.current = nextVideo.id;
          isMainVideoLoadingRef.current = true;
          setIsMainVideoLoading(true);
          setCurrentVideoId(nextVideo.id);
          setIsPlaying(false);
          setCurrentTime(0);
          setDuration(0);
          resetTimelinePreview();
          updateSelectedSubtitleId("off");
          setVideoAspectRatio(16 / 9);
          focusPlayer();
        } else {
          setCurrentVideoId(null);
          setCurrentTime(0);
          setDuration(0);
          setIsPlaying(false);
          navigateAppRoute({ kind: "home" }, { replace: true });
        }
      }

      await removeDeletedVideoFromState(video);
      setVideoDeleteCandidate(null);
      setVideoDeleteError("");
      setMessage(`已删除《${video.name}》`);
    } catch (error) {
      setVideoDeleteError(error instanceof Error ? error.message : "删除视频失败，请确认文件未被占用且仍在媒体库中。");
    } finally {
      setIsVideoDeletePending(false);
    }
  }, [
    clearPendingProgressSave,
    deleteBrowserVideoFile,
    focusPlayer,
    isVideoDeletePending,
    removeDeletedVideoFromState,
    resetTimelinePreview,
    videoDeleteCandidate,
    playbackQueueVideos,
    navigateAppRoute,
    updateSelectedSubtitleId,
  ]);

  const openVideoFromHome = useCallback(
    (video: VideoItem, options?: { fromBeginning?: boolean }) => {
      setTagPlaylistSelection(null);
      setVideoSearchQuery("");
      startFromBeginningVideoIdRef.current = options?.fromBeginning ? video.id : null;
      selectVideo(video.id);
    },
    [selectVideo],
  );

  /**
   * 从片库打开影片 / 详情。
   *
   * 片库卡片点击沿用首页的"续播"语义；v1 的播放队列仍是全库队列（与演员视图一致），
   * "以当前筛选为队列"留到二期再动播放列表的 tab / 分页 / 队列口径。
   */
  const openLibraryVideo = useCallback(
    (video: VideoItem, options?: { fromBeginning?: boolean }) => {
      libraryBrowse.closeDetail();
      openVideoFromHome(video, options);
    },
    [libraryBrowse.closeDetail, openVideoFromHome],
  );
  const openLibraryDetail = useCallback(
    (video: VideoItem) => libraryBrowse.openDetail(video),
    [libraryBrowse.openDetail],
  );

  const drawUnwatchedVideo = useCallback(() => {
    const video = pickRandomUnwatchedVideo(libraryVideos, progressStore);
    if (!video) {
      setMessage("片库里已经没有从未打开过的影片了。");
      return;
    }
    openVideoFromHome(video);
  }, [libraryVideos, openVideoFromHome, progressStore, setMessage]);

  const rewatchVideoFromStart = useCallback(
    (video: VideoItem) => openVideoFromHome(video, { fromBeginning: true }),
    [openVideoFromHome],
  );

  const showExploreContinueList = useCallback(() => setExploreActionListMode("continue"), []);
  const showExploreRewatchList = useCallback(() => setExploreActionListMode("rewatch"), []);
  const closeExploreActionList = useCallback(() => setExploreActionListMode(null), []);

  /**
   * 从刷片推荐流打开原片。推荐流由服务端实时扫描全部已配置媒体根生成，
   * 而前端本地媒体库可能只包含浏览器授权/缓存加载的部分视频（例如仅通过
   * 浏览器添加了部分目录，或本地缓存早于文件变动）。目标影片缺失时，先用
   * 推荐流数据补一个可播放条目，保证"看原片"能直接打开，而不是静默无反应。
   */
  const openVideoFromRecommendation = useCallback((video: RecommendationOpenVideo, time: number) => {
    const videoId = video.videoId;
    recommendationSeekRef.current = { videoId, time: Math.max(0, time) };
    const known = videosRef.current.some((candidate) => candidate.id === videoId);
    if (!known && video.playbackUrl) {
      const fallbackVideo: VideoItem = {
        id: videoId,
        name: video.title || video.relativePath.split("/").filter(Boolean).pop() || videoId,
        relativePath: video.relativePath,
        url: video.playbackUrl,
        size: 0,
        lastModified: 0,
        mediaRootId: video.mediaRootId,
        playbackSource: "server",
        ...(video.thumbnailUrl ? { thumbnailUrl: video.thumbnailUrl } : {}),
        ...(Number.isFinite(video.duration) && video.duration > 0 ? { duration: video.duration } : {}),
      };
      videosRef.current = [...videosRef.current, fallbackVideo];
      setVideos((current) => (current.some((candidate) => candidate.id === videoId) ? current : [...current, fallbackVideo]));
    }
    selectVideo(videoId);
  }, [selectVideo]);

  const openDuplicateVideo = useCallback(
    (video: VideoItem, options?: { keepDuplicatePlaylist?: boolean }) => {
      selectVideo(video.id, {
        keepDuplicatePlaylist: options?.keepDuplicatePlaylist,
        keepRatingPlaylist: false,
      });    },
    [selectVideo],
  );

  const openTagPlaylist = useCallback((selection: TagExplorerSelection, startVideoId?: string) => {
    const matchingVideos = playlistVideos.filter(
      (video) => matchesTagExplorerSelection(effectiveVideoTags[video.id] ?? [], selection),
    );
    const firstVideo = matchingVideos.find((video) => video.id === startVideoId) ?? matchingVideos[0];
    if (!firstVideo) return;
    setPlaylistPage(1);
    setVideoSearchQuery("");
    setTagPlaylistSelection(selection);
    setIsDuplicatePlaylistActive(false);
    setIsVersionPlaylistActive(false);
    setRatingPlaylistMode(null);
    setPlaylistFilter("all");
    selectVideo(firstVideo.id);
  }, [effectiveVideoTags, playlistVideos, selectVideo]);

  const openDuplicatePlaylist = useCallback(() => {
    const firstVideo = duplicatePlaylistVideos[0];
    if (!firstVideo) return;
    setPlaylistPage(1);
    setVideoSearchQuery("");
    setTagPlaylistSelection(null);
    setIsDuplicatePlaylistActive(true);
    setRatingPlaylistMode(null);
    setPlaylistFilter("all");
    selectVideo(firstVideo.id, { keepDuplicatePlaylist: true });
  }, [duplicatePlaylistVideos, selectVideo]);

  const openVersionPlaylist = useCallback(() => {
    const firstVideo = versionPlaylistVideos[0];
    if (!firstVideo) return;
    setPlaylistPage(1);
    setVideoSearchQuery("");
    setTagPlaylistSelection(null);
    setIsDuplicatePlaylistActive(false);
    setIsVersionPlaylistActive(true);
    setRatingPlaylistMode(null);
    setPlaylistFilter("all");
    selectVideo(firstVideo.id, { keepVersionPlaylist: true });
  }, [selectVideo, versionPlaylistVideos]);

  const openFavoritePlaylist = useCallback(() => {
    const firstVideo = favoriteHomeCards[0]?.video;
    if (!firstVideo) return;
    setPlaylistPage(1);
    setVideoSearchQuery("");
    setTagPlaylistSelection(null);
    setIsDuplicatePlaylistActive(false);
    setIsVersionPlaylistActive(false);
    setRatingPlaylistMode(null);
    setPlaylistFilter("favorites");
    selectVideo(firstVideo.id);
  }, [favoriteHomeCards, selectVideo]);

  const loadMoreFavoriteHomeCards = useCallback(() => {
    setFavoriteHomeLimit((currentLimit) => currentLimit + homeFavoriteBatchSize);
  }, []);

  const showHomeView = useCallback(() => {
    navigateAppRoute({ kind: "home" });
  }, [navigateAppRoute]);

  const showLibraryView = useCallback(() => {
    navigateAppRoute({ kind: "library" });
  }, [navigateAppRoute]);

  const showRecommendationFeed = useCallback(() => {
    setHasOpenedRecommendationFeed(true);
    navigateAppRoute({ kind: "feed" });
  }, [navigateAppRoute]);

  const updateVideoSearchQuery = useCallback((query: string) => {
    const wasSearching = Boolean(videoSearchQuery.trim());
    const isSearching = Boolean(query.trim());
    if (!wasSearching && isSearching) {
      searchReturnSnapshotRef.current = {
        page: visiblePlaylistPage,
        scrollTop: playlistRef.current?.scrollTop ?? playlistViewport.scrollTop,
      };
    }
    if (wasSearching && !isSearching) {
      const snapshot = searchReturnSnapshotRef.current;
      if (snapshot) {
        setPlaylistPage(snapshot.page);
        setPlaylistPageInput(String(snapshot.page));
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            if (playlistRef.current) playlistRef.current.scrollTop = snapshot.scrollTop;
          });
        });
      }
      searchReturnSnapshotRef.current = null;
    }
    setVideoSearchPage(1);
    setVideoSearchQuery(query);
  }, [playlistRef, playlistViewport.scrollTop, videoSearchQuery, visiblePlaylistPage]);

  const clearVideoSearch = useCallback(() => {
    setClipboardIntentText("");
    setClipboardIntentKeywordMode(false);
    updateVideoSearchQuery("");
  }, [updateVideoSearchQuery]);

  /**
   * 按关键词发起一次搜索：记入搜索历史、回填搜索框，并把焦点交还给它。
   * 搜索历史标签、命令面板与 AI 意图（"搜索某某"）共用这一条；
   * 当前视图里没有搜索框（刷片 / 看图 / 挂机 / 清理）时先回首页，
   * 否则命令执行完界面上不会发生任何可见的事。
   */
  const startVideoSearch = useCallback((query: string) => {
    const trimmed = query.trim();
    setClipboardIntentText("");
    setClipboardIntentKeywordMode(Boolean(trimmed));
    if (trimmed) {
      rememberVideoSearchQuery(trimmed);
      updateVideoSearchQuery(trimmed);
    }
    if (!isHomeViewVisible && isNonPlayerViewVisible) showHomeView();
    // token 非 0 即"有一次待聚焦的请求"：搜索框挂载后自己聚焦，处理完回报归零。
    setVideoSearchFocusToken((token) => token + 1);
  }, [isHomeViewVisible, isNonPlayerViewVisible, rememberVideoSearchQuery, showHomeView, updateVideoSearchQuery]);

  /** 命令面板的统一剪贴板入口：先回首页，再读一次剪贴板（读不到会就地提示 Ctrl+V）。 */
  const openClipboardIntent = useCallback(() => {
    // 搜索框只在首页有剪贴板面板；播放器视图的侧栏搜索不接管粘贴，所以命令要先把人带回首页。
    if (activeView !== "home") showHomeView();
    setVideoSearchFocusToken((token) => token + 1);
    void clipboardIntent.readFromClipboard();
  }, [activeView, clipboardIntent, showHomeView]);

  const handleVideoSearchFocusRequest = useCallback(() => {
    setVideoSearchFocusToken(0);
  }, []);

  const requestVideoSearchPage = useCallback((page: number) => {
    setVideoSearchPage(createVideoSearchPagination(searchResultVideos.length, page, videoSearchPageSize).page);
  }, [searchResultVideos.length, videoSearchPageSize]);
  const preloadActors = useCallback(() => {
    void loadActorDashboard();
  }, []);
  const preloadPhotoAlbums = useCallback(() => {
    void Promise.all([loadPhotoDashboard(), loadPhotoViewer()]);
  }, []);

  const showExploreView = useCallback(() => {
    navigateAppRoute(lastExploreRouteRef.current);
  }, [navigateAppRoute]);

  const showPhotoAlbumsView = useCallback(() => {
    navigateAppRoute({ kind: "photos" });
  }, [navigateAppRoute]);

  const resolveCachedPhotoAlbum = useCallback((album: PhotoAlbum) => {
    if (album.images.length >= album.imageCount) return Promise.resolve(album);
    const existing = photoAlbumHydrationPromisesRef.current.get(album.id);
    if (existing) return existing;
    const promise = loadCachedPhotoAlbumImages(album.id).then((images) => {
      if (!images.length) throw new Error("Photo album image cache is empty.");
      const currentAlbum = photoAlbumsRef.current.find((item) => item.id === album.id);
      if (!currentAlbum) throw new Error("Photo album is no longer available.");
      if (currentAlbum.images.length >= currentAlbum.imageCount) return currentAlbum;
      const hydratedAlbum = { ...currentAlbum, images };
      const nextAlbums = photoAlbumsRef.current.map((item) => item.id === album.id ? hydratedAlbum : item);
      photoAlbumsRef.current = nextAlbums;
      setPhotoAlbums(nextAlbums);
      return hydratedAlbum;
    }).finally(() => {
      photoAlbumHydrationPromisesRef.current.delete(album.id);
    });
    photoAlbumHydrationPromisesRef.current.set(album.id, promise);
    return promise;
  }, []);

  const getCurrentAppRouteKey = useCallback(
    () => serializeAppRoute(getCurrentAppRoute()),
    [getCurrentAppRoute],
  );

  const openPhotoAlbumRoute = useCallback((album: PhotoAlbum, imageIndex: number, returnTo: PhotoViewerReturnTarget) => {
    navigateAppRoute({
      kind: "photoViewer",
      albumId: album.id,
      imageId: album.images[imageIndex]?.id,
      returnTo,
    });
  }, [navigateAppRoute]);

  const {
    markSelectedPhotoAlbumCompleted,
    movePhoto,
    movePhotoAlbum,
    openPhotoAlbum,
    openRandomPhotoAlbum,
    persistPhotoAlbumProgress,
    resetSelectedPhotoAlbumProgress,
    setPhotoAlbumCover,
    showPhotoAlbumList,
    togglePhotoAlbumFavorite,
    updatePhotoAlbumFilter,
    updatePhotoAlbumSortDirection,
    updatePhotoAlbumSortMode,
  } = usePhotoAlbumActionsController({
    currentPhotoIndex,
    favoritePhotoAlbumIdsRef,
    photoAlbumCoverPreferencesRef,
    photoAlbumPreferencesRef,
    photoAlbumProgressRef,
    saveCurrentPhotoAlbumStore,
    selectedPhotoAlbum,
    getCurrentRouteKey: getCurrentAppRouteKey,
    onOpenPhotoAlbumRoute: openPhotoAlbumRoute,
    onShowPhotoAlbumListRoute: showPhotoAlbumsView,
    resolvePhotoAlbum: resolveCachedPhotoAlbum,
    setCurrentPhotoIndex,
    setFavoritePhotoAlbumIds,
    setPhotoAlbumCoverPreferences,
    setPhotoAlbumFilter,
    setPhotoAlbumMessage,
    setPhotoAlbumPage,
    setPhotoAlbumProgress,
    setPhotoAlbumSortDirection,
    setPhotoAlbumSortMode,
    setSelectedPhotoAlbumId,
    visiblePhotoAlbums,
  });

  const returnFromPhotoViewer = useCallback(() => {
    showPhotoAlbumList();
  }, [showPhotoAlbumList]);

  const appliedPhotoViewerRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (appRoute.kind !== "photoViewer") {
      appliedPhotoViewerRouteRef.current = null;
      if (appRoute.kind === "photos") {
        setSelectedPhotoAlbumId(null);
        setCurrentPhotoIndex(0);
      }
      return;
    }
    if (!hasLoadedPhotoAlbums) return;
    const routeKey = serializeAppRoute(appRoute);
    const album = photoAlbums.find((item) => item.id === appRoute.albumId);
    if (!album) {
      navigateAppRoute({ kind: "photos" }, { replace: true });
      return;
    }

    let isCancelled = false;
    void resolveCachedPhotoAlbum(album).then((resolvedAlbum) => {
      if (isCancelled || serializeAppRoute(getCurrentAppRoute()) !== routeKey) return;
      const requestedIndex = appRoute.imageId
        ? resolvedAlbum.images.findIndex((image) => image.id === appRoute.imageId)
        : -1;
      const storedIndex = photoAlbumProgressRef.current[resolvedAlbum.id]?.imageIndex ?? 0;
      const nextIndex = Math.min(
        Math.max(requestedIndex >= 0 ? requestedIndex : storedIndex, 0),
        Math.max(resolvedAlbum.images.length - 1, 0),
      );
      const nextImageId = resolvedAlbum.images[nextIndex]?.id;
      setSelectedPhotoAlbumId(resolvedAlbum.id);
      setCurrentPhotoIndex(nextIndex);
      persistPhotoAlbumProgress(resolvedAlbum, nextIndex, false);
      appliedPhotoViewerRouteRef.current = routeKey;
      if (nextImageId !== appRoute.imageId) {
        navigateAppRoute({
          kind: "photoViewer",
          albumId: resolvedAlbum.id,
          ...(nextImageId ? { imageId: nextImageId } : {}),
          returnTo: appRoute.returnTo,
        }, { replace: true });
      }
    }).catch(() => {
      if (isCancelled) return;
      setPhotoAlbumMessage(`《${album.title}》图片加载失败，请刷新后重试。`);
      navigateAppRoute({ kind: "photos" }, { replace: true });
    });
    return () => {
      isCancelled = true;
    };
  }, [
    appRoute,
    getCurrentAppRoute,
    hasLoadedPhotoAlbums,
    navigateAppRoute,
    persistPhotoAlbumProgress,
    photoAlbumProgressRef,
    photoAlbums,
    resolveCachedPhotoAlbum,
  ]);

  useEffect(() => {
    if (appRoute.kind !== "photoViewer" || activeView !== "photoViewer") return;
    if (appliedPhotoViewerRouteRef.current !== serializeAppRoute(appRoute)) return;
    const album = photoAlbums.find((item) => item.id === selectedPhotoAlbumId);
    const image = album?.images[currentPhotoIndex];
    if (!album || !image || image.id === appRoute.imageId) return;
    navigateAppRoute({
      kind: "photoViewer",
      albumId: album.id,
      imageId: image.id,
      returnTo: appRoute.returnTo,
    }, { replace: true });
  }, [activeView, appRoute, currentPhotoIndex, navigateAppRoute, photoAlbums, selectedPhotoAlbumId]);

  const clearPhotoAlbumAccessAfterWritePermissionDenied = useCallback(async (rootId: string) => {
    const deniedRoot = photoLibraryRoots.find((root) => root.id === rootId);
    const nextRoots = photoLibraryRoots.map((root) => root.id === rootId ? { ...root, directory: undefined } : root);
    const nextAlbums = photoAlbumsRef.current.filter((album) => album.mediaRootId !== rootId);
    const fullCachedScan = await loadCachedPhotoAlbumScan({ includeImages: true });
    const nextCachedAlbums = (fullCachedScan?.albums ?? photoAlbumsRef.current)
      .filter((album) => album.mediaRootId !== rootId);
    await writePhotoAlbumLibraryRoots(nextRoots).catch(() => undefined);
    resetPhotoAlbumObjectUrls();
    const nextDirectories = { ...photoAlbumDirectoriesRef.current };
    delete nextDirectories[rootId];
    photoAlbumDirectoriesRef.current = nextDirectories;
    photoAlbumsRef.current = nextAlbums;
    setPhotoLibraryRoots(nextRoots);
    setPhotoAlbums(nextAlbums);
    setPhotoRootStatuses((current) => current.map((status) => status.id === rootId
      ? { ...status, status: "needsAccess", videoCount: 0, scannedFiles: 0, error: "需要重新授权浏览器目录。" }
      : status));
    setPhotoAlbumPage(1);
    setPhotoDeleteCandidate(null);
    setPhotoAlbumDeleteCandidate(null);
    setPhotoDeleteError("");
    setHasLoadedPhotoAlbums(true);
    if (selectedPhotoAlbum?.mediaRootId === rootId) {
      setCurrentPhotoIndex(0);
      setSelectedPhotoAlbumId(null);
      navigateAppRoute({ kind: "photos" }, { replace: true });
    }
    await saveCachedPhotoAlbumScan(createCachedPhotoAlbumLibraryScan(nextCachedAlbums)).catch(() => undefined);
    setPhotoAlbumMessage(`“${deniedRoot?.label ?? "看图媒体库"}”没有写入权限，已清除目录授权；请重新授权。`);
  }, [navigateAppRoute, photoAlbumDirectoriesRef, photoLibraryRoots, resetPhotoAlbumObjectUrls, selectedPhotoAlbum]);

  const requestDeleteCurrentPhoto = useCallback(() => {
    if (!selectedPhotoAlbum) return;
    const photo = selectedPhotoAlbum.images[currentPhotoIndex];
    if (!photo) {
      setPhotoAlbumMessage("当前没有可删除的图片。");
      return;
    }

    setPhotoDeleteError("");
    setPhotoDeleteCandidate({
      albumId: selectedPhotoAlbum.id,
      albumTitle: selectedPhotoAlbum.title,
      imageId: photo.id,
      imageIndex: currentPhotoIndex,
      name: photo.name,
      relativePath: photo.relativePath,
      parentDirectory: photo.parentDirectory,
    });
  }, [currentPhotoIndex, selectedPhotoAlbum]);

  const requestDeletePhotoAlbum = useCallback((album: PhotoAlbum) => {
    setPhotoDeleteError("");
    setPhotoAlbumDeleteCandidate({
      albumId: album.id,
      title: album.title,
      relativePath: album.relativePath,
      imageCount: album.imageCount,
      totalSize: album.totalSize,
    });
  }, []);

  // 删除单张图片和整本图集后要做的状态写入完全一致：refs、列表、媒体根计数、对象 URL 与持久化。
  // 两处各抄一份时，改漏一处就会出现“ref 更新了但界面没更新”。
  const applyRemovedPhotoAlbumState = useCallback(
    async ({
      beforeSave,
      mediaRootId,
      nextAlbumTags,
      nextAlbums,
      nextCoverPreferences,
      nextFavorites,
      nextPhotoObjectUrls,
      nextProgress,
      removedFileCount,
    }: {
      beforeSave?: () => void;
      mediaRootId: string;
      nextAlbumTags: Record<string, string[]>;
      nextAlbums: PhotoAlbum[];
      nextCoverPreferences: Record<string, string>;
      nextFavorites: Set<string>;
      nextPhotoObjectUrls: Record<string, string>;
      nextProgress: Record<string, PhotoAlbumProgress>;
      removedFileCount: number;
    }) => {
      photoAlbumsRef.current = nextAlbums;
      photoAlbumProgressRef.current = nextProgress;
      photoAlbumCoverPreferencesRef.current = nextCoverPreferences;
      photoAlbumTagsRef.current = nextAlbumTags;
      favoritePhotoAlbumIdsRef.current = nextFavorites;
      setPhotoAlbums(nextAlbums);
      setPhotoRootStatuses((statuses) =>
        statuses.map((status) =>
          status.id === mediaRootId
            ? {
                ...status,
                videoCount: nextAlbums.filter((item) => item.mediaRootId === mediaRootId).length,
                scannedFiles: Math.max(status.scannedFiles - removedFileCount, 0),
                updatedAt: Date.now(),
              }
            : status,
        ),
      );
      photoObjectUrlsStore.apply(nextPhotoObjectUrls);
      setPhotoAlbumProgress(nextProgress);
      setPhotoAlbumCoverPreferences(nextCoverPreferences);
      setPhotoAlbumTags(nextAlbumTags);
      setFavoritePhotoAlbumIds(nextFavorites);
      beforeSave?.();
      await saveCurrentPhotoAlbumStore({
        progress: nextProgress,
        favorites: Array.from(nextFavorites),
        coverImageByAlbumId: nextCoverPreferences,
        albumTags: nextAlbumTags,
      });
    },
    [saveCurrentPhotoAlbumStore],
  );

  const confirmDeleteCurrentPhoto = useCallback(async () => {
    if (!photoDeleteCandidate || isPhotoDeletePending) return;
    setPhotoDeleteError("");
    setIsPhotoDeletePending(true);
    const album = photoAlbumsRef.current.find((item) => item.id === photoDeleteCandidate.albumId);
    const photo = album?.images.find((image) => image.id === photoDeleteCandidate.imageId);
    if (!album || !photo) {
      setIsPhotoDeletePending(false);
      setPhotoDeleteCandidate(null);
      setPhotoAlbumMessage("这张图片已经不在当前图集中。");
      return;
    }

    try {
      if (isServerPhotoImage(photo)) {
        await deleteServerPhotoImage(fetchJson, photo);
      } else {
        const rootDirectory = photoAlbumDirectoriesRef.current[photo.mediaRootId];
        const parentDirectory = photo.parentDirectory ?? photoDeleteCandidate.parentDirectory ?? (rootDirectory ? await resolvePhotoParentDirectory(rootDirectory, photo.relativePath) : null);
        if (!parentDirectory?.removeEntry) {
          setPhotoDeleteError("当前图片来源不支持直接删除，请刷新看图文件夹或在文件管理器中删除。");
          setIsPhotoDeletePending(false);
          return;
        }

        if (!(await hasDirectoryWritePermission(parentDirectory))) {
          await clearPhotoAlbumAccessAfterWritePermissionDenied(photo.mediaRootId);
          setIsPhotoDeletePending(false);
          return;
        }

        await parentDirectory.removeEntry(photo.name);
        if (await photoFileExists(parentDirectory, photo.name)) {
          setPhotoDeleteError("浏览器没有删除这个本地文件，请确认文件未被占用，并重新选择看图文件夹授予写入权限。");
          setIsPhotoDeletePending(false);
          return;
        }
      }

      setPhotoDeleteCandidate(null);

      const {
        nextAlbums,
        nextAlbumTags,
        nextCoverPreferences,
        nextFavorites,
        nextPhotoIndex,
        nextProgress,
        nextSelectedAlbumId,
        remainingImages,
      } = removePhotoFromAlbumState({
        album,
        albums: photoAlbumsRef.current,
        albumTags: photoAlbumTagsRef.current,
        coverPreferences: photoAlbumCoverPreferencesRef.current,
        favoriteAlbumIds: favoritePhotoAlbumIdsRef.current,
        photo,
        photoIndex: photoDeleteCandidate.imageIndex,
        progress: photoAlbumProgressRef.current,
      });

      const nextPhotoObjectUrls = removePhotoObjectUrlCacheEntries({
        accessTimes: photoObjectUrlAccessRef.current,
        decodedImageIds: decodedPhotoImageIdsRef.current,
        filePromises: photoImageFilePromisesRef.current,
        images: [photo],
        metadata: photoObjectUrlMetadataRef.current,
        urls: photoObjectUrlsStore.read(),
      });

      await applyRemovedPhotoAlbumState({
        mediaRootId: album.mediaRootId,
        nextAlbumTags,
        nextAlbums,
        nextCoverPreferences,
        nextFavorites,
        nextPhotoObjectUrls,
        nextProgress,
        removedFileCount: 1,
        beforeSave: () => {
          setCurrentPhotoIndex(nextPhotoIndex);
          setSelectedPhotoAlbumId(nextSelectedAlbumId);
          if (!remainingImages.length) {
            navigateAppRoute({ kind: "photos" }, { replace: true });
          }
        },
      });

      const cachedAlbum = nextAlbums.find((item) => item.id === album.id) ?? null;
      void replaceCachedPhotoAlbumScanAlbum(album.id, cachedAlbum, -1)
        .catch(() => {
          setPhotoAlbumMessage("图片已删除，但看图扫描缓存更新失败，下次刷新会修正。");
        });

      setPhotoAlbumMessage(
        remainingImages.length
          ? `已删除《${photo.name}》`
          : `已删除《${photo.name}》，《${album.title}》已无图片`,
      );
    } catch {
      setPhotoDeleteError(
        photo && isServerPhotoImage(photo)
          ? "删除服务端图片失败，请确认媒体库路径仍可访问。"
          : "删除图片失败，请确认浏览器仍有文件夹写入权限，或重新选择看图文件夹。",
      );
    } finally {
      setIsPhotoDeletePending(false);
    }
  }, [applyRemovedPhotoAlbumState, clearPhotoAlbumAccessAfterWritePermissionDenied, isPhotoDeletePending, navigateAppRoute, photoDeleteCandidate]);

  const confirmDeletePhotoAlbum = useCallback(async () => {
    if (!photoAlbumDeleteCandidate || isPhotoDeletePending) return;
    setPhotoDeleteError("");
    setIsPhotoDeletePending(true);

    const album = photoAlbumsRef.current.find((item) => item.id === photoAlbumDeleteCandidate.albumId);
    if (!album) {
      setIsPhotoDeletePending(false);
      setPhotoAlbumDeleteCandidate(null);
      setPhotoAlbumMessage("这个图集已经不在当前列表中。");
      return;
    }

    let deletingServerAlbum = album.images.every(isServerPhotoImage);
    try {
      const resolvedAlbum = await resolveCachedPhotoAlbum(album);
      const isServerAlbum = resolvedAlbum.images.every(isServerPhotoImage);
      deletingServerAlbum = isServerAlbum;
      let deletedImageCount = resolvedAlbum.images.length;
      let directoryRemoved = false;
      let directoryRetainedReason: "not-empty" | "root-directory" | undefined;
      if (isServerAlbum) {
        const result = await deleteServerPhotoAlbum(fetchJson, resolvedAlbum);
        deletedImageCount = result.deletedImages;
        directoryRemoved = result.directoryRemoved;
        directoryRetainedReason = result.directoryRetainedReason;
      } else {
        const rootDirectory = photoAlbumDirectoriesRef.current[album.mediaRootId];
        if (!rootDirectory?.removeEntry) {
          setPhotoDeleteError("当前图集来源不支持直接删除，请刷新看图文件夹或在文件管理器中删除。");
          setIsPhotoDeletePending(false);
          return;
        }

        const albumDirectory = await resolvePhotoAlbumDirectory(rootDirectory, album.relativePath);
        if (!albumDirectory.removeEntry) {
          setPhotoDeleteError("当前图集来源不支持直接删除，请刷新看图文件夹或在文件管理器中删除。");
          setIsPhotoDeletePending(false);
          return;
        }

        if (!(await hasDirectoryWritePermission(albumDirectory))) {
          await clearPhotoAlbumAccessAfterWritePermissionDenied(album.mediaRootId);
          setIsPhotoDeletePending(false);
          return;
        }

        for (const image of resolvedAlbum.images) {
          await albumDirectory.removeEntry(image.name);
          if (await photoFileExists(albumDirectory, image.name)) {
            setPhotoDeleteError("浏览器没有删除这个图集中的部分图片，请确认文件未被占用，并重新选择看图文件夹授予写入权限。");
            setIsPhotoDeletePending(false);
            return;
          }
        }

        const albumPathParts = album.relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
        if (albumPathParts.length) {
          try {
            const parentDirectory = await resolvePhotoAlbumDirectory(rootDirectory, albumPathParts.slice(0, -1).join("/"));
            const albumDirectoryName = albumPathParts[albumPathParts.length - 1];
            await parentDirectory.removeEntry?.(albumDirectoryName);
            let directoryStillExists = true;
            try {
              await parentDirectory.getDirectoryHandle(albumDirectoryName);
            } catch {
              directoryStillExists = false;
            }
            if (directoryStillExists) throw new Error("Photo album directory still exists after deletion.");
            directoryRemoved = true;
          } catch (error) {
            let hasRemainingEntries = false;
            for await (const _entry of albumDirectory.values()) {
              hasRemainingEntries = true;
              break;
            }
            if (!hasRemainingEntries) throw error;
            directoryRetainedReason = "not-empty";
          }
        } else {
          directoryRetainedReason = "root-directory";
        }
      }

      const { nextAlbums, nextAlbumTags, nextCoverPreferences, nextFavorites, nextProgress } = removePhotoAlbumState({
        albumId: album.id,
        albums: photoAlbumsRef.current,
        albumTags: photoAlbumTagsRef.current,
        coverPreferences: photoAlbumCoverPreferencesRef.current,
        favoriteAlbumIds: favoritePhotoAlbumIdsRef.current,
        progress: photoAlbumProgressRef.current,
      });

      const nextPhotoObjectUrls = removePhotoObjectUrlCacheEntries({
        accessTimes: photoObjectUrlAccessRef.current,
        decodedImageIds: decodedPhotoImageIdsRef.current,
        filePromises: photoImageFilePromisesRef.current,
        images: resolvedAlbum.images,
        metadata: photoObjectUrlMetadataRef.current,
        urls: photoObjectUrlsStore.read(),
      });

      await applyRemovedPhotoAlbumState({
        mediaRootId: album.mediaRootId,
        nextAlbumTags,
        nextAlbums,
        nextCoverPreferences,
        nextFavorites,
        nextPhotoObjectUrls,
        nextProgress,
        removedFileCount: deletedImageCount,
        beforeSave: () => {
          if (selectedPhotoAlbumId === album.id) {
            setSelectedPhotoAlbumId(null);
            setCurrentPhotoIndex(0);
            navigateAppRoute({ kind: "photos" }, { replace: true });
          }
          setPhotoAlbumPage(1);
          setPhotoAlbumDeleteCandidate(null);
        },
      });

      void replaceCachedPhotoAlbumScanAlbum(album.id, null, -deletedImageCount)
        .catch(() => {
          setPhotoAlbumMessage("图集已删除，但扫描缓存更新失败，下次刷新会修正。");
        });

      setPhotoAlbumMessage(
        directoryRemoved
          ? `已删除《${album.title}》、其中 ${deletedImageCount} 张图片及空文件夹`
          : directoryRetainedReason === "not-empty"
            ? `已删除《${album.title}》中的 ${deletedImageCount} 张图片；文件夹内还有其他文件，已保留`
            : `已删除《${album.title}》中的 ${deletedImageCount} 张图片；看图根目录已保留`,
      );
    } catch {
      setPhotoDeleteError(
        deletingServerAlbum
          ? "删除服务端图集失败，请确认媒体库路径仍可访问。"
          : "删除整个图集失败，请确认浏览器仍有文件夹写入权限，或重新选择看图文件夹。",
      );
    } finally {
      setIsPhotoDeletePending(false);
    }
  }, [
    applyRemovedPhotoAlbumState,
    clearPhotoAlbumAccessAfterWritePermissionDenied,
    isPhotoDeletePending,
    photoAlbumDeleteCandidate,
    resolveCachedPhotoAlbum,
    selectedPhotoAlbumId,
    navigateAppRoute,
  ]);

  useEffect(() => {
    setPhotoAlbumPage(1);
  }, [photoAlbumAppliedSearchQuery]);

  const togglePhotoFullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await appShellRef.current?.requestFullscreen();
  }, []);

  /**
   * 播放器提示条要让开常驻播放控制条：高度只能实测，写死一个数必然在某个布局下压住控件——
   * 桌面两行约 80px，窄屏 control-row 变成两行网格、按钮 44px 能到 150px 以上，收起播放列表
   * 让画面变窄还会再换行。量到的值写到 CSS 变量上，由 .app-notice.is-player-stage 消费。
   * 收起状态（.controls-hidden）控制条只有 5px，这个值不能采信，否则提示条会在指针划过时
   * 跟着控制条上下跳、关闭按钮追不上。
   */
  useEffect(() => {
    const bar = controlBarRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return undefined;
    let appliedHeight = 0;
    const updateControlBarHeight = () => {
      if (bar.closest(".player-frame")?.classList.contains("controls-hidden")) return;
      const height = Math.round(bar.getBoundingClientRect().height);
      if (height < 40 || Math.abs(height - appliedHeight) < 1) return;
      appliedHeight = height;
      document.documentElement.style.setProperty("--player-control-bar-height", `${height}px`);
    };
    updateControlBarHeight();
    const observer = new ResizeObserver(updateControlBarHeight);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [isMultiViewOpen]);

  useEffect(() => {
    if (isFullscreen || isPlaylistCollapsed || activeView !== "player") {
      setAdaptiveColumns(null);
      return;
    }

    const updateAdaptiveColumns = () => {
      const shell = appShellRef.current;
      const playerColumn = playerColumnRef.current;
      const frame = playerRef.current;
      if (!shell || !playerColumn || !frame) {
        setAdaptiveColumns(null);
        return;
      }

      const shellStyles = window.getComputedStyle(shell);
      const columnGap = parseCssNumber(shellStyles.columnGap, 12);
      const paddingX =
        parseCssNumber(shellStyles.paddingLeft, 0) + parseCssNumber(shellStyles.paddingRight, 0);
      const availableWidth = shell.clientWidth - paddingX;
      const playerColumnStyles = window.getComputedStyle(playerColumn);
      const playerColumnGap = parseCssNumber(playerColumnStyles.rowGap, 14);
      const topBarHeight = topBarRef.current?.getBoundingClientRect().height ?? 0;
      const frameStyles = window.getComputedStyle(frame);
      const frameBorderX = parseCssNumber(frameStyles.borderLeftWidth, 0) + parseCssNumber(frameStyles.borderRightWidth, 0);
      const frameBorderY = parseCssNumber(frameStyles.borderTopWidth, 0) + parseCssNumber(frameStyles.borderBottomWidth, 0);

      const nextColumns = resolveAdaptivePlayerColumns({
        availableWidth,
        playerColumnHeight: playerColumn.clientHeight,
        topBarHeight,
        playerColumnGap,
        columnGap,
        frameBorderX,
        frameBorderY,
        playlistWidthOverride,
        videoAspectRatio,
        isVideoSideways,
        viewportWidth: window.innerWidth,
      });
      if (!nextColumns) {
        setAdaptiveColumns(null);
        return;
      }

      setAdaptiveColumns((previous) => (
        isSameAdaptivePlayerColumns(previous, nextColumns) ? previous : nextColumns
      ));
    };

    updateAdaptiveColumns();

    const resizeObserver = new ResizeObserver(updateAdaptiveColumns);
    if (appShellRef.current) resizeObserver.observe(appShellRef.current);
    if (playerColumnRef.current) resizeObserver.observe(playerColumnRef.current);
    if (topBarRef.current) resizeObserver.observe(topBarRef.current);
    if (playerRef.current) resizeObserver.observe(playerRef.current);
    if (controlBarRef.current) resizeObserver.observe(controlBarRef.current);
    window.addEventListener("resize", updateAdaptiveColumns);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateAdaptiveColumns);
    };
  }, [activeView, isFullscreen, isPlaylistCollapsed, isVideoSideways, playlistWidthOverride, videoAspectRatio]);

  const loadDirectoryMedia = useCallback(
    async (
      directory: FileSystemDirectoryHandle,
      options?: { remember?: boolean; restored?: boolean; promptForLabel?: boolean },
    ) => {
      setIsFolderDialogOpen(false);
      beginMediaScan();
      setMessage(options?.restored ? "正在恢复授权媒体库..." : "正在扫描媒体库...", "progress");

      try {
        const canReadDirectory = await ensureDirectoryReadPermission(directory);
        if (!canReadDirectory) {
          if (options?.remember) {
            await clearRecentFolderHandle().catch(() => undefined);
          }
          setMessage("需要允许写入文件夹，才能在本地保存播放进度。", "warning");
          return;
        }

        const resolvedMediaRoot = options?.promptForLabel
          ? await ensureMediaRootForDirectory(directory)
          : { id: await resolveMediaRootIdForDirectory(directory), note: "" };
        const nextMediaRootId = resolvedMediaRoot?.id ?? null;
        const mediaRootAddNote = resolvedMediaRoot?.note ?? "";
        if (options?.promptForLabel && !nextMediaRootId) {
          if (options?.remember) {
            await clearRecentFolderHandle().catch(() => undefined);
          }
          setMessage("已取消添加媒体库");
          return;
        }
        if (!nextMediaRootId) {
          setMessage("无法匹配媒体根，请重新添加媒体库。", "error");
          return;
        }
        setVideoSearchQuery("");

        let media = createEmptyMediaCollection();
        directoryRef.current = directory;
        libraryIdRef.current = "global";
        setLibraryId("global");
        setMediaRootId(nextMediaRootId);
        setEmbeddedSubtitleTracks([]);
        setEmbeddedSubtitleMessage("");
        setSubtitleSummary("");
        setSubtitleAnswer("");
        setAiMessage("");
        updateSelectedSubtitleId("off");
        setPlaylistPage(1);
        setPlaylistFilter("all");
        navigateAppRoute({ kind: "home" });

        // 进度消息节流：批次可能很密集（每 150 视频或 500ms 一批），
        // 避免每次 setMessage 触发整树重渲染。
        let lastBatchMessageAt = 0;
        for await (const batch of collectVideos(directory, nextMediaRootId)) {
          media = mergeMediaBatch(media, {
            ...batch,
            videos: batch.videos.map((video) => ({ ...video, mediaRootId: nextMediaRootId ?? undefined })),
          });
          const now = Date.now();
          if (now - lastBatchMessageAt >= 500) {
            lastBatchMessageAt = now;
            setMessage(
              `正在扫描，已找到 ${media.videos.length} 个视频，已过滤 ${media.filteredSmallVideos} 个小文件或特殊命名视频，已检查 ${media.scannedFiles} 个媒体文件`,
            );
          }
        }

        media = sortMediaCollection(media);
        media = {
          ...media,
          videos: mergeVideoRuntimeState(
            media.videos.map((video) => ({ ...video, mediaRootId: nextMediaRootId ?? undefined })),
            videosRef.current,
          ),
        };
        const nextSubtitles = await Promise.all(
          media.subtitles.map(async (subtitle) => ({
            ...subtitle,
            url: subtitle.url || (await createSubtitleUrl(subtitle)),
          })),
        );
        media = { ...media, subtitles: nextSubtitles };

        let nextDataStore = buildPlayerDataStore();
        const root = (localConfigRef.current?.mediaRoots ?? []).find((item) => item.id === nextMediaRootId);
        if (root) {
          nextDataStore = await importLegacyStoreForScannedRoot(root, media.videos, nextDataStore);
        }
        nextDataStore = migrateMovedVideoData(nextDataStore, media.videos);

        const legacyDataStore = await loadLegacyPlayerDataStore(directory);
        if (legacyDataStore) {
          // 与 importLegacyStoreForScannedRoot 共用同一份表驱动迁移（审计文档 E-5）。
          // 这里以前只迁 progress/ratings/comments 就把旧文件删了——收藏、标签、统计、
          // 观看记录、内嵌字幕会直接丢。
          const legacyToGlobalId = new Map(media.videos.map((video) => [createLegacyVideoId(video.relativePath, video), video.id]));
          const merged = mergeLegacyPlayerDataStore({
            baseStore: nextDataStore,
            legacyStore: legacyDataStore,
            legacyToGlobalId,
          });
          nextDataStore = merged.store;
          try {
            await deleteLegacyPlayerDataStore(directory);
          } catch {
            setMessage(`已导入旧进度，但无法删除资源库里的 ${PROGRESS_FILE_NAME}。`);
          }
        }

        const existingVideosOutsideRoot = videosRef.current.filter((video) => video.mediaRootId !== nextMediaRootId);
        const replacedVideos = videosRef.current.filter((video) => video.mediaRootId === nextMediaRootId);
        const replacedVideoIds = new Set(replacedVideos.map((video) => video.id));
        revokeReplacedMediaRootVideoUrls(replacedVideos, media.videos);
        const mergedVideos = getSortedVideos(
          [...existingVideosOutsideRoot, ...mergeVideoRuntimeState(media.videos, replacedVideos)],
          playerPreferencesRef.current.playlistSortMode,
          playerPreferencesRef.current.isPlaylistSortReversed,
          {},
          new Map(),
          nextDataStore.videoRatings,
        );

        const existingSubtitlesOutsideRoot: SubtitleItem[] = [];
        subtitlesRef.current.forEach((subtitle) => {
          const belongsToReplacedRoot = subtitle.mediaRootId
            ? subtitle.mediaRootId === nextMediaRootId
            : Boolean(subtitle.videoId && replacedVideoIds.has(subtitle.videoId));
          if (!belongsToReplacedRoot) {
            existingSubtitlesOutsideRoot.push(subtitle);
          } else if (subtitle.url && isObjectUrl(subtitle.url)) {
            revokeObjectUrl(subtitle.url);
          }
        });
        let mergedSubtitles = [...existingSubtitlesOutsideRoot, ...media.subtitles];

        const rootStatuses = mediaRootStatuses.filter((status) => status.id !== nextMediaRootId);
        const rootStatus: PlayerMediaRootStatus = {
          id: nextMediaRootId ?? directory.name,
          label: root?.label ?? directory.name,
          source: root?.source ?? "browser",
          status: "ready",
          videoCount: media.videos.length,
          scannedFiles: media.scannedFiles,
          updatedAt: Date.now(),
        };
        const nextRootStatuses = [...rootStatuses, rootStatus];
        const globalMetadata: PlayerGlobalMetadata = {
          id: "global",
          name: "全局媒体库",
          videoCount: mergedVideos.length,
          scannedFiles: nextRootStatuses.reduce((sum, status) => sum + status.scannedFiles, 0),
          updatedAt: Date.now(),
          mediaRoots: nextRootStatuses,
        };
        nextDataStore = { ...nextDataStore, metadata: globalMetadata };

        const restoredEmbeddedSubtitles = await restoreCachedEmbeddedSubtitles(
          nextDataStore.embeddedSubtitles,
          mergedVideos,
          nextMediaRootId,
          fetchJson,
        );
        if (restoredEmbeddedSubtitles.length) {
          const restoredIds = new Set(restoredEmbeddedSubtitles.map((subtitle) => subtitle.id));
          mergedSubtitles = [...mergedSubtitles.filter((subtitle) => !restoredIds.has(subtitle.id)), ...restoredEmbeddedSubtitles];
        }

        videosRef.current = mergedVideos;
        subtitlesRef.current = mergedSubtitles;
        libraryMetadataRef.current = globalMetadata;
        setMediaRootStatuses(nextRootStatuses);
        setVideos(mergedVideos);
        setSubtitles(mergedSubtitles);
        applyPlayerDataStore(nextDataStore);
        await saveGlobalPlayerDataStore({
          ...nextDataStore,
          embeddedSubtitles: createPersistedEmbeddedSubtitles(mergedSubtitles),
        }).catch(() => undefined);

        if (mergedVideos.length) {
          const resumeTarget = getLatestResumableVideo(media.videos, nextDataStore.progress);
          const firstVideo = getFirstSortedVideo(
            mergedVideos,
            nextDataStore.preferences.playlistSortMode,
            nextDataStore.preferences.isPlaylistSortReversed,
            {},
            new Map(),
            nextDataStore.videoRatings,
          );
          setCurrentVideoId((currentId) => currentId ?? resumeTarget?.video.id ?? firstVideo?.id ?? null);
        }
        setMessage(
          media.videos.length
            ? `${options?.restored ? "已恢复" : "已加载"} ${media.videos.length} 个视频，已过滤 ${media.filteredSmallVideos} 个小文件或特殊命名视频${mediaRootAddNote}`
            : `这个文件夹里没有可播放的视频文件${mediaRootAddNote}`,
        );

        if (options?.remember) {
          await writeRecentFolderHandle(directory).catch(() => undefined);
        }
      } finally {
        endMediaScan();
      }
    },
    [
      applyPlayerDataStore,
      buildPlayerDataStore,
      ensureMediaRootForDirectory,
      importLegacyStoreForScannedRoot,
      mediaRootStatuses,
      resolveMediaRootId,
      resolveMediaRootIdForDirectory,
      revokeReplacedMediaRootVideoUrls,
      revokeVideoUrls,
      navigateAppRoute,
    ],
  );

  const loadFileMedia = useCallback(
    async (files: FileList | File[], messageSuffix = "播放进度仅在本次会话保留") => {
      setIsFolderDialogOpen(false);
      beginMediaScan();
      setVideoSearchQuery("");
      setMessage("正在扫描媒体文件...", "progress");
      try {
      const media = collectVideosFromFiles(files);
      const nextSubtitles = await Promise.all(
        media.subtitles.map(async (subtitle) => ({
          ...subtitle,
          url: await createSubtitleUrl(subtitle),
        })),
      );
      directoryRef.current = null;
      libraryIdRef.current = null;
      libraryMetadataRef.current = undefined;
      setLibraryId(null);
      setMediaRootId(null);
      setEmbeddedSubtitleTracks([]);
      setEmbeddedSubtitleMessage("");
      setSubtitleSummary("");
      setSubtitleAnswer("");
      setAiMessage("");
      progressStoreRef.current = {};
      videoTagsRef.current = {};
      actorProfilesRef.current = {};
      actorTagDefinitionsRef.current = {};
      videoActorOverridesRef.current = {};
      tagMergeDecisionsRef.current = {};
      playerPreferencesRef.current = {
        playlistSortMode,
        isPlaylistSortReversed,
        playlistPageSize,
        playbackMode,
        seekStep,
        holdPlaybackRate,
        shortcuts,
        isCinemaMode,
        startFromHighEnergy,
        subtitleStyle,
        recentVideoTags: playerPreferencesRef.current.recentVideoTags,
        hiddenVideoTags: playerPreferencesRef.current.hiddenVideoTags,
      };
      favoriteVideoIdsRef.current = new Set();
      setProgressStore({});
      setFavoriteVideoIds(new Set());
      setVideoTags({});
      setActorProfiles({});
      setActorTagDefinitions({});
      setVideoActorOverrides({});
      setTagMergeDecisions({});
      revokeVideoUrls(videosRef.current);
      subtitlesRef.current.forEach((subtitle) => {
        revokeObjectUrl(subtitle.url);
      });
      videosRef.current = media.videos;
      subtitlesRef.current = nextSubtitles;
      setVideos(media.videos);
      setSubtitles(nextSubtitles);
      activateDuplicateDetectionResult(media.videos);
      updateSelectedSubtitleId("off");
      setPlaylistPage(1);
      setPlaylistFilter("all");
      navigateAppRoute({ kind: "home" }, { replace: true });
      setCurrentVideoId(getFirstSortedVideo(media.videos, playlistSortMode, isPlaylistSortReversed, {}, new Map(), videoRatingsRef.current)?.id ?? null);
      setMessage(
        media.videos.length
          ? `已加载 ${media.videos.length} 个视频，已过滤 ${media.filteredSmallVideos} 个小文件或特殊命名视频，${messageSuffix}`
          : "没有找到可播放的视频文件",
      );
      } finally {
        endMediaScan();
      }
    },
    [
      activateDuplicateDetectionResult,
      isCinemaMode,
      isPlaylistSortReversed,
      playlistPageSize,
      playlistSortMode,
      revokeVideoUrls,
      shortcuts,
      subtitleStyle,
      navigateAppRoute,
    ],
  );

  const {
    chooseMediaLibraryDirectory,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    isDragActive,
    isFolderDialogOpen,
    requestAddMediaLibrary,
    setIsFolderDialogOpen,
    updateSkipFolderAccessPrompt,
  } = useMediaLibraryInputController({
    loadDirectoryMedia,
    loadFileMedia,
    playerSettingsRef,
    endMediaScan,
    setMessage,
    setSkipFolderAccessPrompt,
    skipFolderAccessPrompt,
  });

  useEffect(() => {
    if (!localConfig?.mediaRoots.length) {
      clearRecentFolderHandle().catch(() => undefined);
    }
  }, [localConfig]);

  useEffect(() => {
    return () => {
      duplicateDetectionAbortRef.current?.abort();
      revokeVideoUrls(videosRef.current);
      subtitlesRef.current.forEach((subtitle) => {
        revokeObjectUrl(subtitle.url);
      });
    };
  }, [revokeVideoUrls]);

  useLayoutEffect(() => {
    // 画面被搬进定制画中画小窗时它不在 `videoRef` 上，但换集后新地址同样要落到它身上，
    // 否则小窗会一直停在上一集。
    const mediaElements = [videoRef.current, detachedPipVideoRef.current, previewVideoRef.current].filter(
      (element, index, list): element is HTMLVideoElement => Boolean(element) && list.indexOf(element) === index,
    );

    mediaElements.forEach((element) => {
      if (!currentVideo) {
        element.removeAttribute("src");
        element.load();
        return;
      }

      if (currentVideoPlaybackUrl && element.src !== currentVideoPlaybackUrl) {
        element.src = currentVideoPlaybackUrl;
      }
    });
  }, [currentVideo?.id, currentVideoPlaybackUrl, isMultiViewOpen]);

  useEffect(() => {
    setVideoRotation(0);
    setCompatibleMediaMessage("");
  }, [currentVideo?.id]);

  useEffect(() => {
    const fullscreenDocument = document as Document & { webkitFullscreenElement?: Element | null };
    const video = videoRef.current;
    const handleFullscreenChange = () => {
      const fullscreenElement = document.fullscreenElement ?? fullscreenDocument.webkitFullscreenElement;
      setIsFullscreen(activeView === "player" && fullscreenElement === appShellRef.current);
      showControls();
    };
    const handleVideoFullscreenStart = () => {
      setIsFullscreen(true);
      showControls();
    };
    const handleVideoFullscreenEnd = () => {
      setIsFullscreen(false);
      showControls();
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    video?.addEventListener("webkitbeginfullscreen", handleVideoFullscreenStart);
    video?.addEventListener("webkitendfullscreen", handleVideoFullscreenEnd);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      video?.removeEventListener("webkitbeginfullscreen", handleVideoFullscreenStart);
      video?.removeEventListener("webkitendfullscreen", handleVideoFullscreenEnd);
    };
  }, [activeView, currentVideo?.id, showControls]);

  useLayoutEffect(() => {
    const element = activeVideoElement();
    if (!element || !currentVideo) return;
    isMainVideoLoadingRef.current = true;
    setIsMainVideoLoading(true);

    const shouldStartFromBeginning = startFromBeginningVideoIdRef.current === currentVideo.id;
    if (shouldStartFromBeginning) {
      startFromBeginningVideoIdRef.current = null;
    }
    const segmentPlaybackStartTime = segmentPlayback.getPendingStartTime(currentVideo.id);
    const recommendationSeek = recommendationSeekRef.current?.videoId === currentVideo.id
      ? recommendationSeekRef.current.time
      : null;
    if (recommendationSeek !== null) recommendationSeekRef.current = null;
    const progress = progressStoreRef.current[currentVideo.id];
    const renameRestore = pendingRenamePlaybackRestoreRef.current?.videoId === currentVideo.id
      ? pendingRenamePlaybackRestoreRef.current
      : null;
    const resumeAt = renameRestore?.currentTime ?? segmentPlaybackStartTime ?? recommendationSeek ?? resolveInitialPlaybackTime({
      progressTime: progress?.currentTime,
      progressCompleted: progress?.completed,
      progressDuration: progress?.duration,
      highlights: videoHighlightsRef.current[currentVideo.id],
      startFromHighEnergy: playerPreferencesRef.current.startFromHighEnergy,
      forceBeginning: shouldStartFromBeginning,
    });

    const handleLoadedMetadata = () => {
      const currentVideoId = currentVideo.id;
      if (activeVideoElement() !== element || currentVideoIdRef.current !== currentVideoId) return;
      void getVideoElementMetadata(element, currentVideo).then((metadata) => {
        if (activeVideoElement() !== element || currentVideoIdRef.current !== currentVideoId) return;
        setDuration(metadata.duration || element.duration || 0);
        updateVideoMetadata(currentVideoId, metadata);
      });
      if (element.videoWidth > 0 && element.videoHeight > 0) {
        setVideoAspectRatio(getPlayerFrameAspectRatio(element.videoWidth, element.videoHeight));
      }
      if (renameRestore && pendingRenamePlaybackRestoreRef.current?.videoId === currentVideoId) {
        pendingRenamePlaybackRestoreRef.current = null;
      }
      if (resumeAt > 0) {
        element.currentTime = resumeAt;
        setCurrentTime(resumeAt);
      }
    };
    let isPlayerEffectDisposed = false;
    let autoPlayPromise: Promise<void> | null = null;
    let autoPlayRetryTimeout: ReturnType<typeof setTimeout> | null = null;
    const attemptPendingAutoPlay = () => {
      if (isPlayerEffectDisposed || pendingAutoPlayVideoIdRef.current !== currentVideo.id || autoPlayPromise) return;
      autoPlayPromise = element.play().then(() => {
        if (pendingAutoPlayVideoIdRef.current === currentVideo.id) {
          pendingAutoPlayVideoIdRef.current = null;
        }
      }).catch((error: unknown) => {
        if (activeVideoElement() !== element || currentVideoIdRef.current !== currentVideo.id) return;
        if (error instanceof DOMException && error.name === "AbortError") {
          if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
            autoPlayRetryTimeout = setTimeout(attemptPendingAutoPlay, 0);
          }
          return;
        }
        pendingAutoPlayVideoIdRef.current = null;
        setMessage("浏览器没有开始播放当前视频，请再点一次播放按钮。");
      }).finally(() => {
        autoPlayPromise = null;
      });
    };
    /**
     * 把画面元素"到底有没有解出画面"记下来，供 `isVideoTrackUndecoded` 判定。
     *
     * 只挂在这一个元素上、且只认当前影片：换片时元素会先回到 `readyState = 0`，
     * 那时不会得出任何结论（判定要求 >= HAVE_CURRENT_DATA），不会把上一部的结论留在画面上。
     * 值没变就返回原对象，避免 `timeupdate` 每秒几次把整棵 App 重渲染。
     */
    const handleVideoTrackPicture = () => {
      if (activeVideoElement() !== element || currentVideoIdRef.current !== currentVideo.id) return;
      const videoWidth = element.videoWidth;
      const readyState = element.readyState;
      setVideoElementPicture((previous) => (
        previous?.videoId === currentVideo.id && previous.videoWidth === videoWidth && previous.readyState === readyState
          ? previous
          : { videoId: currentVideo.id, videoWidth, readyState }
      ));
    };
    const handleCanPlay = () => {
      isMainVideoLoadingRef.current = false;
      setIsMainVideoLoading(false);
      handleVideoTrackPicture();
      attemptPendingAutoPlay();
    };
    const handleError = () => {
      isMainVideoLoadingRef.current = false;
      setIsMainVideoLoading(false);
      pendingAutoPlayVideoIdRef.current = null;
      setMessage("视频加载失败，请确认文件仍可访问。", "error");
    };

    element.addEventListener("loadedmetadata", handleLoadedMetadata, { once: true });
    element.addEventListener("canplay", handleCanPlay, { once: true });
    // `canplay` 只来一次，而"有没有画面"要在整个播放过程中都成立：换到兼容 MP4、
    // 或在播放中途换片源之后，得靠持续事件把结论刷新过来（值没变时不会触发重渲染）。
    element.addEventListener("timeupdate", handleVideoTrackPicture);
    element.addEventListener("error", handleError, { once: true });
    element.playbackRate = isHoldSpeedActiveRef.current ? holdPlaybackRateRef.current : playbackRateRef.current;
    if (element.readyState < HTMLMediaElement.HAVE_METADATA) {
      element.load();
    } else {
      handleLoadedMetadata();
      if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        handleCanPlay();
      }
    }
    attemptPendingAutoPlay();
    // 主视频元素重挂载（如退出多路播放）时，pause 事件可能在卸载过程中丢失，
    // 导致 playbackRuntime.isPlaying 与实际暂停状态脱节，这里按元素实际状态兜底同步。
    if (element.paused) setIsPlaying(false);

    return () => {
      isPlayerEffectDisposed = true;
      if (autoPlayRetryTimeout !== null) clearTimeout(autoPlayRetryTimeout);
      element.removeEventListener("loadedmetadata", handleLoadedMetadata);
      element.removeEventListener("canplay", handleCanPlay);
      element.removeEventListener("timeupdate", handleVideoTrackPicture);
      element.removeEventListener("error", handleError);
      // 收掉本次登记的加载状态。只靠 canplay / error 两个出口是不够的：加载中删掉当前影片、
      // 或它从库里消失时 `currentVideo` 变 null，effect 提前 return，再没有事件会来，
      // `isMainVideoLoading` 就会永远为真（播放器占位与状态提示都依赖它）。
      // 换到另一部影片时新的 effect 会在同一次提交里重新置真，不会丢状态。
      isMainVideoLoadingRef.current = false;
      setIsMainVideoLoading(false);
    };
  }, [activeView, currentVideo?.id, currentVideoPlaybackUrl, isMultiViewOpen, updateVideoMetadata]);

  useEffect(() => {
    const element = activeVideoElement();
    if (!element) return;
    element.playbackRate = isHoldSpeedActive ? holdPlaybackRate : playbackRate;
  }, [holdPlaybackRate, isHoldSpeedActive, playbackRate]);

  useEffect(() => {
    // 页面即将离开：本机播放肯定结束，落库时显式报"没在播放"，
    // 别让这次收尾写入把服务端的心跳续上、让全库升级白等一轮。
    const handleBeforeUnload = () => persistCurrentProgress(false, { playing: false });
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [persistCurrentProgress]);

  useEffect(() => clearPendingProgressSave, [clearPendingProgressSave]);

  const togglePlay = useCallback(() => {
    if (castController.isActive) {
      void castController.togglePlay();
      return;
    }
    const element = activeVideoElement();
    if (!element || !currentVideo) return;
    if (element.paused) {
      element.play().catch(() => undefined);
    } else {
      element.pause();
    }
  }, [castController, currentVideo]);

  useEffect(() => {
    if (!currentVideo) {
      autoSubtitleSelectionVideoIdRef.current = null;
      lastSubtitleSelectionVideoIdRef.current = null;
      updateSelectedSubtitleId("off");
      return;
    }

    if (lastSubtitleSelectionVideoIdRef.current !== currentVideo.id) {
      lastSubtitleSelectionVideoIdRef.current = currentVideo.id;
      autoSubtitleSelectionVideoIdRef.current = currentVideo.id;
    }

    const shouldAutoSelectFromOff = autoSubtitleSelectionVideoIdRef.current === currentVideo.id;
    const nextSelection = resolveSubtitleSelection(selectedSubtitleId, currentVideoSubtitles, {
      autoSelectFromOff: shouldAutoSelectFromOff,
    });
    if (nextSelection !== selectedSubtitleId) {
      updateSelectedSubtitleId(nextSelection);
    }
    if (nextSelection !== "off" || (selectedSubtitleId !== "off" && nextSelection === selectedSubtitleId)) {
      autoSubtitleSelectionVideoIdRef.current = null;
    }
  }, [currentVideo, currentVideoSubtitles, selectedSubtitleId, updateSelectedSubtitleId]);

  const seekTo = useCallback(
    (value: number) => {
      if (castController.isActive && castController.session) {
        const nextTime = clamp(value, 0, castController.session.duration || duration || Number.MAX_SAFE_INTEGER);
        void castController.seek(nextTime);
        setCurrentTime(nextTime);
        return;
      }
      const element = activeVideoElement();
      if (!element || !Number.isFinite(element.duration)) return;
      if (seekTimerRef.current) {
        window.clearTimeout(seekTimerRef.current);
        seekTimerRef.current = null;
      }
      pendingSeekTimeRef.current = null;
      const nextTime = clamp(value, 0, element.duration);
      segmentPlayback.handleExternalSeek(nextTime);
      element.currentTime = nextTime;
      setCurrentTime(nextTime);
      persistCurrentProgress();
    },
    [castController, duration, persistCurrentProgress, segmentPlayback.handleExternalSeek],
  );

  const returnFocusToPlayer = useCallback(() => {
    playerRef.current?.focus({ preventScroll: true });
  }, []);

  const seekBy = useCallback(
    (seconds: number) => {
      const element = activeVideoElement();
      const remoteSession = castController.isActive ? castController.session : null;
      if (!element && !remoteSession) return;
      const seekSnapshot = resolveRelativeSeekSnapshot(
        remoteSession,
        { currentTime: element?.currentTime ?? 0, duration: element?.duration ?? 0 },
      );
      if (!Number.isFinite(seekSnapshot.duration)) return;
      const nextTime = clamp((pendingSeekTimeRef.current ?? seekSnapshot.currentTime) + seconds, 0, seekSnapshot.duration);
      pendingSeekTimeRef.current = nextTime;
      if (seekTimerRef.current) {
        window.clearTimeout(seekTimerRef.current);
      }
      seekTimerRef.current = window.setTimeout(() => {
        seekTimerRef.current = null;
        const pendingTime = pendingSeekTimeRef.current;
        pendingSeekTimeRef.current = null;
        if (pendingTime !== null) seekTo(pendingTime);
      }, 200);
      showPlayerOverlayFeedback(`${seconds > 0 ? "+" : ""}${seconds}s`);
    },
    [castController.isActive, castController.session, seekTo, showPlayerOverlayFeedback],
  );

  const handlePlaybackRateChange = useCallback((rate: number) => {
    if (castController.isActive) {
      if (castController.session?.canSetPlaybackRate) void castController.setPlaybackRate(rate);
      return;
    }
    setPlaybackRate(rate);
    const displayRate = Number.isInteger(rate) ? String(rate) : rate.toFixed(2).replace(/0+$/, "");
    showPlayerOverlayFeedback(`倍速 ${displayRate}x`);
  }, [castController, setMessage, showPlayerOverlayFeedback]);

  const changePlaybackVolume = useCallback((nextVolume: number) => {
    if (castController.isActive) {
      if (castController.session?.canSetVolume) void castController.setVolume(nextVolume);
      return;
    }
    changeVolume(nextVolume);
  }, [castController, changeVolume]);

  const togglePlaybackMute = useCallback(() => {
    if (castController.isActive) {
      if (!castController.session?.canSetVolume) return;
      const remoteVolume = castController.session.volume ?? volume;
      void castController.setVolume(remoteVolume > 0 ? 0 : Math.max(volume, 0.2));
      return;
    }
    toggleMute();
  }, [castController, toggleMute, volume]);

  /** 界面（控制条）正在显示的音量：投屏时是远端音量，否则是本机音量。 */
  const displayedVolume = castController.isActive ? castController.session?.volume ?? volume : volume;
  /**
   * 键盘、滚轮调音量统一走这条路。之前它们直接调本机的 adjustVolume：
   * 投屏时电视音量不动、控制条滑块也不动，画面却弹出"音量 90%"，界面自相矛盾。
   */
  const adjustPlaybackVolume = useCallback((delta: number) => {
    changePlaybackVolume(clamp(displayedVolume + delta, 0, 1));
  }, [changePlaybackVolume, displayedVolume]);

  /**
   * 长按倍速进行中，上/下方向键改调加速倍率（不按住倍速时这两个键仍然是音量）。
   *
   * 档位与设置里的"按住倍速"是同一份预设，调完写回偏好：用户按住右键调出来的档位就是他想要的档位。
   * 反馈走画面中央 OSD，和音量/快进同一口径；到两端也回一句当前倍率，避免"按了没反应"。
   */
  const adjustHoldSpeedRate = useCallback((direction: number) => {
    const nextRate = stepHoldPlaybackRate(holdPlaybackRateRef.current, direction);
    // 系统重复的按键可能在同一次渲染前连续到达：ref 立刻跟上，下一次按键才不会拿旧档位重算。
    holdPlaybackRateRef.current = nextRate;
    if (nextRate !== playerPreferencesRef.current.holdPlaybackRate) {
      updateHoldPlaybackRate(nextRate);
    }
    const displayRate = Number.isInteger(nextRate) ? String(nextRate) : nextRate.toFixed(2).replace(/0+$/, "");
    showPlayerOverlayFeedback(`倍速 ${displayRate}x`);
  }, [showPlayerOverlayFeedback, updateHoldPlaybackRate]);

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) {
        window.clearTimeout(seekTimerRef.current);
        seekTimerRef.current = null;
      }
      pendingSeekTimeRef.current = null;
    };
  }, [currentVideo?.id]);

  const { chooseSubtitleFile } = useManualSubtitleController({
    currentVideo,
    setMessage,
    setSubtitles,
    subtitlesRef,
    updateSelectedSubtitleId,
  });

  const {
    loadEmbeddedSubtitleForVideo,
    probeEmbeddedSubtitleTracksForVideo,
  } = useEmbeddedSubtitleController({
    autoSubtitleSelectionVideoIdRef,
    cachedEmbeddedSubtitleLookupKeysRef,
    canUseEmbeddedSubtitles,
    currentMediaRootId,
    currentVideo,
    currentVideoSubtitles,
    saveCurrentPlayerDataStore,
    selectedSubtitleIdRef,
    setMessage,
    setSubtitles,
    subtitlesRef,
    updateSelectedSubtitleId,
  });

  const probeEmbeddedSubtitles = useCallback(async () => {
    if (!currentVideo || !currentMediaRootId) {
      setEmbeddedSubtitleMessage("当前视频没有匹配到 config/app.json 中的媒体根路径。");
      return;
    }
    if (!localConfig?.ffmpeg.ffmpeg || !localConfig.ffmpeg.ffprobe) {
      setEmbeddedSubtitleMessage("未检测到系统 ffmpeg/ffprobe，请安装后重启开发服务。");
      return;
    }
    setIsEmbeddedSubtitleLoading(true);
    setEmbeddedSubtitleMessage("正在检测内封字幕...");
    try {
      const tracks = await probeEmbeddedSubtitleTracksForVideo(currentVideo, currentMediaRootId);
      setEmbeddedSubtitleTracks(tracks);
      setIsEmbeddedSubtitleDialogOpen(true);
      setEmbeddedSubtitleMessage(tracks.length ? "" : "没有检测到内封字幕轨。");
    } catch (error) {
      setEmbeddedSubtitleMessage(error instanceof Error ? error.message : "检测内封字幕失败。");
    } finally {
      setIsEmbeddedSubtitleLoading(false);
    }
  }, [currentMediaRootId, currentVideo, localConfig, probeEmbeddedSubtitleTracksForVideo]);

  const openCompatibleMediaDeleteConfirm = useCallback(() => {
    if (!currentVideo || !currentMediaRootId || !currentVideo.playability?.compatibleUrl || isDeletingCompatibleMedia) return;
    setCompatibleMediaDeleteConfirm({
      rootId: currentMediaRootId,
      relativePath: currentVideo.relativePath,
      videoId: currentVideo.id,
      videoName: currentVideo.name,
    });
  }, [currentMediaRootId, currentVideo, isDeletingCompatibleMedia]);

  const openCompatibleMediaCreateConfirm = useCallback(() => {
    if (!currentVideo || !currentMediaRootId || !compatibleMediaAction.canCreate) return;
    // 已有生成任务在进行时不再叠一个确认弹窗（controller 同一时间只跑一个）。
    if (compatibleMediaVideoId) return;
    setCompatibleMediaConfirm({
      label: compatibleMediaAction.label || "生成兼容 MP4",
      mode: compatibleMediaAction.mode,
      rootId: currentMediaRootId,
      relativePath: currentVideo.relativePath,
      videoId: currentVideo.id,
      videoName: currentVideo.name,
    });
  }, [compatibleMediaAction.canCreate, compatibleMediaAction.label, compatibleMediaAction.mode, compatibleMediaVideoId, currentMediaRootId, currentVideo]);

  const openHighlightMontageConfirm = useCallback(() => {
    if (!currentVideo || !currentMediaRootId || !canGenerateHighlightMontage) return;
    const summary = summarizeVideoEditSegments(currentVideoEditSegments);
    setHighlightMontageConfirm({
      rootId: currentMediaRootId,
      relativePath: currentVideo.relativePath,
      sourceVideoId: currentVideo.id,
      relationGroupId: currentVideoVersionGroup?.id ?? createVideoVersionRelationGroupId(currentVideo),
      actorIds: currentVideoResolvedActors.actorIds,
      videoName: currentVideo.name,
      segments: currentVideoEditSegments,
      highlights: currentVideoHighlights,
      originalSegmentCount: currentVideoEditSegments.length,
      mergedSegmentCount: summary.mergedSegmentCount,
      durationSeconds: summary.durationSeconds,
    });
  }, [canGenerateHighlightMontage, currentMediaRootId, currentVideo, currentVideoEditSegments, currentVideoHighlights, currentVideoResolvedActors.actorIds, currentVideoVersionGroup]);

  const analyzeCurrentHighlights = useCallback(async () => {
    // 同一部影片连点两次没有意义（第二次只会拿到一条重复的排队任务）；别的任务在跑不影响发起。
    if (!currentVideo || !currentMediaRootId || isHighlightAnalysisLoading) return;
    setIsHighlightAnalysisLoading(true);
    setMessage("正在扫描当前影片的高能片段...", "progress");
    try {
      const result = await startHighlightAnalysis({
        videoId: currentVideo.id,
        videoName: currentVideo.name,
        mode: "balanced",
      });
      setMediaProcessingTasks((current) => mergeMediaProcessingTaskState(current, result.task));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "高能片段识别失败。", "error");
    } finally {
      setIsHighlightAnalysisLoading(false);
    }
  }, [currentMediaRootId, currentVideo, fetchJson, isHighlightAnalysisLoading, setMessage]);


  const openLadaRestorationConfirm = useCallback(async () => {
    if (!currentVideo || !currentMediaRootId || !canRestoreWithLada) return;
    const requestKey = `${currentMediaRootId}|${currentVideo.relativePath}`;
    setLadaRestorationResult(null);
    setLadaRestorationConfirm({
      rootId: currentMediaRootId,
      relativePath: currentVideo.relativePath,
      sourceVideoId: currentVideo.id,
      relationGroupId: currentVideoVersionGroup?.id ?? createVideoVersionRelationGroupId(currentVideo),
      videoName: currentVideo.name,
      highlights: currentVideoHighlights,
      highlightsOnly: false,
      highlightMontageMode: "lossless",
      canCreateHighlightsOnly: Boolean(localConfig?.ffmpeg.ffmpeg && localConfig.ffmpeg.ffprobe),
      capabilities: null,
      options: null,
      isLoading: true,
      error: "",
    });
    try {
      const capabilities = await loadLadaCapabilities();
      const options = resolveLadaOptions(readStoredLadaOptions(), capabilities);
      setLadaRestorationConfirm((current) => current && `${current.rootId}|${current.relativePath}` === requestKey
        ? { ...current, capabilities, options, isLoading: false }
        : current);
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取 LADA 设备和编码预设失败。";
      setLadaRestorationConfirm((current) => current && `${current.rootId}|${current.relativePath}` === requestKey
        ? { ...current, isLoading: false, error: message }
        : current);
    }
  }, [canRestoreWithLada, currentMediaRootId, currentVideo, currentVideoHighlights, currentVideoVersionGroup, localConfig?.ffmpeg.ffmpeg, localConfig?.ffmpeg.ffprobe]);

  const updateLadaRestorationOptions = useCallback((options: LadaRestoreOptions) => {
    setLadaRestorationConfirm((current) => current ? { ...current, options } : current);
  }, []);

  const updateLadaRestorationHighlightsOnly = useCallback((highlightsOnly: boolean) => {
    setLadaRestorationConfirm((current) => current ? { ...current, highlightsOnly } : current);
  }, []);

  const updateLadaHighlightMontageMode = useCallback((highlightMontageMode: LadaHighlightMontageMode) => {
    setLadaRestorationConfirm((current) => current ? { ...current, highlightMontageMode } : current);
  }, []);

  const prepareCompatibleMediaPlaybackSwitch = useCallback((videoId: string) => {
    if (currentVideoIdRef.current !== videoId) return;
    const element = activeVideoElement();
    if (!element || !Number.isFinite(element.currentTime)) return;
    const shouldResume = !element.paused && !element.ended;
    pendingRenamePlaybackRestoreRef.current = {
      videoId,
      currentTime: element.currentTime,
      shouldResume,
    };
    pendingAutoPlayVideoIdRef.current = shouldResume ? videoId : null;
  }, [activeVideoElement]);

  const {
    cancelCompatibleMediaGeneration,
    createCompatibleMedia,
    deleteCompatibleMedia,
    pauseCompatibleMediaGeneration,
    resumeCompatibleMediaGeneration,
  } = useCompatibleMediaController({
    compatibleMediaAbortControllerRef,
    compatibleMediaConfirm,
    compatibleMediaDeleteConfirm,
    compatibleMediaTask,
    compatibleMediaVideoId,
    isDeletingCompatibleMedia,
    prepareCompatibleMediaPlaybackSwitch,
    removeVideoCompatibleMediaUrl,
    setCompatibleMediaConfirm,
    setCompatibleMediaDeleteConfirm,
    setCompatibleMediaMessage,
    setCompatibleMediaTask,
    setCompatibleMediaVideoId,
    setIsDeletingCompatibleMedia,
    setMessage,
    setPlaybackSourceChoices,
    updateVideoPlayability,
  });

  const runCompatibleMediaInBackground = useCallback(() => {
    setCompatibleMediaTask((current) => current ? { ...current, isDialogOpen: false } : current);
  }, []);

  const reopenCompatibleMediaTask = useCallback(() => {
    setCompatibleMediaTask((current) => current?.state === "running" || current?.state === "pausing" || current?.state === "paused" || current?.state === "cancelling"
      ? { ...current, isDialogOpen: true }
      : current);
  }, []);

  const retryCompatibleMediaTask = useCallback(() => {
    if (!compatibleMediaTask || (compatibleMediaTask.state !== "failed" && compatibleMediaTask.state !== "cancelled")) return;
    setCompatibleMediaConfirm({
      label: compatibleMediaTask.label,
      mode: compatibleMediaTask.mode,
      rootId: compatibleMediaTask.rootId,
      relativePath: compatibleMediaTask.relativePath,
      videoId: compatibleMediaTask.videoId,
      videoName: compatibleMediaTask.videoName,
    });
    setCompatibleMediaTask(null);
  }, [compatibleMediaTask]);

  const { createMontage: createHighlightMontage } = useHighlightMontageController({
    confirm: highlightMontageConfirm,
    setConfirm: setHighlightMontageConfirm,
    setResult: setHighlightMontageResult,
    setTasks: setMediaProcessingTasks,
    setMessage,
    onRequest: (payload) => setLastMediaProcessingRequest({ kind: "montage", payload }),
  });

  const { createRestoration: createLadaRestoration } = useLadaRestorationController({
    confirm: ladaRestorationConfirm,
    setConfirm: setLadaRestorationConfirm,
    setResult: setLadaRestorationResult,
    setTasks: setMediaProcessingTasks,
    setMessage,
    onRequest: (payload) => setLastMediaProcessingRequest({ kind: "lada", payload }),
  });

  const {
    cancelTask: cancelMediaProcessingTask,
    dismissTask: dismissMediaProcessingTask,
    moveTaskToFront: moveMediaProcessingTaskToFront,
  } = useMediaProcessingTaskSync({
    tasks: mediaProcessingTasks,
    setTasks: setMediaProcessingTasks,
    setHighlightMontageResult,
    setLadaRestorationResult,
    setMessage,
    setVideoHighlights,
    videoHighlightsRef,
  });

  /**
   * 按上次的参数重试。
   * 参数只在本次会话里（发起时记下来），刷新后服务端没存过请求体，所以那时只给 disabledReason。
   */
  const retryMediaProcessingTask = useCallback(async () => {
    const request = lastMediaProcessingRequest;
    // 已经在跑不挡重试：重试同样是"排到队尾"，拦下来只会让用户守着队列不敢动。
    if (!request) return;
    try {
      const response = await startMediaProcessingTask(request);
      // 重试是"再排一条"，不是把用户正在看的弹窗换掉，所以新任务默认收在列表里。
      const { isDialogOpen: _isDialogOpen, isConnectionLost: _isConnectionLost, ...snapshot } = response.task;
      setMediaProcessingTasks((current) => mergeMediaProcessingTaskState(current, snapshot));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "重试影片处理任务失败。");
    }
  }, [lastMediaProcessingRequest, setMessage]);

  const canRetryMediaProcessingTask = Boolean(
    lastMediaProcessingRequest
    && mediaProcessingTask
    && isMediaProcessingTaskRowState(mediaProcessingTask.state),
  );

  /** 打开某一条任务的详情：按 id 定位，队列里同时有好几条时不能"打开最后一条"。 */
  const reopenMediaProcessingTask = useCallback((taskId?: string) => {
    setMediaProcessingTasks((current) => {
      const targetId = taskId ?? current.find((task) => isActiveMediaProcessingTask(task))?.id ?? current.at(-1)?.id;
      if (!targetId) return current;
      return current.map((task) => ({ ...task, isDialogOpen: task.id === targetId }));
    });
  }, []);

  /** 收起当前弹窗（"后台运行"）：只收起正在看的那条，队列本身不动。 */
  const runMediaProcessingInBackground = useCallback((taskId?: string) => {
    setMediaProcessingTasks((current) => {
      const targetId = taskId ?? current.find((task) => task.isDialogOpen)?.id;
      if (!targetId) return current;
      return current.map((task) => (task.id === targetId ? { ...task, isDialogOpen: false } : task));
    });
  }, []);

  /** 命令面板与弹窗默认操作的那条：在跑的优先，其次排队，最后是留痕记录。 */
  const primaryMediaProcessingTaskId = mediaProcessingTask?.id ?? "";
  const cancelPrimaryMediaProcessingTask = useCallback(() => {
    if (primaryMediaProcessingTaskId) void cancelMediaProcessingTask(primaryMediaProcessingTaskId);
  }, [cancelMediaProcessingTask, primaryMediaProcessingTaskId]);
  const moveQueuedMediaProcessingTaskToFront = useCallback(() => {
    const queued = mediaProcessingTasks.find((task) => isQueuedMediaProcessingTask(task));
    if (queued) void moveMediaProcessingTaskToFront(queued.id);
  }, [mediaProcessingTasks, moveMediaProcessingTaskToFront]);

  const extractEmbeddedSubtitle = useCallback(
    async (track: EmbeddedSubtitleTrack) => {
      if (!currentVideo || !currentMediaRootId || !track.extractable) return;
      setIsEmbeddedSubtitleLoading(true);
      setEmbeddedSubtitleMessage("正在提取内封字幕...");
      try {
        await loadEmbeddedSubtitleForVideo(currentVideo, currentMediaRootId, track, { select: true });
        setIsEmbeddedSubtitleDialogOpen(false);
        setEmbeddedSubtitleMessage("已加载内封字幕。");
      } catch (error) {
        setEmbeddedSubtitleMessage(error instanceof Error ? error.message : "提取内封字幕失败。");
      } finally {
        setIsEmbeddedSubtitleLoading(false);
      }
    },
    [currentMediaRootId, currentVideo, loadEmbeddedSubtitleForVideo],
  );

  const {
    askSubtitleQuestion,
    cancelAiGeneration,
    loadProgressRecap,
    loadSubtitleSummary,
  } = useAiSubtitleController({
    currentVideo,
    getCurrentTime: playbackRuntime.getCurrentTime,
    localConfig,
    selectedSubtitle,
    setAiMessage,
    setAiTab,
    setIsAiLoading,
    setIsAiPanelOpen,
    setSubtitleAnswer,
    setSubtitleRecap,
    setSubtitleSummary,
    subtitleQuestion,
  });

  const getPhotoRuntimeCacheItems = useCallback((): CacheStatusItem[] => {
    const objectUrlIds = Object.keys(photoObjectUrlsStore.read());
    const objectUrlBytes = objectUrlIds.reduce(
      (sum, id) => sum + (photoObjectUrlMetadataRef.current[id]?.bytes ?? 0),
      0,
    );
    const objectUrlUpdatedAt = objectUrlIds.reduce(
      (latest, id) => Math.max(latest, photoObjectUrlMetadataRef.current[id]?.lastAccessedAt ?? 0),
      0,
    ) || null;
    const previewStatus = getPhotoPreviewCacheStatus();
    const items: CacheStatusItem[] = [
      {
        id: "photo-runtime-object-urls",
        label: "看图原图内存",
        path: "浏览器内存 · 对象 URL",
        bytes: 0,
        files: 0,
        storage: "memory",
        countKind: "entries",
        note: "已解码的看图原图与对象 URL：切换视图或刷新页面后自动释放。",
        memoryBytes: objectUrlBytes,
        memoryEntries: objectUrlIds.length,
        updatedAt: objectUrlUpdatedAt,
      },
      {
        id: "photo-runtime-previews",
        label: "看图预览缓存",
        path: "浏览器内存 · 缩放预览图",
        bytes: 0,
        files: 0,
        storage: "memory",
        countKind: "entries",
        note: "看图缩略图与预览图的浏览器内存副本：清除后翻页时重新解码。",
        memoryBytes: previewStatus.bytes,
        memoryEntries: previewStatus.entries,
        updatedAt: previewStatus.updatedAt,
      },
    ];
    return items.filter((item) => (item.memoryBytes ?? 0) > 0 || (item.memoryEntries ?? 0) > 0);
  }, []);

  const clearPhotoRuntimeCache = useCallback((ids: string[]) => {
    if (ids.includes("photo-runtime-object-urls")) {
      revokeObjectUrls(Object.values(photoObjectUrlsStore.read()));
      photoObjectUrlAccessRef.current = {};
      photoObjectUrlMetadataRef.current = {};
      decodedPhotoImageIdsRef.current.clear();
      photoObjectUrlsStore.apply({});
    }
    if (ids.includes("photo-runtime-previews")) clearPhotoPreviewCache();
    // 解码失败标记也是缓存的一部分：清运行时缓存时一并清掉，否则"图片可能已损坏"会一直粘着。
    if (ids.includes("photo-runtime-object-urls") || ids.includes("photo-runtime-previews")) clearAllPhotoDecodeFailures();
    // 探索使用统计同样落在浏览器本地：清了之后"本周探索"必须归零，不能还显示旧数字。
    if (ids.includes("explore-usage")) clearExploreUsage();
  }, []);
  const getExploreUsageCacheItems = useCallback((): CacheStatusItem[] => {
    const info = getExploreUsageCacheInfo();
    return [{
      id: "explore-usage",
      label: "探索使用统计",
      path: "浏览器内存 · 本地事件计数",
      bytes: 0,
      files: 0,
      storage: "memory",
      countKind: "entries",
      note: "演员视图的本地使用计数（打开档案、从档案播放、随机探索、批量归位）：只存本机、不上传；清除后「本周探索」归零。",
      memoryBytes: 0,
      memoryEntries: info.entries,
      updatedAt: info.updatedAt,
    }];
  }, []);
  const getClientRuntimeCacheItems = useCallback(
    () => [...getPhotoRuntimeCacheItems(), ...getExploreUsageCacheItems()],
    [getExploreUsageCacheItems, getPhotoRuntimeCacheItems],
  );

  const {
    cacheStatus,
    cacheStatusItems,
    cacheStatusMessage,
    cacheStatusPageCount,
    cacheStatusPageEnd,
    cacheStatusPageStart,
    closeCacheStatusDialog,
    closeClearCacheConfirm,
    confirmClearSelectedCache,
    isAllCacheSelected,
    isCacheStatusDialogOpen,
    isCacheStatusLoading,
    isClearCacheConfirmOpen,
    isClearingCache,
    isThumbnailDiagnosticsLoading,
    loadCacheStatus,
    loadThumbnailDiagnostics,
    openCacheStatusDialog,
    pagedCacheStatusItems,
    requestClearSelectedCache,
    selectedCacheBytes,
    selectedCacheFiles,
    selectedCacheItemIds,
    selectedCacheItems,
    setCacheStatusPage,
    thumbnailDiagnostics,
    thumbnailDiagnosticsMessage,
    toggleAllCacheItems,
    toggleCacheItemSelection,
    visibleCacheStatusPage,
  } = useCacheStatusDialog({
    getClientCacheItems: getClientRuntimeCacheItems,
    isHomeViewVisible,
    onClearClientCache: clearPhotoRuntimeCache,
    onClearRuntimeCache: clearCurrentLibraryRuntimeData,
    onClearThumbnailCache: invalidateThumbnailUrls,
  });

  const enterPrivacyMode = useCallback(async () => {
    if (castController.isActive) await castController.stop();
    const element = activeVideoElement();
    privacyResumePlaybackRef.current = currentVideo
      ? {
          videoId: currentVideo.id,
          shouldResume: Boolean(element && !element.paused && !element.ended),
        }
      : null;
    // 先停画面再落库（进度写入自带播放心跳），否则隐私模式这一下会把"已经停了"续成"正在播放"。
    element?.pause();
    persistCurrentProgress();
    resetHoldSpeedState();
    closeShortcutDialog();
    setPhotoDeleteCandidate(null);
    setPhotoDeleteError("");
    setIsPhotoDeletePending(false);
    setIsFolderDialogOpen(false);
    resetTimelinePreview();
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    // 隐私模式的意义就是让画面消失：画中画小窗也得一起关掉，否则暂停帧还挂在桌面上。
    // 定制小窗不是 `document.pictureInPictureElement`，必须单独收；它被收掉时会把画面还给主窗口。
    closeDocumentPictureInPictureRef.current();
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => undefined);
    }
    setIsPrivacyMode(true);
    setMessage("隐私模式已开启");
  }, [castController, closeShortcutDialog, currentVideo, persistCurrentProgress, resetHoldSpeedState, resetTimelinePreview]);

  const exitPrivacyMode = useCallback(() => {
    const resumePlayback = privacyResumePlaybackRef.current;
    privacyResumePlaybackRef.current = null;
    setIsPrivacyMode(false);
    // 隐私模式的提示条会被下面的渲染条件挡掉（提示里可能带片名），退出这一下必须点名"已退出"，
    // 否则用户只看到画面变了、不知道刚才那条模式已经关掉。
    setMessage(currentVideo ? "已退出隐私模式，画面已恢复。" : "已退出隐私模式，选择一个本地文件夹开始播放。");
    focusPlayer();
    if (currentVideo && resumePlayback?.videoId === currentVideo.id && resumePlayback.shouldResume) {
      window.setTimeout(() => {
        videoRef.current?.play().catch(() => {
          setMessage("浏览器没有恢复播放，请再点一次播放按钮。");
        });
      }, 0);
    }
  }, [currentVideo, focusPlayer]);

  const togglePrivacyMode = useCallback(() => {
    if (isPrivacyMode) {
      exitPrivacyMode();
    } else {
      void enterPrivacyMode();
    }
  }, [enterPrivacyMode, exitPrivacyMode, isPrivacyMode]);

  const {
    rotateVideoClockwise,
    toggleFullscreen,
    // 原生画中画只作为定制小窗的回退，页面入口统一接下面包装过的 togglePictureInPicture。
    togglePictureInPicture: toggleNativePictureInPicture,
  } = usePlayerToolActions({
    currentVideo,
    fullscreenRef: appShellRef,
    setMessage,
    setVideoRotation,
    videoRotation,
    videoRef,
  });

  // 画面已经交给电视时再留一个画中画小窗是矛盾的：投屏开始就把两个小窗都收掉。
  useEffect(() => {
    if (!castController.isActive) return;
    closeDocumentPictureInPictureRef.current();
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => undefined);
    }
  }, [castController.isActive]);

  const handlePlayerDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!currentVideo || event.button !== 0 || event.target !== videoRef.current) return;
      event.preventDefault();
      event.stopPropagation();

      const frame = playerRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0.5;

      if (ratio < 0.35) {
        seekBy(-seekStep);
      } else if (ratio > 0.65) {
        seekBy(seekStep);
      } else {
        void toggleFullscreen();
        showDoubleClickFeedback("center", document.fullscreenElement ? "退出全屏" : "全屏");
      }
    },
    [currentVideo, seekBy, seekStep, showDoubleClickFeedback, toggleFullscreen],
  );

  const handlePlayerWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (!currentVideo || event.deltaY === 0 || event.target !== videoRef.current) return;
      event.preventDefault();
      revealControls();
      adjustPlaybackVolume(event.deltaY < 0 ? volumeStep : -volumeStep);
    },
    [adjustPlaybackVolume, currentVideo, revealControls],
  );

  const startHoldSpeed = useCallback(() => {
    const element = activeVideoElement();
    if (!element) return;

    didHoldSpeedStartPlaybackRef.current = false;
    wasHoldSpeedPlaybackPausedRef.current = element.paused;
    element.playbackRate = holdPlaybackRateRef.current;
    isHoldSpeedActiveRef.current = true;
    setIsHoldSpeedActive(true);
    const displayRate = Number.isInteger(holdPlaybackRateRef.current)
      ? String(holdPlaybackRateRef.current)
      : holdPlaybackRateRef.current.toFixed(2).replace(/0+$/, "");
    showPlayerOverlayFeedback(`倍速 ${displayRate}x`);

    if (element.paused) {
      didHoldSpeedStartPlaybackRef.current = true;
      element.play().catch(() => {
        didHoldSpeedStartPlaybackRef.current = false;
        wasHoldSpeedPlaybackPausedRef.current = false;
      });
    }
  }, [showPlayerOverlayFeedback]);

  const stopHoldSpeed = useCallback(() => {
    const element = activeVideoElement();
    const shouldRestorePaused = didHoldSpeedStartPlaybackRef.current && wasHoldSpeedPlaybackPausedRef.current;
    isHoldSpeedActiveRef.current = false;
    if (element) {
      element.playbackRate = playbackRateRef.current;
    }
    didHoldSpeedStartPlaybackRef.current = false;
    wasHoldSpeedPlaybackPausedRef.current = false;
    setIsHoldSpeedActive(false);
    if (shouldRestorePaused) {
      element?.pause();
    }
  }, []);

  const clearRightKeyHoldTimer = useCallback(() => {
    if (!rightKeyHoldTimerRef.current) return;
    window.clearTimeout(rightKeyHoldTimerRef.current);
    rightKeyHoldTimerRef.current = null;
  }, []);

  const clearRightMouseHoldTimer = useCallback(() => {
    if (!rightMouseHoldTimerRef.current) return;
    window.clearTimeout(rightMouseHoldTimerRef.current);
    rightMouseHoldTimerRef.current = null;
  }, []);

  const stopRightMouseHoldSpeed = useCallback(() => {
    clearRightMouseHoldTimer();
    if (!isRightMouseDownRef.current && !didRightMouseHoldRef.current) return;
    isRightMouseDownRef.current = false;
    didRightMouseHoldRef.current = false;
    rightMousePointerIdRef.current = null;
    stopHoldSpeed();
  }, [clearRightMouseHoldTimer, stopHoldSpeed]);

  const handlePlayerContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== videoRef.current) return;
    event.preventDefault();
  }, []);

  const handlePlayerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (currentVideo && event.pointerType !== "mouse" && event.target === videoRef.current) {
        revealControls();
        return;
      }
      if (!currentVideo || event.button !== 2 || event.target !== videoRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      revealControls();
      if (isRightMouseDownRef.current) return;

      isRightMouseDownRef.current = true;
      didRightMouseHoldRef.current = false;
      rightMousePointerIdRef.current = event.pointerId;
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      clearRightMouseHoldTimer();
      rightMouseHoldTimerRef.current = window.setTimeout(() => {
        const element = videoRef.current;
        if (!element || !isRightMouseDownRef.current) return;
        didRightMouseHoldRef.current = true;
        startHoldSpeed();
        rightMouseHoldTimerRef.current = null;
      }, rightKeyHoldDelay);
    },
    [clearRightMouseHoldTimer, currentVideo, revealControls, startHoldSpeed],
  );

  const handlePlayerPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 2 || !isRightMouseDownRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      clearRightMouseHoldTimer();
      if (rightMousePointerIdRef.current === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      stopRightMouseHoldSpeed();
    },
    [clearRightMouseHoldTimer, stopRightMouseHoldSpeed],
  );

  const handlePlayerPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (rightMousePointerIdRef.current === event.pointerId) {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        stopRightMouseHoldSpeed();
      }
    },
    [stopRightMouseHoldSpeed],
  );

  useEffect(() => {
    const handleWindowMouseUp = (event: MouseEvent) => {
      if (event.button === 2) {
        stopRightMouseHoldSpeed();
      }
    };

    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", handleWindowMouseUp);
    };
  }, [stopRightMouseHoldSpeed]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (activeView === "idle") return;
      const activeShortcuts = playerPreferencesRef.current.shortcuts;
      const eventCode = shortcutCodeFromEvent(event);
      if (event.key === "Escape" && autoNextPrompt) {
        event.preventDefault();
        cancelAutoNextPrompt();
        return;
      }

      if (event.key === "Escape" && isPrivacyMode) {
        event.preventDefault();
        exitPrivacyMode();
        return;
      }

      if (event.key === "Escape" && isCinemaMode) {
        event.preventDefault();
        toggleCinemaMode();
        return;
      }

      if (activeView === "photoViewer" && selectedPhotoAlbum && !isFormControl(event.target)) {
        if (event.key === "Escape") {
          event.preventDefault();
          if (isPhotoImmersive) {
            setIsPhotoImmersive(false);
            return;
          }
          showPhotoAlbumList();
          return;
        }
        if (!isPhotoContinuousReading && event.key === "ArrowLeft") {
          event.preventDefault();
          movePhoto(-1);
          return;
        }
        if (!isPhotoContinuousReading && event.key === "ArrowRight") {
          event.preventDefault();
          movePhoto(1);
          return;
        }
        if (event.key.toLowerCase() === "f") {
          event.preventDefault();
          if (!event.repeat) void togglePhotoFullscreen();
          return;
        }
        if (event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (!event.repeat) togglePhotoAlbumFavorite(selectedPhotoAlbum);
          return;
        }
      }

      if (!isFormControl(event.target)) {
        const globalShortcutAction = resolveShortcutAction(activeShortcuts, eventCode, "global");
        if (globalShortcutAction) {
          event.preventDefault();
          if (globalShortcutAction === "toggleShortcuts") {
            toggleShortcutDialog();
          } else if (shouldRunShortcutAction(globalShortcutAction, event)) {
            // 忽略按键重复与否由 shortcutActionPolicy 统一决定（这里只剩 privacy / cinema 两种）。
            if (globalShortcutAction === "togglePrivacy") togglePrivacyMode();
            else if (globalShortcutAction === "toggleCinema") toggleCinemaMode();
          }
          return;
        }
      }

      // 破坏性确认弹窗打开、焦点在输入框里、或没有当前影片时不处理：
      // 口径抽在 playerShortcutGuard（可断言行为，不靠源码文本）。
      if (resolvePlayerShortcutBlockReason({
        hasCurrentVideo: Boolean(currentVideo),
        isShortcutDialogOpen,
        hasPhotoDeleteCandidate: Boolean(photoDeleteCandidate),
        hasPhotoAlbumDeleteCandidate: Boolean(photoAlbumDeleteCandidate),
        hasVideoDeleteCandidate: Boolean(videoDeleteCandidate),
        isClearCacheConfirmOpen,
        hasCompatibleMediaConfirm: Boolean(compatibleMediaConfirm),
        isFormControl: isFormControl(event.target),
      })) return;

      if (isPrivacyMode) {
        const privacyShortcutAction = resolveShortcutAction(activeShortcuts, eventCode, "privacy");
        if (privacyShortcutAction === "seekBackward") {
          event.preventDefault();
          seekBy(-seekStep);
        } else if (privacyShortcutAction === "seekForward") {
          event.preventDefault();
          seekBy(seekStep);
        }
        return;
      }

      const playbackShortcutAction = resolveShortcutAction(activeShortcuts, eventCode, "playback");
      if (playbackShortcutAction === "togglePlay") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          togglePlay();
        }
        return;
      }

      if (playbackShortcutAction === "toggleMute") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          togglePlaybackMute();
        }
        return;
      }

      if (playbackShortcutAction === "toggleFullscreen") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          void toggleFullscreen();
        }
        return;
      }

      if (playbackShortcutAction === "toggleFavorite") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          toggleCurrentFavorite();
        }
        return;
      }

      if (playbackShortcutAction === "playNext") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          playNextInCurrentContext();
        }
        return;
      }

      if (playbackShortcutAction === "playPrevious") {
        event.preventDefault();
        // 是否忽略按键重复由 shortcutActionPolicy 统一决定。
        if (shouldRunShortcutAction(playbackShortcutAction, event)) {
          playPreviousInCurrentContext();
        }
        return;
      }

      if (playbackShortcutAction === "seekBackward") {
        event.preventDefault();
        seekBy(-seekStep);
      } else if (playbackShortcutAction === "holdSpeed") {
        event.preventDefault();
        if (event.repeat || isRightKeyDownRef.current) return;
        isRightKeyDownRef.current = true;
        didRightKeyHoldRef.current = false;
        clearRightKeyHoldTimer();
        rightKeyHoldTimerRef.current = window.setTimeout(() => {
          didRightKeyHoldRef.current = true;
          startHoldSpeed();
          rightKeyHoldTimerRef.current = null;
        }, rightKeyHoldDelay);
      } else if (playbackShortcutAction === "seekForward") {
        event.preventDefault();
        seekBy(seekStep);
      } else if (playbackShortcutAction === "volumeUp") {
        event.preventDefault();
        // 长按倍速进行中，上/下方向键是"调加速倍率"而不是音量（见 adjustHoldSpeedRate）。
        if (isHoldSpeedActiveRef.current) {
          adjustHoldSpeedRate(1);
        } else {
          adjustPlaybackVolume(volumeStep);
        }
      } else if (playbackShortcutAction === "volumeDown") {
        event.preventDefault();
        if (isHoldSpeedActiveRef.current) {
          adjustHoldSpeedRate(-1);
        } else {
          adjustPlaybackVolume(-volumeStep);
        }
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const activeShortcuts = playerPreferencesRef.current.shortcuts;
      if (shortcutCodeFromEvent(event) !== activeShortcuts.holdSpeed || !isRightKeyDownRef.current) return;
      event.preventDefault();
      clearRightKeyHoldTimer();
      isRightKeyDownRef.current = false;
      if (didRightKeyHoldRef.current) {
        didRightKeyHoldRef.current = false;
        stopHoldSpeed();
      } else if (
        currentVideo &&
        activeShortcuts.holdSpeed === activeShortcuts.seekForward &&
        !isFormControl(event.target)
      ) {
        seekBy(seekStep);
      }
    };

    const handleBlur = () => {
      clearRightKeyHoldTimer();
      isRightKeyDownRef.current = false;
      didRightKeyHoldRef.current = false;
      stopRightMouseHoldSpeed();
      stopHoldSpeed();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [
    adjustPlaybackVolume,
    adjustHoldSpeedRate,
    activeView,
    autoNextPrompt,
    cancelAutoNextPrompt,
    clearRightKeyHoldTimer,
    compatibleMediaConfirm,
    currentVideo,
    seekBy,
    seekStep,
    stopHoldSpeed,
    startHoldSpeed,
    toggleFullscreen,
    togglePlaybackMute,
    togglePlay,
    toggleCurrentFavorite,
    toggleShortcutDialog,
    stopRightMouseHoldSpeed,
    exitPrivacyMode,
    compatibleMediaConfirm,
    photoAlbumDeleteCandidate,
    photoDeleteCandidate,
    videoDeleteCandidate,
    isClearCacheConfirmOpen,
    isCinemaMode,
    isClearCacheConfirmOpen,
    isPrivacyMode,
    isPhotoContinuousReading,
    isPhotoImmersive,
    isShortcutDialogOpen,
    movePhoto,
    playNextInCurrentContext,
    playPreviousInCurrentContext,
    selectedPhotoAlbum,
    showPhotoAlbumList,
    toggleCinemaMode,
    togglePhotoAlbumFavorite,
    togglePhotoFullscreen,
    togglePrivacyMode,
    videoDeleteCandidate,
  ]);

  useEffect(() => {
    if (!isHoldSpeedActive) return;
    window.addEventListener("blur", stopHoldSpeed);
    return () => {
      window.removeEventListener("blur", stopHoldSpeed);
    };
  }, [isHoldSpeedActive, stopHoldSpeed]);

  useEffect(() => {
    return () => {
      if (rightMouseHoldTimerRef.current) {
        window.clearTimeout(rightMouseHoldTimerRef.current);
      }
    };
  }, []);

  const handleDurationChange = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const nextDuration = selectTrustedDuration([currentVideo?.duration, event.currentTarget.duration]) || 0;
    setDuration(nextDuration);
    if (!currentVideo || !Number.isFinite(nextDuration) || nextDuration <= 0) return;
    updateSpecialVideoStats(currentVideo, (stats) => ({
      ...stats,
      durationSeconds: nextDuration,
      updatedAt: Date.now(),
    }));
  };

  /**
   * 时间推进的统一处理。
   *
   * React 的 `onTimeUpdate` 在画面被搬进定制画中画小窗后就不再触发（元素不在主 document 的树里），
   * 所以小窗打开期间由下面那个 effect 直接把元素事件转到这里——两条入口必须共用同一段逻辑，
   * 否则会出现"小窗在播，主窗口的进度条和断点记录都停住"。
   */
  const handleMediaTimeUpdate = (element: HTMLVideoElement | null) => {
    if (!element || !currentVideo) return;
    const nextDuration = selectTrustedDuration([currentVideo.duration, element.duration]) || 0;
    segmentPlayback.handleTimeUpdate(element.currentTime, currentVideo.id);
    setCurrentTime(element.currentTime);
    setDuration(nextDuration);

    if (saveTimerRef.current && saveTimerVideoIdRef.current !== currentVideo.id) {
      clearPendingProgressSave();
    }
    if (saveTimerRef.current) return;
    const scheduledVideo = currentVideo;
    const scheduledElement = element;
    saveTimerVideoIdRef.current = scheduledVideo.id;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveTimerVideoIdRef.current = null;
      if (activeVideoElement() !== scheduledElement || currentVideoIdRef.current !== scheduledVideo.id) return;
      const scheduledDuration = selectTrustedDuration([scheduledVideo.duration, scheduledElement.duration, nextDuration]) || 0;
      updateProgress(scheduledVideo, scheduledElement.currentTime, scheduledDuration, {
        playing: isVideoElementPlaying(scheduledElement),
      });
      recordPlaybackProgressForActivity(scheduledVideo, scheduledElement.currentTime);
      recordPlaybackProgressForStats(scheduledVideo, scheduledElement.currentTime, scheduledDuration);
    }, 5000);
  };

  const handleTimeUpdate = () => {
    handleMediaTimeUpdate(activeVideoElement());
  };

  const handleEnded = () => {
    if (currentVideo && segmentPlayback.handleMediaEnded(currentVideo.id)) {
      persistCurrentProgress(false);
      setIsPlaying(false);
      return;
    }
    persistCurrentProgress(true);
    recordPlaybackEndedForActivity();
    recordPlaybackEndedForStats();
    setIsPlaying(false);

    if (playbackMode === "single-loop") {
      const element = activeVideoElement();
      if (!element) return;
      element.currentTime = 0;
      setCurrentTime(0);
      element.play().catch(() => undefined);
      return;
    }

    const nextVideoId = getNextVideoId(playbackMode);
    if (!nextVideoId) {
      if ((playbackMode === "favorites-only" || playlistFilter === "favorites") && !playbackQueueVideos.length) {
        setMessage("还没有收藏的视频，无法只播放收藏。");
      }
      return;
    }
    startAutoNextPrompt(nextVideoId);
  };

  /**
   * 画面元素自己报错。以前这里完全没有监听：容器认不出来时用户只看到黑屏，
   * 既不知道原因也没有补救入口。错误只对"当前这一部"记账，换片后自动失效。
   */
  const handleVideoElementError = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!currentVideo) return;
    const code = event.currentTarget.error?.code ?? 0;
    setVideoElementError({ videoId: currentVideo.id, code });
  };

  /**
   * 播放/暂停的落库与状态口径。
   * 抽成具名函数是因为定制小窗里的播放也要走同一段逻辑（画面元素在 React 树之外，
   * 拿不到 React 的 `onPlay`/`onPause`），不能在小窗里再写一份走样的副本。
   */
  const handlePlay = () => {
    if (castController.isActive) {
      activeVideoElement()?.pause();
      return;
    }
    segmentPlayback.handleMediaPlay();
    setIsPlaying(true);
    // 真的放起来了就把上一次的报错撤掉（换片源、生成兼容 MP4 之后重试成功都属于这种）。
    setVideoElementError(null);
    if (currentVideo) {
      recordPlaybackStartForActivity(currentVideo);
      recordPlaybackStartForStats(currentVideo);
    }
  };

  const handlePause = () => {
    if (castController.isActive) return;
    setIsPlaying(false);
    persistCurrentProgress();
    resetPlaybackProgressClock();
  };

  /**
   * 定制画中画小窗。
   *
   * 入口统一走定制小窗，装不下才退回浏览器原生小窗：原生画中画只能把 `<video>` 丢给系统窗口，
   * 样式与小窗内的控件都不由页面决定，定制小窗（Document PiP）才能放进进度条、倍速和上/下一集。
   * 注意 `requestWindow()` 必须吃用户手势，`toggle` 内部因此不包多余的 await。
   */
  const documentPictureInPicture = useDocumentPictureInPicture({
    // 非播放视图也带着 id：画中画要跨首页 / 片库 / 探索继续演，用户才能边看边找下一部。
    activeVideoId: pictureInPictureVideoId,
    getVideo: () => {
      // 控制器每次要画面时顺手把"当前元素"记下来：小窗打开后它就不在主窗口的 document 里了，
      // 主窗口这侧的播放动作统一走 `activeVideoElement()`，不依赖画面此刻挂在哪个文档上。
      const element = videoRef.current ?? detachedPipVideoRef.current;
      setDetachedPipVideo(element);
      return element;
    },
    getTitle: () => currentVideo?.name.replace(/\.[^.]+$/, "") ?? "当前影片",
    getIsPlaying: () => playbackRuntime.getIsPlaying(),
    getIsMuted: () => isMuted,
    getVolume: () => volume,
    getPlaybackRate: () => playbackRate,
    getHoldPlaybackRate: () => holdPlaybackRate,
    /** 切集键读的是用户在快捷键设置里的那一份，不在小窗里写死 B / N。 */
    getShortcuts: () => playerPreferencesRef.current.shortcuts,
    // 能否换集沿用主控制条同一口径（片段连播走片段队列，否则走播放队列），
    // 不用"播放列表条数大于 1"：队伍末尾、单集循环的边界各不相同。
    getHasPrevious: () => (segmentPlayback.isActive ? segmentPlayback.canPlayPrevious : canPlayPrevious),
    getHasNext: () => (segmentPlayback.isActive ? segmentPlayback.canPlayNext : canPlayNext),
    onTogglePlay: () => { void togglePlay(); },
    onSeek: (seconds) => seekTo(seconds),
    onVolumeChange: (nextVolume) => changePlaybackVolume(clamp(nextVolume, 0, 1)),
    onToggleMute: () => togglePlaybackMute(),
    onCyclePlaybackRate: () => handlePlaybackRateChange(getNextPlaybackRate(playbackRate)),
    onPlaybackRateChange: handlePlaybackRateChange,
    /**
     * 小窗里长按倍速期间用上/下方向键调出来的新档位（松手时回报一次）。
     * 走 `updateHoldPlaybackRate` 写回偏好，和主窗口、设置里的"按住倍速"同一份档位。
     */
    onHoldPlaybackRateChange: updateHoldPlaybackRate,
    onPrevious: () => playPreviousInCurrentContext(),
    onNext: () => playNextInCurrentContext(),
    // 只负责切路由；收窗与"不暂停"由 hook 的 returnToPlayer / 控制器自己保证。
    onReturnToPlayer: () => {
      if (currentVideo?.id) navigateToPlayerRoute(currentVideo.id);
    },
    /**
     * 明确暂停播放。小窗被关掉时用来兑现"小窗一关就不再出声"：画面搬回主窗口的还是同一块
     * `<video>`，中途没有真正离开过 document，"离开文档自动暂停"这条浏览器行为指望不上，
     * 所以先把元素停掉再同步应用状态（进度落库、播放状态、提示文案）。
     */
    onPause: () => {
      activeVideoElement()?.pause();
      handlePause();
    },
    getIsNativePictureInPicture: () => isVideoInPictureInPicture(document, videoRef.current),
    requestNativePictureInPicture: () => { void toggleNativePictureInPicture(); },
    onNotice: (notice) => setMessage(notice),
  });

  /**
   * 系统级媒体控制（耳机线控 / 锁屏 / 系统媒体面板）。
   * `enterpictureinpicture` 是唯一能知道"浏览器自己把画面收进小窗"的钩子，必须挂上。
   */
  useMediaSession({
    title: currentVideo?.name.replace(/\.[^.]+$/, "") ?? "",
    subtitle: "",
    isPlaying: playbackRuntime.getIsPlaying(),
    onPlay: () => {
      const element = activeVideoElement();
      element?.play().catch(() => undefined);
    },
    onPause: () => {
      activeVideoElement()?.pause();
    },
    onPrevious: () => playPreviousInCurrentContext(),
    onNext: () => playNextInCurrentContext(),
    onSeekBackward: () => seekBy(-seekStep),
    onSeekForward: () => seekBy(seekStep),
    /**
     * 浏览器自己把画面收进小窗时（右键菜单 / 浏览器控件）的同步点。
     * 这里不额外存状态：`usePictureInPictureState` 已经在听 `<video>` 的
     * `enterpictureinpicture`，给它一个处理器只是让这条系统动作可用，
     * 状态仍以元素事件为准（避免出现第二份会过期的真相）。
     */
    onEnterPictureInPicture: () => undefined,
  });

  // 渲染期写 ref 是副作用（审计文档 E-2）：这里只被事件回调读（键盘/命令/退出入口），
  // 放进 effect 不影响任何渲染期读者。
  useLayoutEffect(() => {
    closeDocumentPictureInPictureRef.current = documentPictureInPicture.close;
  }, [documentPictureInPicture.close]);

  /**
   * 画中画的唯一页面入口。
   *
   * 以前这里是 `usePlayerToolActions` 的 `togglePictureInPicture`，也就是直接调浏览器原生画中画；
   * 定制小窗只是多了一个 hook 却没人调用，界面表现和改造前完全一样（小窗里还是没有进度条与换集）。
   * 所以这里必须包一层：能开定制小窗就走定制，只有环境不支持或浏览器拒绝时才回退原生。
   */
  const togglePictureInPicture = useCallback(() => {
    documentPictureInPicture.toggle();
  }, [documentPictureInPicture]);

  // 小窗开着时把"当前画面"固定到专用引用上：画面已经搬进小窗的 document，主窗口这边
  // 既读不到它的媒体事件，也拿不到 `videoRef` 之外的第二条线索。小窗关了立刻清掉，
  // 回到"画面就在主窗口"的正常口径。
  const setDetachedPipVideo = useCallback((element: HTMLVideoElement | null) => {
    detachedPipVideoRef.current = element;
  }, []);

  /**
   * 小窗打开后立刻把音量与静音同步到搬过去的那块画面上。
   *
   * 不能只靠音量 hook 的 effect：它的依赖（音量、静音）在开小窗时没有变化，不会重跑，
   * 而 `videoRef` 已经变空——不同步就会出现"小窗在播、主窗口调音量它不动"。
   */
  useEffect(() => {
    if (!documentPictureInPicture.isWindowOpen) {
      setDetachedPipVideo(null);
      return;
    }
    const element = detachedPipVideoRef.current;
    if (!element) return;
    setNormalizedMediaVolume(element, volume, isMuted);
  }, [documentPictureInPicture.isWindowOpen, isMuted, setDetachedPipVideo, volume]);

  // 定制小窗打开期间画面元素在小窗自己的 document 里，媒体事件不会冒泡到主窗口的 React
  // 根容器：把它的原生媒体事件接回统一处理，让小窗里的播放照样推进进度、记录断点、触发自动下一集。
  useEffect(() => {
    if (!documentPictureInPicture.isWindowOpen) return;
    const element = detachedPipVideoRef.current;
    if (!element) return;
    const forwardTimeUpdate = () => handleMediaTimeUpdate(element);
    element.addEventListener("play", handlePlay);
    element.addEventListener("pause", handlePause);
    element.addEventListener("timeupdate", forwardTimeUpdate);
    element.addEventListener("ended", handleEnded);
    return () => {
      element.removeEventListener("play", handlePlay);
      element.removeEventListener("pause", handlePause);
      element.removeEventListener("timeupdate", forwardTimeUpdate);
      element.removeEventListener("ended", handleEnded);
    };
  }, [documentPictureInPicture.isWindowOpen]);

  // 小窗里的标题与状态字跟着主窗口走：换集后不能还挂着上一部的名字。
  // 两条状态字都交给控制器，播放/暂停由它按元素真实状态切换，不必让 React 跟着心跳重渲染。
  useEffect(() => {
    if (!documentPictureInPicture.isWindowOpen) return;
    documentPictureInPicture.render({
      title: currentVideo?.name.replace(/\.[^.]+$/, "") ?? "当前影片",
      playingMessage: "画中画播放中 · 空格暂停 · Esc 退出",
      pausedMessage: "画中画已暂停 · 空格继续播放 · Esc 退出",
    });
  }, [currentVideo?.id, currentVideo?.name, documentPictureInPicture]);

  // 小窗的深/浅色跟随主窗口主题；小窗不在时这次调用是空操作。
  useEffect(() => {
    documentPictureInPicture.syncTheme(theme);
  }, [documentPictureInPicture, theme]);

  const primaryHomeLabels = createPrimaryHomeLabels({
    primaryResumeCard,
    playlistVideoCount: libraryVideos.length,
  });
  const primaryHomeTitle = primaryHomeLabels.title;
  const primaryHomeAction = primaryHomeLabels.action;
  // `<img>` 加载失败不再直接记终态：交给调度器先自动修复一次（缓存被清/URL 过期），
  // 仍失败才落到"缩略图文件无法读取"并出现在后台任务行里。
  const markVideoThumbnailFailed = useCallback((videoId: string) => reportThumbnailImageError(videoId), []);

  const navigateExploreSection = useCallback((section: ExploreSection) => {
    navigateAppRoute({ kind: "explore", section });
  }, [navigateAppRoute]);

  const selectActorRoute = useCallback((actorId: string | null, fromVideoId?: string) => {
    navigateAppRoute({
      kind: "explore",
      section: "actors",
      ...(actorId ? { actorId } : {}),
      ...(fromVideoId ? { fromVideoId } : {}),
    });
  }, [navigateAppRoute]);

  const openActorFromLibrary = useCallback((actorId: string) => {
    libraryBrowse.closeDetail();
    selectActorRoute(actorId);
  }, [libraryBrowse.closeDetail, selectActorRoute]);

  // 从播放器点演员名进来时记住来源影片：详情页给「返回播放」，从详情退回列表也不丢这个出口。
  const exploreOriginVideoId = appRoute.kind === "explore" && appRoute.section === "actors"
    ? appRoute.fromVideoId ?? null
    : null;
  const returnToPlayerFromActorView = useCallback(() => {
    if (!exploreOriginVideoId) return;
    navigateAppRoute({ kind: "player", videoId: exploreOriginVideoId });
  }, [exploreOriginVideoId, navigateAppRoute]);
  const selectActorFromActorView = useCallback((actorId: string | null) => {
    selectActorRoute(actorId, exploreOriginVideoId ?? undefined);
  }, [exploreOriginVideoId, selectActorRoute]);

  /**
   * 搜索框命中演员时给一条直达档案的捷径：播放器侧栏搜索时带上当前影片，
   * 档案页因此可以"返回播放"；首页搜索不带，避免出现莫名的返回入口。
   */
  const openActorArchiveFromSearch = useCallback((actorId: string) => {
    selectActorRoute(actorId, activeView === "player" ? currentVideo?.id : undefined);
    clearVideoSearch();
  }, [activeView, clearVideoSearch, currentVideo?.id, selectActorRoute]);

  const specialInsightRankingVideos = specialModeInsights
    ? {
        played: specialModeInsights.videosByPlayedDuration,
        count: specialModeInsights.videosByPlayCount,
        emission: specialModeInsights.videosByEmissionCount,
        active: specialModeInsights.videosByRecentActivity,
      }[specialInsightTab]
    : [];
  const formatSpecialInsightMetric = useCallback(
    (insight: SpecialModeVideoInsight) => formatSpecialInsightVideoMetric(insight, specialInsightTab),
    [specialInsightTab],
  );
  const renderHomeListCard = useCallback((card: HomeVideoCard, index: number, variant: "favorite" | "recent" = "favorite") => (
    <HomeListCard
      card={card}
      index={index}
      key={card.video.id}
      title={createVideoMetadataTitle(card.video)}
      variant={variant}
      onOpen={openVideoFromHome}
      onThumbnailError={markVideoThumbnailFailed}
    />
  ), [markVideoThumbnailFailed, openVideoFromHome]);
  const getPhotoImageUrl = useCallback(
    (image?: PhotoAlbumImage | null) => (image ? image.url || photoObjectUrlsStore.urls[image.id] || "" : ""),
    [photoObjectUrlsStore],
  );
  const renderPhotoAlbumCard = useCallback((album: PhotoAlbum) => {
    const progress = photoAlbumProgress[album.id];
    const progressPercent = progress ? Math.min(100, ((progress.imageIndex + 1) / Math.max(album.imageCount, 1)) * 100) : 0;
    const isFavorite = favoritePhotoAlbumIds.has(album.id);
    const tags = photoAlbumTags[album.id] ?? [];
    const preferredCover = album.images.find((image) => image.id === photoAlbumCoverPreferences[album.id]) ?? null;
    const coverImageUrl = getPhotoImageUrl(preferredCover) || album.coverImageUrl || getPhotoImageUrl(album.images[0]);
    const progressLabel = formatPhotoAlbumProgress(album, photoAlbumProgress);
    return (
      <PhotoAlbumCard
        album={album}
        coverImageUrl={coverImageUrl}
        hasProgress={Boolean(progress)}
        isFavorite={isFavorite}
        key={album.id}
        sizeLabel={formatFileSize(album.totalSize)}
        updatedLabel={formatRelativeTime(album.updatedAt)}
        onDelete={requestDeletePhotoAlbum}
        onEditTags={openPhotoAlbumTagEditor}
        onOpen={openPhotoAlbum}
        onToggleFavorite={togglePhotoAlbumFavorite}
        progressLabel={progressLabel}
        progressPercent={progressPercent}
        tags={tags}
      />
    );
  }, [
    favoritePhotoAlbumIds,
    getPhotoImageUrl,
    openPhotoAlbum,
    openPhotoAlbumTagEditor,
    photoAlbumCoverPreferences,
    photoAlbumProgress,
    photoAlbumTags,
    requestDeletePhotoAlbum,
    togglePhotoAlbumFavorite,
  ]);
  const duplicateDetectionPercent = duplicateDetectionProgress?.percent ?? 0;
  const duplicateDetectionCoverageNote = duplicateDetectionProgress?.coverage
    ? formatDuplicateDetectionCoverageNote(duplicateDetectionProgress.coverage)
    : "";
  const duplicateDetectionDisplayMessage =
    duplicateVideoGroups.length && !isDuplicateDetectionResultCurrent && !isDuplicateDetectionRunning
      ? "媒体库已变化，请重新检测重复视频。"
      : duplicateDetectionMessage;
  const currentPhoto = selectedPhotoAlbum?.images[currentPhotoIndex] ?? null;
  const currentPhotoUrl = getPhotoImageUrl(currentPhoto);
  const isCurrentPhotoUnavailable = Boolean(currentPhoto && !currentPhotoUrl && photoImageLoadFailures.has(currentPhoto.id));
  const retryCurrentPhotoLoad = useCallback(() => {
    // 顺带清掉解码失败标记：重试时它不该继续把这张图钉成"已损坏"。
    if (currentPhoto) clearPhotoDecodeFailure(currentPhoto);
    setPhotoUrlRetryToken((token) => token + 1);
  }, [currentPhoto]);
  const currentVideoMetadataRows = currentVideo ? createVideoMetadataRows(currentVideo) : [];
  // 演员表入口：单演员保留原来的"点一下直接复制"，多演员改为打开弹窗。
  // 名单可能接近解析上限 100 位，App 只保存解析结果，展示收窄交给顶栏模型与弹窗。
  const [isActorCopyDialogOpen, setIsActorCopyDialogOpen] = useState(false);
  const currentVideoActorNames = useMemo(() => {
    if (!currentVideo) return [];
    return normalizeActorCopyNames(resolveVideoActorMetadata(currentVideo).names);
  }, [currentVideo, resolveVideoActorMetadata]);
  // 顶栏中间的文案口径集中在 src/topBarFallbackText.ts：整页视图（清理、挂机…）必须留空，
  // 否则会把上一个播放影片的片名一直留在顶栏上。
  const currentVideoSummaryFallbackText = resolveTopBarFallbackText({
    isPrivacyMode,
    isExploreViewVisible,
    exploreSection: specialHomeSection,
    isPhotoAlbumViewVisible,
    photoAlbumTitle: activeView === "photoViewer" && selectedPhotoAlbum ? selectedPhotoAlbum.title : "",
    isNonPlayerViewVisible,
    currentVideoPath: currentVideo?.relativePath ?? "",
    message,
  });
  const currentVideoPlayabilityMessage = currentVideo?.playability?.performanceWarning ?? "";
  // 复制类动作是"点完就该有结果"的离散反馈，走全局提示条（播放器视图里贴画面左下角）：
  // 以前吐在画面正中的 900ms OSD 会正好挡住刚复制的那块画面，且和"未识别到番号"这类
  // 需要读一句的失败原因共用同一种一闪而过的样式。
  const copyCurrentVideoAvid = async () => {
    if (!currentVideo) return;
    const avid = extractFilenameAvid(currentVideo.name);
    if (!avid) {
      setMessage("这段文件名里没有可识别的番号。", "warning");
      return;
    }
    try {
      await navigator.clipboard.writeText(avid);
      setMessage(`已复制番号：${avid}`);
    } catch {
      setMessage("复制番号失败，请检查剪贴板权限。", "warning");
    }
  };
  const copyActorNamesToClipboard = async (names: readonly string[], mode: ActorCopyMode = "lines") => {
    const list = normalizeActorCopyNames(names);
    if (!list.length) {
      setMessage("当前影片没有可复制的演员数据。", "warning");
      return false;
    }
    try {
      await navigator.clipboard.writeText(joinActorNamesForCopy(list, mode));
      if (list.length === 1) {
        setMessage(`已复制演员名：${list[0]}`);
      } else if (mode === "inline") {
        setMessage(`已复制 ${list.length} 位演员名（顿号分隔）。`);
      } else {
        setMessage(`已复制 ${list.length} 位演员名（每行一位）。`);
      }
      return true;
    } catch {
      setMessage("复制演员名失败，请检查剪贴板权限。", "warning");
      return false;
    }
  };
  const copyCurrentVideoActorNames = () => { void copyActorNamesToClipboard(currentVideoActorNames, "lines"); };
  const openCurrentVideoActorList = () => {
    if (!currentVideoActorNames.length) {
      setMessage("当前影片没有可查看的演员数据。", "warning");
      return;
    }
    setIsActorCopyDialogOpen(true);
  };
  /**
   * 单演员时顶栏的姓名直接进档案（这是"看片时想看 TA 还有什么"最短的路径）；
   * 多演员时保底打开演员表弹窗，弹窗里每一行都有进各自档案的按钮。
   *
   * 只有 names 与 actorIds 都刚好一条时才认：同名不同 id、或 profile 缺失时宁可不猜，
   * 也不要把用户带到另一个人的档案里。
   */
  const currentVideoSingleActorId = currentVideoActorNames.length === 1 && currentVideoResolvedActors.actorIds.length === 1
    ? currentVideoResolvedActors.actorIds[0]
    : null;
  /**
   * 多演员时弹窗里每一位演员都要能进自己的档案：把解析出的 actorId 按名单顺序
   * 折成 {id, name}，由弹窗按归一化名字对上行尾的"查看档案"按钮。
   * 只给第一位留出口会让名单里其他演员在弹窗里完全没有可达路径。
   */
  const currentVideoActorArchiveTargets = useMemo(() => {
    const seenActorIds = new Set<string>();
    return currentVideoResolvedActors.actorIds.flatMap((actorId) => {
      const profile = actorProfiles[actorId];
      if (!profile || seenActorIds.has(profile.id)) return [];
      seenActorIds.add(profile.id);
      return [{ id: profile.id, name: profile.name }];
    });
  }, [actorProfiles, currentVideoResolvedActors.actorIds]);
  const openCurrentVideoActorArchive = useCallback((actorId?: string) => {
    const targetActorId = actorId ?? currentVideoSingleActorId;
    if (targetActorId) {
      selectActorRoute(targetActorId, currentVideo?.id);
      return;
    }
    if (currentVideoActorNames.length) {
      setIsActorCopyDialogOpen(true);
      return;
    }
    setMessage("当前影片没有可查看的演员档案。", "warning");
  }, [currentVideo?.id, currentVideoActorNames.length, currentVideoSingleActorId, selectActorRoute, setMessage]);
  useEffect(() => {
    setIsActorCopyDialogOpen(false);
  }, [currentVideo?.id, isPrivacyMode]);
  const isCurrentHighEnergyMarkPending = pendingHighEnergyStart?.videoId === currentVideo?.id;
  const isCurrentEditSegmentMarkPending = pendingEditSegmentStart?.videoId === currentVideo?.id;
  const defaultPlaylistPanelLabels = createPlaylistPanelLabels({ isDuplicatePlaylistActive, isVersionPlaylistActive, isRatingPlaylistActive, playlistVisibleCountLabel, duplicateGroupCount: activeDuplicateVideoGroups.length, versionGroupCount: videoVersionGroups.length, activeRatingPlaylistLabel, playlistVideoCount: libraryVideos.length, playlistFilter, totalVideoCount: videos.length });
  const playlistPanelAriaLabel = isTagPlaylistActive ? "标签组合播放列表" : defaultPlaylistPanelLabels.ariaLabel;

  useEffect(() => {
    setIsFullscreenPlaylistOpen(false);
  }, [isFullscreen]);

  useEffect(() => {
    // 磁力/番号/路径不是“搜索会话”：不要为它们建播放列表搜索标签，清空后也不该留下空标签。
    const trimmedSearchQuery = isVideoSearchActive ? videoSearchQuery.trim() : "";
    const tabIdentity = trimmedSearchQuery
      ? { id: "search", kind: "search" as const, label: `搜索 · ${trimmedSearchQuery}`, marker: "搜" }
      : isDuplicatePlaylistActive
      ? { id: "duplicate", kind: "duplicate" as const, label: "重复影片", marker: "重" }
      : isVersionPlaylistActive
        ? { id: "version", kind: "version" as const, label: "影片版本", marker: "版" }
        : isRatingPlaylistActive
          ? { id: "rating", kind: "rating" as const, label: activeRatingPlaylistLabel || "评分列表", marker: "评" }
          : isTagPlaylistActive
            ? { id: "tag", kind: "tag" as const, label: `标签 · ${formatTagExplorerSearchQuery(tagPlaylistSelection!)}`, marker: "签" }
            : playlistFilter === "favorites"
            ? { id: "favorites", kind: "favorites" as const, label: "收藏影片", marker: "藏" }
              : { id: "library", kind: "library" as const, label: "全部片库", marker: "库" };
    const nextTab: PlaylistArchiveTabState = {
      ...tabIdentity,
      closable: tabIdentity.id !== "library",
      filter: playlistFilter,
      page: trimmedSearchQuery ? videoSearchPage : visiblePlaylistPage,
      searchPage: videoSearchPage,
      ...(trimmedSearchQuery && searchReturnSnapshotRef.current ? {
        searchReturnPage: searchReturnSnapshotRef.current.page,
        searchReturnScrollTop: searchReturnSnapshotRef.current.scrollTop,
      } : {}),
      query: trimmedSearchQuery ? videoSearchQuery : "",
      ratingMode: ratingPlaylistMode,
      reversed: isPlaylistSortReversed,
      scrollTop: playlistViewport.scrollTop,
      sortMode: playlistSortMode,
      tagSelection: tagPlaylistSelection,
    };

    setActivePlaylistArchiveTabId(tabIdentity.id);
    setPlaylistArchiveTabs((previous) => {
      const availableTabs = !trimmedSearchQuery && activePlaylistArchiveTabId === "search"
        ? previous.filter((tab) => tab.id !== "search")
        : previous;
      const existingIndex = availableTabs.findIndex((tab) => tab.id === tabIdentity.id);
      if (existingIndex < 0) return [...availableTabs, nextTab];
      return availableTabs.map((tab, index) => index === existingIndex ? nextTab : tab);
    });
  }, [
    activeRatingPlaylistLabel,
    activePlaylistArchiveTabId,
    isDuplicatePlaylistActive,
    isPlaylistSortReversed,
    isRatingPlaylistActive,
    isTagPlaylistActive,
    isVersionPlaylistActive,
    isVideoSearchActive,
    playlistFilter,
    videoSearchPage,
    videoSearchQuery,
    playlistSortMode,
    playlistViewport.scrollTop,
    ratingPlaylistMode,
    tagPlaylistSelection,
    visiblePlaylistPage,
  ]);

  const activatePlaylistArchiveTab = (tabId: string) => {
    const tab = playlistArchiveTabs.find((candidate) => candidate.id === tabId);
    if (!tab || tab.id === activePlaylistArchiveTabId) return;

    searchReturnSnapshotRef.current = tab.kind === "search"
      ? { page: tab.searchReturnPage ?? 1, scrollTop: tab.searchReturnScrollTop ?? 0 }
      : null;
    setActivePlaylistArchiveTabId(tab.id);
    setPlaylistPage(tab.page);
    setPlaylistPageInput(String(tab.page));
    setClipboardIntentText("");
    setClipboardIntentKeywordMode(tab.kind === "search");
    setVideoSearchQuery(tab.kind === "search" ? tab.query : "");
    setVideoSearchPage(tab.kind === "search" ? tab.searchPage ?? 1 : 1);
    setPlaylistFilter(tab.filter);
    setPlaylistSortMode(tab.sortMode);
    setIsPlaylistSortReversed(tab.reversed);
    setIsDuplicatePlaylistActive(tab.kind === "duplicate");
    setIsVersionPlaylistActive(tab.kind === "version");
    setRatingPlaylistMode(tab.kind === "rating" ? tab.ratingMode : null);
    setTagPlaylistSelection(tab.kind === "tag" ? tab.tagSelection : null);

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (playlistRef.current) playlistRef.current.scrollTop = tab.scrollTop;
      });
    });
  };

  const closePlaylistArchiveTab = (tabId: string) => {
    if (tabId === "library") return;
    if (tabId === activePlaylistArchiveTabId && tabId === "search") {
      clearVideoSearch();
      setActivePlaylistArchiveTabId("library");
    } else if (tabId === activePlaylistArchiveTabId) {
      activatePlaylistArchiveTab("library");
    }
    setPlaylistArchiveTabs((previous) => previous.filter((tab) => tab.id !== tabId));
  };

  // ——— 时间轴工作台：AI 摘要锚点 ———
  // AI 摘要是自由文本，没有可靠时间戳：这里用字幕文本反推时间点，落成带 inferred 标记的锚点。
  const [timelineSubtitleCues, setTimelineSubtitleCues] = useState<SubtitleCue[]>([]);
  const hasSubtitleSummary = Boolean(subtitleSummary.trim());
  useEffect(() => {
    if (!selectedSubtitle || !hasSubtitleSummary) {
      setTimelineSubtitleCues([]);
      return undefined;
    }
    let isCancelled = false;
    readSubtitleText(selectedSubtitle)
      .then((text) => {
        if (isCancelled) return;
        setTimelineSubtitleCues(parseSubtitleCues(text));
      })
      .catch(() => {
        if (!isCancelled) setTimelineSubtitleCues([]);
      });
    return () => {
      isCancelled = true;
    };
    // 只在字幕本体变化时重新读取；摘要流式追加不会重复解析字幕
  }, [hasSubtitleSummary, selectedSubtitle?.id]);

  const timelineSubtitleCueIndex = useMemo(
    () => createSubtitleTokenIndex(timelineSubtitleCues),
    [timelineSubtitleCues],
  );
  const timelineAiAnchorMarkers = useMemo(() => {
    if (!hasSubtitleSummary || !timelineSubtitleCues.length) return [];
    return createAiAnchorMarkers(createAiSummaryAnchors({
      summaryText: subtitleSummary,
      cues: timelineSubtitleCues,
      tokenIndex: timelineSubtitleCueIndex,
    }));
  }, [hasSubtitleSummary, subtitleSummary, timelineSubtitleCues, timelineSubtitleCueIndex]);

  const adjustCurrentVideoHighlightRange = useCallback(async (highlightId: string, range: { start: number; end: number }) => {
    const video = currentVideo;
    if (!video) return;
    const existing = videoHighlightsRef.current[video.id] ?? [];
    if (!existing.some((highlight) => highlight.id === highlightId)) return;
    const now = Date.now();
    const nextHighlights = existing.map((highlight) => (
      highlight.id === highlightId
        ? { ...highlight, startTime: range.start, endTime: range.end, adjustedAt: now, updatedAt: now }
        : highlight
    ));
    const nextStore = { ...videoHighlightsRef.current, [video.id]: nextHighlights };
    videoHighlightsRef.current = nextStore;
    setVideoHighlights(nextStore);
    try {
      await savePlayerVideoHighlights(video.id, nextHighlights);
      // 成功与失败走同一条通道：以前成功只在画面正中闪 900ms、失败才进提示条，口径不一致。
      setMessage(`已调整高能片段边界：${formatTime(range.start)} - ${formatTime(range.end)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "调整高能片段边界失败。", "error");
    }
  }, [currentVideo, formatTime, setMessage]);

  const adjustCurrentVideoEditSegmentRange = useCallback(async (segmentId: string, range: { start: number; end: number }) => {
    const video = currentVideo;
    if (!video) return;
    const existing = videoEditSegmentsRef.current[video.id] ?? [];
    if (!existing.some((segment) => segment.id === segmentId)) return;
    const now = Date.now();
    const nextSegments = existing.map((segment) => (
      segment.id === segmentId
        ? { ...segment, startTime: range.start, endTime: range.end, updatedAt: now }
        : segment
    ));
    const nextStore = { ...videoEditSegmentsRef.current, [video.id]: nextSegments };
    videoEditSegmentsRef.current = nextStore;
    setVideoEditSegments(nextStore);
    try {
      await savePlayerVideoEditSegments(video.id, nextSegments);
      setMessage(`已调整剪辑片段边界：${formatTime(range.start)} - ${formatTime(range.end)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "调整剪辑片段边界失败。", "error");
    }
  }, [currentVideo, formatTime, setMessage]);

  // 挂机不渲染常驻音量滑块，靠画面滚轮与音量快捷键（跟随用户配置，默认 ↑/↓）调节。
  const idleController = useIdleChannelController(isIdleVisible && !castController.isActive, showHomeView, shortcuts, hiddenVideoTagKeys);
  // 服务端仍在进行的投屏会话清单：挂机投屏由服务端推进，网页异常中断后电视还在播，
  // 只有这份清单能让首页后台任务把它显示出来并手动断开（否则同一台电视永远卡在 deviceBusy）。
  const castSessionsMonitor = useCastSessionsMonitor({
    enabled: Boolean(localConfig),
    onStopped: (sessionId) => {
      // 从后台任务里断开的正好是当前挂机投屏：立刻让挂机界面回到本机挂机，不要等下一次轮询报"会话不存在"。
      if (idleController.session?.id === sessionId) void idleController.stopCast();
    },
  });
  const detachedCastSessions = useMemo(
    () => castSessionsMonitor.sessions.filter((session) => session.id !== backgroundCastSession?.id),
    [castSessionsMonitor.sessions, backgroundCastSession?.id],
  );
  const detachedCastCommands = useMemo(
    () => detachedCastSessions.map((session) => ({ id: session.id, label: detachedCastCommandLabel(session) })),
    [detachedCastSessions],
  );
  // 演员索引只为"标签里哪些其实是演员"服务：与演员视图 commonTags 同口径，避免同一个名字既算演员又算标签。
  const actorAliasIndex = useMemo(() => createActorAliasIndex(actorProfiles), [actorProfiles]);
  // 挂机当前片段的影片元信息：评分/标签直接来自推荐流条目，演员用与播放器、搜索同一份解析。
  const idleFilmMeta = useMemo(() => {
    const item = idleController.current;
    if (!item) return null;
    const video = videos.find((entry) => entry.id === item.videoId) ?? null;
    const actorMetadata = video ? resolveVideoActorMetadata(video) : { names: [], aliases: [] };
    return buildIdleFilmMeta({
      rating: item.rating,
      tags: item.tags,
      actorNames: actorMetadata.names,
      actorAliasIndex,
      actorTagDefinitions,
    });
  }, [actorAliasIndex, actorTagDefinitions, idleController.current, resolveVideoActorMetadata, videos]);
  // 挂机里"回到影片"：退出频道（含停止投屏）后在播放器打开当前片段所属影片，
  // 定位口径复用刷片"看原片"的 originalEntryTime——片段前 10 秒进，已经在片段里看了一会儿就往前 3 秒续上。
  const openIdleCurrentVideo = () => {
    const item = idleController.current;
    if (!item || idleController.castBusy) return;
    const startTime = originalEntryTime(item, true, idleController.currentTime);
    void idleController.leave(() => openVideoFromRecommendation({
      videoId: item.videoId,
      title: item.title,
      relativePath: item.relativePath,
      mediaRootId: item.mediaRootId,
      playbackUrl: item.playbackUrl,
      thumbnailUrl: item.thumbnailUrl,
      duration: item.duration,
    }, startTime));
  };
  const showIdle = () => {
    if (castController.isActive) { setMessage("请先停止当前影片投屏，再打开挂机频道。"); return; }
    videoRef.current?.pause();
    setIsCinemaMode(false);
    navigateAppRoute({ kind: "idle" });
  };
  useEffect(() => {
    if (!isIdleVisible) return;
    pendingAutoPlayVideoIdRef.current = null;
    if (videoRef.current) return lockLocalPlayback(videoRef.current);
  }, [isIdleVisible]);

  // 非播放视图也带着 id：原生画中画与定制小窗一样，回首页后要继续播、后台任务行也要继续显示。
  const isNativePictureInPicture = usePictureInPictureState(videoRef, pictureInPictureVideoId);

  // 定制小窗不是 `document.pictureInPictureElement`，只认后者会把"正在定制小窗里播"显示成没进画中画。
  const isPictureInPicture = isNativePictureInPicture || documentPictureInPicture.isWindowOpen;
  const isDocumentPictureInPictureOpen = documentPictureInPicture.isWindowOpen;
  const isDocumentPictureInPictureMinimized = isDocumentPictureInPictureOpen && documentPictureInPicture.isMinimized;

  /**
   * 路由切换的播放收尾。
   *
   * 离开播放器时：画中画还在演就不暂停（用户要回首页粘磁力 / 找下一部），否则维持"离开即暂停"。
   * 回到播放器时：画面还在小窗里就先静默搬回主窗口，不能留下一个空的主播放器和盖在桌面上的小窗。
   */
  const previousNavigationRouteRef = useRef<AppRoute>(appRoute);
  useEffect(() => {
    const previousRoute = previousNavigationRouteRef.current;
    previousNavigationRouteRef.current = appRoute;
    if (previousRoute.kind === "player" && appRoute.kind !== "player") {
      // 先停画面再落库：进度写入自带播放心跳，顺序反了会把"已经离开播放器"又续成"正在播放"，
      // 刷片全库升级就会一直让路。画中画还在播是例外——那本来就是在播。
      if (shouldPauseWhenLeavingPlayer({ isPictureInPictureActive: isPictureInPicture })) {
        activeVideoElement()?.pause();
      }
      persistCurrentProgress();
      cancelAutoNextPrompt();
      resetHoldSpeedState();
      showControls();
      return;
    }
    if (previousRoute.kind !== "player" && appRoute.kind === "player") {
      // 静默收窗：这是"画面换地方"，不是用户退出画中画，不能暂停、也不用提示。
      if (documentPictureInPicture.isWindowOpen) {
        documentPictureInPicture.close({ pause: false, notice: "" });
      }
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => undefined);
      }
    }
  }, [
    appRoute,
    cancelAutoNextPrompt,
    documentPictureInPicture.close,
    documentPictureInPicture.isWindowOpen,
    isPictureInPicture,
    persistCurrentProgress,
    resetHoldSpeedState,
    showControls,
  ]);

  const wasNativePictureInPictureRef = useRef(false);
  useEffect(() => {
    const wasNativePictureInPicture = wasNativePictureInPictureRef.current;
    wasNativePictureInPictureRef.current = isNativePictureInPicture;
    if (!wasNativePictureInPicture || isNativePictureInPicture) return;
    // 原生小窗被浏览器关掉时只发 leave 事件，不会暂停元素。人不在播放器视图时画面本来就被
    // CSS 藏起来了，若不补这一下，首页会留下一段看不见也停不掉的音频。
    // 回到播放器时不算：那一路由路由 effect 先切视图，画面正在被看到。
    if (isNonPlayerViewVisible) activeVideoElement()?.pause();
  }, [isNativePictureInPicture, isNonPlayerViewVisible]);

  /**
   * 回到播放器视图：画中画行、投屏行和命令面板的"返回播放器"共用这一条出口。
   * 画面还在小窗里时先把它搬回主窗口（不暂停），再切路由；否则主播放器会是一块空画面，
   * 小窗还继续盖在桌面上。
   */
  const openPlayerView = useCallback(() => {
    if (documentPictureInPicture.isWindowOpen) {
      documentPictureInPicture.returnToPlayer();
      return;
    }
    // 先切到播放器，再退原生小窗：路由 effect 会以"进入播放器"这一侧收尾，
    // 避免 leave 事件先到、被当成在首页关掉小窗而补一次暂停。
    if (currentVideo?.id) navigateToPlayerRoute(currentVideo.id);
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => undefined);
    }
  }, [
    currentVideo?.id,
    documentPictureInPicture.isWindowOpen,
    documentPictureInPicture.returnToPlayer,
    navigateToPlayerRoute,
  ]);

  // ——— 命令面板：把 80+ 个入口收敛成一份可检索的动作总线 ———
  // 清理任务的状态源不在页面组件里：离开 #/cleanup 后命令面板与后台任务卡片仍要能操作它。
  const cleanupTaskSnapshot = useSyncExternalStore(subscribeCleanupTask, getCleanupTaskSnapshot, getCleanupTaskSnapshot);
  const cleanupConsoleState = useSyncExternalStore(subscribeCleanupConsole, getCleanupConsoleState, getCleanupConsoleState);
  const showCleanupView = useCallback(() => {
    navigateAppRoute({ kind: "cleanup" });
  }, [navigateAppRoute]);
  const cleanupTaskRow = useMemo(
    () => describeCleanupTaskRow(cleanupTaskSnapshot),
    [cleanupTaskSnapshot],
  );
  const commandContext: CommandRegistryContext = {
    activeView,
    hasCurrentVideo: Boolean(currentVideo),
    currentVideoLabel: currentVideo?.name ?? "",
    currentVideoActorNames,
    isCurrentVideoFavorite: Boolean(currentVideo && favoriteVideoIds.has(currentVideo.id)),
    isCurrentVideoCompleted: Boolean(currentVideo && progressStore[currentVideo.id]?.completed),
    markCurrentVideoWatched: () => markCurrentVideoCompleted(true),
    markCurrentVideoUnwatched: () => markCurrentVideoCompleted(false),
    isAiConfigured: Boolean(localConfig?.ai.configured),
    isAiLoading,
    cancelAiGeneration,
    isPrivacyMode,
    isPictureInPicture,
    isDocumentPictureInPicture: isDocumentPictureInPictureOpen,
    isDocumentPictureInPictureMinimized,
    togglePictureInPictureMinimize: documentPictureInPicture.toggleMinimize,
    isPictureInPictureSupported: resolvePictureInPictureWindowMode(window) !== null,
    isCinemaMode,
    theme,
    playbackMode,
    playbackRate,
    seekStep,
    holdPlaybackRate,
    playlistSortMode,
    isPlaylistSortReversed,
    playlistPageSize,
    isStartFromHighEnergy: startFromHighEnergy,
    hasSelectedSubtitle: Boolean(selectedSubtitle),
    canGenerateHighlightMontage,
    canRestoreWithLada,
    canDeleteCompatibleMedia: Boolean(currentVideo?.playability?.compatibleUrl) && !isDeletingCompatibleMedia,
    canCreateCompatibleMedia: compatibleMediaAction.canCreate && !compatibleMediaVideoId,
    compatibleMediaDisabledReason,
    hasActiveCompatibleMediaTask: compatibleMediaTask?.state === "running" || compatibleMediaTask?.state === "pausing" || compatibleMediaTask?.state === "cancelling",
    hasPausedCompatibleMediaTask: compatibleMediaTask?.state === "paused",
    hasMediaProcessingTask: mediaProcessingTasks.length > 0,
    hasActiveMediaProcessingTask,
    hasQueuedMediaProcessingTask,
    canRetryMediaProcessingTask,
    thumbnailQueueFailedCount: thumbnailQueueProgress?.failed.length ?? 0,
    retryFailedThumbnails: () => retryFailedThumbnails(),
    isMediaScanRunning: mediaScanStatus?.status === "running",
    cancelMediaScan: () => { void cancelRunningMediaScan(); },
    managedVideoTagCount: tagManager.entries.length,
    openTagManager: tagManager.open,
    openTagSearch: () => setIsTagExplorerOpen(true),
    videoSearchHistoryCount: videoSearchHistoryEntries.length,
    clearVideoSearchHistory,
    startVideoSearch,
    detachedCastSessions: detachedCastCommands,
    stopDetachedCast: (sessionId: string) => { void castSessionsMonitor.stopSession(sessionId); },
    castEnhancementMode: castController.enhancementPreference.mode,
    castEnhancementDisabledReason: castEnhancementCommandDisabledReason,
    castEnhancementProfiles: {
      anime: Boolean(castController.enhancementCapabilities?.profiles.anime.available),
      general: Boolean(castController.enhancementCapabilities?.profiles.general.available),
    },
    setCastEnhancementMode: (mode) => { void castController.setEnhancementMode(mode); },
    hasRatingEntry: true,
    hasSelectedPhotoAlbum: Boolean(selectedPhotoAlbum),
    hasAvailablePhotoAlbums: visiblePhotoAlbums.length > 0 && !isPhotoAlbumsLoading,
    duplicateVideoCandidateCount: libraryVideos.length,
    isDuplicateVideoDetectionRunning: isDuplicateDetectionRunning,
    isPhotoImmersive,
    canDeleteCurrentPhoto: Boolean(currentPhoto),
    goHome: showHomeView,
    goLibrary: showLibraryView,
    goRecommendationFeed: showRecommendationFeed,
    goIdle: showIdle,
    idle: idleController,
    idleEntryDisabledReason: castController.isActive ? "请先停止当前影片投屏" : undefined,
    openIdleCurrentVideo,
    removableMediaRoots: configuredMediaRoots,
    isLibraryScanning: isScanning,
    requestRemoveMediaRoot,
    retryRecommendationAnalysis,
    failedRecommendationAnalysisCount: recommendationAnalysis?.failed ?? 0,
    startRecommendationUpgrade,
    recommendationUpgradeCount: recommendationAnalysis?.outdated ?? 0,
    toggleRecommendationAnalysisPause,
    isRecommendationAnalysisPaused: Boolean(recommendationAnalysis?.paused),
    hasRecommendationAnalysisWork: Boolean(recommendationAnalysis?.analyzing || recommendationAnalysis?.queued || recommendationAnalysis?.paused),
    goExplore: showExploreView,
    goExploreSection: navigateExploreSection,
    goPhotos: showPhotoAlbumsView,
    goPhotoAlbumList: showPhotoAlbumList,
    updatePlaylistSortMode,
    togglePlaylistSortDirection,
    updatePlaylistPageSize,
    updatePlaybackMode,
    updateSeekStep,
    updateHoldPlaybackRate,
    toggleStartFromHighEnergy,
    setPlaybackRate: handlePlaybackRateChange,
    toggleTheme,
    toggleCinemaMode,
    togglePrivacyMode,
    togglePlay: () => { void togglePlay(); },
    seekBy,
    seekTo,
    playNextInContext: playNextInCurrentContext,
    playPreviousInContext: playPreviousInCurrentContext,
    toggleCurrentFavorite,
    toggleMute: togglePlaybackMute,
    toggleFullscreen: () => { void toggleFullscreen(); },
    togglePictureInPicture: () => { void togglePictureInPicture(); },
    openPlayerView: openPlayerView,
    rotateVideoClockwise,
    openCurrentVideoTags: () => { if (currentVideo) openTagEditorFor(currentVideo); },
    openCurrentVideoRating: () => { if (currentVideo) openVideoRatingDialog(currentVideo); },
    revealCurrentVideoInFolder: () => { if (currentVideo) void revealVideoInFolder(currentVideo); },
    currentVideoHasLocalPath: Boolean(currentVideo?.mediaRootId && mediaRootLocalPathByRootId.has(currentVideo.mediaRootId)),
    copyCurrentVideoActorNames,
    openCurrentVideoActorList,
    openCurrentVideoActorArchive,
    refreshActorProfiles: () => { void refreshActorProfiles({ force: true }); },
    isActorProfileSyncConfigured: actorProfileSync.state.status !== "disabled",
    requestRenameCurrentVideo: () => { if (currentVideo) requestRenameVideo(currentVideo); },
    requestScrapeCurrentVideo: () => { if (currentVideo) openMetadataScrapeDialog(currentVideo); },
    isMetadataScrapeConfigured: metadataScrape.providerStatus.configured,
    requestDeleteCurrentVideo: () => { if (currentVideo) requestDeleteVideo(currentVideo); },
    chooseSubtitleFile,
    probeEmbeddedSubtitles: () => { void probeEmbeddedSubtitles(); },
    openAiSubtitlePanel: () => setIsAiPanelOpen(true),
    loadSubtitleSummary: () => { void loadSubtitleSummary(); },
    askSubtitleQuestion: () => { void askSubtitleQuestion(); },
    loadProgressRecap: () => { void loadProgressRecap(); },
    markHighEnergySegment: () => { void markCurrentHighEnergySegment(); },
    openHighlightMontage: openHighlightMontageConfirm,
    openLadaRestoration: () => { void openLadaRestorationConfirm(); },
    openCompatibleMediaDelete: openCompatibleMediaDeleteConfirm,
    openCompatibleMediaCreate: openCompatibleMediaCreateConfirm,
    pauseCompatibleMediaTask: pauseCompatibleMediaGeneration,
    resumeCompatibleMediaTask: resumeCompatibleMediaGeneration,
    cancelCompatibleMediaTask: cancelCompatibleMediaGeneration,
    reopenMediaProcessingTask: () => reopenMediaProcessingTask(),
    cancelMediaProcessingTask: cancelPrimaryMediaProcessingTask,
    moveQueuedMediaProcessingTaskToFront,
    retryMediaProcessingTask,
    openShortcutDialog: toggleShortcutDialog,
    openCacheStatusDialog,
    requestAddMediaLibrary: () => { void requestAddMediaLibrary(); },
    openClipboardIntent,
    isClipboardIntentBusy: clipboardIntent.isBusy,
    runDuplicateVideoDetection: () => { void runDuplicateVideoDetection(); },
    openRandomPhotoAlbum: () => { void openRandomPhotoAlbum(); },
    movePhoto,
    togglePhotoAlbumFavorite: () => { if (selectedPhotoAlbum) togglePhotoAlbumFavorite(selectedPhotoAlbum); },
    setPhotoImmersive: setIsPhotoImmersive,
    markPhotoAlbumCompleted: markSelectedPhotoAlbumCompleted,
    resetPhotoAlbumProgress: resetSelectedPhotoAlbumProgress,
    requestDeleteCurrentPhoto,
    hasMediaRoots: (localConfig?.mediaRoots.length ?? 0) > 0,
    goCleanup: showCleanupView,
    rescanCleanupMediaRoots: () => {
      const actions = getCleanupConsoleActions();
      if (actions) actions.rescan();
      else void loadGlobalMediaLibrary();
    },
    cleanupState: cleanupConsoleState,
    pauseCleanup: () => getCleanupConsoleActions()?.pause(),
    resumeCleanup: () => getCleanupConsoleActions()?.resume(),
    cancelCleanup: () => getCleanupConsoleActions()?.cancel(),
    retryCleanupFailed: () => getCleanupConsoleActions()?.retryFailed(),
    selectCleanupSuggested: () => {
      // 命令面板里"选择低风险项"要先把用户带到清单页，否则没有任何可见反馈。
      showCleanupView();
      window.setTimeout(() => getCleanupConsoleActions()?.selectSuggested(), 0);
    },
    selectCleanupPage: () => {
      // 同一口径：先到清单页，再让页面把当前这一页**追加**进已选（不替换已有选择）。
      showCleanupView();
      window.setTimeout(() => getCleanupConsoleActions()?.selectPage(), 0);
    },
    cleanupBack: () => getCleanupConsoleActions()?.back(),
    cleanupForward: () => getCleanupConsoleActions()?.forward(),
    cleanupUp: () => getCleanupConsoleActions()?.up(),
    showCleanupFolders: () => getCleanupConsoleActions()?.showFolders(),
    showCleanupList: () => getCleanupConsoleActions()?.showList(),
    selectCleanupCurrentDirectory: () => getCleanupConsoleActions()?.selectCurrentDirectory(),
    openCleanupCurrentDirectory: () => getCleanupConsoleActions()?.openCurrentDirectory(),
  };
  const appCommands = createAppCommands(commandContext);

  const getCommandIntentContext = useCallback((): CommandIntentContext => ({
    view: activeView,
    ...(currentVideo
      ? {
          videoTitle: currentVideo.name,
          isFavorite: favoriteVideoIds.has(currentVideo.id),
          tags: videoTags[currentVideo.id] ?? [],
        }
      : {}),
  }), [activeView, currentVideo, favoriteVideoIds, videoTags]);

  const commandPalette = useCommandPaletteController({
    commands: appCommands,
    isAiConfigured: Boolean(localConfig?.ai.configured),
    getIntentContext: getCommandIntentContext,
  });
  const toggleCommandPalette = commandPalette.toggle;

  // Ctrl/Cmd+K：独立挂在 window 上，因此面板自身输入框内也能再次切换；
  // 且早于播放器快捷键的 defaultPrevented 判定，首页/看图/feed 都能唤起。
  useEffect(() => {
    const handleCommandPaletteShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.code !== "KeyK") return;
      event.preventDefault();
      toggleCommandPalette();
    };
    window.addEventListener("keydown", handleCommandPaletteShortcut);
    return () => window.removeEventListener("keydown", handleCommandPaletteShortcut);
  }, [toggleCommandPalette]);

  // 顶栏浮层与首页侧栏共用同一份后台任务 props：两边各写一份容易出现"一边能看到投屏会话、一边看不到"。
  const backgroundTasksProps: BackgroundTasksCardProps = {
    castSession: backgroundCastSession,
    castTitle: backgroundCastTitle,
    detachedCastSessions,
    stoppingCastIds: castSessionsMonitor.stoppingIds,
    castSessionsNotice: castSessionsMonitor.notice,
    onRetryCastSessions: () => { void castSessionsMonitor.refreshNow(); },
    tasks: mediaProcessingTasks,
    // 队列摘要（几个在跑、几个在等）跟着 props 一起走，卡片只在"真有队列"时显示它。
    queueHint: mediaProcessingQueueHint,
    compatibleMediaTask,
    mediaScan: describeMediaScanProgress(mediaScanStatus),
    onCancelMediaScan: () => { void cancelRunningMediaScan(); },
    duplicateDetection: isDuplicateDetectionRunning ? {
      progress: duplicateDetectionPercent,
      status: duplicateDetectionDisplayMessage,
    } : null,
    recommendationAnalysis: showRecommendationAnalysis ? recommendationAnalysis : null,
    // 画中画与投屏是同一类"画面已经搬走"：小窗在别的视图里也活着，后台任务卡片是唯一的常驻清单。
    pictureInPicture: isPictureInPicture && currentVideo
      ? {
          videoName: currentVideo.name.replace(/\.[^.]+$/, ""),
          isPlayerViewVisible: !isNonPlayerViewVisible,
          // 定制小窗和原生小窗的能力不同，任务行要说清是哪一个。
          mode: isDocumentPictureInPictureOpen ? "document" as const : "native" as const,
          isMinimized: isDocumentPictureInPictureMinimized,
        }
      : null,
    // 清理任务由服务端 taskId 持有，状态来自 App 级状态源：离开清理页这一行还在。
    libraryCleanup: cleanupTaskRow
      ? {
          phase: cleanupTaskSnapshot.phase as "preparing" | "running" | "paused" | "completed" | "failed",
          statusText: cleanupTaskRow.statusText,
          meta: cleanupTaskRow.meta,
          percent: cleanupTaskRow.percent,
        }
      : null,
    onOpenCleanup: showCleanupView,
    onPauseCleanup: () => getCleanupConsoleActions()?.pause(),
    onResumeCleanup: () => getCleanupConsoleActions()?.resume(),
    onCancelCleanup: () => getCleanupConsoleActions()?.cancel(),
    thumbnailQueue: thumbnailQueueProgress,
    onRetryThumbnails: () => retryFailedThumbnails(),
    playbackRuntime,
    onOpenCast: openBackgroundCast,
    onToggleCast: toggleBackgroundCast,
    onStopCast: stopBackgroundCast,
    onStopDetachedCast: (sessionId) => { void castSessionsMonitor.stopSession(sessionId); },
    onOpenPictureInPicturePlayer: openPlayerView,
    onTogglePictureInPicturePlayback: () => { void togglePlay(); },
    onExitPictureInPicture: () => { void togglePictureInPicture(); },
    onOpenTask: (taskId: string) => reopenMediaProcessingTask(taskId),
    onCancelTask: (taskId: string) => { void cancelMediaProcessingTask(taskId); },
    onDismissTask: dismissMediaProcessingTask,
    onMoveTaskToFront: (taskId: string) => { void moveMediaProcessingTaskToFront(taskId); },
    // 只有"本次会话发起过、而且已经被判定为失败/取消/中断"的任务才给得出重试参数。
    onRetryTask: canRetryMediaProcessingTask ? () => { void retryMediaProcessingTask(); } : undefined,
    onOpenCompatibleMediaTask: reopenCompatibleMediaTask,
    onPauseCompatibleMediaTask: pauseCompatibleMediaGeneration,
    onResumeCompatibleMediaTask: resumeCompatibleMediaGeneration,
    onCancelCompatibleMediaTask: cancelCompatibleMediaGeneration,
    onRetryCompatibleMediaTask: retryCompatibleMediaTask,
    onDismissCompatibleMediaTask: () => setCompatibleMediaTask(null),
    onCancelDuplicateDetection: cancelDuplicateVideoDetection,
    onOpenDuplicateDetection: showHomeView,
    onOpenRecommendationAnalysis: showRecommendationFeed,
    onRetryRecommendationAnalysis: retryRecommendationAnalysis,
    onStartRecommendationUpgrade: startRecommendationUpgrade,
    onToggleRecommendationAnalysisPause: toggleRecommendationAnalysisPause,
    onCancelRecommendationAnalysis: () => controlRecommendationAnalysis("cancel"),
    mediaRoots: mediaDownloadRoots,
    downloads: mediaDownloadMonitor.downloads,
    downloadMonitorStatus: mediaDownloadMonitor.monitorStatus,
    downloadLastUpdatedAt: mediaDownloadMonitor.lastUpdatedAt,
  };

  // 清理任务结束后统一收口：清单页自己会重新拉清单，这里负责首页统计与提示条，
  // 避免"清单少了几千个文件，首页还显示旧数字"。
  // 完成通知走全局提示条（和「已加载全局媒体库…」同一个组件），页面里不再自己弹一份汇总卡：
  // 清理页只在「有失败项要重试」或「有已消失要解释」时才给详情面板。
  const handleCleanupTaskFinished = useCallback((result: CleanupTaskResult) => {
    if (result.deleted > 0 || result.missing > 0) {
      void loadGlobalMediaLibrary().catch(() => undefined);
    }
    if (!result.deleted && !result.missing && !result.failed) return;
    const segments = [
      `已删除 ${formatCleanupCount(result.deleted)} 个`,
      result.missing > 0 ? `已消失 ${formatCleanupCount(result.missing)} 个` : "",
      result.failed > 0 ? `失败 ${formatCleanupCount(result.failed)} 个` : "",
      `释放 ${formatCleanupBytes(result.deletedBytes)}`,
    ].filter(Boolean);
    setMessage(
      `${result.aborted ? "媒体库清理已取消" : "媒体库清理完成"}：${segments.join(" · ")}`,
      result.failed > 0 ? "warning" : "info",
    );
  }, [loadGlobalMediaLibrary, setMessage]);

  /**
   * 界面当前处于哪些状态：类名口径在 appShellClassName.ts（纯函数 + 测试）。
   * 它同时是"视图拆分"的切分依据——哪些状态决定看到哪个视图，现在是一份可断言的清单。
   */
  const appShellClassName = resolveAppShellClassName({
    theme,
    isDragActive,
    isPrivacyMode,
    isCinemaMode,
    isPhotoImmersive,
    activeView,
    isIdleVisible,
    isRecommendationFeedVisible,
    isNonPlayerViewVisible,
    isPlaylistCollapsed,
    isFullscreen,
    isFullscreenPlaylistOpen,
  });
  return (
    <>
    <main
      className={appShellClassName}

      ref={appShellRef}
      style={shellStyle}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragActive ? (
        <div className="drop-overlay" aria-hidden="true">
          <FolderOpen size={42} />
          <span>松开以打开视频或文件夹</span>
        </div>
      ) : null}
      <section className="player-column" ref={playerColumnRef}>
        <PlayerTopBar
          ref={topBarRef}
          canShowExplore
          currentVideoId={currentVideo?.id ?? null}
          search={{
            query: videoSearchQuery,
            page: videoSearchPagination.page,
            pageCount: videoSearchPagination.pageCount,
            pageSize: videoSearchPageSize,
            resultCount: searchResultVideos.length,
            results: videoSearchResults,
            scope: videoSearchScope,
            history: videoSearchHistoryEntries,
            focusToken: videoSearchFocusToken,
            isPending: isVideoSearchPending,
            intent: {
              isActive: isClipboardIntentActive,
              panel: (
                <ClipboardIntentPanel
                  controller={clipboardIntent}
                  mediaRootLabels={mediaRootLabelsById}
                  isPrivacyMode={isPrivacyMode}
                  listboxId="video-search-intent-listbox"
                  optionIdPrefix="video-search-intent-option"
                />
              ),
              // 关键词模式才用建议条；意图面板自己有 secondary 出口，别再叠一层。
              banner: isClipboardIntentActive ? null : <ClipboardIntentBanner controller={clipboardIntent} />,
              itemCount: Math.min(clipboardIntent.avidItems.length, clipboardIntentVisibleAvidRows),
              activeIndex: clipboardIntent.activeIndex,
              isBusy: clipboardIntent.isBusy,
              enterAction: clipboardIntentEnterAction,
              listboxId: clipboardIntentAnalysis.primaryKind === "avid" ? "video-search-intent-listbox" : undefined,
              optionIdPrefix: clipboardIntentAnalysis.primaryKind === "avid" ? "video-search-intent-option" : undefined,
              onMoveActive: clipboardIntent.moveActive,
              onActivate: clipboardIntent.runPrimaryAction,
            },
            actorMatch: videoSearchActorMatch,
            onOpenActor: openActorArchiveFromSearch,
            clipboardHint: clipboardIntent.hint,
            isClipboardReading: clipboardIntent.isReading,
            onChange: updateVideoSearchQuery,
            onClear: clearVideoSearch,
            onClearClipboardHint: clipboardIntent.clearHint,
            onClearHistory: clearVideoSearchHistory,
            onPasteImage: clipboardIntent.handlePasteImage,
            onPasteText: clipboardIntent.handlePasteText,
            onReadClipboard: () => { void clipboardIntent.readFromClipboard(); },
            onSelectHistory: startVideoSearch,
            onHandleFocusRequest: handleVideoSearchFocusRequest,
            onOpenResult: openVideoSearchResult,
            onRequestPage: requestVideoSearchPage,
          }}
          navigation={{
            onShowExploreOverview: () => navigateExploreSection("overview"),
            onShowExploreActors: () => navigateExploreSection("actors"),
            onShowFeed: showRecommendationFeed,
            onShowIdle: showIdle,
            onShowHome: showHomeView,
            onShowLibrary: showLibraryView,
            onShowPhotoAlbums: showPhotoAlbumsView,
            onPreloadActors: preloadActors,
            onPreloadPhotoAlbums: preloadPhotoAlbums,
          }}
          backgroundTasks={backgroundTasksProps}
          isExploreViewVisible={isExploreViewVisible}
          isHomeViewVisible={isHomeViewVisible}
          isLibraryViewVisible={isLibraryViewVisible}
          isNonPlayerViewVisible={isNonPlayerViewVisible}
          isPrivacyMode={isPrivacyMode}
          isScanning={isScanning}
          // 仅首页可见时渲染本分支，此时 libraryStats 必非空（门控依赖 isHomeViewVisible）
          info={{
            metadataRows: currentVideoMetadataRows,
            playabilityMessage: currentVideoPlayabilityMessage,
            recommendationFeedTitle: isRecommendationFeedVisible ? recommendationFeedTitle : "",
            summaryFallbackText: currentVideoSummaryFallbackText,
          }}
          theme={theme}
          videoCount={videos.length}
          versions={{
            items: currentVersionSwitcherItems,
            onManage: openVideoVersionRelationDialog,
            onSelect: selectVideoVersion,
          }}
          onAddMediaLibrary={requestAddMediaLibrary}
          onThumbnailError={markVideoThumbnailFailed}
          onCopyCurrentVideoAvid={copyCurrentVideoAvid}
          currentVideoActorNames={currentVideoActorNames}
          currentVideoSingleActorId={currentVideoSingleActorId}
          onOpenActorArchive={openCurrentVideoActorArchive}
          onCopyCurrentVideoActorNames={copyCurrentVideoActorNames}
          onOpenCurrentVideoActorList={openCurrentVideoActorList}
          onToggleTheme={toggleTheme}
        />

        {/* 全局提示条是固定浮层（见 .app-notice），不参与布局流——之前挂在顶栏下方的信息轨里，
            出现/消失会把整页内容推下去再弹回来。整页视图贴视口右下角；播放器视图改贴画面左下角
            （右下角是侧边播放列表的底栏，会被挡住分页和每页数量）并抬到播放控制条上方，
            见 .app-notice.is-player-stage。两条例外不显示：看图沉浸式阅读要求不留浮层，
            隐私模式下的提示会带上片名。全屏元素是 .app-shell 本身，所以在这一层渲染的
            fixed 提示条在全屏里照样可见，不需要再挂进 .player-frame。 */}
        {appNotice && (isNonPlayerViewVisible ? !isPhotoImmersive : !isPrivacyMode) ? (
          <div className={`app-notice is-${appNotice.tone}${isNonPlayerViewVisible ? "" : " is-player-stage"}`} role="status" aria-live="polite">
            <span className="app-notice-text">{appNotice.text}</span>
            {appNotice.action ? (
              <button
                type="button"
                className="app-notice-action"
                onClick={() => {
                  const action = appNotice.action;
                  setAppNotice(null);
                  action?.run();
                }}
              >{appNotice.action.label}</button>
            ) : null}
            <button type="button" className="app-notice-close" onClick={() => setAppNotice(null)} aria-label="关闭提示"><X size={14} /></button>
          </div>
        ) : null}

        {isHomeViewVisible ? (
          <section className="home-dashboard" aria-label="继续观看首页">
            <div className="home-primary-column">
              <HomeResumeSection
                actionLabel={primaryHomeAction}
                card={primaryHomeCard}
                isScanning={isScanning}
                libraryId={libraryId}
                title={primaryHomeTitle}
                videoCount={videos.length}
                formatHomeMeta={formatHomeMeta}
                formatProgressLabel={formatHomeProgressLabel}
                onAddMediaLibrary={requestAddMediaLibrary}
                onOpenVideo={openVideoFromHome}
                onThumbnailError={markVideoThumbnailFailed}
              />

              <FavoriteHomeSection
                cards={favoriteHomeCards}
                totalCount={libraryStats!.favorites}
                hasMore={favoriteHomeCards.length < libraryStats!.favorites}
                onLoadMore={loadMoreFavoriteHomeCards}
                onOpenAll={openFavoritePlaylist}
                renderCard={renderHomeListCard}
              />

              <HomeRecentSection cards={recentHomeCards} renderCard={renderHomeListCard} />
            </div>

              <HomeSideColumn
                cacheStatus={{
                  cacheStatus,
                  isLoading: isCacheStatusLoading,
                  formatFileSize,
                  onOpen: openCacheStatusDialog,
                }}
                libraryStats={{
                  stats: libraryStats!,
                  formatDuration: formatCumulativeDuration,
                  formatFileSize,
                  formatModifiedTime,
                  onBrowseLibrary: showLibraryView,
                }}
                mediaLibrary={{
                  isFloatingPanel: true,
                  isOpen: isMediaLibraryPanelOpen,
                  isScanning,
                  mediaRootCount: localConfig?.mediaRoots.length ?? 0,
                  mediaRoots: configuredMediaRoots,
                  mediaRootStatuses: libraryMediaRootStatuses,
                  cleanupEntry,
                  onEdit: openMediaRootEditDialog,
                  onOpenCleanup: showCleanupView,
                  onRefresh: () => void loadGlobalMediaLibrary(),
                  onRemove: requestRemoveMediaRoot,
                  onToggle: () => setIsMediaLibraryPanelOpen((isOpen) => !isOpen),
                }}
                downloads={backgroundTasksProps}
              tagStats={homeTagStats ? {
                ...homeTagStats,
                onSearchTags: () => setIsTagExplorerOpen(true),
                onManageTags: tagManager.open,
              } : null}
              duplicateSummary={{
                coverageNote: duplicateDetectionCoverageNote,
                detectionMessage: duplicateDetectionDisplayMessage,
                detectionPercent: duplicateDetectionPercent,
                duplicatePlaylistCount: duplicatePlaylistVideos.length,
                groupCount: activeDuplicateVideoGroups.length,
                isRunning: isDuplicateDetectionRunning,
                onOpenPlaylist: openDuplicatePlaylist,
                onRunDetection: () => void runDuplicateVideoDetection(),
                progress: duplicateDetectionProgress,
                totalVideoCount: libraryVideos.length,
              }}
              videoVersions={{
                editCount: videoVersionGroups.reduce((count, group) => count + group.edits.length, 0),
                groupCount: videoVersionGroups.length,
                restoredCount: videoVersionGroups.reduce((count, group) => count + group.restored.length, 0),
                videoCount: versionPlaylistVideos.length,
                onOpenPlaylist: openVersionPlaylist,
              }}
              recentAdds={homeRecentAddsCards.length ? {
                cards: homeRecentAddsCards,
                formatRelativeTime,
                onOpenVideo: openVideoFromHome,
                onThumbnailError: markVideoThumbnailFailed,
              } : null}
            />
          </section>
        ) : null}

        {isIdleVisible ? (
          <LazyFeatureBoundary label="挂机频道">
            {castController.isActive ? <section><p>请先停止当前影片投屏，再打开挂机频道。</p><button type="button" onClick={showHomeView}>返回首页</button></section> : <IdleChannelSection controller={idleController} filmMeta={idleFilmMeta} onOpenVideo={openIdleCurrentVideo} onUpgrade={() => { void idleController.leave(showRecommendationFeed); }} />}
          </LazyFeatureBoundary>
        ) : null}

        {isCleanupViewVisible ? (
          <LazyFeatureBoundary label="媒体库清理">
            <LibraryCleanupSection
              onRescanMediaRoots={loadGlobalMediaLibrary}
              onTaskFinished={handleCleanupTaskFinished}
              onNotice={notify}
            />
          </LazyFeatureBoundary>
        ) : null}

        {hasOpenedRecommendationFeed ? (
          <LazyFeatureBoundary label="刷片推荐流">
            <RecommendationFeedSection
              active={isRecommendationFeedVisible}
              analysis={recommendationAnalysis}
              onActiveTitleChange={setRecommendationFeedTitle}
              onAnalysisStateChange={updateRecommendationAnalysis}
              onControlAnalysis={controlRecommendationAnalysis}
              onRetryRecommendationFailures={retryRecommendationAnalysis}
              backgroundTasks={backgroundTasksProps}
              theme={theme}
              onToggleTheme={toggleTheme}
              onClose={showHomeView}
              onOpenOriginal={openVideoFromRecommendation}
              blockedTags={blockedRecommendationTags}
              hiddenTagKeys={hiddenVideoTagKeys}
              onRestoreBlockedTags={restoreBlockedTags}
              onTagsDismissed={handleTagsDismissed}
              volume={volume}
              isMuted={isMuted}
              onVolumeChange={changeVolume}
              onSetMuted={setMuted}
            />
          </LazyFeatureBoundary>
        ) : null}

        {isExploreViewVisible ? (
          <section
            className="explore-dashboard"
            aria-label={specialHomeSection === "actors" ? "演员" : "概览"}
            hidden={!isExploreViewVisible}
          >
            <div className="explore-content">
              {specialHomeSection === "overview" ? (
                <div className="explore-overview">
                  {exploreWeekMomentum ? (
                    <ExploreWeekHero
                      momentum={exploreWeekMomentum}
                      range={watchActivityRange}
                      rangeOptions={watchActivityRangeOptions}
                      continueVideo={exploreActionCandidates.continueVideo}
                      continueProgress={exploreActionCandidates.continueProgress}
                      continueCount={exploreActionCandidates.continueCount}
                      rewatchVideo={exploreActionCandidates.rewatchVideo}
                      rewatchCount={exploreActionCandidates.rewatchCount}
                      unwatchedCount={exploreActionCandidates.unwatchedCount}
                      videoCount={libraryVideos.length}
                      formatDuration={formatCumulativeDuration}
                      onOpenVideo={openVideoFromHome}
                      onRewatchVideo={rewatchVideoFromStart}
                      onShowContinueList={showExploreContinueList}
                      onShowRewatchList={showExploreRewatchList}
                      onDrawUnwatched={drawUnwatchedVideo}
                      onRangeChange={setWatchActivityRange}
                    />
                  ) : null}

                  <ExploreUsageSection summary={exploreUsageSummary} />

                  {exploreWeekMomentum?.hasActivity ? <ExploreMetricNotes /> : null}

                  {exploreWeekMomentum && !exploreWeekMomentum.hasActivity ? (
                    <ExploreOverviewEmptyState
                      videoCount={libraryVideos.length}
                      isScanning={isScanning}
                      onDrawUnwatched={drawUnwatchedVideo}
                      onAddMediaLibrary={() => { void requestAddMediaLibrary(); }}
                    />
                  ) : null}

                  {exploreWeekMomentum?.hasActivity ? (
                    <WatchActivitySection
                      carouselCardsByDate={watchActivityCarouselCardsByDate}
                      cards={selectedWatchActivityCards}
                      insights={watchActivityInsights}
                      metric={watchActivityMetric}
                      metricOptions={watchActivityMetricOptions}
                      monthGroups={watchActivityMonthGroups}
                      range={watchActivityRange}
                      selectedDay={selectedWatchActivityDay}
                      watchActivityStore={watchActivityRef.current}
                      formatCumulativeDuration={formatCumulativeDuration}
                      formatDate={formatWatchActivityDate}
                      formatHomeMeta={formatHomeMeta}
                      formatMetric={formatWatchActivityMetric}
                      onMetricChange={setWatchActivityMetric}
                      onOpenTagPlaylist={openTagPlaylist}
                      onOpenVideo={openVideoFromHome}
                      onSelectDate={setSelectedWatchActivityDate}
                      onThumbnailError={markVideoThumbnailFailed}
                    />
                  ) : null}

                  <RecentlyAddedSection
                    cards={recentlyAddedState.cards}
                    totalCount={recentlyAddedState.totalCount}
                    unwatchedCount={recentlyAddedState.unwatchedCount}
                    periodDays={watchActivityRange}
                    formatFileSize={formatFileSize}
                    formatRelativeTime={formatRelativeTime}
                    onOpenVideo={openVideoFromHome}
                    onThumbnailError={markVideoThumbnailFailed}
                  />

                  {exploreWeekMomentum?.hasActivity ? (
                    <HomeSpecialInsightsSection
                      activeTab={specialInsightTab}
                      actors={browsableActorInsights}
                      createCard={createHomeVideoCard}
                      formatDuration={formatCumulativeDuration}
                      formatRelativeTime={formatRelativeTime}
                      formatVideoMetric={formatSpecialInsightMetric}
                      insights={specialModeInsights}
                      onOpenTagPlaylist={openTagPlaylist}
                      onOpenVideo={openVideoFromHome}
                      onSelectActor={selectActorRoute}
                      onTabChange={setSpecialInsightTab}
                      onThumbnailError={markVideoThumbnailFailed}
                      rankingVideos={specialInsightRankingVideos}
                      videoComments={videoComments}
                      videoRatings={videoRatings}
                    />
                  ) : null}
                </div>
              ) : specialHomeSection === "actors" ? (
                <LazyFeatureBoundary label="演员视图">
                  <ActorDashboardSection
                    actors={actorInsights.actors}
                    unresolvedVideos={actorInsights.unresolvedVideos}
                    selectedActorId={selectedActorId}
                    libraryId={libraryId}
                    actorCoverVersions={actorCoverVersions}
                    actorCoverPendingAction={actorCoverPendingAction}
                    videoComments={videoComments}
                    videoRatings={videoRatings}
                    videoStats={videoStatsRef.current}
                    videoTags={effectiveVideoTags}
                    systemVideoTags={systemVideoTags}
                    favoriteVideoIds={favoriteVideoIds}
                    formatDuration={formatCumulativeDuration}
                    formatRelativeTime={formatRelativeTime}
                    onSelectActor={selectActorFromActorView}
                    onOpenVideo={openVideoFromHome}
                    onEditVideoActors={(video) => setActorEditVideoId(video.id)}
                    onScrapeVideoMetadata={openMetadataScrapeDialog}
                    onThumbnailError={markVideoThumbnailFailed}
                    onSetActorCover={(actorId, video) => void saveActorCoverFromVideo(actorId, video)}
                    onUploadActorCover={(actorId, file) => void saveUploadedActorCover(actorId, file)}
                    onRemoveActorCover={(actorId) => void removeStoredActorCover(actorId)}
                    actorProfiles={actorProfiles}
                    onAssignActorsToVideos={assignActorsToVideos}
                    actorProfileSync={actorProfileSync.state}
                    onRefreshActorProfiles={() => void refreshActorProfiles({ force: true })}
                    returnToPlayer={exploreOriginVideoId ? returnToPlayerFromActorView : null}
                  />
                </LazyFeatureBoundary>
              ) : null}
            </div>
          </section>
        ) : null}

        {isLibraryViewVisible ? (
          <LazyFeatureBoundary label="片库">
            <LibraryBrowserSection
              controller={libraryBrowse}
              createCard={createHomeVideoCard}
              favoriteVideoIds={favoriteVideoIds}
              isScanning={isScanning}
              mediaRoots={configuredMediaRoots}
              metadataTaskBadgeByVideoId={metadataTaskBadgeByVideoId}
              onAddMediaLibrary={() => { void requestAddMediaLibrary(); }}
              onGoHome={showHomeView}
              onOpenDetail={openLibraryDetail}
              onOpenVideo={openLibraryVideo}
              onThumbnailError={markVideoThumbnailFailed}
              onToggleFavorite={toggleFavorite}
              unreadableRoots={libraryUnreadableRoots}
            />
          </LazyFeatureBoundary>
        ) : null}

        {isPhotoAlbumViewVisible && activeView === "photos" ? (
          <LazyFeatureBoundary label="看图">
            <PhotoDashboardSection
              currentPage={photoAlbumPage}
              end={photoAlbumPageEnd}
              filter={photoAlbumFilter}
              isGridCompact={isPhotoAlbumGridCompact}
              isLoading={isPhotoAlbumsLoading}
              message={photoAlbumMessage}
              pageCount={photoAlbumPageCount}
              pagedPhotoAlbums={pagedPhotoAlbums}
              photoLibraryRoots={photoLibraryRoots}
              photoRootStatuses={photoRootStatuses}
              appliedSearchQuery={photoAlbumAppliedSearchQuery}
              searchQuery={photoAlbumSearchQuery}
              searchResultCount={matchedPhotoAlbums.length}
              searchResults={photoAlbumSearchResults.map((album) => {
                const preferredCover = album.images.find((image) => image.id === photoAlbumCoverPreferences[album.id]) ?? null;
                return {
                  album,
                  coverImageUrl: getPhotoImageUrl(preferredCover) || album.coverImageUrl || getPhotoImageUrl(album.images[0]),
                  tags: photoAlbumTags[album.id] ?? [],
                };
              })}
              sortDirection={photoAlbumSortDirection}
              sortDirectionOptions={photoAlbumSortDirectionOptions}
              sortMode={photoAlbumSortMode}
              sortOptions={photoAlbumSortOptions}
              start={photoAlbumPageStart}
              stats={photoAlbumStats}
              tagStats={photoAlbumTagStats}
              tagFilterKey={photoAlbumTagFilter}
              totalVisibleAlbums={visiblePhotoAlbums.length}
              onChooseDirectory={() => void choosePhotoAlbumDirectory()}
              onFilterChange={updatePhotoAlbumFilter}
              onGridColumnCountChange={setPhotoAlbumGridColumnCount}
              onPageChange={setPhotoAlbumPage}
              onRandomAlbum={openRandomPhotoAlbum}
              onRefresh={() => void refreshPhotoAlbumDirectory()}
              onRemoveRoot={setPhotoMediaRootRemoveCandidate}
              onReauthorizeRoot={(root) => void reauthorizePhotoLibraryRoot(root)}
              onRenderAlbum={renderPhotoAlbumCard}
              onSearchChange={setPhotoAlbumSearchQuery}
              onSearchClear={() => { setPhotoAlbumSearchQuery(""); setPhotoAlbumAppliedSearchQuery(""); }}
              onSearchSubmit={() => setPhotoAlbumAppliedSearchQuery(photoAlbumSearchQuery.trim())}
              onSelectSearchResult={openPhotoAlbum}
              onSelectTag={(key) => { setPhotoAlbumPage(1); setPhotoAlbumTagFilter(key); }}
              onSortDirectionChange={updatePhotoAlbumSortDirection}
              onSortModeChange={updatePhotoAlbumSortMode}
            />
          </LazyFeatureBoundary>
        ) : null}

        {isPhotoAlbumViewVisible && activeView === "photoViewer" && selectedPhotoAlbum ? (
          <LazyFeatureBoundary label="图集阅读器">
            <PhotoViewerSection
              album={selectedPhotoAlbum}
              currentIndex={currentPhotoIndex}
              currentPhoto={currentPhoto}
              currentPhotoUrl={currentPhotoUrl}
              currentPhotoLoadFailed={isCurrentPhotoUnavailable}
              failedImageIds={photoImageLoadFailures}
              onRetryLoad={retryCurrentPhotoLoad}
              isCoverCurrent={Boolean(currentPhoto && photoAlbumCoverPreferences[selectedPhotoAlbum.id] === currentPhoto.id)}
              isContinuousReading={isPhotoContinuousReading}
              isCompleted={Boolean(photoAlbumProgress[selectedPhotoAlbum.id]?.completed)}
              isFavorite={favoritePhotoAlbumIds.has(selectedPhotoAlbum.id)}
              isImmersive={isPhotoImmersive}
              pageGap={photoContinuousPageGap}
              readerBackground={isPhotoContinuousReading ? photoContinuousReaderBackground : photoSingleReaderBackground}
              zoom={isPhotoContinuousReading ? photoContinuousZoom : photoSingleZoom}
              singleFitMode={photoSingleFitMode}
              statusMessage={appNotice?.text}
              statusTone={appNotice?.tone}
              hasNextAlbum={selectedVisiblePhotoAlbumIndex >= 0 && selectedVisiblePhotoAlbumIndex < visiblePhotoAlbums.length - 1}
              hasPreviousAlbum={selectedVisiblePhotoAlbumIndex > 0}
              thumbnails={visiblePhotoThumbnails}
              getImageUrl={getPhotoImageUrl}
              onBack={returnFromPhotoViewer}
              onDeleteAlbum={requestDeletePhotoAlbum}
              onDeleteCurrentPhoto={requestDeleteCurrentPhoto}
              onEditTags={openPhotoAlbumTagEditor}
              onImmersiveChange={setIsPhotoImmersive}
              onMarkCompleted={markSelectedPhotoAlbumCompleted}
              onMoveAlbum={movePhotoAlbum}
              onMove={movePhoto}
              onReadingModeChange={updatePhotoAlbumReadingMode}
              onPageGapChange={updatePhotoContinuousPageGap}
              onReaderBackgroundChange={updatePhotoReaderBackground}
              onZoomChange={updatePhotoReaderZoom}
              onSingleFitModeChange={updatePhotoSingleFitMode}
              onResetDisplaySettings={resetPhotoReaderDisplaySettings}
              onResetProgress={resetSelectedPhotoAlbumProgress}
              onSelectImage={(image) => {
                setCurrentPhotoIndex(image.index);
                persistPhotoAlbumProgress(selectedPhotoAlbum, image.index, image.index === selectedPhotoAlbum.images.length - 1);
              }}
              onScrollDirectionChange={(direction) => {
                photoViewerScrollDirectionRef.current = direction;
              }}
              onSetCover={setPhotoAlbumCover}
              onToggleFavorite={togglePhotoAlbumFavorite}
            />
          </LazyFeatureBoundary>
        ) : null}

        <div
          className={`player-frame ${isMultiViewOpen ? "multi-view-active" : ""} ${isNonPlayerViewVisible ? "home-hidden" : ""} ${isNativePictureInPicture ? "native-pip-active" : ""} ${isFullscreen ? "fullscreen" : ""} ${areControlsVisible ? "" : "controls-hidden"}`}
          ref={playerRef}
          onMouseEnter={handlePlayerPointerMove}
          onMouseMove={handlePlayerPointerMove}
          onContextMenu={isMultiViewOpen ? undefined : handlePlayerContextMenu}
          onPointerDownCapture={isMultiViewOpen ? undefined : handlePlayerPointerDown}
          onPointerUpCapture={isMultiViewOpen ? undefined : handlePlayerPointerUp}
          onPointerCancel={isMultiViewOpen ? undefined : handlePlayerPointerCancel}
          onDoubleClick={isMultiViewOpen ? undefined : handlePlayerDoubleClick}
          onWheel={isMultiViewOpen ? undefined : handlePlayerWheel}
          onMouseLeave={() => {
            hideControls();
            stopRightMouseHoldSpeed();
          }}
          tabIndex={-1}
        >
          {isMultiViewOpen ? (
            <MultiViewPlayer
              videos={playlistVideos}
              selectedVideoIds={multiViewVideoIds}
              getVideoUrl={(video) => getPlayableVideoUrl(video, playbackSourceChoices[video.id] ?? "compatible")}
              onChangeSelectedVideoIds={setMultiViewVideoIds}
              onClose={() => setIsMultiViewOpen(false)}
            />
          ) : <PlayerStage
            autoNextPrompt={autoNextPrompt}
            currentVideoSourceAspectRatio={currentVideoSourceAspectRatio}
            currentVideoName={currentVideo?.name ?? ""}
            doubleClickFeedback={doubleClickFeedback}
            castDeviceName={castController.session?.deviceName ?? ""}
            hasCurrentVideo={Boolean(currentVideo)}
            isCasting={castController.isActive}
            isDocumentPictureInPicture={isDocumentPictureInPictureOpen}
            isPictureInPicture={isPictureInPicture}
            isPrivacyMode={isPrivacyMode}
            isVideoSideways={isVideoSideways}
            launchEffectKey={launchEffectKey}
            mediaErrorNotice={mediaErrorNotice}
            message={message}
            normalizedVideoRotation={normalizedVideoRotation}
            playerOverlayFeedback={playerOverlayFeedback}
            previewCanvasRef={previewCanvasRef}
            previewVideoRef={previewVideoRef}
            playbackRuntime={playbackRuntime}
            selectedSubtitle={selectedSubtitle}
            subtitleStyle={subtitleStyle}
            unplayableMediaNotice={unplayableMediaNotice}
            videoRef={videoRef}
            onAutoNextCancel={cancelAutoNextPrompt}
            onAutoNextConfirm={confirmAutoNext}
            onDurationChange={handleDurationChange}
            onEnded={handleEnded}
            onExitPictureInPicture={togglePictureInPicture}
            onPause={handlePause}
            onPlay={handlePlay}
            onTimeUpdate={handleTimeUpdate}
            onTogglePlay={togglePlay}
            onVideoError={handleVideoElementError}
            onCreateCompatibleMedia={compatibleMediaVideoId ? reopenCompatibleMediaTask : openCompatibleMediaCreateConfirm}
          />}

          {!isMultiViewOpen ? <PlayerControlBar
            canPlayNext={segmentPlayback.isActive ? segmentPlayback.canPlayNext : canPlayNext}
            canPlayPrevious={segmentPlayback.isActive ? segmentPlayback.canPlayPrevious : canPlayPrevious}
            canRecordEmission={canRecordEmission}
            canChangePlaybackRate={!castController.isActive || Boolean(castController.session?.canSetPlaybackRate)}
            canChangeVolume={!castController.isActive || Boolean(castController.session?.canSetVolume)}
            canUseEmbeddedSubtitles={canUseEmbeddedSubtitles}
            canRestoreWithLada={canRestoreWithLada}
            canGenerateMontage={canGenerateHighlightMontage}
            isHighlightAnalysisLoading={isHighlightAnalysisLoading || (hasActiveMediaProcessingTask && mediaProcessingTask?.kind === "highlight-analysis")}
            canAnalyzeHighlights={Boolean(!hasActiveMediaProcessingTask && currentVideo && currentMediaRootId && supportsServerFileAccess(currentMediaLibraryRoot))}
            controlBarRef={controlBarRef}
            castControl={
              <CastControl
                controller={castController}
                disabledReason={castDisabledReason}
                hasLocalSubtitles={Boolean(selectedSubtitle)}
              />
            }
            currentVideoHasCompatibleMedia={currentVideoHasCompatibleMedia}
            compatibleMediaAction={compatibleMediaAction}
            isCompatibleMediaBusy={Boolean(compatibleMediaVideoId)}
            isCompatibleMediaRepair={isCompatibleMediaRepair}
            currentVideoHighlights={currentVideoHighlights}
            currentVideoHistory={currentVideo ? progressStore[currentVideo.id]?.history : undefined}
            currentVideoEditSegments={currentVideoEditSegments}
            currentVideoRating={currentVideoRating}
            currentVideoSpecialStats={currentVideoSpecialStats}
            currentVideoSourceChoice={currentVideoSourceChoice}
            currentVideoTagsCount={currentVideoEffectiveTags.length}
            effectivePlaybackRate={castController.isActive ? castController.session?.playbackRate ?? effectivePlaybackRate : effectivePlaybackRate}
            hasCurrentVideo={Boolean(currentVideo)}
            hasSelectedSubtitle={Boolean(selectedSubtitle)}
            holdPlaybackRate={holdPlaybackRate}
            holdRateOptions={holdRateSelectOptions}
            isAiPanelOpen={isAiPanelOpen}
            isCinemaMode={isCinemaMode}
            isCasting={castController.isActive}
            isDeletingCompatibleMedia={isDeletingCompatibleMedia}
            isEmbeddedSubtitleLoading={isEmbeddedSubtitleLoading}
            isEditSegmentMarkDisabled={!currentVideo || isPrivacyMode}
            isEditSegmentMarkPending={isCurrentEditSegmentMarkPending}
            editSegmentPendingStartTime={isCurrentEditSegmentMarkPending ? pendingEditSegmentStart?.time ?? null : null}
            isHighEnergyMarkDisabled={!currentVideo || isPrivacyMode}
            isHighEnergyMarkPending={isCurrentHighEnergyMarkPending}
            highEnergyPendingStartTime={isCurrentHighEnergyMarkPending ? pendingHighEnergyStart?.time ?? null : null}
            isMuted={castController.isActive ? castController.session?.volume === 0 : isMuted}
            isDocumentPictureInPicture={isDocumentPictureInPictureOpen}
            isPrivacyMode={isPrivacyMode}
            ladaDisabledReason={ladaRestorationDisabledReason}
            normalizedVideoRotation={normalizedVideoRotation}
            montageDisabledReason={highlightMontageDisabledReason}
            playbackMode={playbackMode}
            playbackModeOptions={playbackModeOptions}
            playbackRateOptions={playbackRateSelectOptions}
            playbackRuntime={playbackRuntime}
            seekStep={seekStep}
            seekStepOptions={seekStepSelectOptions}
            selectedSubtitleId={selectedSubtitleId}
            showPlaybackMode
            startFromHighEnergy={startFromHighEnergy}
            subtitleControlOptions={subtitleControlOptions}
            subtitleStyle={subtitleStyle}
            timelinePreview={timelinePreview}
            timelineRef={timelineRef}
            volume={castController.isActive ? castController.session?.volume ?? volume : volume}
            formatTime={formatTime}
            onChangeHoldPlaybackRate={updateHoldPlaybackRate}
            onChangePlaybackMode={updatePlaybackMode}
            onChangePlaybackRate={handlePlaybackRateChange}
            onChangeSeekStep={updateSeekStep}
            onChangeSourceChoice={(value) => {
              if (!currentVideo) return;
              // 换片源就是换一个地址重试，上一次的播放报错不能继续挂在画面上。
              setVideoElementError(null);
              setPlaybackSourceChoices((previous) => ({ ...previous, [currentVideo.id]: value }));
            }}
            onChangeSubtitle={(value) => {
              autoSubtitleSelectionVideoIdRef.current = null;
              if (value === "manual") {
                void chooseSubtitleFile();
                return;
              }
              updateSelectedSubtitleId(value);
            }}
            onChangeSubtitleStyle={updateSubtitleStyle}
            onChangeVolume={changePlaybackVolume}
            onDeleteCompatibleMedia={openCompatibleMediaDeleteConfirm}
            onCreateCompatibleMedia={openCompatibleMediaCreateConfirm}
            onEditHighlight={editCurrentHighEnergySegment}
            onHideTimelinePreview={hideTimelinePreview}
            onGenerateMontage={openHighlightMontageConfirm}
            onAnalyzeHighlights={() => void analyzeCurrentHighlights()}
            onKeepControlsVisible={keepControlsVisible}
            onMarkHighEnergySegment={markCurrentHighEnergySegment}
            onMarkEditSegment={markCurrentEditSegment}
            onOpenAiPanel={() => setIsAiPanelOpen(true)}
            onOpenRatingDialog={() => currentVideo && openVideoRatingDialog(currentVideo)}
            onOpenLadaRestoration={() => void openLadaRestorationConfirm()}
            onOpenTagDialog={() => {
              setTagEditorVideoId(null);
              setIsTagDialogOpen(true);
              setTagMessage("");
              setTagMergePrompt(null);
            }}
            onPlayNext={playNextInCurrentContext}
            onPlayPrevious={playPreviousInCurrentContext}
            onProbeEmbeddedSubtitles={probeEmbeddedSubtitles}
            onRecordEmission={recordEmissionForCurrentVideo}
            onRemoveHighlight={(highlightId) => {
              // 时间轴上的删除与片段面板保持一致：先确认再写库。
              if (currentVideo) requestPlaybackHighlightDelete(currentVideo.id, highlightId);
            }}
            onRemoveEditSegment={requestEditSegmentDelete}
            onReturnFocusToPlayer={returnFocusToPlayer}
            onRotateVideo={rotateVideoClockwise}
            onScheduleControlsHide={scheduleControlsHide}
            onSeek={seekTo}
            onStopTimelineDragPreview={stopTimelineDragPreview}
            onToggleCinemaMode={toggleCinemaMode}
            onToggleFullscreen={toggleFullscreen}
            onToggleMute={togglePlaybackMute}
            onToggleMultiView={() => {
              // 多路播放会整块换掉 PlayerStage，`<video>` 也随之从 React 树里卸载；画面若还在
              // 定制小窗里，React 就会去 removeChild 一个已经在小窗 document 里的节点
              // （提交阶段报错 → 没边界就整棵树卸载）。所以先同步收掉小窗，把画面还给主窗口。
              closeDocumentPictureInPictureRef.current();
              // 先停画面再落库：进度写入自带播放心跳，顺序反了会被当成"还在播放"。
              videoRef.current?.pause();
              setIsPlaying(false);
              persistCurrentProgress();
              const currentIndex = currentVideoId
                ? playlistVideos.findIndex((video) => video.id === currentVideoId)
                : -1;
              const initialVideos = currentIndex >= 0
                ? [...playlistVideos.slice(currentIndex), ...playlistVideos.slice(0, currentIndex)].slice(0, 4)
                : playlistVideos.slice(0, 4);
              setMultiViewVideoIds((current) => current.length ? current : initialVideos.map((video) => video.id));
              setIsMultiViewOpen(true);
            }}
            onTogglePictureInPicture={togglePictureInPicture}
            onTogglePlay={togglePlay}
            onTogglePrivacyMode={togglePrivacyMode}
            onToggleShortcutDialog={toggleShortcutDialog}
            onToggleStartFromHighEnergy={toggleStartFromHighEnergy}
            onUpdateTimelinePreview={updateTimelinePreview}
            onUpdateTimelinePreviewFromTime={updateTimelinePreviewFromTime}
            aiAnchorMarkers={timelineAiAnchorMarkers}
            onAdjustHighlightRange={(highlightId, range) => { void adjustCurrentVideoHighlightRange(highlightId, range); }}
            onAdjustEditSegmentRange={(segmentId, range) => { void adjustCurrentVideoEditSegmentRange(segmentId, range); }}
          /> : null}
        </div>
      </section>

      {!isNonPlayerViewVisible && !isPrivacyMode && !isCinemaMode && (isFullscreen ? isFullscreenPlaylistOpen : !isPlaylistCollapsed) ? (
        <>
        {!isFullscreen ? (
        <button
          className="playlist-resize-handle"
          type="button"
          aria-label="拖动调整侧边栏宽度"
          title="拖动调整侧边栏宽度"
          onPointerDown={handlePlaylistResizePointerDown}
        />
        ) : null}
        <PlaylistPanel
          activeSegmentId={segmentPlayback.activeSegmentId}
          activeArchiveTabId={activePlaylistArchiveTabId}
          archiveTabs={playlistArchiveTabs}
          ariaLabel={playlistPanelAriaLabel}
          currentVideoId={currentVideoId}
          completedSegmentIds={segmentPlayback.completedSegmentIds}
          duplicatePlaylistMetaByVideoId={duplicatePlaylistMetaByVideoId}
          versionPlaylistMetaByVideoId={versionPlaylistMetaByVideoId}
          versionRelationMembersByVideoId={videoVersionRelationIndex.membersByVideoId}
          favoriteVideoIds={favoriteVideoIds}
          hasLibraryVideos={Boolean(libraryVideos.length)}
          hasVisibleVideos={Boolean(visibleVideos.length)}
          isCurrentVideoVisible={isCurrentVideoVisible}
          isDuplicatePlaylistActive={isDuplicatePlaylistActive}
          isVersionPlaylistActive={isVersionPlaylistActive}
          isTagPlaylistActive={isTagPlaylistActive}
          isPlaylistSortReversed={isPlaylistSortReversed}
          isRatingPlaylistActive={isRatingPlaylistActive}
          isSearchPending={isVideoSearchPending}
          isVideoDeletePending={isVideoDeletePending}
          mediaRootLocalPathByRootId={mediaRootLocalPathByRootId}
          message={message}
          libraryVideoCount={libraryVideos.length}
          pageGroupSegments={pagedPlaylistGroupSegments}
          playlistFilter={playlistFilter}
          playlistIndexById={playlistIndexById}
          playlistPageCount={playlistPageCount}
          playlistPageEndLabel={playlistPageEndLabel}
          playlistPageInput={playlistPageInput}
          playlistPageSize={playlistPageSize}
          playlistPageSizeOptions={playlistPageSizeSelectOptions}
          playlistPageStartLabel={playlistPageStartLabel}
          playlistRef={playlistRef}
          videoStats={videoStatsRef.current}
          playlistScopeVideoCount={playlistScopeVideos.length}
          videoSearchPageSize={videoSearchPageSize}
          videoSearchPage={videoSearchPagination.page}
          videoSearchPageCount={videoSearchPagination.pageCount}
          videoSearchResultCount={searchResultVideos.length}
          videoSearchResults={videoSearchResults}
          videoSearchQuery={videoSearchQuery}
          videoSearchScope={videoSearchScope}
          videoSearchActorMatch={videoSearchActorMatch}
          onOpenActorArchive={openActorArchiveFromSearch}
          videoSearchHistory={videoSearchHistoryEntries}
          videoSearchFocusToken={videoSearchFocusToken}
          playlistScrollTop={playlistViewport.scrollTop}
          playlistSortMode={playlistSortMode}
          playlistSortOptions={playlistSortOptions}
          playlistContentView={playlistContentView}
          playbackRuntime={playbackRuntime}
          playbackSegmentFilter={playbackSegmentFilter}
          playbackSegments={libraryPlaybackSegments}
          playbackSegmentVideosById={videoById}
          isSegmentPlaybackActive={segmentPlayback.isActive}
          libraryId={libraryId}
          showPlaybackSegments
          progressStore={progressStore}
          totalVideoCount={videos.length}
          visiblePlaylistPage={visiblePlaylistPage}
          visibleVideoCount={playlistScopeVideos.length}
          videoComments={videoComments}
          videoRatings={videoRatings}
          videoTags={effectiveVideoTags}
          systemVideoTags={systemVideoTags}
          videoActorTags={videoActorTags}
          createVideoTitle={createVideoMetadataTitle}
          onActivateArchiveTab={activatePlaylistArchiveTab}
          onChangePlaylistContentView={setPlaylistContentView}
          onChangePlaybackSegmentFilter={(filter) => {
            if (segmentPlayback.isActive) segmentPlayback.stopPlayback();
            setPlaybackSegmentFilter(filter);
          }}
          onEditPlaybackHighlight={editPlaybackHighlight}
          onRemovePlaybackHighlight={requestPlaybackHighlightDelete}
          onChangePlaylistFilter={(nextFilter) => {
            setPlaylistPage(1);
            setPlaylistFilter(nextFilter);
          }}
          onChangePlaylistSortMode={updatePlaylistSortMode}
          onChangeVideoSearch={(query) => {
            updateVideoSearchQuery(query);
          }}
          onClearVideoSearch={() => {
            clearVideoSearch();
          }}
          onClearVideoSearchHistory={clearVideoSearchHistory}
          onSelectVideoSearchHistory={startVideoSearch}
          onHandleVideoSearchFocusRequest={handleVideoSearchFocusRequest}
          onOpenVideoSearchResult={openVideoSearchResult}
          onRequestVideoSearchPage={requestVideoSearchPage}
          onClearDuplicatePlaylist={() => {
            setPlaylistPage(1);
            setIsDuplicatePlaylistActive(false);
          }}
          onClearTagPlaylist={() => {
            setPlaylistPage(1);
            setTagPlaylistSelection(null);
            setVideoSearchQuery("");
          }}
          onClearVersionPlaylist={() => {
            setPlaylistPage(1);
            setIsVersionPlaylistActive(false);
          }}
          onClearRatingPlaylist={() => {
            setPlaylistPage(1);
            setRatingPlaylistMode(null);
          }}
          onCommitPlaylistPageInput={() => {
            commitPlaylistPageInput();
            scrollPlaylistToTop("auto");
          }}
          onDeleteVideo={requestDeleteVideo}
          onRenameVideo={requestRenameVideo}
          onScrapeVideoMetadata={openMetadataScrapeDialog}
          metadataTaskBadgeByVideoId={metadataTaskBadgeByVideoId}
          onMarkVideoVersion={markVideoVersion}
          onFavoriteToggle={toggleFavorite}
          onSetCompleted={setVideoCompleted}
          onRevealInFolder={(video) => { void revealVideoInFolder(video); }}
          onPageInputChange={setPlaylistPageInput}
          onPageSizeChange={updatePlaylistPageSize}
          onRequestPage={(page) => {
            syncPlaylistPageInput(page);
            scrollPlaylistToTop("auto");
          }}
          onResetProgress={resetVideoProgress}
          onScrollPlaylist={markPlaylistUserScroll}
          onScrollPlaylistToCurrent={() => scrollToCurrentPlaylistItem()}
          onScrollPlaylistToTop={() => scrollPlaylistToTop()}
          onSelectVideo={(selectedVideo, isActive) => {
            if (isActive) return;
            if (isDuplicatePlaylistActive) {
              openDuplicateVideo(selectedVideo, { keepDuplicatePlaylist: true });
              return;
            }
            if (isVersionPlaylistActive) {
              selectVideo(selectedVideo.id, { keepVersionPlaylist: true });
              return;
            }
            if (isRatingPlaylistActive) {
              selectVideo(selectedVideo.id, { keepRatingPlaylist: true });
              return;
            }
            selectVideo(selectedVideo.id);
          }}
          onThumbnailError={markVideoThumbnailFailed}
          onTogglePlaylistSortDirection={togglePlaylistSortDirection}
          onCloseArchiveTab={closePlaylistArchiveTab}
          onCollapse={() => isFullscreen ? setIsFullscreenPlaylistOpen(false) : setIsPlaylistCollapsed(true)}
          onStartSegmentPlayback={segmentPlayback.startPlayback}
          onStopSegmentPlayback={() => segmentPlayback.stopPlayback("已退出片段连播，继续播放完整影片。")}
        />
        </>
      ) : null}
      {!isNonPlayerViewVisible && !isPrivacyMode && !isCinemaMode && (isFullscreen ? !isFullscreenPlaylistOpen : isPlaylistCollapsed) ? (
        <button
          className="playlist-expand-button"
          type="button"
          onClick={() => isFullscreen ? setIsFullscreenPlaylistOpen(true) : setIsPlaylistCollapsed(false)}
          aria-label="展开影片档案"
        >
          <span aria-hidden="true">档</span>
          <strong>影片档案</strong>
        </button>
      ) : null}
    </main>
    <LibraryDetailDrawer
      actorIdByName={actorAliasIndex}
      canReveal={Boolean(libraryBrowse.detailVideo?.mediaRootId && mediaRootLocalPathByRootId.has(libraryBrowse.detailVideo.mediaRootId))}
      canScrape={metadataScrape.providerStatus.configured}
      card={isLibraryViewVisible ? libraryDetailCard : null}
      isFavorite={Boolean(libraryBrowse.detailVideo && favoriteVideoIds.has(libraryBrowse.detailVideo.id))}
      metadataTaskBadge={libraryBrowse.detailVideo ? metadataTaskBadgeByVideoId.get(libraryBrowse.detailVideo.id) : undefined}
      onClose={libraryBrowse.closeDetail}
      onDelete={requestDeleteVideo}
      onEditActors={(video) => setActorEditVideoId(video.id)}
      onEditTags={openTagEditorFor}
      onMarkCompleted={setVideoCompleted}
      onOpenActor={openActorFromLibrary}
      onRate={openVideoRatingDialog}
      onPlay={openLibraryVideo}
      onRename={requestRenameVideo}
      onResetProgress={resetVideoProgress}
      onReveal={(video) => { void revealVideoInFolder(video); }}
      onScrape={openMetadataScrapeDialog}
      onToggleFavorite={toggleFavorite}
      scrapeDisabledReason={metadataScrape.providerStatus.configured ? undefined : "尚未配置 Amane 刮削服务"}
    />
    <HomeTagExplorerDialog
      isOpen={isTagExplorerOpen}
      videos={homeTagExplorerVideos}
      onClose={() => setIsTagExplorerOpen(false)}
      onOpenPlaylist={openTagPlaylist}
      onThumbnailError={markVideoThumbnailFailed}
    />
    <TagManagerDialog
      isOpen={tagManager.isOpen}
      entries={tagManager.entries}
      hiddenCount={tagManager.hiddenCount}
      isSaving={tagManager.isSaving}
      message={tagManager.message}
      onClose={tagManager.close}
      onRenameTag={(entry, nextLabel) => void tagManager.renameTag(entry, nextLabel)}
      onHideTag={(entry) => void tagManager.hideTag(entry)}
      onRestoreTag={(entry) => void tagManager.restoreTag(entry)}
      onRestoreAllTags={() => void tagManager.restoreAllTags()}
      onClearMessage={tagManager.clearMessage}
    />
    <HighEnergyTagDialog
      prompt={highEnergyTagPrompt}
      onClose={() => setHighEnergyTagPrompt(null)}
      onSave={saveHighEnergyTagPrompt}
      onPromptChange={setHighEnergyTagPrompt}
      formatTime={formatTime}
    />
    <DeletionDialogs
      video={{
        isOpen: Boolean(videoDeleteCandidate),
        titleId: "delete-video-title",
        title: "删除视频文件？",
        description: "这个操作会直接从磁盘删除视频文件，删除后无法在播放器内恢复。",
        primaryText: "删除文件",
        pendingText: "删除中...",
        isPending: isVideoDeletePending,
        previewTitle: videoDeleteCandidate?.name ?? "",
        previewMeta: videoDeleteError || videoDeleteCandidate?.relativePath || "",
        onClose: () => {
          setVideoDeleteCandidate(null);
          setVideoDeleteError("");
        },
        onConfirm: () => void confirmDeleteVideo(),
      }}
      photo={{
        isOpen: Boolean(photoDeleteCandidate),
        titleId: "delete-photo-title",
        title: "删除图片？",
        description: "这个操作会直接从本地磁盘删除图片文件，删除后无法在播放器内恢复。",
        primaryText: "删除图片",
        pendingText: "删除中",
        isPending: isPhotoDeletePending,
        previewTitle: photoDeleteCandidate?.name ?? "",
        previewMeta: photoDeleteCandidate?.relativePath || photoDeleteCandidate?.albumTitle || "",
        error: photoDeleteError,
        onClose: () => setPhotoDeleteCandidate(null),
        onConfirm: () => void confirmDeleteCurrentPhoto(),
      }}
      photoAlbum={{
        isOpen: Boolean(photoAlbumDeleteCandidate),
        titleId: "delete-photo-album-title",
        title: "删除整个图集？",
        description: "这个操作会直接从本地磁盘删除图集中的图片，并同时清理空文件夹；其他文件不会被删除。删除后无法在播放器内恢复。",
        primaryText: "删除整本",
        pendingText: "删除中",
        isPending: isPhotoDeletePending,
        previewTitle: photoAlbumDeleteCandidate?.title ?? "",
        previewMeta: photoAlbumDeleteCandidate
          ? `${photoAlbumDeleteCandidate.relativePath || "根目录"} · ${photoAlbumDeleteCandidate.imageCount} 张 · ${formatFileSize(photoAlbumDeleteCandidate.totalSize)}`
          : "",
        error: photoDeleteError,
        onClose: () => {
          setPhotoAlbumDeleteCandidate(null);
          setPhotoDeleteError("");
        },
        onConfirm: () => void confirmDeletePhotoAlbum(),
      }}
    />
    <AvidCheckDialog
      {...avidCheck.dialog}
      mediaRootLabels={mediaRootLabelsById}
      onClose={avidCheck.closeDialog}
      onDraftChange={avidCheck.updateDraft}
      onCheckDraft={avidCheck.checkDraft}
      onReload={() => {
        avidCheck.closeDialog();
        void clipboardIntent.readFromClipboard();
      }}
      onEditAsText={avidCheck.editAsText}
      onCopyMissing={() => { void avidCheck.copyMissing(); }}
      onOpenVideo={(videoId) => {
        avidCheck.closeDialog();
        openClipboardVideo(videoId);
      }}
    />
    <ThunderLinkDialog
      {...thunderLink.dialog}
      isPrivacyMode={isPrivacyMode}
      onClose={thunderLink.closeDialog}
      onToggleCandidate={thunderLink.toggleCandidate}
      onToggleAllCandidates={thunderLink.toggleAllCandidates}
      onDraftChange={thunderLink.updateDraft}
      onLaunch={() => { void thunderLink.launchSelected(); }}
      onSkipDuplicates={() => { void thunderLink.launchWithoutDuplicates(); }}
    />
    <ExploreActionListDialog
      mode={exploreActionListMode}
      entries={exploreActionListEntries}
      totalCount={exploreActionListMode === "rewatch" ? exploreActionCandidates.rewatchCount : exploreActionCandidates.continueCount}
      createCard={createHomeVideoCard}
      formatDuration={formatCumulativeDuration}
      formatRelativeTime={formatRelativeTime}
      onClose={closeExploreActionList}
      onOpenVideo={exploreActionListMode === "rewatch" ? rewatchVideoFromStart : openVideoFromHome}
      onThumbnailError={markVideoThumbnailFailed}
      ratings={videoRatings}
    />
    <ActorCopyDialog
      isOpen={isActorCopyDialogOpen}
      names={currentVideoActorNames}
      archiveTargets={currentVideoActorArchiveTargets}
      onOpenActorArchive={openCurrentVideoActorArchive}
      onClose={() => setIsActorCopyDialogOpen(false)}
      onCopy={copyActorNamesToClipboard}
    />
    <RenameVideoDialog
      isOpen={Boolean(videoRenameCandidate)}
      currentName={videoRenameCandidate?.name ?? ""}
      value={videoRenameValue}
      error={videoRenameError}
      isPending={isVideoRenamePending}
      onChange={setVideoRenameValue}
      onClose={() => {
        if (isVideoRenamePending) return;
        setVideoRenameCandidate(null);
        setVideoRenameError("");
      }}
      onConfirm={() => void confirmRenameVideo()}
    />
    <MetadataScrapeDialog
      isOpen={Boolean(metadataScrapeCandidate)}
      videoName={metadataScrapeCandidate?.name ?? ""}
      isRescrape={Boolean(metadataScrapeCandidate?.nfoMetadata?.status === "parsed"
        || metadataScrapeCandidate?.nfoMetadata?.status === "invalid"
        || metadataScrapeCandidate?.nfoMetadata?.status === "tooLarge")}
      nfoStatus={metadataScrapeCandidate?.nfoMetadata?.status ?? "none"}
      providerConfigured={metadataScrape.providerStatus.configured}
      providerBaseUrl={metadataScrape.providerStatus.baseUrl}
      isPending={metadataScrape.isStarting}
      error={metadataScrapeError || metadataScrape.error}
      task={metadataScrapeTaskForCandidate}
      onClose={closeMetadataScrapeDialog}
      onConfirm={() => void confirmMetadataScrape()}
      onCancelTask={(taskId) => {
        setMetadataScrapeError("");
        void metadataScrape.cancelTask(taskId).catch((error) => {
          setMetadataScrapeError(error instanceof Error ? error.message : "取消任务失败。");
        });
      }}
      onRetryTask={(taskId) => {
        setMetadataScrapeError("");
        void metadataScrape.retryTask(taskId).catch((error) => {
          setMetadataScrapeError(error instanceof Error ? error.message : "重试任务失败。");
        });
      }}
      onResumeTask={(taskId) => {
        setMetadataScrapeError("");
        void metadataScrape.resumeTask(taskId).catch((error) => {
          setMetadataScrapeError(error instanceof Error ? error.message : "继续整理失败。");
        });
      }}
    />
    <DeleteConfirmDialog
      isOpen={Boolean(photoMediaRootRemoveCandidate)}
      titleId="remove-photo-media-root-title"
      title="移除看图媒体库？"
      description="只会从看图模式移除这个媒体库，不会删除本地文件。"
      primaryText="移除媒体库"
      pendingText="移除中"
      isPending={isPhotoMediaRootRemovePending}
      previewTitle={photoMediaRootRemoveCandidate?.label ?? ""}
      previewMeta={photoMediaRootRemoveCandidate?.basename ?? ""}
      onClose={() => setPhotoMediaRootRemoveCandidate(null)}
      onConfirm={() => void confirmRemovePhotoLibraryRoot()}
    />
    <DeleteConfirmDialog
      isOpen={Boolean(mediaRootRemoveCandidate)}
      titleId="remove-media-root-title"
      title="移除这个媒体库？"
      description="只会把它从配置里移除，磁盘上的文件不会被删除；播放进度、评分和标签也保留，之后重新添加同一个目录仍能对上。"
      primaryText="移除媒体库"
      pendingText="移除中"
      isPending={isMediaRootRemovePending}
      previewTitle={mediaRootRemoveCandidate?.label ?? ""}
      previewMeta={mediaRootRemoveCandidate
        ? `${mediaRootRemoveCandidate.source === "browser" ? "浏览器目录" : "本机路径"}：${mediaRootRemoveCandidate.path}`
        : ""}
      onClose={() => setMediaRootRemoveCandidate(null)}
      onConfirm={() => void confirmRemoveMediaRoot()}
    />
    <DeleteConfirmDialog
      isOpen={Boolean(playbackHighlightDeleteCandidate)}
      titleId="delete-playback-highlight-title"
      title="删除高能片段？"
      description="只会删除这个高能片段标记，不会删除视频文件。"
      primaryText="删除片段"
      pendingText="删除中"
      isPending={isPlaybackHighlightDeletePending}
      previewTitle={playbackHighlightDeleteCandidate?.tag ?? ""}
      previewMeta={playbackHighlightDeleteCandidate
        ? `${playbackHighlightDeleteCandidate.videoName} · ${formatTime(playbackHighlightDeleteCandidate.startTime)} - ${formatTime(playbackHighlightDeleteCandidate.endTime)}`
        : ""}
      onClose={() => setPlaybackHighlightDeleteCandidate(null)}
      onConfirm={() => void confirmPlaybackHighlightDelete()}
    />
    <DeleteConfirmDialog
      isOpen={Boolean(playbackEditSegmentDeleteCandidate)}
      titleId="delete-playback-edit-segment-title"
      title="删除剪辑保留片段？"
      description="只会删除这个保留片段标记，不会删除或改动视频文件。"
      primaryText="删除片段"
      pendingText="删除中"
      isPending={false}
      previewTitle="剪辑保留片段"
      previewMeta={playbackEditSegmentDeleteCandidate
        ? `${formatTime(playbackEditSegmentDeleteCandidate.startTime)} - ${formatTime(playbackEditSegmentDeleteCandidate.endTime)}`
        : ""}
      onClose={() => setPlaybackEditSegmentDeleteCandidate(null)}
      onConfirm={confirmEditSegmentDelete}
    />
    <PhotoAlbumTagDialog
      activeSuggestionIndex={photoAlbumTagSuggestionIndex}
      album={photoAlbumTagEditorAlbum}
      allTags={allPhotoAlbumTags}
      commonTags={commonPhotoAlbumTags}
      isSuggestionLoading={isPhotoAlbumTagSuggestionLoading}
      mergePrompt={photoAlbumTagMergePrompt}
      tags={photoAlbumTagEditorAlbum ? photoAlbumTags[photoAlbumTagEditorAlbum.id] ?? [] : []}
      tagInput={photoAlbumTagInput}
      tagInputSuggestions={photoAlbumTagInputSuggestions}
      recentTags={recentPhotoAlbumTags}
      message={photoAlbumTagMessage}
      onActiveSuggestionIndexChange={setPhotoAlbumTagSuggestionIndex}
      onApplyMergeSuggestion={applyPhotoAlbumTagMergeSuggestion}
      onCancelMergeSuggestion={() => setPhotoAlbumTagMergePrompt(null)}
      onClose={closePhotoAlbumTagEditor}
      onAddTags={addTagsToPhotoAlbum}
      onKeepMergeSuggestion={keepPhotoAlbumTagMergeSuggestion}
      onRemoveTag={removeTagFromPhotoAlbum}
      onSelectSuggestion={selectPhotoAlbumTagSuggestion}
      onTagInputChange={setPhotoAlbumTagInput}
    />
    <MediaRootDialogsGroup
      label={mediaRootLabelPrompt ? {
        directoryName: mediaRootLabelPrompt.directoryName,
        mediaKind: mediaRootLabelPrompt.mediaKind,
        value: mediaRootLabelPrompt.value,
        onClose: () => closeMediaRootLabelPrompt(null),
        onSubmit: submitMediaRootLabelPrompt,
        onValueChange: updateMediaRootLabelPromptValue,
      } : null}
      existingRoot={existingMediaRootPrompt ? {
        directoryName: existingMediaRootPrompt.directoryName,
        mediaRootLabel: existingMediaRootPrompt.mediaRootLabel,
        mediaKind: existingMediaRootPrompt.mediaKind,
        onCancel: () => closeExistingMediaRootPrompt(false),
        onRescan: () => closeExistingMediaRootPrompt(true),
      } : null}
      ambiguousRoot={ambiguousMediaRootPrompt ? {
        directoryName: ambiguousMediaRootPrompt.directoryName,
        candidates: ambiguousMediaRootPrompt.candidates,
        onCancel: () => closeAmbiguousMediaRootPrompt(null),
        onRescanExisting: () => closeAmbiguousMediaRootPrompt("existing"),
        onAddNew: () => closeAmbiguousMediaRootPrompt("new"),
      } : null}
      edit={mediaRootEditDialog ? {
        root: mediaRootEditDialog.root,
        label: mediaRootEditDialog.label,
        serverPath: mediaRootEditDialog.serverPath,
        error: mediaRootEditDialog.error,
        isSaving: mediaRootEditDialog.isSaving,
        onClose: closeMediaRootEditDialog,
        onSubmit: () => void submitMediaRootEdit(),
        onLabelChange: updateMediaRootEditLabel,
        onServerPathChange: updateMediaRootEditServerPath,
      } : null}
      folderAccess={{
        isOpen: isFolderDialogOpen,
        skipPrompt: skipFolderAccessPrompt,
        onClose: () => setIsFolderDialogOpen(false),
        onSkipPromptChange: updateSkipFolderAccessPrompt,
        onContinue: chooseMediaLibraryDirectory,
      }}
    />
    <VideoVersionRelationDialog
      group={videoVersionRelationDialogGroup}
      videosById={videoById}
      isSaving={isVideoVersionRelationSaving}
      error={videoVersionRelationError}
      onClose={() => {
        if (isVideoVersionRelationSaving) return;
        setVideoVersionRelationDialogGroupId(null);
        setVideoVersionRelationError("");
      }}
      onRemove={(videoId) => void removeVideoVersionRelation(videoId)}
      onSave={(group) => void saveVideoVersionRelationGroup(group)}
    />
    <PlayerUtilityDialogs
      highlightMontage={{
        confirm: highlightMontageConfirm,
        result: highlightMontageResult,
        formatTime,
        onCloseConfirm: () => setHighlightMontageConfirm(null),
        onCreate: (mode) => void createHighlightMontage(mode),
        onCloseResult: () => setHighlightMontageResult(null),
      }}
      ladaRestoration={{
        confirm: ladaRestorationConfirm,
        result: ladaRestorationResult,
        formatFileSize,
        onChangeOptions: updateLadaRestorationOptions,
        onChangeHighlightsOnly: updateLadaRestorationHighlightsOnly,
        onChangeHighlightMontageMode: updateLadaHighlightMontageMode,
        onCloseConfirm: () => setLadaRestorationConfirm(null),
        onCreate: () => void createLadaRestoration(),
        onCloseResult: () => setLadaRestorationResult(null),
      }}
      mediaProcessingTask={{
        task: mediaProcessingTask,
        onCancel: (taskId: string) => { void cancelMediaProcessingTask(taskId); },
        onRunInBackground: (taskId: string) => runMediaProcessingInBackground(taskId),
        onDismiss: dismissMediaProcessingTask,
        // 结束态也要有出口：以前弹窗只有"关闭"，失败的任务只能在后台任务卡片里重试。
        ...(canRetryMediaProcessingTask ? { onRetry: () => { void retryMediaProcessingTask(); } } : {}),
      }}
      compatibleMedia={{
        confirm: compatibleMediaConfirm,
        task: compatibleMediaTask,
        deleteConfirm: compatibleMediaDeleteConfirm,
        message: compatibleMediaMessage,
        isDeleting: isDeletingCompatibleMedia,
        onCloseConfirm: () => setCompatibleMediaConfirm(null),
        onCreate: () => void createCompatibleMedia(),
        onPauseTask: pauseCompatibleMediaGeneration,
        onResumeTask: resumeCompatibleMediaGeneration,
        onCancelTask: cancelCompatibleMediaGeneration,
        onRunInBackground: runCompatibleMediaInBackground,
        onCloseDeleteConfirm: () => setCompatibleMediaDeleteConfirm(null),
        onDelete: () => void deleteCompatibleMedia(),
      }}
      embeddedSubtitle={{
        isOpen: isEmbeddedSubtitleDialogOpen,
        tracks: embeddedSubtitleTracks,
        message: embeddedSubtitleMessage,
        isLoading: isEmbeddedSubtitleLoading,
        onClose: () => setIsEmbeddedSubtitleDialogOpen(false),
        onExtract: (track) => void extractEmbeddedSubtitle(track),
      }}
      cacheStatus={{
        isOpen: isCacheStatusDialogOpen,
        isClearConfirmOpen: isClearCacheConfirmOpen,
        cacheStatus,
        cacheStatusItems,
        cacheStatusMessage,
        isCacheStatusLoading,
        isClearingCache,
        isAllCacheSelected,
        isThumbnailDiagnosticsLoading,
        thumbnailDiagnostics,
        thumbnailDiagnosticsMessage,
        selectedCacheItemIds,
        selectedCacheItems,
        selectedCacheBytes,
        selectedCacheFiles,
        pagedCacheStatusItems,
        cacheStatusPageStart,
        cacheStatusPageEnd,
        visibleCacheStatusPage,
        cacheStatusPageCount,
        onClose: closeCacheStatusDialog,
        onCloseClearConfirm: closeClearCacheConfirm,
        onToggleAllCacheItems: toggleAllCacheItems,
        onToggleCacheItemSelection: toggleCacheItemSelection,
        onCacheStatusPageChange: setCacheStatusPage,
        onLoadCacheStatus: () => void loadCacheStatus(),
        onLoadThumbnailDiagnostics: () => void loadThumbnailDiagnostics(),
        onRequestClearSelectedCache: requestClearSelectedCache,
        onConfirmClearSelectedCache: () => void confirmClearSelectedCache(),
        formatFileSize,
        formatModifiedTime,
        storageKindLabel: (kind) => cacheStorageKindLabels[kind],
      }}
    />
    <RatingDialog
      isOpen={isRatingDialogOpen}
      isDirty={ratingIsDirty}
      isSaving={ratingIsSaving}
      videoName={ratingDialogVideoName}
      ratingInput={ratingInput}
      ratingCommentInput={ratingCommentInput}
      ratingHoverValue={ratingHoverValue}
      ratingMessage={ratingMessage}
      onClose={closeRatingDialog}
      onSave={saveRatingDialogValue}
      onClear={clearRatingDialogValue}
      onReset={resetRatingDialogValue}
      onRatingInputChange={setRatingInput}
      onRatingCommentInputChange={setRatingCommentInput}
      onRatingHoverValueChange={setRatingHoverValue}
      onRatingMessageChange={setRatingMessage}
    />
    <TagDialog
      isOpen={isTagDialogOpen}
      dialogRef={tagDialogRef}
      isDragging={isTagDialogDragging}
      offset={tagDialogOffset}
      currentVideoId={tagEditorVideo?.id ?? ""}
      currentVideoName={tagEditorVideo?.name ?? ""}
      currentVideoTags={tagEditorDraftTags}
      systemTags={tagEditorSystemTags}
      hiddenTagKeys={hiddenVideoTagKeys}
      nfoTagCandidates={nfoTagCandidates}
      nfoActorIds={tagEditorNfoActorIds}
      commonTags={commonTags}
      allTags={allTags}
      recentTags={recentTags}
      actorProfiles={tagDialogDraft.draftActorProfiles}
      selectedActorProfiles={tagDialogDraft.selectedActorProfiles}
      missingActorIds={tagDialogDraft.missingActorIds}
      currentActorIds={tagDialogDraft.draftActorIds}
      currentActorSource={tagEditorResolvedActors.source}
      actorDraftMode={tagDialogDraft.draftActorMode}
      tagDiff={tagDialogDraft.diff}
      changeCount={tagDialogDraft.changeCount}
      isTagInputActor={isTagInputActor}
      tagInput={tagInput}
      tagInputSuggestions={tagInputSuggestions}
      tagQuery={activeTagInputSegment}
      resolvedActiveTagSuggestionIndex={resolvedActiveTagSuggestionIndex}
      activeTagSuggestionId={activeTagSuggestionId}
      isTagSuggestionLoading={isTagSuggestionLoading}
      hasActorTagSuggestions={hasActorTagSuggestions}
      tagMergePrompt={tagMergePrompt}
      tagMessage={tagMessage}
      hasCurrentVideo={Boolean(tagEditorVideo)}
      isSaving={isTagDialogSaving}
      isDirty={tagDialogDraft.dirty}
      onClose={() => {
        setIsTagDialogOpen(false);
        setTagInput("");
        setIsTagInputActor(false);
        setTagMergePrompt(null);
        setTagMessage("");
      }}
      onResetDraft={() => {
        tagDialogDraft.reset();
        setTagInput("");
        setIsTagInputActor(false);
        setTagMergePrompt(null);
        setTagMessage("");
      }}
      onSaveChanges={() => void saveTagDialogChanges()}
      onRemoveTag={removeTagFromCurrentVideo}
      onAddNfoTags={(tags) => void addNfoTagsToCurrentVideo(tags)}
      onQuickAddTag={(tag) => void addTagsToCurrentVideo([tag], { addedFrom: "quick" })}
      onActorIdsChange={tagDialogDraft.setActorIds}
      onCreateActor={(name) => tagDialogDraft.addActorNames([name])}
      onRestoreAutomaticActors={tagDialogDraft.restoreAutomaticActors}
      onUndoTag={tagDialogDraft.undoTag}
      onUndoActor={tagDialogDraft.undoActor}
      onSubmitActorName={(name) => {
        submitActorNameSuggestion(name);
        setIsTagInputActor(false);
      }}
      onSubmitActorNameAsNewTag={() => {
        submitActorNameAsNewTag();
        setIsTagInputActor(false);
      }}
      onSubmitTagInput={() => {
        submitTagInput();
        setIsTagInputActor(false);
      }}
      onTagInputChange={setTagInput}
      onTagInputActorChange={setIsTagInputActor}
      onActiveTagSuggestionIndexChange={setActiveTagSuggestionIndex}
      onSelectTagSuggestion={submitTagInputSuggestion}
      onApplyTagMergeSuggestion={applyTagMergeSuggestion}
      onKeepTagMergeSuggestion={keepTagMergeSuggestion}
      onCancelTagMergeSuggestion={() => setTagMergePrompt(null)}
      onPointerCancel={stopTagDialogDrag}
      onPointerDown={startTagDialogDrag}
      onPointerMove={moveTagDialogDrag}
      onPointerUp={stopTagDialogDrag}
    />
    <ActorEditDialog
      video={actorEditVideo}
      source={actorEditResolved.source}
      profiles={actorProfiles}
      initialActorIds={actorEditResolved.actorIds}
      isManual={Boolean(actorEditVideo && videoActorOverrides[actorEditVideo.id])}
      onClose={() => setActorEditVideoId(null)}
      onSave={saveVideoActorOverride}
      onRestoreAutomatic={restoreVideoActorAutomatic}
    />

    <AiSubtitleDialog
      isOpen={isAiPanelOpen}
      selectedSubtitleName={selectedSubtitle?.name ?? ""}
      isAiConfigured={Boolean(localConfig?.ai.configured)}
      aiTab={aiTab}
      subtitleSummary={subtitleSummary}
      subtitleQuestion={subtitleQuestion}
      subtitleAnswer={subtitleAnswer}
      subtitleRecap={subtitleRecap}
      aiMessage={aiMessage}
      isAiLoading={isAiLoading}
      playbackRuntime={playbackRuntime}
      onClose={() => setIsAiPanelOpen(false)}
      onTabChange={setAiTab}
      onQuestionChange={setSubtitleQuestion}
      onLoadSummary={() => void loadSubtitleSummary()}
      onAskQuestion={() => void askSubtitleQuestion()}
      onLoadRecap={() => void loadProgressRecap()}
      onCancel={cancelAiGeneration}
      formatTime={formatTime}
    />
    <ShortcutDialog
      isOpen={isShortcutDialogOpen}
      shortcutGroups={shortcutGroups}
      shortcuts={shortcuts}
      recordingShortcutAction={recordingShortcutAction}
      shortcutMessage={shortcutMessage}
      onClose={closeShortcutDialog}
      onStartRecording={startShortcutRecording}
      onCapture={handleShortcutCapture}
      onReset={resetShortcuts}
      formatShortcutKey={formatShortcutKey}
    />
    <CommandPalette
      isOpen={commandPalette.isOpen}
      rows={commandPalette.rows}
      query={commandPalette.query}
      activeIndex={commandPalette.activeIndex}
      intent={commandPalette.intent}
      isIntentPending={commandPalette.isIntentPending}
      message={commandPalette.message}
      isAiConfigured={commandPalette.isAiConfigured}
      onQueryChange={commandPalette.setQuery}
      onActiveIndexChange={commandPalette.setActiveIndex}
      onKeyDown={commandPalette.handleKeyDown}
      onRunIndex={commandPalette.runByIndex}
      onResolveIntent={() => void commandPalette.resolveIntent()}
      onClose={commandPalette.close}
    />
    </>
  );
}