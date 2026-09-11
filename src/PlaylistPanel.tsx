import type { RefObject } from "react";
import { ChevronRight, Clapperboard, ListVideo } from "lucide-react";

import { PlaybackSegmentPanel } from "./PlaybackSegmentPanel";
import { PlaylistArchiveTabs, type PlaylistArchiveTab } from "./PlaylistArchiveTabs";
import { PlaylistPagination } from "./PlaylistPagination";
import { PlaylistTools } from "./PlaylistTools";
import { PlaylistVideoList } from "./PlaylistVideoList";
import type { PlaylistGroupSegment } from "./playlistGrouping";
import type { HomeMediaMode, SeriesOption, DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import type { PlaybackRuntimeApi } from "./playbackRuntime";
import type { PlaybackSegment, PlaybackSegmentFilter } from "./playbackSegmentUtils";
import type {
  PlaylistFilter,
  PlaylistSortMode,
  ProgressStore,
  VideoCommentStore,
  VideoItem,
  VideoRatingStore,
  VideoStatsStore,
  VideoTagStore,
  VideoVersionRelationMember,
  VideoVersionRole,
} from "./playerTypes";
import { VideoSearchView } from "./VideoSearchView";
import type { VideoSearchResultViewModel, VideoSearchScope } from "./videoSearchModel";

type PlaylistPanelProps = {
  activeSegmentId: string | null;
  ariaLabel: string;
  activeArchiveTabId: string;
  archiveTabs: PlaylistArchiveTab[];
  bangumiButtonTitle: string;
  canOpenBangumiSubject: boolean;
  currentVideoId: string | null;
  completedSegmentIds: Set<string>;
  duplicatePlaylistMetaByVideoId: Map<string, DuplicatePlaylistVideoMeta>;
  versionPlaylistMetaByVideoId: Map<string, VideoVersionPlaylistMeta>;
  versionRelationMembersByVideoId: ReadonlyMap<string, VideoVersionRelationMember[]>;
  favoriteVideoIds: Set<string>;
  hasModeFilteredVideos: boolean;
  hasVisibleVideos: boolean;
  homeMediaMode: HomeMediaMode;
  homeMediaModeLabel: string;
  isBangumiLoading: boolean;
  isCurrentVideoVisible: boolean;
  isDuplicatePlaylistActive: boolean;
  isVersionPlaylistActive: boolean;
  isTagPlaylistActive: boolean;
  isPlaylistSeriesMode: boolean;
  isPlaylistSortReversed: boolean;
  isRatingPlaylistActive: boolean;
  isSearchPending: boolean;
  isSeriesMenuOpen: boolean;
  isVideoDeletePending: boolean;
  mediaRootLocalPathByRootId: ReadonlyMap<string, string>;
  message: string;
  modeFilteredVideoCount: number;
  pageGroupSegments: PlaylistGroupSegment[];
  playlistFilter: PlaylistFilter;
  playlistIndexById: Map<string, number>;
  playlistPageCount: number;
  playlistPageEndLabel: number;
  playlistPageInput: string;
  playlistPageSize: number;
  playlistPageSizeOptions: Array<{ value: number; label: string }>;
  playlistPageStartLabel: number;
  playlistRef: RefObject<HTMLDivElement | null>;
  playlistThumbnailStore: PlaylistThumbnailStore;
  videoStats: VideoStatsStore;
  playlistScopeVideoCount: number;
  videoSearchPage: number;
  videoSearchPageCount: number;
  videoSearchPageSize: number;
  onChangeVideoSearchPageSize: (pageSize: number) => void;
  videoSearchResultCount: number;
  videoSearchResults: readonly VideoSearchResultViewModel[];
  videoSearchQuery: string;
  videoSearchScope: VideoSearchScope;
  playlistScrollTop: number;
  playlistSortMode: PlaylistSortMode;
  playlistSortOptions: Array<{ value: PlaylistSortMode; label: string }>;
  playlistContentView: "videos" | "segments";
  playbackRuntime: PlaybackRuntimeApi;
  playbackSegmentFilter: PlaybackSegmentFilter;
  playbackSegments: PlaybackSegment[];
  playbackSegmentVideosById: ReadonlyMap<string, VideoItem>;
  isSegmentPlaybackActive: boolean;
  libraryId: string | null;
  showPlaybackSegments: boolean;
  progressStore: ProgressStore;
  selectedSeriesKey: string;
  seriesOptions: SeriesOption[];
  seriesTitleByVideoId: Map<string, string>;
  totalVideoCount: number;
  visiblePlaylistPage: number;
  visibleVideoCount: number;
  videoComments: VideoCommentStore;
  videoRatings: VideoRatingStore;
  videoTags: VideoTagStore;
  systemVideoTags: VideoTagStore;
  videoActorTags: Record<string, string[]>;
  createVideoTitle: (video: VideoItem) => string;
  onActivateArchiveTab: (tabId: string) => void;
  onChangePlaylistContentView: (view: "videos" | "segments") => void;
  onChangePlaybackSegmentFilter: (filter: PlaybackSegmentFilter) => void;
  onEditPlaybackHighlight: (videoId: string, highlightId: string) => void;
  onRemovePlaybackHighlight: (videoId: string, highlightId: string) => void;
  onChangePlaylistFilter: (filter: PlaylistFilter) => void;
  onChangePlaylistSortMode: (sortMode: PlaylistSortMode) => void;
  onChangeVideoSearch: (query: string) => void;
  onClearVideoSearch: () => void;
  onOpenVideoSearchResult: (videoId: string) => void;
  onRequestVideoSearchPage: (page: number) => void;
  onClearDuplicatePlaylist: () => void;
  onClearTagPlaylist: () => void;
  onClearVersionPlaylist: () => void;
  onClearRatingPlaylist: () => void;
  onCommitPlaylistPageInput: () => void;
  onCopyPath: (video: VideoItem, localPath: string) => void;
  onDeleteVideo: (video: VideoItem) => void;
  onRenameVideo: (video: VideoItem) => void;
  onMarkVideoVersion: (video: VideoItem, role: VideoVersionRole) => void;
  onFavoriteToggle: (video: VideoItem) => void;
  onOpenBangumiSubject: () => void;
  onOpenRating: (video: VideoItem) => void;
  onOpenTagEditor: (video: VideoItem) => void;
  onPageInputChange: (value: string) => void;
  onPageSizeChange: (pageSize: number) => void;
  onRequestPage: (page: number) => void;
  onResetProgress: (video: VideoItem) => void;
  onScrollPlaylist: () => void;
  onScrollPlaylistToCurrent: () => void;
  onScrollPlaylistToTop: () => void;
  onSelectSeries: (seriesKey: string) => void;
  onSelectVideo: (video: VideoItem, isActive: boolean) => void;
  onSelectVersion?: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
  onTogglePlaylistSortDirection: () => void;
  onToggleSeriesMenu: () => void;
  onCloseArchiveTab: (tabId: string) => void;
  onCollapse: () => void;
  onStartSegmentPlayback: (segmentId?: string) => void;
  onStopSegmentPlayback: () => void;
};

export function PlaylistPanel({
  activeSegmentId,
  ariaLabel,
  activeArchiveTabId,
  archiveTabs,
  bangumiButtonTitle,
  canOpenBangumiSubject,
  currentVideoId,
  completedSegmentIds,
  duplicatePlaylistMetaByVideoId,
  versionPlaylistMetaByVideoId,
  versionRelationMembersByVideoId,
  favoriteVideoIds,
  hasModeFilteredVideos,
  hasVisibleVideos,
  homeMediaMode,
  homeMediaModeLabel,
  isBangumiLoading,
  isCurrentVideoVisible,
  isDuplicatePlaylistActive,
  isVersionPlaylistActive,
  isTagPlaylistActive,
  isPlaylistSeriesMode,
  isPlaylistSortReversed,
  isRatingPlaylistActive,
  isSearchPending,
  isSeriesMenuOpen,
  isVideoDeletePending,
  mediaRootLocalPathByRootId,
  message,
  modeFilteredVideoCount,
  pageGroupSegments,
  playlistFilter,
  playlistIndexById,
  playlistPageCount,
  playlistPageEndLabel,
  playlistPageInput,
  playlistPageSize,
  playlistPageSizeOptions,
  playlistPageStartLabel,
  playlistRef,
  playlistThumbnailStore,
  videoStats,
  playlistScopeVideoCount,
  videoSearchPage,
  videoSearchPageCount,
  videoSearchPageSize,
  onChangeVideoSearchPageSize,
  videoSearchResultCount,
  videoSearchResults,
  videoSearchQuery,
  videoSearchScope,
  playlistScrollTop,
  playlistSortMode,
  playlistSortOptions,
  playlistContentView,
  playbackRuntime,
  playbackSegmentFilter,
  playbackSegments,
  playbackSegmentVideosById,
  isSegmentPlaybackActive,
  libraryId,
  showPlaybackSegments,
  progressStore,
  selectedSeriesKey,
  seriesOptions,
  seriesTitleByVideoId,
  totalVideoCount,
  visiblePlaylistPage,
  visibleVideoCount,
  videoComments,
  videoRatings,
  videoTags,
  systemVideoTags,
  videoActorTags,
  createVideoTitle,
  onActivateArchiveTab,
  onChangePlaylistContentView,
  onChangePlaybackSegmentFilter,
  onEditPlaybackHighlight,
  onRemovePlaybackHighlight,
  onChangePlaylistFilter,
  onChangePlaylistSortMode,
  onChangeVideoSearch,
  onClearVideoSearch,
  onOpenVideoSearchResult,
  onRequestVideoSearchPage,
  onClearDuplicatePlaylist,
  onClearTagPlaylist,
  onClearVersionPlaylist,
  onClearRatingPlaylist,
  onCommitPlaylistPageInput,
  onCopyPath,
  onDeleteVideo,
  onRenameVideo,
  onMarkVideoVersion,
  onFavoriteToggle,
  onOpenBangumiSubject,
  onOpenRating,
  onOpenTagEditor,
  onPageInputChange,
  onPageSizeChange,
  onRequestPage,
  onResetProgress,
  onScrollPlaylist,
  onScrollPlaylistToCurrent,
  onScrollPlaylistToTop,
  onSelectSeries,
  onSelectVideo,
  onSelectVersion,
  onThumbnailError,
  onTogglePlaylistSortDirection,
  onToggleSeriesMenu,
  onCloseArchiveTab,
  onCollapse,
  onStartSegmentPlayback,
  onStopSegmentPlayback,
}: PlaylistPanelProps) {
  return (
    <aside className="playlist-panel" aria-label={ariaLabel}>
      <div className="playlist-archive-heading">
        <div>
          <span className="playlist-archive-eyebrow">私人影片档案</span>
          <strong>影片档案</strong>
        </div>
        <button className="playlist-collapse-button" type="button" onClick={onCollapse} aria-label="折叠影片档案" title="折叠影片档案">
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      {showPlaybackSegments ? <div className="playlist-content-switch" role="tablist" aria-label="播放列表内容">
        <button
          className={playlistContentView === "videos" ? "active" : ""}
          type="button"
          role="tab"
          aria-selected={playlistContentView === "videos"}
          onClick={() => onChangePlaylistContentView("videos")}
        >
          <ListVideo size={15} aria-hidden="true" />影片
          <span>{visibleVideoCount}</span>
        </button>
        <button
          className={playlistContentView === "segments" ? "active" : ""}
          type="button"
          role="tab"
          aria-selected={playlistContentView === "segments"}
          onClick={() => onChangePlaylistContentView("segments")}
        >
          <Clapperboard size={15} aria-hidden="true" />片段
          <span>{playbackSegments.length}</span>
        </button>
      </div> : null}
      {showPlaybackSegments && playlistContentView === "segments" ? (
        <PlaybackSegmentPanel
          activeSegmentId={activeSegmentId}
          completedSegmentIds={completedSegmentIds}
          filter={playbackSegmentFilter}
          isActive={isSegmentPlaybackActive}
          libraryId={libraryId}
          playbackRuntime={playbackRuntime}
          segments={playbackSegments}
          videosById={playbackSegmentVideosById}
          onChangeFilter={onChangePlaybackSegmentFilter}
          onEditHighlight={onEditPlaybackHighlight}
          onRemoveHighlight={onRemovePlaybackHighlight}
          onStart={onStartSegmentPlayback}
          onStop={onStopSegmentPlayback}
        />
      ) : (
        <>
      <PlaylistArchiveTabs
        activeTabId={activeArchiveTabId}
        tabs={archiveTabs}
        onActivate={onActivateArchiveTab}
        onClose={onCloseArchiveTab}
      />
      <div className="playlist-header">
        <PlaylistTools
          bangumiButtonTitle={bangumiButtonTitle}
          canOpenBangumiSubject={canOpenBangumiSubject}
          hasModeFilteredVideos={hasModeFilteredVideos}
          hasVisibleVideos={hasVisibleVideos}
          isBangumiLoading={isBangumiLoading}
          isCurrentVideoVisible={isCurrentVideoVisible}
          isDuplicatePlaylistActive={isDuplicatePlaylistActive}
          isVersionPlaylistActive={isVersionPlaylistActive}
          isTagPlaylistActive={isTagPlaylistActive}
          isPlaylistSeriesMode={isPlaylistSeriesMode}
          isPlaylistSortReversed={isPlaylistSortReversed}
          isRatingPlaylistActive={isRatingPlaylistActive}
          isSeriesMenuOpen={isSeriesMenuOpen}
          playlistFilter={playlistFilter}
          playlistScrollTop={playlistScrollTop}
          playlistSortMode={playlistSortMode}
          playlistSortOptions={playlistSortOptions}
          selectedSeriesKey={selectedSeriesKey}
          seriesOptions={seriesOptions}
          onChangePlaylistFilter={onChangePlaylistFilter}
          onChangePlaylistSortMode={onChangePlaylistSortMode}
          onClearDuplicatePlaylist={onClearDuplicatePlaylist}
          onClearTagPlaylist={onClearTagPlaylist}
          onClearVersionPlaylist={onClearVersionPlaylist}
          onClearRatingPlaylist={onClearRatingPlaylist}
          onOpenBangumiSubject={onOpenBangumiSubject}
          onScrollPlaylistToCurrent={onScrollPlaylistToCurrent}
          onScrollPlaylistToTop={onScrollPlaylistToTop}
          onSelectSeries={onSelectSeries}
          onTogglePlaylistSortDirection={onTogglePlaylistSortDirection}
          onToggleSeriesMenu={onToggleSeriesMenu}
        />
      </div>

      <VideoSearchView
        currentVideoId={currentVideoId}
        isPending={isSearchPending}
        isVisible={Boolean(videoSearchQuery.trim())}
        page={videoSearchPage}
        pageCount={videoSearchPageCount}
        pageSize={videoSearchPageSize}
        onChangePageSize={onChangeVideoSearchPageSize}
        query={videoSearchQuery}
        resultCount={videoSearchResultCount}
        results={videoSearchResults}
        scope={videoSearchScope}
        playlistThumbnailStore={playlistThumbnailStore}
        onChangeQuery={onChangeVideoSearch}
        onClear={onClearVideoSearch}
        onOpenResult={onOpenVideoSearchResult}
        onRequestPage={onRequestVideoSearchPage}
        onThumbnailError={onThumbnailError}
      />

      {!videoSearchQuery.trim() ? <>
      <PlaylistVideoList
        currentVideoId={currentVideoId}
        duplicatePlaylistMetaByVideoId={duplicatePlaylistMetaByVideoId}
        versionPlaylistMetaByVideoId={versionPlaylistMetaByVideoId}
        versionRelationMembersByVideoId={versionRelationMembersByVideoId}
        favoriteVideoIds={favoriteVideoIds}
        homeMediaModeLabel={homeMediaModeLabel}
        isDuplicatePlaylistActive={isDuplicatePlaylistActive}
        isRatingPlaylistActive={isRatingPlaylistActive}
        isSearchPending={isSearchPending}
        isPlaylistSeriesMode={isPlaylistSeriesMode}
        isVideoDeletePending={isVideoDeletePending}
        mediaRootLocalPathByRootId={mediaRootLocalPathByRootId}
        message={message}
        modeFilteredVideoCount={modeFilteredVideoCount}
        pageGroupSegments={pageGroupSegments}
        playlistIndexById={playlistIndexById}
        playlistRef={playlistRef}
        playlistThumbnailStore={playlistThumbnailStore}
        playlistSortMode={playlistSortMode}
        videoStats={videoStats}
        playlistScopeVideoCount={playlistScopeVideoCount}
        progressStore={progressStore}
        seriesTitleByVideoId={seriesTitleByVideoId}
        showVideoMetadata={homeMediaMode === "special"}
        totalVideoCount={totalVideoCount}
        videoComments={videoComments}
        videoRatings={videoRatings}
        videoTags={videoTags}
        systemVideoTags={systemVideoTags}
        videoActorTags={videoActorTags}
        visibleVideoCount={visibleVideoCount}
        createVideoTitle={createVideoTitle}
        onClearSearch={onClearVideoSearch}
        onCopyPath={onCopyPath}
        onDelete={onDeleteVideo}
        onRename={onRenameVideo}
        onMarkVersion={onMarkVideoVersion}
        onFavoriteToggle={onFavoriteToggle}
        onOpenRating={onOpenRating}
        onOpenTagEditor={onOpenTagEditor}
        onResetProgress={onResetProgress}
        onScroll={onScrollPlaylist}
        onSelect={onSelectVideo}
        onSelectVersion={onSelectVersion}
        onThumbnailError={onThumbnailError}
      />
      <PlaylistPagination
        endLabel={playlistPageEndLabel}
        page={visiblePlaylistPage}
        pageCount={playlistPageCount}
        pageInput={playlistPageInput}
        pageSize={playlistPageSize}
        pageSizeOptions={playlistPageSizeOptions}
        startLabel={playlistPageStartLabel}
        total={visibleVideoCount}
        onCommitPageInput={onCommitPlaylistPageInput}
        onPageInputChange={onPageInputChange}
        onPageSizeChange={onPageSizeChange}
        onRequestPage={onRequestPage}
      />
      </> : null}
        </>
      )}
    </aside>
  );
}
