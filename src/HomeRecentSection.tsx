import type { ReactNode } from "react";
import { Clock3 } from "lucide-react";

import type { HomeVideoCard } from "./playerTypes";

type HomeRecentSectionProps = {
  cards: HomeVideoCard[];
  renderCard: (card: HomeVideoCard, index: number, variant: "recent") => ReactNode;
};

export function HomeRecentSection({ cards, renderCard }: HomeRecentSectionProps) {
  if (!cards.length) return null;

  return (
    <section className="home-section home-recent-section" aria-labelledby="home-recent-title">
      <header className="home-shelf-header">
        <div className="home-shelf-heading">
          <span className="home-shelf-icon is-recent" aria-hidden="true">
            <Clock3 size={17} />
          </span>
          <div className="home-shelf-title">
            <div className="home-shelf-title-row">
              <h2 id="home-recent-title">最近观看</h2>
              <span className="home-shelf-count">{cards.length}</span>
            </div>
            <p>按观看时间排序，最多显示 10 条</p>
          </div>
        </div>
      </header>
      <div className="home-list-grid">{cards.map((card, index) => renderCard(card, index, "recent"))}</div>
    </section>
  );
}
