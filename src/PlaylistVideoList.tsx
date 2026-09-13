import { useCallback, useState, type Ref } from "react";

import { PlaylistEmptyState } from "./PlaylistEmptyState";
import { PlaylistItemCard } from "./PlaylistItemCard";
import type {
  ProgressStore,
  PlaylistSortMode,
  VideoCommentStore,
  VideoItem,
  VideoRatingStore,
  VideoTagStore,
  VideoVersionRelationMember,
  VideoVersionRole,
} from "./playerTypes";
import { formatPlaylistGroupCountLabel, type PlaylistGroupSegment } from "./playlistGrouping";
import type { DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import { joinLocalFilePath } from "./mediaPathUtils";

type PlaylistVideoListProps = {
  currentVideoId: string | null;
  duplicatePlaylistMetaByVideoId: Map<string, DuplicatePlaylistVideoMeta>;
  versionPlaylistMetaByVideoId: Map<string, VideoVersionPlaylistMeta>;
  versionRelationMembersByVideoId: ReadonlyMap<string, VideoVersionRelationMember[]>;
  favoriteVideoIds: Set<string>;
  homeMediaModeLabel: string;
  isDuplicatePlaylistActive: boolean;
  isRatingPlaylistActive: boolean;
  isSearchPending: boolean;
  isPlaylistSeriesMode: boolean;
  isVideoDeletePending: boolean;
  mediaRootLocalPathByRootId: ReadonlyMap<string, string>;
  message: string;
  modeFilteredVideoCount: number;
  pageGroupSegments: PlaylistGroupSegment[];
  playlistIndexById: Map<string, number>;
  playlistSortMode: PlaylistSortMode;
  playlistThumbnailStore: PlaylistThumbnailStore;
  videoStats: import("./playerTypes").VideoStatsStore;
  playlistRef: Ref<HTMLDivElement>;
  playlistScopeVideoCount: number;
  progressStore: ProgressStore;
  seriesTitleByVideoId: Map<string, string>;
  showVideoMetadata: boolean;
  totalVideoCount: number;
  videoComments: VideoCommentStore;
  videoRatings: VideoRatingStore;
  videoTags: VideoTagStore;
  systemVideoTags: VideoTagStore;
  videoActorTags: Record<string, string[]>;
  visibleVideoCount: number;
  createVideoTitle: (video: VideoItem) => string;
  onCopyPath: (video: VideoItem, localPath: string) => void;
  onDelete: (video: VideoItem) => void;
  onRename: (video: VideoItem) => void;
  onMarkVersion: (video: VideoItem, role: VideoVersionRole) => void;
  onClearSearch: () => void;
  onFavoriteToggle: (video: VideoItem) => void;
  onOpenRating: (video: VideoItem) => void;
  onOpenTagEditor: (video: VideoItem) => void;
  onResetProgress: (video: VideoItem) => void;
  onScroll: () => void;
  onSelect: (video: VideoItem, isActive: boolean) => void;
  onSelectVersion?: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
};

export function PlaylistVideoList({
  currentVideoId,
  duplicatePlaylistMetaByVideoId,
  versionPlaylistMetaByVideoId,
  versionRelationMembersByVideoId,
  favoriteVideoIds,
  homeMediaModeLabel,
  isDuplicatePlaylistActive,
  isRatingPlaylistActive,
  isSearchPending,
  isPlaylistSeriesMode,
  isVideoDeletePending,
  mediaRootLocalPathByRootId,
  message,
  modeFilteredVideoCount,
  pageGroupSegments,
  playlistIndexById,
  playlistSortMode,
  playlistThumbnailStore,
  videoStats,
  playlistRef,
  playlistScopeVideoCount,
  progressStore,
  seriesTitleByVideoId,
  showVideoMetadata,
  totalVideoCount,
  videoComments,
  videoRatings,
  videoTags,
  systemVideoTags,
  videoActorTags,
  visibleVideoCount,
  createVideoTitle,
  onCopyPath,
  onDelete,
  onRename,
  onMarkVersion,
  onClearSearch,
  onFavoriteToggle,
  onOpenRating,
  onOpenTagEditor,
  onResetProgress,
  onScroll,
  onSelect,
  onSelectVersion,
  onThumbnailError,
}: PlaylistVideoListProps) {
  const [expandedVideoIds, setExpandedVideoIds] = useState<Set<string>>(new Set());
  const toggleExpanded = useCallback((videoId: string) => {
    setExpandedVideoIds((current) => current.has(videoId) ? new Set() : new Set([videoId]));
  }, []);

  return (
    <div
      className="playlist"
      id="player-playlist-results"
      ref={playlistRef}
      role={pageGroupSegments.length ? "list" : undefined}
      aria-busy={isSearchPending}
      aria-label="播放列表"
      onScroll={onScroll}
    >
      {pageGroupSegments.map((segment) => {
        const duplicateMeta = segment.group.duplicateMeta;
        const continuationSuffix = segment.isContinuation ? "（续）" : "";
        const countLabel = formatPlaylistGroupCountLabel(segment);
        if (duplicateMeta) {
          const severityLabel = duplicateMeta.severity === "duplicate" ? "高度重复" : "疑似重复";
          return (
            <div className={`playlist-series-group playlist-duplicate-group severity-${duplicateMeta.severity}`} key={segment.key} role="group" aria-label={`重复组 ${duplicateMeta.groupIndex}${continuationSuffix}，${severityLabel}，${countLabel}`}>
              <div className="playlist-series-group-heading playlist-duplicate-group-heading">
                <strong><span aria-hidden="true">{duplicateMeta.groupIndex}</span>重复组{continuationSuffix}</strong>
                <span>{severityLabel} · {countLabel}</span>
              </div>
              {segment.videos.map((video) => renderVideo(video))}
            </div>
          );
        }
        if (segment.group.actorName) {
          const actorName = segment.group.actorName;
          return (
            <div className="playlist-series-group playlist-actor-group" key={segment.key} role="group" aria-label={`演员 ${actorName}${continuationSuffix}，${countLabel}`}>
              <div className="playlist-series-group-heading">
                <strong><span className="playlist-group-kind">演员</span>{actorName}{continuationSuffix}</strong>
                <span>{countLabel}</span>
              </div>
              {segment.videos.map((video) => renderVideo(video))}
            </div>
          );
        }
        if (segment.group.videos.length > 1) {
          const code = segment.group.code;
          return (
            <div className="playlist-series-group" key={segment.key} role="group" aria-label={`${code} 系列${continuationSuffix}，${countLabel}`}>
              <div className="playlist-series-group-heading"><strong>{code} 系列{continuationSuffix}</strong><span>{countLabel}</span></div>
              {segment.videos.map((video) => renderVideo(video))}
            </div>
          );
        }
        return renderVideo(segment.videos[0]);

        function renderVideo(video: VideoItem) {
        const isActive = video.id === currentVideoId;
        const progress = progressStore[video.id];
        const isCompleted = Boolean(progress?.completed);
        const playlistIndex = playlistIndexById.get(video.id) ?? 0;
        const isFavorite = favoriteVideoIds.has(video.id);
        const seriesTitle = isPlaylistSeriesMode ? seriesTitleByVideoId.get(video.id) : "";
        const duplicateMeta = isDuplicatePlaylistActive ? duplicatePlaylistMetaByVideoId.get(video.id) : null;
        const versionMeta = versionPlaylistMetaByVideoId.get(video.id) ?? null;
        const rating = videoRatings[video.id];
        const ratingComment = videoComments[video.id];
        const tags = videoTags[video.id] ?? [];
        const localPath = video.mediaRootId ? joinLocalFilePath(mediaRootLocalPathByRootId.get(video.mediaRootId), video.relativePath) : null;

        return (
          <PlaylistItemCard
            key={video.id}
            duplicateMeta={duplicateMeta}
            versionMeta={versionMeta}
            versionRelationMembers={versionRelationMembersByVideoId.get(video.id)}
            progress={progress}
            isActive={isActive}
            isCompleted={isCompleted}
            isExpanded={expandedVideoIds.has(video.id)}
            isDeletePending={isVideoDeletePending}
            isFavorite={isFavorite}
            playlistIndex={playlistIndex}
            playlistSortMode={playlistSortMode}
            playlistThumbnailStore={playlistThumbnailStore}
            videoStats={videoStats}
            rating={rating}
            ratingComment={ratingComment}
            seriesTitle={seriesTitle}
            showVideoMetadata={showVideoMetadata}
            tags={tags}
            systemTags={systemVideoTags[video.id]}
            actorTags={videoActorTags[video.id]}
            title={createVideoTitle(video)}
            video={video}
            localPath={localPath}
            onCopyPath={onCopyPath}
            onDelete={onDelete}
            onRename={onRename}
            onMarkVersion={onMarkVersion}
            onFavoriteToggle={onFavoriteToggle}
            onOpenRating={onOpenRating}
            onOpenTagEditor={onOpenTagEditor}
            onResetProgress={onResetProgress}
            onSelect={onSelect}
            onToggleExpanded={toggleExpanded}
            onSelectVersion={onSelectVersion}
            onThumbnailError={onThumbnailError}
          />
        );
        }
      })}
      <PlaylistEmptyState
        homeMediaModeLabel={homeMediaModeLabel}
        isDuplicatePlaylistActive={isDuplicatePlaylistActive}
        isSearchPending={isSearchPending}
        isRatingPlaylistActive={isRatingPlaylistActive}
        message={message}
        modeFilteredVideoCount={modeFilteredVideoCount}
        playlistScopeVideoCount={playlistScopeVideoCount}
        searchQuery=""
        totalVideoCount={totalVideoCount}
        visibleVideoCount={visibleVideoCount}
        onClearSearch={onClearSearch}
      />
    </div>
  );
}

