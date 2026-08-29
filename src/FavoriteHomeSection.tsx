import type { ReactNode } from "react";

import type { HomeVideoCard } from "./playerTypes";

type FavoriteHomeSectionProps = {
  cards: HomeVideoCard[];
  totalCount: number;
  hasMore: boolean;
  onLoadMore: () => void;
  onOpenAll: () => void;
  renderCard: (card: HomeVideoCard, index: number) => ReactNode;
};

export function FavoriteHomeSection({ cards, totalCount, hasMore, onLoadMore, onOpenAll, renderCard }: FavoriteHomeSectionProps) {
  return (
    <section className="home-section favorite-home-section">
      <div className="home-section-header">
        <h2>收藏 / 稍后看</h2>
        <span>{totalCount} 个</span>
      </div>
      {cards.length ? (
        <div className="home-list-grid">{cards.map(renderCard)}</div>
      ) : (
        <div className="empty-list compact">还没有影片</div>
      )}
      {hasMore ? (
        <div className="favorite-home-actions">
          <button className="secondary-button favorite-home-more" type="button" onClick={onLoadMore}>
            加载更多
          </button>
          <button className="secondary-button favorite-home-more" type="button" onClick={onOpenAll}>
            查看全部 {totalCount} 个收藏
          </button>
        </div>
      ) : null}
    </section>
  );
}
