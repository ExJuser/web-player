import { ArrowUpRight, Users } from "lucide-react";
import type { CSSProperties } from "react";

import type { ActorInsight } from "./actorUtils";
import { HomeShelfPager, useHomeShelfPagination } from "./HomeShelfPager";
import { getHomeActorColumns } from "./homeShelfPagination";
import { StoredActorCover } from "./StoredActorCover";

type HomeDiscoverySectionProps = {
  actors: ActorInsight[];
  libraryId: string | null;
  actorCoverVersions: Record<string, number>;
  onSelectActor: (actorId: string) => void;
  onOpenAllActors: () => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页「常看演员」发现带：
 * 数量未满一行时自适应撑满整行，超出当前行容量时按整行切片翻页，无需拖横向滚动条。
 */
export function HomeDiscoverySection({
  actors,
  libraryId,
  actorCoverVersions,
  onSelectActor,
  onOpenAllActors,
  onThumbnailError,
}: HomeDiscoverySectionProps) {
  const {
    containerRef,
    columns,
    page,
    totalPages,
    visibleItems,
    hasPrev,
    hasNext,
    goPrev,
    goNext,
  } = useHomeShelfPagination({
    items: actors,
    getColumns: getHomeActorColumns,
  });

  if (!actors.length) return null;

  const isPaged = totalPages > 1;
  const stripClassName = `home-actor-strip ${isPaged ? "is-paged" : "is-fill"}`;
  const stripStyle = isPaged ? ({ "--home-actor-cols": columns } as CSSProperties) : undefined;

  return (
    <section ref={containerRef} className="home-section home-discovery-section" aria-label="常看演员">
      <div className="home-discovery-block">
        <header className="home-shelf-header">
          <div className="home-shelf-heading">
            <span className="home-shelf-icon is-actors" aria-hidden="true">
              <Users size={17} />
            </span>
            <div className="home-shelf-title">
              <div className="home-shelf-title-row">
                <h2>常看演员</h2>
                <span className="home-shelf-count">{actors.length}</span>
              </div>
              <p>按播放记录与作品量排前，点头像看全部作品</p>
            </div>
          </div>
          <div className="home-shelf-controls">
            <HomeShelfPager
              page={page}
              totalPages={totalPages}
              hasPrev={hasPrev}
              hasNext={hasNext}
              label="常看演员翻页"
              onPrev={goPrev}
              onNext={goNext}
            />
            <button className="home-shelf-action" type="button" onClick={onOpenAllActors}>
              全部演员
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div
          className={stripClassName}
          data-few={!isPaged && actors.length <= 2 ? "true" : undefined}
          style={stripStyle}
          role="list"
          aria-label="常看演员列表"
        >
          {visibleItems.map((entry) => {
            const subtitle = entry.stats.unwatchedCount > 0
              ? `未看 ${entry.stats.unwatchedCount} / ${entry.videos.length} 部`
              : `${entry.videos.length} 部作品`;
            return (
              <button
                key={entry.actor.id}
                type="button"
                role="listitem"
                className="home-actor-chip-card"
                onClick={() => onSelectActor(entry.actor.id)}
                title={`${entry.actor.name} · ${subtitle}`}
              >
                <StoredActorCover
                  actor={entry.actor}
                  fallbackVideo={entry.representativeVideo}
                  libraryId={libraryId}
                  version={actorCoverVersions[entry.actor.id] ?? 0}
                  showSourceBadge={false}
                  onThumbnailError={onThumbnailError}
                />
                <strong className="home-actor-chip-name">{entry.actor.name}</strong>
                <span className="home-actor-chip-meta">{subtitle}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
