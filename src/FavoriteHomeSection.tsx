import type { ReactNode } from "react";
import { ArrowUpRight, ChevronDown, Heart } from "lucide-react";

import type { HomeVideoCard } from "./playerTypes";

type FavoriteHomeSectionProps = {
  cards: HomeVideoCard[];
  totalCount: number;
  hasMore: boolean;
  onLoadMore: () => void;
  onOpenAll: () => void;
  renderCard: (card: HomeVideoCard, index: number, variant: "favorite") => ReactNode;
};

export function FavoriteHomeSection({ cards, totalCount, hasMore, onLoadMore, onOpenAll, renderCard }: FavoriteHomeSectionProps) {
  return (
    <section className="home-section favorite-home-section" aria-labelledby="favorite-home-title">
      <header className="home-shelf-header">
        <div className="home-shelf-heading">
          <span className="home-shelf-icon is-favorite" aria-hidden="true">
            <Heart size={17} />
          </span>
          <div className="home-shelf-title">
            <div className="home-shelf-title-row">
              <h2 id="favorite-home-title">收藏 / 稍后看</h2>
              <span className="home-shelf-count">{totalCount}</span>
            </div>
            {totalCount > 0 ? <p>进行中的排在前面，随时接着看</p> : null}
          </div>
        </div>
        {totalCount > 0 ? (
          <button className="home-shelf-action" type="button" onClick={onOpenAll} aria-label="查看全部收藏">
            查看全部
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        ) : null}
      </header>
      {cards.length ? (
        <div className="home-list-grid">{cards.map((card, index) => renderCard(card, index, "favorite"))}</div>
      ) : (
        <div className="home-shelf-empty">
          <Heart size={20} aria-hidden="true" />
          <div>
            <strong>还没有收藏</strong>
            <p>在播放器里点收藏，影片会按最近观看排在这里。</p>
          </div>
        </div>
      )}
      {hasMore ? (
        <button className="home-shelf-more" type="button" onClick={onLoadMore}>
          <ChevronDown size={15} aria-hidden="true" />
          加载更多
          <span>已显示 {cards.length} / {totalCount}</span>
        </button>
      ) : null}
    </section>
  );
}
