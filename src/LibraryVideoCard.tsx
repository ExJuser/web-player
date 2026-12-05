import { AlertTriangle, Film, Heart, Info, Play, RefreshCw, Star } from "lucide-react";
import { memo, useEffect, useRef, useState, type RefObject } from "react";

import { getLibraryScrapeState } from "./libraryBrowse";
import { baseNameWithoutExtension } from "./mediaPathUtils";
import { TagChips } from "./MetadataChips";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import { formatTime } from "./playerFormatUtils";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import { formatNfoReleaseDate } from "./playerUiState";
import { retryThumbnail } from "./thumbnailScheduler";
import { useVideoThumbnail } from "./useVideoThumbnail";
import { extractFilenameAvid } from "./videoAvidCore.mjs";
import { formatVideoScore } from "./videoScore";

type LibraryVideoCardProps = {
  card: HomeVideoCard;
  isFavorite: boolean;
  metadataTaskBadge?: MetadataTaskBadge;
  /** 片库滚动容器：缩略图按它提前 700px 预取，而不是等卡片已经露出来才加载。 */
  scrollRoot?: RefObject<HTMLElement | null>;
  onOpen: (video: VideoItem) => void;
  onOpenDetail: (video: VideoItem) => void;
  onToggleFavorite: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

export const LibraryVideoCard = memo(function LibraryVideoCard({
  card,
  isFavorite,
  metadataTaskBadge,
  scrollRoot,
  onOpen,
  onOpenDetail,
  onToggleFavorite,
  onThumbnailError,
}: LibraryVideoCardProps) {
  const { video } = card;
  const mediaRef = useRef<HTMLSpanElement | null>(null);
  const [isMediaNear, setIsMediaNear] = useState(false);
  const thumbnail = useVideoThumbnail(video, { enabled: isMediaNear });
  const [isPosterFailed, setIsPosterFailed] = useState(false);

  useEffect(() => {
    setIsPosterFailed(false);
  }, [video.id, video.posterUrl]);

  // 无限加载会把已加载但还在屏外的卡片留在 DOM 里。只有靠近视口才登记缩略图需求，
  // 否则滚几屏就会把几百张图一次性塞进后台队列。
  useEffect(() => {
    if (isMediaNear) return;
    const element = mediaRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setIsMediaNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setIsMediaNear(true);
      observer.disconnect();
    }, { root: scrollRoot?.current ?? null, rootMargin: "700px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [isMediaNear, scrollRoot]);

  const posterUrl = isPosterFailed ? "" : video.posterUrl ?? "";
  const thumbnailUrl = thumbnail.url ?? video.thumbnailUrl ?? "";
  const imageUrl = posterUrl || thumbnailUrl;
  const isThumbnailFailed = !imageUrl && thumbnail.status === "failed";
  const isMediaPending = isMediaNear && !imageUrl
    && (thumbnail.status === "idle" || thumbnail.status === "loading");
  const fileName = baseNameWithoutExtension(video.name);
  const avid = extractFilenameAvid(video.name);
  const actorLabel = (card.actorTags ?? []).slice(0, 2).join(" / ");
  const metaLine = [avid, actorLabel].filter(Boolean).join(" · ") || card.mediaRootLabel || card.seriesTitle || "";
  const duration = video.duration || card.progress?.duration || 0;
  const releaseDate = formatNfoReleaseDate(video.nfoMetadata?.releaseDate);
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
        <span className={`library-card-media${imageUrl && isMediaNear ? " has-image" : ""}`} ref={mediaRef}>
          {!isMediaNear || isMediaPending ? (
            <span className="library-card-media-pending" aria-hidden="true" />
          ) : imageUrl ? (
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
              <span className="library-card-fallback-sprockets" aria-hidden="true" />
              <span className="library-card-fallback-code">{avid || card.mediaRootLabel || "LOCAL"}</span>
              <strong className="library-card-fallback-title">{fileName}</strong>
              <span className="library-card-fallback-foot">
                <Film size={13} aria-hidden="true" />
                <small>{isThumbnailFailed ? "缩略图失败" : (card.mediaRootLabel || "待生成封面")}</small>
              </span>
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
          {releaseDate ? (
            <span className="library-card-release" title={`发行日期 ${releaseDate}`}>{releaseDate}</span>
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
              <span className="library-card-rating"><Star size={12} aria-hidden="true" />{formatVideoScore(card.rating)}</span>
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
