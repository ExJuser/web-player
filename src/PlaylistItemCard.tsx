import { CheckCircle2, Copy, FilePenLine, Heart, MoreHorizontal, Play, RotateCcw, Star, Tags, Trash2 } from "lucide-react";
import { memo, useCallback, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { RatingChip, TagChips } from "./MetadataChips";
import { formatFileSize, formatModifiedTime, formatTime } from "./playerFormatUtils";
import type { PlaybackProgress, PlaylistSortMode, VideoItem, VideoStatsStore, VideoVersionRelationMember } from "./playerTypes";
import type { PlaylistSearchMatch } from "./playerPlaylistSearch";
import { createVideoStatsKey, type DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";

type PlaylistItemCardProps = {
  duplicateMeta?: DuplicatePlaylistVideoMeta | null;
  versionMeta?: VideoVersionPlaylistMeta | null;
  versionRelationMembers?: VideoVersionRelationMember[];
  progress?: PlaybackProgress;
  isActive: boolean;
  isCompleted: boolean;
  isDeletePending: boolean;
  isFavorite: boolean;
  playlistIndex: number;
  playlistSortMode: PlaylistSortMode;
  playlistThumbnailStore: PlaylistThumbnailStore;
  videoStats: VideoStatsStore;
  rating?: number;
  ratingComment?: string;
  searchMatch?: PlaylistSearchMatch;
  searchTerms: string[];
  seriesTitle?: string;
  showVideoMetadata: boolean;
  tags: string[];
  actorTags?: string[];
  systemTags?: string[];
  title: string;
  video: VideoItem;
  localPath?: string | null;
  onCopyPath: (video: VideoItem, localPath: string) => void;
  onDelete: (video: VideoItem) => void;
  onRename: (video: VideoItem) => void;
  onFavoriteToggle: (video: VideoItem) => void;
  onOpenRating: (video: VideoItem) => void;
  onOpenTagEditor: (video: VideoItem) => void;
  onResetProgress: (video: VideoItem) => void;
  onSelect: (video: VideoItem, isActive: boolean) => void;
  onSelectVersion?: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
};

export const PlaylistItemCard = memo(function PlaylistItemCard({
  duplicateMeta,
  versionMeta,
  versionRelationMembers,
  progress,
  isActive,
  isCompleted,
  isDeletePending,
  isFavorite,
  playlistIndex,
  playlistSortMode,
  playlistThumbnailStore,
  videoStats,
  rating,
  ratingComment,
  searchMatch,
  searchTerms,
  seriesTitle,
  showVideoMetadata,
  tags,
  actorTags,
  systemTags,
  title,
  video,
  localPath,
  onCopyPath,
  onDelete,
  onRename,
  onFavoriteToggle,
  onOpenRating,
  onOpenTagEditor,
  onResetProgress,
  onSelect,
  onSelectVersion,
  onThumbnailError,
}: PlaylistItemCardProps) {
  const subscribeToThumbnail = useCallback(
    (listener: () => void) => playlistThumbnailStore.subscribe(video.id, listener),
    [playlistThumbnailStore, video.id],
  );
  const getThumbnailSnapshot = useCallback(
    () => playlistThumbnailStore.get(video.id),
    [playlistThumbnailStore, video.id],
  );
  const playlistThumbnail = useSyncExternalStore(subscribeToThumbnail, getThumbnailSnapshot, getThumbnailSnapshot);
  const thumbnailUrl = playlistThumbnail ? playlistThumbnail.url : video.thumbnailUrl;
  const effectiveDuration = video.duration || progress?.duration || 0;
  const progressPercent = progress?.completed
    ? 100
    : effectiveDuration && progress
      ? Math.min(100, Math.max(0, (progress.currentTime / effectiveDuration) * 100))
      : 0;
  const parentPath = video.relativePath.replace(/\\/gu, "/").split("/").slice(0, -1).pop() || "媒体库";
  const versionLabel = versionMeta
    ? versionMeta.role === "original" ? "原版" : versionMeta.role === "edit" ? "剪辑版" : "修复版"
    : null;
  const sortMeta = getPlaylistSortMeta(video, videoStats[createVideoStatsKey(video)], playlistSortMode);
  const versionTargets = versionRelationMembers?.filter((member) => member.videoId !== video.id) ?? [];

  const handlePopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    if (!buttons.length) return;
    const activeIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      buttons[(activeIndex + 1) % buttons.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      buttons[(activeIndex - 1 + buttons.length) % buttons.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      buttons[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      buttons[buttons.length - 1].focus();
    }
  };

  return (
    <div
      className={`playlist-item ${isActive ? "active" : ""}`}
      data-video-id={video.id}
      role="listitem"
      title={title}
    >
      <button
        className="playlist-select"
        type="button"
        aria-current={isActive ? "true" : undefined}
        onClick={() => onSelect(video, isActive)}
      >
        <span className={`episode-thumbnail ${thumbnailUrl ? "has-image" : ""}`} aria-hidden="true">
          {thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt=""
              decoding="async"
              loading="lazy"
              draggable={false}
              onError={() => onThumbnailError(video.id)}
            />
          ) : (
            <span>{String(playlistIndex + 1).padStart(2, "0")}</span>
          )}
          {effectiveDuration ? <span className="episode-duration">{formatTime(effectiveDuration)}</span> : null}
          {progressPercent ? <span className="episode-watch-progress" style={{ width: `${progressPercent}%` }} /> : null}
          {isActive ? <span className="episode-playing-indicator"><Play size={12} fill="currentColor" /></span> : null}
        </span>
        <span className="episode-main">
          <strong>{highlightSearchTerms(video.name, searchTerms)}</strong>
          <span className="episode-meta-row">
            <small className="episode-parent-path">{parentPath}</small>
            {seriesTitle ? <small className="episode-series">{seriesTitle}</small> : null}
            {versionMeta ? <span className={`episode-version-badge version-${versionMeta.role}`}>{versionLabel}</span> : null}
            {sortMeta ? <small className="episode-sort-meta">{sortMeta}</small> : null}
          </span>
          <TagChips tags={tags} actorTags={actorTags} systemTags={systemTags} compact adaptive />
          {searchMatch?.reasons.length ? <SearchMatchReasons match={searchMatch} /> : null}
          {duplicateMeta ? (
            <small className={`episode-duplicate-meta severity-${duplicateMeta.severity}`}>
              第 {duplicateMeta.groupIndex} 组 · {duplicateMeta.severity === "duplicate" ? "高度重复" : "疑似重复"} · {duplicateMeta.groupSize} 个 · {duplicateMeta.reasons.join("、")}
            </small>
          ) : null}
          {showVideoMetadata && typeof rating === "number" ? <RatingChip rating={rating} comment={ratingComment} /> : null}
          {isCompleted ? (
            <span className="episode-progress compact">
              <CheckCircle2 size={15} />
              已看完
            </span>
          ) : null}
        </span>
      </button>
      {isCompleted ? (
        <span className="episode-progress">
          <CheckCircle2 size={15} />
          已看完
        </span>
      ) : null}
      <details
        className="episode-action-menu"
        data-dismiss-on-outside
        onToggle={(event) => {
          const details = event.currentTarget;
          window.requestAnimationFrame(() => {
            const popover = details.querySelector<HTMLElement>(".episode-action-menu-popover");
            const scope = details.closest<HTMLElement>(".playlist") ?? details.parentElement;
            if (popover && scope) {
              const popoverRect = popover.getBoundingClientRect();
              const scopeRect = scope.getBoundingClientRect();
              popover.classList.toggle("flip-up", popoverRect.bottom > scopeRect.bottom - 4);
            }
            if (details.open) {
              details.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
            }
          });
        }}
      >
        <summary aria-label="影片操作" title="影片操作"><MoreHorizontal size={17} /></summary>
        <div className="episode-action-menu-popover" onKeyDown={handlePopoverKeyDown}>
          <div className="episode-action-group">
            {versionTargets.length && onSelectVersion ? (
              <div className="episode-version-shortcuts" aria-label="同源版本快捷入口">
                {versionTargets.map((member) => (
                  <button type="button" key={member.videoId} onClick={() => onSelectVersion(member.videoId)}>
                    <Play size={15} />跳转到{member.role === "original" ? "原版" : member.role === "edit" ? "剪辑版" : "修复版"}{member.sequence > 1 ? ` ${member.sequence}` : ""}
                  </button>
                ))}
              </div>
            ) : null}
            <button type="button" onClick={() => onRename(video)}><FilePenLine size={15} />重命名影片</button>
            <button type="button" onClick={() => onFavoriteToggle(video)}>
              <Heart size={15} fill={isFavorite ? "currentColor" : "none"} />
              {isFavorite ? "取消收藏" : "收藏影片"}
            </button>
            {showVideoMetadata ? (
              <button type="button" onClick={() => onOpenRating(video)}>
                <Star size={15} fill={typeof rating === "number" ? "currentColor" : "none"} />
                {typeof rating === "number" ? `修改评分 · ${rating}` : "给影片评分"}
              </button>
            ) : null}
            <button type="button" onClick={() => onOpenTagEditor(video)}>
              <Tags size={15} />编辑标签 / 演员
            </button>
            <button type="button" onClick={() => localPath && onCopyPath(video, localPath)} disabled={!localPath} title={localPath ? "复制完整磁盘路径" : "该影片未配置可用的本机路径"}>
              <Copy size={15} />复制完整路径
            </button>
          </div>
          <div className="episode-action-group danger">
            <button type="button" onClick={() => onResetProgress(video)} disabled={!progress}>
              <RotateCcw size={15} />清除进度
            </button>
            <button className="danger" type="button" onClick={() => onDelete(video)} disabled={isDeletePending}>
              <Trash2 size={15} />删除磁盘文件
            </button>
          </div>
        </div>
      </details>
    </div>
  );
});

function getPlaylistSortMeta(video: VideoItem, stats: VideoStatsStore[string] | undefined, mode: PlaylistSortMode) {
  if (mode === "size") return `大小 ${formatFileSize(video.size)}`;
  if (mode === "name") return `文件名 ${video.name}`;
  if (mode === "path") return `路径 ${video.relativePath}`;
  if (mode === "modified") return `修改时间 ${formatModifiedTime(video.lastModified)}`;
  if (mode === "playedDuration") return `播放时长 ${formatTime(stats?.totalPlayedSeconds ?? 0)}`;
  if (mode === "playIntensity") {
    const duration = stats?.durationSeconds || video.duration || 0;
    const intensity = duration > 0 ? (stats?.totalPlayedSeconds ?? 0) / duration : 0;
    return `播放强度 ${Math.round(intensity * 100)}%`;
  }
  if (mode === "playCount") return `播放次数 ${stats?.playCount ?? 0} 次`;
  if (mode === "emissionCount") return `发射次数 ${stats?.emissionCount ?? 0} 次`;
  return null;
}

function highlightSearchTerms(text: string, terms: string[]) {
  const escapedTerms = terms
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (!escapedTerms.length) return text;

  const parts = text.split(new RegExp(`(${escapedTerms.join("|")})`, "giu"));
  return parts.map((part, index) => index % 2 ? <mark key={`${part}:${index}`}>{part}</mark> : part);
}

function SearchMatchReasons({ match }: { match: PlaylistSearchMatch }) {
  const visibleReasons = match.reasons.slice(0, 2);
  const hiddenCount = match.reasons.length - visibleReasons.length;
  const title = match.reasons.map((reason) => `${reason.label}：${reason.value}`).join("\n");

  return (
    <small className="playlist-search-reasons" title={title}>
      {visibleReasons.map((reason) => (
        <span key={`${reason.field}:${reason.value}`}><b>{reason.label}</b> · {reason.value}</span>
      ))}
      {hiddenCount ? <span>+{hiddenCount}</span> : null}
    </small>
  );
}
