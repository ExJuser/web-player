import { AlertTriangle, Film, Heart, Info, Play, RefreshCw, Star } from "lucide-react";
import { memo, useEffect, useState } from "react";

import { getLibraryScrapeState } from "./libraryBrowse";
import { baseNameWithoutExtension } from "./mediaPathUtils";
import { TagChips } from "./MetadataChips";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import { formatTime } from "./playerFormatUtils";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import { retryThumbnail } from "./thumbnailScheduler";
import { useVideoThumbnail } from "./useVideoThumbnail";
import { extractFilenameAvid } from "./videoAvidCore.mjs";

type LibraryVideoCardProps = {
  card: HomeVideoCard;
  isFavorite: boolean;
  metadataTaskBadge?: MetadataTaskBadge;
  onOpen: (video: VideoItem) => void;
  onOpenDetail: (video: VideoItem) => void;
  onToggleFavorite: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

export const LibraryVideoCard = memo(function LibraryVideoCard({
  card,
  isFavorite,
  metadataTaskBadge,
  onOpen,
  onOpenDetail,
  onToggleFavorite,
  onThumbnailError,
}: LibraryVideoCardProps) {
  const { video } = card;
  const thumbnail = useVideoThumbnail(video);
  const [isPosterFailed, setIsPosterFailed] = useState(false);

  useEffect(() => {
    setIsPosterFailed(false);
  }, [video.id, video.posterUrl]);

  const posterUrl = isPosterFailed ? "" : video.posterUrl ?? "";
  const thumbnailUrl = thumbnail.url ?? video.thumbnailUrl ?? "";
  const imageUrl = posterUrl || thumbnailUrl;
  const isThumbnailFailed = !imageUrl && thumbnail.status === "failed";
  const fileName = baseNameWithoutExtension(video.name);
  const avid = extractFilenameAvid(video.name);
  const actorLabel = (card.actorTags ?? []).slice(0, 2).join(" / ");
  const metaLine = [avid, actorLabel].filter(Boolean).join(" · ") || card.mediaRootLabel || card.seriesTitle || "";
  const duration = video.duration || card.progress?.duration || 0;
  const progressPercent = Number.isFinite(card.progressPercent) ? Math.max(0, Math.min(100, card.progressPercent)) : 0;
  const scrapeState = getLibraryScrapeState(video);
  const scrapeBadge = metadataTaskBadge
    ?? (scrapeState === "invalid" ? { label: "NFO 异常", tone: "failed" as const } : undefined);

  const handleImageError = () => {
    // 海报坏了先退回截帧；截帧也坏了再走统一的失败上报（调度器会先自动修复一次）。
    if (posterUrl) {
      setIsPosterFailed(true);
      return;
    }
    onThumbnailError(video.id);
  };

  return (
    <article className="library-card" data-video-id={video.id}>
      <button
        className="library-card-open"
        type="button"
        onClick={() => onOpen(video)}
        aria-label={`播放《${fileName}》`}
      >
        <span className={`library-card-media${imageUrl ? " has-image" : ""}`}>
          {imageUrl ? (
            <img
              src={imageUrl}
              alt=""
              decoding="async"
              loading="lazy"
              draggable={false}
              onError={handleImageError}
            />
          ) : (
            <span className="library-card-fallback">
              <Film size={28} aria-hidden="true" />
              <small>{isThumbnailFailed ? "缩略图失败" : avid || "暂无封面"}</small>
            </span>
          )}
          {scrapeBadge ? (
            <span className={`metadata-task-badge tone-${scrapeBadge.tone} library-card-badge`}>{scrapeBadge.label}</span>
          ) : null}
          {isThumbnailFailed ? (
            <span className="library-card-image-warning" title={thumbnail.reason ?? "缩略图生成失败"}>
              <AlertTriangle size={13} aria-hidden="true" />
            </span>
          ) : null}
          {duration ? <span className="library-card-duration">{formatTime(duration)}</span> : null}
          {progressPercent > 0 ? (
            <span className="library-card-progress" aria-hidden="true">
              <span style={{ width: `${progressPercent}%` }} />
            </span>
          ) : null}
          <span className="library-card-hover-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
        </span>
        <span className="library-card-copy">
          <strong className="library-card-title" title={fileName}>{fileName}</strong>
          {metaLine ? <span className="library-card-meta">{metaLine}</span> : null}
          <TagChips
            actorTags={card.actorTags}
            compact
            limit={2}
            systemTags={card.systemTags}
            tags={card.tags ?? []}
          />
          <span className="library-card-stats">
            {typeof card.rating === "number" ? (
              <span className="library-card-rating"><Star size={12} aria-hidden="true" />{card.rating}</span>
            ) : null}
            {card.progress ? (
              <small>{card.progress.completed || progressPercent >= 100 ? "已看完" : `看到 ${Math.round(progressPercent)}%`}</small>
            ) : null}
          </span>
        </span>
      </button>
      <div className="library-card-actions">
        <button
          className={`library-card-action${isFavorite ? " is-favorite" : ""}`}
          type="button"
          aria-pressed={isFavorite}
          aria-label={isFavorite ? "取消收藏" : "收藏"}
          title={isFavorite ? "取消收藏" : "收藏"}
          onClick={() => onToggleFavorite(video)}
        >
          <Heart fill={isFavorite ? "currentColor" : "none"} size={15} aria-hidden="true" />
        </button>
        {isThumbnailFailed ? (
          <button
            className="library-card-action"
            type="button"
            aria-label="重试缩略图"
            title={thumbnail.reason ?? "重试缩略图"}
            onClick={() => retryThumbnail(video.id)}
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
        ) : null}
        <button
          className="library-card-action"
          type="button"
          aria-label="查看影片详情"
          title="查看影片详情"
          onClick={() => onOpenDetail(video)}
        >
          <Info size={15} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
});
