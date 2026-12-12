import { Film, Play } from "lucide-react";

import { baseNameWithoutExtension } from "./mediaPathUtils";
import { RatingChip, TagChips } from "./MetadataChips";
import { formatHomeProgressLabel, formatRelativeTime } from "./playerFormatUtils";
import { useVideoThumbnail } from "./useVideoThumbnail";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import { extractFilenameAvid } from "./videoAvidCore.mjs";

type HomeCardThumbnailProps = {
  card: HomeVideoCard;
  fallbackIndex?: number;
  thumbnailUrlOverride?: string | null;
  onThumbnailError: (videoId: string) => void;
};

export function HomeCardThumbnail({ card, fallbackIndex, thumbnailUrlOverride, onThumbnailError }: HomeCardThumbnailProps) {
  const { status, url, reason } = useVideoThumbnail(card.video);
  const thumbnailUrl = thumbnailUrlOverride ?? url;
  const isLoading = !thumbnailUrl && (status === "idle" || status === "loading");
  const isFailed = !thumbnailUrl && status === "failed";
  const avid = extractFilenameAvid(card.video.name);
  const shortTitle = baseNameWithoutExtension(card.video.name);

  return (
    <span
      className={`home-card-thumbnail ${thumbnailUrl ? "has-image" : ""} ${isLoading ? "is-loading" : ""} ${isFailed ? "is-failed" : ""}`}
      aria-hidden="true"
      title={isFailed ? (reason ?? "缩略图生成失败") : undefined}
    >
      {thumbnailUrl ? (
        <img
          src={thumbnailUrl}
          alt=""
          draggable={false}
          onError={() => onThumbnailError(card.video.id)}
        />
      ) : (
        <span className="home-card-thumbnail-fallback">
          {typeof fallbackIndex === "number" ? (
            <span className="home-card-thumbnail-index">{String(fallbackIndex + 1).padStart(2, "0")}</span>
          ) : (
            <Film size={18} aria-hidden="true" />
          )}
          <span className="home-card-thumbnail-caption">{avid || shortTitle}</span>
        </span>
      )}
    </span>
  );
}

// 卡片主标题去掉扩展名：文件名里的 .mp4 只增加视觉噪音，完整片名仍留在悬停 title 里。
export function displayHomeVideoName(name: string) {
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
}

// 角标空间只有几十像素：一周内说"3 天前"，更早换成短日期，避免被截成半截年份。
export function formatHomeCardTime(value: number) {
  if (Date.now() - value < 7 * 24 * 60 * 60 * 1000) return formatRelativeTime(value);
  const date = new Date(value);
  const isSameYear = date.getFullYear() === new Date().getFullYear();
  return isSameYear
    ? `${date.getMonth() + 1}月${date.getDate()}日`
    : `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export type HomeStripCardMode = "recentAdd" | "inProgress" | "favorite" | "recent";

type HomeStripCardProps = {
  card: HomeVideoCard;
  index: number;
  title: string;
  mode: HomeStripCardMode;
  onOpen: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页横向轨道统一小卡：16:9 封面置顶 + 角标/进度条 + 单行标题与来源元信息。
 * 最近入库、还在看、收藏未看、最近观看共用同一卡片骨架，靠 mode 切换角标与副文案口径。
 */
export function HomeStripCard({ card, index, title, mode, onOpen, onThumbnailError }: HomeStripCardProps) {
  const progress = card.progress;
  const isCompleted = Boolean(progress?.completed);
  const isInProgress = Boolean(progress && !isCompleted && progress.currentTime > 0);
  const progressPercent = Math.min(100, Math.max(0, card.progressPercent));
  const percentLabel = `${Math.max(1, Math.round(progressPercent))}%`;
  const watchedAt = progress?.updatedAt ? formatHomeCardTime(progress.updatedAt) : "";
  const addedAt = card.video.lastModified > 0 ? formatHomeCardTime(card.video.lastModified) : "";

  const badgeLabel = mode === "recent"
    ? watchedAt || "最近"
    : mode === "recentAdd"
      ? isCompleted
        ? "已看完"
        : isInProgress
          ? percentLabel
          : "未看"
      : isCompleted
        ? "已看完"
        : isInProgress
          ? percentLabel
          : "待看";
  const badgeTone = isCompleted ? "is-done" : isInProgress ? "is-progress" : "is-idle";

  const metaPrimary = mode === "recentAdd"
    ? addedAt ? `${addedAt}入库` : card.mediaRootLabel || ""
    : mode === "inProgress"
      ? formatHomeProgressLabel(card)
      : mode === "recent"
        ? isCompleted
          ? "已看完"
          : isInProgress
            ? formatHomeProgressLabel(card)
            : watchedAt
        : watchedAt || (addedAt ? `${addedAt}入库` : "");

  const hasTagsOrRating = Boolean(
    card.actorTags?.length || card.tags?.length || typeof card.rating === "number",
  );

  return (
    <button
      className={`home-strip-card is-${mode}`}
      type="button"
      onClick={() => onOpen(card.video)}
      title={title}
    >
      <span className="home-strip-media">
        <HomeCardThumbnail card={card} fallbackIndex={index} onThumbnailError={onThumbnailError} />
        <span className={`home-list-badge ${badgeTone}`}>{badgeLabel}</span>
        {progress && !isCompleted && progressPercent > 0 ? (
          <span className="home-list-progress" aria-hidden="true">
            <span style={{ width: `${progressPercent}%` }} />
          </span>
        ) : null}
        <span className="home-list-play" aria-hidden="true">
          <Play size={14} fill="currentColor" />
        </span>
      </span>
      <span className="home-strip-copy">
        <strong className="home-strip-title">{displayHomeVideoName(card.video.name)}</strong>
        <span className="home-strip-meta">
          {card.mediaRootLabel ? <span className="home-strip-source">{card.mediaRootLabel}</span> : null}
          {metaPrimary ? <span className="home-strip-detail">{metaPrimary}</span> : null}
        </span>
        {hasTagsOrRating ? (
          <span className="home-strip-footer">
            <TagChips tags={card.tags ?? []} actorTags={card.actorTags} systemTags={[]} limit={2} compact />
            <RatingChip rating={card.rating} />
          </span>
        ) : null}
      </span>
    </button>
  );
}
