import { AlertTriangle, CheckCircle2, ChevronDown, FilePenLine, Film, FolderOpen, Heart, Layers, MoreHorizontal, Play, RotateCcw, Scissors, Sparkles, Trash2, Wrench } from "lucide-react";
import { memo, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type SyntheticEvent } from "react";

import { RatingChip, TagChips } from "./MetadataChips";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import { formatFileSize, formatModifiedTime, formatTime } from "./playerFormatUtils";
import type { PlaybackProgress, PlaylistSortMode, VideoItem, VideoStatsStore, VideoVersionRelationMember, VideoVersionRole } from "./playerTypes";
import { createVideoStatsKey, formatNfoReleaseDate, type DuplicatePlaylistVideoMeta } from "./playerUiState";
import type { VideoVersionPlaylistMeta } from "./videoVersionUtils";
import { retryThumbnail } from "./thumbnailScheduler";
import { useVideoThumbnail } from "./useVideoThumbnail";

type PlaylistItemCardProps = {
  duplicateMeta?: DuplicatePlaylistVideoMeta | null;
  versionMeta?: VideoVersionPlaylistMeta | null;
  versionRelationMembers?: VideoVersionRelationMember[];
  progress?: PlaybackProgress;
  isActive: boolean;
  isCompleted: boolean;
  isExpanded: boolean;
  isDeletePending: boolean;
  isFavorite: boolean;
  playlistIndex: number;
  playlistSortMode: PlaylistSortMode;
  videoStats: VideoStatsStore;
  rating?: number;
  ratingComment?: string;
  tags: string[];
  actorTags?: string[];
  systemTags?: string[];
  title: string;
  video: VideoItem;
  localPath?: string | null;
  onRevealInFolder: (video: VideoItem) => void;
  onDelete: (video: VideoItem) => void;
  onRename: (video: VideoItem) => void;
  onScrapeMetadata?: (video: VideoItem) => void;
  metadataScrapeDisabledReason?: string;
  metadataTaskBadge?: MetadataTaskBadge;
  onMarkVersion: (video: VideoItem, role: VideoVersionRole) => void;
  onFavoriteToggle: (video: VideoItem) => void;
  onSetCompleted: (video: VideoItem, completed: boolean) => void;
  onResetProgress: (video: VideoItem) => void;
  onSelect: (video: VideoItem, isActive: boolean) => void;
  onToggleExpanded: (videoId: string) => void;
  onSelectVersion?: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 卡片操作浮层的翻转判定。
 *
 * 必须在"自然向下展开"的状态下量：已经翻上去的浮层量出来永远是上方那份矩形，
 * 展开版本子菜单后就再也回不到下面。先摘掉 flip-up 再按播放列表可视底部决定。
 */
function updateActionMenuPlacement(details: HTMLDetailsElement) {
  const popover = details.querySelector<HTMLElement>(".episode-action-menu-popover");
  const scope = details.closest<HTMLElement>(".playlist") ?? details.parentElement;
  if (!popover || !scope) return;
  popover.classList.remove("flip-up");
  const popoverRect = popover.getBoundingClientRect();
  const scopeRect = scope.getBoundingClientRect();
  popover.classList.toggle("flip-up", popoverRect.bottom > scopeRect.bottom - 4);
}

/** 收起的小菜单里的按钮不参与方向键循环；它自己的 summary 仍然可聚焦。 */
function isVisibleMenuFocusable(element: HTMLElement) {
  const closedDetails = element.closest("details:not([open])");
  if (!closedDetails) return true;
  return element.tagName === "SUMMARY" && element.parentElement === closedDetails;
}

export const PlaylistItemCard = memo(function PlaylistItemCard({
  duplicateMeta,
  versionMeta,
  versionRelationMembers,
  progress,
  isActive,
  isCompleted,
  isExpanded,
  isDeletePending,
  isFavorite,
  playlistIndex,
  playlistSortMode,
  videoStats,
  rating,
  ratingComment,
  tags,
  actorTags,
  systemTags,
  title,
  video,
  localPath,
  onRevealInFolder,
  onDelete,
  onRename,
  onScrapeMetadata,
  metadataScrapeDisabledReason,
  metadataTaskBadge,
  onMarkVersion,
  onFavoriteToggle,
  onSetCompleted,
  onResetProgress,
  onSelect,
  onToggleExpanded,
  onSelectVersion,
  onThumbnailError,
}: PlaylistItemCardProps) {
  const playlistThumbnail = useVideoThumbnail(video);
  const thumbnailUrl = playlistThumbnail.url ?? video.thumbnailUrl;
  const isThumbnailFailed = !thumbnailUrl && playlistThumbnail.status === "failed";
  const thumbnailFailureReason = playlistThumbnail.reason ?? "缩略图生成失败";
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
  const sortMeta = getPlaylistSortMeta(video, videoStats[createVideoStatsKey(video)], playlistSortMode, actorTags, rating);
  const versionTargets = versionRelationMembers?.filter((member) => member.videoId !== video.id) ?? [];
  const detailsId = `episode-details-${video.id}`;
  const actionMenuRef = useRef<HTMLDetailsElement>(null);

  const handlePlaylistSelect = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if ((event.target as HTMLElement).closest(".tag-chip.more")) {
      event.preventDefault();
      onToggleExpanded(video.id);
      return;
    }
    onSelect(video, isActive);
  };

  /** 版本动作会改这条影片的数据：菜单和小菜单都收起来，别让用户对着旧徽标继续点。 */
  const selectVersionRole = (role: VideoVersionRole) => {
    const menu = actionMenuRef.current;
    menu?.querySelector<HTMLDetailsElement>(".episode-version-menu")?.removeAttribute("open");
    menu?.removeAttribute("open");
    onMarkVersion(video, role);
  };

  const handleActionMenuToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const details = event.currentTarget;
    window.requestAnimationFrame(() => {
      if (!details.open) {
        details.querySelector<HTMLDetailsElement>(".episode-version-menu")?.removeAttribute("open");
        return;
      }
      updateActionMenuPlacement(details);
      details.querySelector<HTMLElement>("button:not(:disabled), summary")?.focus();
    });
  };

  const handleVersionMenuToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const actionMenu = event.currentTarget.closest<HTMLDetailsElement>(".episode-action-menu");
    window.requestAnimationFrame(() => {
      // 展开/收起会改变浮层高度：重新量一次，别沿用打开时那次翻转判定。
      if (actionMenu?.open) updateActionMenuPlacement(actionMenu);
    });
  };

  const handlePopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // 收起的小菜单里的按钮不在 Tab 序列里，方向键也要跳过；summary 自己也是可聚焦项。
    const focusables = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), summary'),
    ).filter(isVisibleMenuFocusable);
    if (!focusables.length) return;
    const activeIndex = focusables.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusables[activeIndex < 0 ? 0 : (activeIndex + 1) % focusables.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusables[activeIndex < 0 ? focusables.length - 1 : (activeIndex - 1 + focusables.length) % focusables.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      focusables[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      focusables[focusables.length - 1].focus();
    }
  };

  return (
    <div
      className={`playlist-item ${isActive ? "active" : ""}${isExpanded ? " expanded" : ""}`}
      data-video-id={video.id}
      role="listitem"
      title={title}
    >
      <button
        className="playlist-select"
        type="button"
        aria-current={isActive ? "true" : undefined}
        onClick={handlePlaylistSelect}
      >
        <span
          className={`episode-thumbnail ${thumbnailUrl ? "has-image" : ""} ${isThumbnailFailed ? "is-failed" : ""}`}
          aria-hidden="true"
          title={isThumbnailFailed ? thumbnailFailureReason : undefined}
        >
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
            <span className="episode-thumbnail-fallback">
              <span>{String(playlistIndex + 1).padStart(2, "0")}</span>
              {isThumbnailFailed ? <AlertTriangle size={12} /> : null}
            </span>
          )}
          {effectiveDuration ? <span className="episode-duration">{formatTime(effectiveDuration)}</span> : null}
          {progressPercent ? <span className="episode-watch-progress" style={{ width: `${progressPercent}%` }} /> : null}
          {isActive ? <span className="episode-playing-indicator"><Play size={12} fill="currentColor" /></span> : null}
        </span>
        <span className="episode-main episode-summary">
          <strong className="episode-title">{video.name}</strong>
          <span className="episode-meta-row episode-primary-meta">
            <small className="episode-parent-path">{parentPath}</small>
            {versionMeta ? <span className={`episode-version-badge version-${versionMeta.role}`}>{versionLabel}</span> : null}
            {metadataTaskBadge ? (
              <span className={`metadata-task-badge tone-${metadataTaskBadge.tone}`}>{metadataTaskBadge.label}</span>
            ) : null}
          </span>
          <TagChips tags={tags} actorTags={actorTags} systemTags={systemTags} limit={3} compact />
          {sortMeta ? <small className="episode-sort-meta">{sortMeta}</small> : null}
          {typeof rating === "number" ? <RatingChip rating={rating} /> : null}
        </span>
      </button>
      <div className="episode-card-actions">
        {isCompleted ? (
          <span className="episode-progress">
            <CheckCircle2 size={15} />
            已看完
          </span>
        ) : null}
        <details
          className="episode-action-menu"
          data-dismiss-on-outside
          ref={actionMenuRef}
          onToggle={handleActionMenuToggle}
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
              {onScrapeMetadata ? (
                <button
                  type="button"
                  onClick={() => onScrapeMetadata(video)}
                  disabled={Boolean(metadataScrapeDisabledReason)}
                  title={metadataScrapeDisabledReason || (video.nfoMetadata?.status === "parsed" ? "重新抓取并覆盖同目录 NFO/图片" : "为这部影片抓取 NFO、海报和剧照")}
                >
                  <Sparkles size={15} />
                  {video.nfoMetadata?.status === "parsed" ? "重新刮削元数据" : "刮削元数据"}
                </button>
              ) : null}
            </div>
            <div className="episode-action-group" aria-label="影片版本标记">
              <details className="episode-version-menu" onToggle={handleVersionMenuToggle}>
                <summary title="只给这条影片贴版本标签，不会生成新文件">
                  <Layers size={15} aria-hidden="true" />
                  <span className="episode-version-menu-label">版本标记</span>
                  {versionMeta ? <span className={`episode-version-badge version-${versionMeta.role}`}>{versionLabel}</span> : null}
                  <ChevronDown className="episode-version-menu-caret" size={13} aria-hidden="true" />
                </summary>
                <div className="episode-version-menu-body">
                  <p className="episode-version-menu-hint">仅标记，不生成文件</p>
                  <button type="button" onClick={() => selectVersionRole("edit")} disabled={versionMeta?.role === "edit"}>
                    <Scissors size={15} />标为剪辑版
                  </button>
                  <button type="button" onClick={() => selectVersionRole("restored")} disabled={versionMeta?.role === "restored"}>
                    <Wrench size={15} />标为修复版
                  </button>
                  <button type="button" onClick={() => selectVersionRole("original")} disabled={!versionMeta || versionMeta.role === "original"}>
                    <Film size={15} />恢复为原版
                  </button>
                </div>
              </details>
            </div>
            <div className="episode-action-group">
              <button type="button" onClick={() => onFavoriteToggle(video)}>
                <Heart size={15} fill={isFavorite ? "currentColor" : "none"} />
                {isFavorite ? "取消收藏" : "收藏影片"}
              </button>
              <button type="button" onClick={() => onSetCompleted(video, !isCompleted)}>
                {isCompleted ? <RotateCcw size={15} /> : <CheckCircle2 size={15} />}
                {isCompleted ? "标记为未看完" : "标记为看完"}
              </button>
              <button
                type="button"
                onClick={() => onRevealInFolder(video)}
                disabled={!localPath}
                title={localPath ? `在文件管理器中打开所在文件夹：${localPath}` : "这个媒体库没有配置本机路径，无法定位磁盘文件"}
              >
                <FolderOpen size={15} />打开所在文件夹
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
        <button
          className="episode-expand-toggle"
          type="button"
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          aria-label={`${isExpanded ? "收起" : "展开"}${video.name}详情`}
          onClick={() => onToggleExpanded(video.id)}
        >
          <ChevronDown size={15} />
        </button>
      </div>
      {isExpanded ? (
        <section className="episode-details" id={detailsId} aria-label="影片详细信息">
          <div className="episode-details-grid">
            <div className="episode-detail-block episode-detail-path">
              <span className="episode-detail-label">完整路径</span>
              <span className="episode-detail-value">{video.relativePath}</span>
            </div>
            <div className="episode-detail-block">
              <span className="episode-detail-label">全部标签</span>
              <TagChips tags={tags} actorTags={actorTags} systemTags={systemTags} />
            </div>
            {typeof rating === "number" || ratingComment?.trim() ? (
              <div className="episode-detail-block">
                <span className="episode-detail-label">评分与评价</span>
                <RatingChip rating={rating} comment={ratingComment} />
              </div>
            ) : null}
            {playlistThumbnail.status === "failed" ? (
              <div className="episode-detail-block">
                <span className="episode-detail-label">缩略图</span>
                <span className="episode-detail-value">{thumbnailFailureReason}</span>
                <button className="secondary-button" type="button" onClick={() => retryThumbnail(video.id)}>
                  重试缩略图
                </button>
              </div>
            ) : null}
            {duplicateMeta ? (
              <div className="episode-detail-block">
                <span className="episode-detail-label">重复检测</span>
                <span className={`episode-duplicate-meta severity-${duplicateMeta.severity}`}>
                  第 {duplicateMeta.groupIndex} 组 · {duplicateMeta.severity === "duplicate" ? "高度重复" : "疑似重复"} · {duplicateMeta.groupSize} 个 · {duplicateMeta.reasons.join("、")}
                </span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
});

function getPlaylistSortMeta(video: VideoItem, stats: VideoStatsStore[string] | undefined, mode: PlaylistSortMode, actorTags?: string[], rating?: number) {
  if (mode === "size") return `大小 ${formatFileSize(video.size)}`;
  if (mode === "name") return `文件名 ${video.name}`;
  if (mode === "actor") return `演员 ${actorTags?.length ? actorTags.join("、") : "未知"}`;
  // 未评分也要有明确占位：否则按评分排序时用户看不出这些影片为什么排在后面。
  if (mode === "rating") return typeof rating === "number" ? `评分 ${rating} / 10` : "评分 未评分";
  if (mode === "modified") return `修改时间 ${formatModifiedTime(video.lastModified)}`;
  if (mode === "releaseDate") return `发行日期 ${formatNfoReleaseDate(video.nfoMetadata?.releaseDate) || "未知"}`;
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
