import { EyeOff, FileQuestion, Heart, Play, RefreshCw, Shuffle, Star, X } from "lucide-react";

import type { HomeQuickCounts } from "./homeCardCandidates";
import { displayHomeVideoName, HomeCardThumbnail } from "./HomeVideoCards";
import { RatingChip, TagChips } from "./MetadataChips";
import type { HomeVideoCard, VideoItem } from "./playerTypes";

export type HomeQuickLibraryPreset = "unwatched" | "favorites" | "unsaved" | "ratedHigh";

type HomeQuickLaunchSectionProps = {
  counts: HomeQuickCounts;
  drawnCard: HomeVideoCard | null;
  hasVideos: boolean;
  onOpenLibraryPreset: (preset: HomeQuickLibraryPreset) => void;
  onDrawUnwatched: () => void;
  onClearDrawnVideo: () => void;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页快捷场景与手气抽片带：
 * 一排直接命中片库高频视图的入口 + 不离开首页的随机挑片预览。
 */
export function HomeQuickLaunchSection({
  counts,
  drawnCard,
  hasVideos,
  onOpenLibraryPreset,
  onDrawUnwatched,
  onClearDrawnVideo,
  onOpenVideo,
  onThumbnailError,
}: HomeQuickLaunchSectionProps) {
  if (!hasVideos) return null;

  const chips: Array<{
    key: HomeQuickLibraryPreset;
    label: string;
    count: number;
    icon: typeof EyeOff;
    visible: boolean;
  }> = [
    { key: "unwatched", label: "未看新片", count: counts.unwatched, icon: EyeOff, visible: true },
    { key: "favorites", label: "收藏未看", count: counts.favoriteUnwatched, icon: Heart, visible: true },
    { key: "unsaved", label: "未刮削待整理", count: counts.unscraped, icon: FileQuestion, visible: counts.unscraped > 0 },
    { key: "ratedHigh", label: "8 分+ 精选", count: counts.ratedHigh, icon: Star, visible: counts.ratedHigh > 0 },
  ];

  return (
    <section className="home-quick-launch" aria-label="快捷入口与随机挑片">
      <div className="home-quick-launch-strip">
        {chips
          .filter((chip) => chip.visible)
          .map((chip) => {
            const Icon = chip.icon;
            return (
              <button
                key={chip.key}
                type="button"
                className="home-quick-chip"
                onClick={() => onOpenLibraryPreset(chip.key)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{chip.label}</span>
                <strong>{chip.count.toLocaleString()}</strong>
              </button>
            );
          })}

        <button
          type="button"
          className={`home-quick-chip is-draw${drawnCard ? " is-active" : ""}`}
          disabled={counts.unwatched === 0}
          onClick={onDrawUnwatched}
          title={counts.unwatched > 0 ? "从片库未看影片里随机抽一部" : "片库里已经没有未看影片"}
        >
          <Shuffle size={14} aria-hidden="true" />
          <span>{drawnCard ? "再抽一部" : "手气挑片"}</span>
        </button>
      </div>

      {drawnCard ? (
        <div className="home-draw-preview" role="region" aria-label="随机抽中的未看影片">
          <button
            type="button"
            className="home-draw-thumb"
            onClick={() => onOpenVideo(drawnCard.video)}
            aria-label={`播放《${displayHomeVideoName(drawnCard.video.name)}》`}
          >
            <HomeCardThumbnail card={drawnCard} onThumbnailError={onThumbnailError} />
          </button>
          <div className="home-draw-copy">
            <span className="home-draw-eyebrow">随机未看推荐</span>
            <strong>{displayHomeVideoName(drawnCard.video.name)}</strong>
            <div className="home-draw-meta">
              {drawnCard.mediaRootLabel ? <span>{drawnCard.mediaRootLabel}</span> : null}
              {drawnCard.seriesTitle ? <span>{drawnCard.seriesTitle}</span> : null}
              <RatingChip rating={drawnCard.rating} comment={drawnCard.ratingComment} />
              <TagChips tags={drawnCard.tags ?? []} actorTags={drawnCard.actorTags} systemTags={[]} limit={4} compact />
            </div>
          </div>
          <div className="home-draw-actions">
            <button type="button" className="primary-button" onClick={() => onOpenVideo(drawnCard.video)}>
              <Play size={15} fill="currentColor" aria-hidden="true" />
              立即播放
            </button>
            <button type="button" className="secondary-button" onClick={onDrawUnwatched} title="换一部未看影片">
              <RefreshCw size={14} aria-hidden="true" />
              换一部
            </button>
            <button
              type="button"
              className="home-draw-close"
              onClick={onClearDrawnVideo}
              aria-label="收起随机推荐"
              title="收起"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
