import { ArrowUpRight, Sparkles } from "lucide-react";
import type { CSSProperties } from "react";

import { HomeShelfPager, useHomeShelfPagination } from "./HomeShelfPager";
import { getHomeStripVideoColumns } from "./homeShelfPagination";
import { createVideoMetadataTitle } from "./playerUiState";
import { HomeStripCard } from "./HomeVideoCards";
import type { HomeVideoCard, VideoItem } from "./playerTypes";

type HomeRecentAddsSectionProps = {
  cards: HomeVideoCard[];
  recent7DaysCount: number;
  onOpenVideo: (video: VideoItem) => void;
  onOpenAllNew: () => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页「最近入库」单行陈列：按入库时间展示最新影片，
 * 以整行分页切换替代横向滚动条，避免挤压首屏空间。
 */
export function HomeRecentAddsSection({
  cards,
  recent7DaysCount,
  onOpenVideo,
  onOpenAllNew,
  onThumbnailError,
}: HomeRecentAddsSectionProps) {
  const {
    containerRef,
    columns,
    page,
    totalPages,
    startIndex,
    visibleItems,
    hasPrev,
    hasNext,
    goPrev,
    goNext,
  } = useHomeShelfPagination({
    items: cards,
    getColumns: getHomeStripVideoColumns,
  });

  if (!cards.length) return null;

  const isFew = totalPages === 1 && cards.length < columns;
  const trackStyle = !isFew ? ({ "--home-strip-cols": columns } as CSSProperties) : undefined;

  return (
    <section
      ref={containerRef}
      className="home-section home-strip-section home-recent-adds-section"
      aria-labelledby="home-recent-adds-title"
    >
      <header className="home-shelf-header">
        <div className="home-shelf-heading">
          <span className="home-shelf-icon is-recent-add" aria-hidden="true">
            <Sparkles size={17} />
          </span>
          <div className="home-shelf-title">
            <div className="home-shelf-title-row">
              <h2 id="home-recent-adds-title">最近入库</h2>
              <span className="home-shelf-count">{cards.length}</span>
              {recent7DaysCount > 0 ? (
                <span className="home-shelf-pill">近 7 天 +{recent7DaysCount}</span>
              ) : null}
            </div>
            <p>最新加入媒体库的影片，优先从这里开看</p>
          </div>
        </div>
        <div className="home-shelf-controls">
          <HomeShelfPager
            page={page}
            totalPages={totalPages}
            hasPrev={hasPrev}
            hasNext={hasNext}
            label="最近入库翻页"
            onPrev={goPrev}
            onNext={goNext}
          />
          <button className="home-shelf-action" type="button" onClick={onOpenAllNew}>
            片库按入库浏览
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div
        className={`home-strip-track${isFew ? " is-few" : ""}`}
        data-count={isFew ? cards.length : undefined}
        style={trackStyle}
        role="list"
        aria-label="最近入库影片"
      >
        {visibleItems.map((card, index) => (
          <div className="home-strip-slot" key={card.video.id} role="listitem">
            <HomeStripCard
              card={card}
              index={startIndex + index}
              mode="recentAdd"
              title={createVideoMetadataTitle(card.video)}
              onOpen={onOpenVideo}
              onThumbnailError={onThumbnailError}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
