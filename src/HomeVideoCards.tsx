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

export type HomeListCardVariant = "favorite" | "recent";

type HomeListCardProps = {
  card: HomeVideoCard;
  index: number;
  title: string;
  variant?: HomeListCardVariant;
  onOpen: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

// 卡片主标题去掉扩展名：文件名里的 .mp4 只增加视觉噪音，完整片名仍留在悬停 title 里。
function displayVideoName(name: string) {
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
}

// 角标空间只有几十像素：一周内说"3 天前"，更早换成短日期，避免被截成半截年份。
function formatCardTime(value: number) {
  if (Date.now() - value < 7 * 24 * 60 * 60 * 1000) return formatRelativeTime(value);
  const date = new Date(value);
  const isSameYear = date.getFullYear() === new Date().getFullYear();
  return isSameYear
    ? `${date.getMonth() + 1}月${date.getDate()}日`
    : `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function HomeListCard({ card, index, title, variant = "favorite", onOpen, onThumbnailError }: HomeListCardProps) {
  const progress = card.progress;
  const isCompleted = Boolean(progress?.completed);
  const isInProgress = Boolean(progress && !isCompleted && progress.currentTime > 0);
  const progressPercent = Math.min(100, Math.max(0, card.progressPercent));
  const percentLabel = `${Math.max(1, Math.round(progressPercent))}%`;
  const watchedAt = progress?.updatedAt ? formatCardTime(progress.updatedAt) : "";
  // 收藏区回答"这部看到哪了"，最近观看区回答"什么时候看的"：同一张卡用不同的角标口径。
  const badgeLabel = variant === "recent"
    ? watchedAt || "最近"
    : isCompleted
      ? "已看完"
      : isInProgress
        ? percentLabel
        : "待看";
  const badgeTone = isCompleted ? "is-done" : isInProgress ? "is-progress" : "is-idle";
  const metaSuffix = variant === "recent"
    ? isCompleted
      ? "已看完"
      : isInProgress
        ? formatHomeProgressLabel(card)
        : ""
    : watchedAt;
  const hasMeta = Boolean(card.mediaRootLabel || metaSuffix);
  const hasTags = Boolean(card.tags?.length || card.actorTags?.length || card.systemTags?.length);
  const hasRating = typeof card.rating === "number" || Boolean(card.ratingComment?.trim());

  return (
    <button
      className={`home-list-card is-${variant}`}
      type="button"
      onClick={() => onOpen(card.video)}
      title={title}
    >
      <span className="home-list-media">
        <HomeCardThumbnail card={card} fallbackIndex={index} onThumbnailError={onThumbnailError} />
        <span className={`home-list-badge ${badgeTone}`}>{badgeLabel}</span>
        {progress && !isCompleted && progressPercent > 0 ? (
          <span className="home-list-progress" aria-hidden="true">
            <span style={{ width: `${progressPercent}%` }} />
          </span>
        ) : null}
        <span className="home-list-play" aria-hidden="true">
          <Play size={13} fill="currentColor" />
        </span>
      </span>
      <span className="home-list-copy">
        <strong>{displayVideoName(card.video.name)}</strong>
        {hasMeta ? (
          <span className="home-list-meta">
            {card.mediaRootLabel ? <span className="home-list-source">{card.mediaRootLabel}</span> : null}
            {metaSuffix ? <span className="home-list-when">{metaSuffix}</span> : null}
          </span>
        ) : null}
        {hasTags || hasRating ? (
          <span className="home-list-footer">
            <TagChips tags={card.tags ?? []} actorTags={card.actorTags} systemTags={card.systemTags} limit={4} compact />
            <RatingChip rating={card.rating} comment={card.ratingComment} />
          </span>
        ) : null}
      </span>
    </button>
  );
}
