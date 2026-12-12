import { ArrowUpRight, Clock3, Heart, PlayCircle } from "lucide-react";
import { type CSSProperties, useState } from "react";

import { HomeShelfPager, useHomeShelfPagination } from "./HomeShelfPager";
import { getHomeStripVideoColumns } from "./homeShelfPagination";
import { createVideoMetadataTitle } from "./playerUiState";
import { HomeStripCard } from "./HomeVideoCards";
import type { HomeVideoCard, VideoItem } from "./playerTypes";

export type HomeQueueTab = "inProgress" | "favorites" | "recent";

const HOME_QUEUE_TAB_STORAGE_KEY = "homeQueueActiveTab";

function loadInitialQueueTab(counts: Record<HomeQueueTab, number>): HomeQueueTab {
  try {
    const saved = window.localStorage.getItem(HOME_QUEUE_TAB_STORAGE_KEY);
    if (saved === "inProgress" || saved === "favorites" || saved === "recent") {
      if (counts[saved] > 0) return saved;
    }
  } catch {
    // 隐私模式或禁用存储时回退自动挑选。
  }
  if (counts.inProgress > 0) return "inProgress";
  if (counts.favorites > 0) return "favorites";
  if (counts.recent > 0) return "recent";
  return "favorites";
}

function saveQueueTab(tab: HomeQueueTab) {
  try {
    window.localStorage.setItem(HOME_QUEUE_TAB_STORAGE_KEY, tab);
  } catch {
    // 静默忽略存储异常。
  }
}

type HomeQueueSectionProps = {
  inProgressCards: HomeVideoCard[];
  favoriteUnwatchedCards: HomeVideoCard[];
  favoriteTotalCount: number;
  recentCards: HomeVideoCard[];
  onOpenVideo: (video: VideoItem) => void;
  onOpenAll: (tab: HomeQueueTab) => void;
  onThumbnailError: (videoId: string) => void;
};

/**
 * 首页紧凑队列带：把原本占满两屏的「收藏 / 稍后看」与「最近观看」收拢成
 * 单行可切换横向轨道（还在看 / 收藏未看 / 最近观看），保留可达性而不挤压选片区。
 */
export function HomeQueueSection({
  inProgressCards,
  favoriteUnwatchedCards,
  favoriteTotalCount,
  recentCards,
  onOpenVideo,
  onOpenAll,
  onThumbnailError,
}: HomeQueueSectionProps) {
  const [activeTab, setActiveTab] = useState<HomeQueueTab>(() =>
    loadInitialQueueTab({
      inProgress: inProgressCards.length,
      favorites: favoriteUnwatchedCards.length,
      recent: recentCards.length,
    }),
  );

  const selectTab = (tab: HomeQueueTab) => {
    setActiveTab(tab);
    saveQueueTab(tab);
  };

  const tabs: Array<{
    id: HomeQueueTab;
    label: string;
    count: number;
    icon: typeof PlayCircle;
    actionLabel: string;
    cards: HomeVideoCard[];
    mode: "inProgress" | "favorite" | "recent";
    emptyTitle: string;
    emptyHint: string;
  }> = [
    {
      id: "inProgress",
      label: "还在看",
      count: inProgressCards.length,
      icon: PlayCircle,
      actionLabel: "全部在看",
      cards: inProgressCards,
      mode: "inProgress",
      emptyTitle: "没有其他未播完的影片",
      emptyHint: "除了顶部主卡外，打开多部影片留下进度后会列在这里。",
    },
    {
      id: "favorites",
      label: "收藏未看",
      count: favoriteUnwatchedCards.length,
      icon: Heart,
      actionLabel: favoriteTotalCount > 0 ? "全部收藏" : "去片库挑片",
      cards: favoriteUnwatchedCards,
      mode: "favorite",
      emptyTitle: favoriteTotalCount > 0 ? "收藏的影片都已看完" : "还没有收藏影片",
      emptyHint: favoriteTotalCount > 0
        ? `你共收藏了 ${favoriteTotalCount} 部，点右上角可浏览全部收藏。`
        : "在播放器或片库里点收藏，未看的影片会排在这里。",
    },
    {
      id: "recent",
      label: "最近观看",
      count: recentCards.length,
      icon: Clock3,
      actionLabel: "观看日历",
      cards: recentCards,
      mode: "recent",
      emptyTitle: "最近还没有观看记录",
      emptyHint: "播放过影片后，最近 10 条会留在这里方便回看。",
    },
  ];

  const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[1];
  const CurrentIcon = currentTab.icon;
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
    items: currentTab.cards,
    getColumns: getHomeStripVideoColumns,
    resetKey: currentTab.id,
  });
  const isFew = totalPages === 1 && currentTab.cards.length < columns;
  const trackStyle = !isFew ? ({ "--home-strip-cols": columns } as CSSProperties) : undefined;

  return (
    <section ref={containerRef} className="home-section home-strip-section home-queue-section" aria-label="片单队列">
      <header className="home-shelf-header home-queue-header">
        <div className="home-queue-tabs" role="tablist" aria-label="片单队列切换">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = tab.id === currentTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`home-queue-tab${isSelected ? " is-active" : ""}`}
                onClick={() => selectTab(tab.id)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
                <small>{tab.count}</small>
              </button>
            );
          })}
        </div>
        <div className="home-shelf-controls">
          <HomeShelfPager
            page={page}
            totalPages={totalPages}
            hasPrev={hasPrev}
            hasNext={hasNext}
            label={`${currentTab.label}翻页`}
            onPrev={goPrev}
            onNext={goNext}
          />
          <button className="home-shelf-action" type="button" onClick={() => onOpenAll(currentTab.id)}>
            {currentTab.actionLabel}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {currentTab.cards.length ? (
        <div
          className={`home-strip-track${isFew ? " is-few" : ""}`}
          data-count={isFew ? currentTab.cards.length : undefined}
          style={trackStyle}
          role="tabpanel"
          aria-label={currentTab.label}
        >
          {visibleItems.map((card, index) => (
            <div className="home-strip-slot" key={card.video.id}>
              <HomeStripCard
                card={card}
                index={startIndex + index}
                mode={currentTab.mode}
                title={createVideoMetadataTitle(card.video)}
                onOpen={onOpenVideo}
                onThumbnailError={onThumbnailError}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="home-queue-empty" role="tabpanel" aria-label={currentTab.label}>
          <CurrentIcon size={18} aria-hidden="true" />
          <div>
            <strong>{currentTab.emptyTitle}</strong>
            <span>{currentTab.emptyHint}</span>
          </div>
        </div>
      )}
    </section>
  );
}
