import type { RefObject } from "react";
import { ChevronRight, Clapperboard, ListVideo } from "lucide-react";

import { PlaybackSegmentPanel } from "./PlaybackSegmentPanel";
import { PlaylistArchiveTabs, type PlaylistArchiveTab } from "./PlaylistArchiveTabs";
import { PlaylistPagination } from "./PlaylistPagination";
import { PlaylistTools } from "./PlaylistTools";
import { PlaylistVideoList } from "./PlaylistVideoList";
import type { PlaylistGroupSegment } from "./playlistGrouping";
import type { DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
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
import type { VideoSearchHistoryEntry } from "./videoSearchHistory";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import type { VideoSearchResultViewModel, VideoSearchScope } from "./videoSearchModel";

type PlaylistPanelProps = {
  activeSegmentId: string | null;
  ariaLabel: string;
  activeArchiveTabId: string;
  archiveTabs: PlaylistArchiveTab[];
  currentVideoId: string | null;
  completedSegmentIds: Set<string>;
  duplicatePlaylistMetaByVideoId: Map<string, DuplicatePlaylistVideoMeta>;
  versionPlaylistMetaByVideoId: Map<string, VideoVersionPlaylistMeta>;
  versionRelationMembersByVideoId: ReadonlyMap<string, VideoVersionRelationMember[]>;
  favoriteVideoIds: Set<string>;
  hasLibraryVideos: boolean;
  hasVisibleVideos: boolean;
  isCurrentVideoVisible: boolean;
  isDuplicatePlaylistActive: boolean;
  isVersionPlaylistActive: boolean;
  isTagPlaylistActive: boolean;
  isPlaylistSortReversed: boolean;
  isRatingPlaylistActive: boolean;
  isSearchPending: boolean;
  isVideoDeletePending: boolean;
  mediaRootLocalPathByRootId: ReadonlyMap<string, string>;
  message: string;
  libraryVideoCount: number;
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
  videoStats: VideoStatsStore;
  playlistScopeVideoCount: number;
  videoSearchPage: number;
  videoSearchPageCount: number;
  videoSearchPageSize: number;
  videoSearchResultCount: number;
  videoSearchResults: readonly VideoSearchResultViewModel[];
  videoSearchQuery: string;
  videoSearchScope: VideoSearchScope;
  /** 搜索词命中的演员：结果上方的直达档案入口。 */
  videoSearchActorMatch?: { actorId: string; name: string; videoCount: number } | null;
  onOpenActorArchive?: (actorId: string) => void;
  /** 最近搜索过的关键词（最新在前）：搜索框空着且聚焦时展示。 */
  videoSearchHistory: readonly VideoSearchHistoryEntry[];
  /** 待处理的聚焦请求（0 表示没有）：命令面板 / AI 发起搜索后把焦点送回搜索框。 */
  videoSearchFocusToken: number;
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
  onClearVideoSearchHistory: () => void;
  onSelectVideoSearchHistory: (query: string) => void;
  /** 聚焦请求已处理：父级据此把 token 归零。 */
  onHandleVideoSearchFocusRequest: () => void;
  onOpenVideoSearchResult: (videoId: string) => void;
  onRequestVideoSearchPage: (page: number) => void;
  onClearDuplicatePlaylist: () => void;
  onClearTagPlaylist: () => void;
  onClearVersionPlaylist: () => void;
  onClearRatingPlaylist: () => void;
  onCommitPlaylistPageInput: () => void;
  onRevealInFolder: (video: VideoItem) => void;
  onDeleteVideo: (video: VideoItem) => void;
  onRenameVideo: (video: VideoItem) => void;
  onScrapeVideoMetadata?: (video: VideoItem) => void;
  metadataScrapeDisabledReason?: string;
  metadataTaskBadgeByVideoId?: ReadonlyMap<string, MetadataTaskBadge>;
  onMarkVideoVersion: (video: VideoItem, role: VideoVersionRole) => void;
  onFavoriteToggle: (video: VideoItem) => void;
  onSetCompleted: (video: VideoItem, completed: boolean) => void;
  onPageInputChange: (value: string) => void;
  onPageSizeChange: (pageSize: number) => void;
  onRequestPage: (page: number) => void;
  onResetProgress: (video: VideoItem) => void;
  onScrollPlaylist: () => void;
  onScrollPlaylistToCurrent: () => void;
  onScrollPlaylistToTop: () => void;
  onSelectVideo: (video: VideoItem, isActive: boolean) => void;
  onSelectVersion?: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
  onTogglePlaylistSortDirection: () => void;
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
  currentVideoId,
  completedSegmentIds,
  duplicatePlaylistMetaByVideoId,
  versionPlaylistMetaByVideoId,
  versionRelationMembersByVideoId,
  favoriteVideoIds,
  hasLibraryVideos,
  hasVisibleVideos,
  isCurrentVideoVisible,
  isDuplicatePlaylistActive,
  isVersionPlaylistActive,
  isTagPlaylistActive,
  isPlaylistSortReversed,
  isRatingPlaylistActive,
  isSearchPending,
  isVideoDeletePending,
  mediaRootLocalPathByRootId,
  message,
  libraryVideoCount,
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
  videoStats,
  playlistScopeVideoCount,
  videoSearchPage,
  videoSearchPageCount,
  videoSearchPageSize,
  videoSearchResultCount,
  videoSearchResults,
  videoSearchQuery,
  videoSearchScope,
  videoSearchActorMatch,
  onOpenActorArchive,
  videoSearchHistory,
  videoSearchFocusToken,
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
  onClearVideoSearchHistory,
  onSelectVideoSearchHistory,
  onHandleVideoSearchFocusRequest,
  onOpenVideoSearchResult,
  onRequestVideoSearchPage,
  onClearDuplicatePlaylist,
  onClearTagPlaylist,
  onClearVersionPlaylist,
  onClearRatingPlaylist,
  onCommitPlaylistPageInput,
  onRevealInFolder,
  onDeleteVideo,
  onRenameVideo,
  onScrapeVideoMetadata,
  metadataScrapeDisabledReason,
  metadataTaskBadgeByVideoId,
  onMarkVideoVersion,
  onFavoriteToggle,
  onSetCompleted,
  onPageInputChange,
  onPageSizeChange,
  onRequestPage,
  onResetProgress,
  onScrollPlaylist,
  onScrollPlaylistToCurrent,
  onScrollPlaylistToTop,
  onSelectVideo,
  onSelectVersion,
  onThumbnailError,
  onTogglePlaylistSortDirection,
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
          hasLibraryVideos={hasLibraryVideos}
          hasVisibleVideos={hasVisibleVideos}
          isCurrentVideoVisible={isCurrentVideoVisible}
          isDuplicatePlaylistActive={isDuplicatePlaylistActive}
          isVersionPlaylistActive={isVersionPlaylistActive}
          isTagPlaylistActive={isTagPlaylistActive}
          isPlaylistSortReversed={isPlaylistSortReversed}
          isRatingPlaylistActive={isRatingPlaylistActive}
          playlistFilter={playlistFilter}
          playlistScrollTop={playlistScrollTop}
          playlistSortMode={playlistSortMode}
          playlistSortOptions={playlistSortOptions}
          onChangePlaylistFilter={onChangePlaylistFilter}
          onChangePlaylistSortMode={onChangePlaylistSortMode}
          onClearDuplicatePlaylist={onClearDuplicatePlaylist}
          onClearTagPlaylist={onClearTagPlaylist}
          onClearVersionPlaylist={onClearVersionPlaylist}
          onClearRatingPlaylist={onClearRatingPlaylist}
          onScrollPlaylistToCurrent={onScrollPlaylistToCurrent}
          onScrollPlaylistToTop={onScrollPlaylistToTop}
          onTogglePlaylistSortDirection={onTogglePlaylistSortDirection}
        />
      </div>

      <VideoSearchView
        currentVideoId={currentVideoId}
        isPending={isSearchPending}
        isVisible={Boolean(videoSearchQuery.trim())}
        page={videoSearchPage}
        pageCount={videoSearchPageCount}
        pageSize={videoSearchPageSize}
        query={videoSearchQuery}
        resultCount={videoSearchResultCount}
        results={videoSearchResults}
        scope={videoSearchScope}
        actorMatch={videoSearchActorMatch}
        onOpenActor={onOpenActorArchive}
        searchHistory={videoSearchHistory}
        focusRequestToken={videoSearchFocusToken}
        onChangeQuery={onChangeVideoSearch}
        onClear={onClearVideoSearch}
        onClearSearchHistory={onClearVideoSearchHistory}
        onFocusRequestHandled={onHandleVideoSearchFocusRequest}
        onOpenResult={onOpenVideoSearchResult}
        onRequestPage={onRequestVideoSearchPage}
        onSelectSearchHistory={onSelectVideoSearchHistory}
        onThumbnailError={onThumbnailError}
      />

      {!videoSearchQuery.trim() ? <>
      <PlaylistVideoList
        currentVideoId={currentVideoId}
        duplicatePlaylistMetaByVideoId={duplicatePlaylistMetaByVideoId}
        versionPlaylistMetaByVideoId={versionPlaylistMetaByVideoId}
        versionRelationMembersByVideoId={versionRelationMembersByVideoId}
        favoriteVideoIds={favoriteVideoIds}
        isDuplicatePlaylistActive={isDuplicatePlaylistActive}
        isRatingPlaylistActive={isRatingPlaylistActive}
        isSearchPending={isSearchPending}
        isVideoDeletePending={isVideoDeletePending}
        mediaRootLocalPathByRootId={mediaRootLocalPathByRootId}
        message={message}
        libraryVideoCount={libraryVideoCount}
        pageGroupSegments={pageGroupSegments}
        playlistIndexById={playlistIndexById}
        playlistRef={playlistRef}
        playlistSortMode={playlistSortMode}
        videoStats={videoStats}
        playlistScopeVideoCount={playlistScopeVideoCount}
        progressStore={progressStore}
        totalVideoCount={totalVideoCount}
        videoComments={videoComments}
        videoRatings={videoRatings}
        videoTags={videoTags}
        systemVideoTags={systemVideoTags}
        videoActorTags={videoActorTags}
        visibleVideoCount={visibleVideoCount}
        createVideoTitle={createVideoTitle}
        onClearSearch={onClearVideoSearch}
        onRevealInFolder={onRevealInFolder}
        onDelete={onDeleteVideo}
        onRename={onRenameVideo}
        onScrapeMetadata={onScrapeVideoMetadata}
        metadataScrapeDisabledReason={metadataScrapeDisabledReason}
        metadataTaskBadgeByVideoId={metadataTaskBadgeByVideoId}
        onMarkVersion={onMarkVideoVersion}
        onFavoriteToggle={onFavoriteToggle}
        onSetCompleted={onSetCompleted}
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
