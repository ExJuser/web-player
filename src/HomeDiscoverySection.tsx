import { ArrowUpRight, Search, SlidersHorizontal, Tag, Users } from "lucide-react";

import type { ActorInsight } from "./actorUtils";
import { StoredActorCover } from "./StoredActorCover";

type HomeTagStat = {
  key: string;
  label: string;
  videoCount: number;
};

type HomeDiscoverySectionProps = {
  actors: ActorInsight[];
  libraryId: string | null;
  actorCoverVersions: Record<string, number>;
  tagStats: {
    coverage: number;
    taggedVideos: number;
    totalTags: number;
    tags: HomeTagStat[];
  } | null;
  onSelectActor: (actorId: string) => void;
  onOpenAllActors: () => void;
  onSelectTag: (tag: { key: string; label: string }) => void;
  onSearchTags: () => void;
  onManageTags: () => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页「常看演员 & 常用标签」发现带：
 * 把原本埋在演员页与窄侧栏的选片入口前移到首页主区，点演员进档案、点标签直接进片库筛选。
 */
export function HomeDiscoverySection({
  actors,
  libraryId,
  actorCoverVersions,
  tagStats,
  onSelectActor,
  onOpenAllActors,
  onSelectTag,
  onSearchTags,
  onManageTags,
  onThumbnailError,
}: HomeDiscoverySectionProps) {
  const hasActors = actors.length > 0;
  const hasTags = Boolean(tagStats && tagStats.totalTags > 0);
  if (!hasActors && !hasTags) return null;

  const coveragePercent = tagStats ? Math.round(tagStats.coverage * 100) : 0;

  return (
    <section className="home-section home-discovery-section" aria-label="演员与标签发现">
      {hasActors ? (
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
            <button className="home-shelf-action" type="button" onClick={onOpenAllActors}>
              全部演员
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </header>
          <div className="home-actor-strip" role="list" aria-label="常看演员列表">
            {actors.map((entry) => {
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
      ) : null}

      {hasTags && tagStats ? (
        <div className="home-discovery-block home-discovery-tags-block">
          <header className="home-shelf-header">
            <div className="home-shelf-heading">
              <span className="home-shelf-icon is-tags" aria-hidden="true">
                <Tag size={17} />
              </span>
              <div className="home-shelf-title">
                <div className="home-shelf-title-row">
                  <h2>常用标签</h2>
                  <span className="home-shelf-count">{tagStats.totalTags}</span>
                </div>
                <p>已标注 {tagStats.taggedVideos} 部影片（覆盖 {coveragePercent}%），点标签直达片库</p>
              </div>
            </div>
            <div className="home-discovery-tag-tools">
              <button className="text-button" type="button" onClick={onManageTags} title="重命名或隐藏标签">
                <SlidersHorizontal size={13} aria-hidden="true" />
                管理
              </button>
              <button className="text-button" type="button" onClick={onSearchTags}>
                <Search size={13} aria-hidden="true" />
                标签搜索
              </button>
            </div>
          </header>
          <div className="home-discovery-tags" role="list" aria-label="常用标签列表">
            {tagStats.tags.map((tag) => (
              <button
                key={tag.key}
                type="button"
                role="listitem"
                className="home-discovery-tag-chip"
                onClick={() => onSelectTag({ key: tag.key, label: tag.label })}
                title={`在片库中筛选“${tag.label}”`}
              >
                <span>{tag.label}</span>
                <small>{tag.videoCount}</small>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
