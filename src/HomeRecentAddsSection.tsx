import { ArrowUpRight, Sparkles } from "lucide-react";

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
 * 首页「最近入库」横向陈列：从窄侧栏升格到主区，按入库时间展示最新影片，
 * 用横版大图卡片一眼看到新片并一键开播。
 */
export function HomeRecentAddsSection({
  cards,
  recent7DaysCount,
  onOpenVideo,
  onOpenAllNew,
  onThumbnailError,
}: HomeRecentAddsSectionProps) {
  if (!cards.length) return null;

  return (
    <section className="home-section home-strip-section home-recent-adds-section" aria-labelledby="home-recent-adds-title">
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
        <button className="home-shelf-action" type="button" onClick={onOpenAllNew}>
          片库按入库浏览
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </header>
      <div
        className={`home-strip-track${cards.length < 4 ? " is-few" : ""}`}
        data-count={cards.length < 4 ? cards.length : undefined}
        role="list"
        aria-label="最近入库影片"
      >
        {cards.map((card, index) => (
          <div className="home-strip-slot" key={card.video.id} role="listitem">
            <HomeStripCard
              card={card}
              index={index}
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
