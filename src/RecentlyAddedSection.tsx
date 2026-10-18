import { HomeCardThumbnail } from "./HomeVideoCards";
import { RatingChip, TagChips } from "./MetadataChips";
import type { HomeVideoCard, VideoItem } from "./playerTypes";

type RecentlyAddedSectionProps = {
  cards: HomeVideoCard[];
  totalCount: number;
  unwatchedCount: number;
  periodDays: number;
  formatFileSize: (bytes: number) => string;
  formatRelativeTime: (value: number) => string;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
};

// 探索概览的"近期新增"：按文件时间排列最近进入片库的影片。
// 数量与未看数按整个时间线范围统计，卡片只展示前几部，避免首屏被长列表占满。
export function RecentlyAddedSection({
  cards,
  totalCount,
  unwatchedCount,
  periodDays,
  formatFileSize,
  formatRelativeTime,
  onOpenVideo,
  onThumbnailError,
}: RecentlyAddedSectionProps) {
  if (!cards.length) return null;

  const latestLabel = formatRelativeTime(cards[0].video.lastModified);

  return (
    <section className="recently-added-section explore-ledger-section" aria-labelledby="recently-added-title">
      <header className="explore-section-heading">
        <div>
          <span className="explore-section-eyebrow">New arrivals</span>
          <h2 id="recently-added-title">近期新增</h2>
          <p>近 {periodDays} 天按文件时间进入片库的影片；卡片只展示最新 {cards.length} 部。</p>
        </div>
        <span className="special-insight-subtle">最新 {cards.length} 部</span>
      </header>

      <dl className="recently-added-summary" aria-label="近期新增统计">
        <div><dt>本期新增</dt><dd>{totalCount} 部</dd></div>
        <div><dt>尚未观看</dt><dd>{unwatchedCount} 部</dd></div>
        <div><dt>最新文件时间</dt><dd>{latestLabel}</dd></div>
      </dl>

      <div className="recently-added-list">
        {cards.map((card, index) => {
          const metaParts = [
            formatRelativeTime(card.video.lastModified),
            formatFileSize(card.video.size),
          ];
          if (card.progress?.completed) metaParts.push("已看完");
          return (
            <button
              className="recently-added-row"
              key={card.video.id}
              type="button"
              onClick={() => onOpenVideo(card.video)}
              title={card.video.relativePath || card.video.name}
            >
              <HomeCardThumbnail card={card} fallbackIndex={index} onThumbnailError={onThumbnailError} />
              <span className="recently-added-copy">
                <strong>{card.video.name}</strong>
                <small>{metaParts.join(" · ")}</small>
                <TagChips tags={card.tags ?? []} actorTags={card.actorTags} systemTags={card.systemTags} limit={8} compact />
                <RatingChip rating={card.rating} comment={card.ratingComment} />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
