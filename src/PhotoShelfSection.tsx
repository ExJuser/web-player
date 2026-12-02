import { useCallback, useEffect, useRef, useState } from "react";

import { PhotoBookCard, PhotoBookMenu, type PhotoBookCardModel, type PhotoBookMenuModel } from "./PhotoBookCard";
import { PhotoResumeBand, type PhotoResumeCardModel } from "./PhotoResumeBand";
import { PhotoShelfCrumbs } from "./PhotoShelfCrumbs";
import { PhotoShelfEmptyState, type PhotoShelfEmptyKind } from "./PhotoShelfEmptyState";
import { PhotoShelfFilterTrack, type PhotoShelfFacetOption } from "./PhotoShelfFilterTrack";
import { PhotoShelfHeader, type PhotoShelfHeaderCounts } from "./PhotoShelfHeader";
import { PhotoShelfManageDrawer, type PhotoShelfManageDrawerProps } from "./PhotoShelfManageDrawer";
import type { PhotoShelfStatus } from "./photoShelfState";
import type { PhotoAlbumSortDirection, PhotoAlbumSortMode } from "./playerTypes";

/**
 * 书架首屏：页头 → 继续读带 → 筛选轨 →（系列层面包屑）→ 网格 → 分页。
 *
 * 这一层只管摆位与网格列数；筛选值、页码、层级全部来自 URL，由 App 传进来。
 */

type PhotoShelfSeriesSummary = {
  title: string;
  chapterCount: number;
  readChapterCount: number;
  imageCount: number;
  continueLabel: string;
};

type PhotoShelfSectionProps = {
  counts: PhotoShelfHeaderCounts;
  message: string;
  onOpenManage: () => void;

  series: PhotoShelfSeriesSummary | null;
  onBackToShelf: () => void;
  onContinueSeries: () => void;

  resumeItems: PhotoResumeCardModel[];
  onShowAllReading: () => void;

  status: PhotoShelfStatus;
  statusCounts: Record<PhotoShelfStatus, number>;
  onStatusChange: (status: PhotoShelfStatus) => void;
  rootId: string | null;
  rootOptions: PhotoShelfFacetOption[];
  onRootChange: (rootId: string | null) => void;
  tagKey: string | null;
  tagOptions: PhotoShelfFacetOption[];
  onTagChange: (tagKey: string | null) => void;
  sortMode: PhotoAlbumSortMode;
  sortOptions: PhotoShelfFacetOption[];
  onSortModeChange: (sortMode: PhotoAlbumSortMode) => void;
  sortDirection: PhotoAlbumSortDirection;
  sortDirectionOptions: PhotoShelfFacetOption[];
  onSortDirectionChange: (sortDirection: PhotoAlbumSortDirection) => void;
  query: string;
  matchCount: number;
  onQueryChange: (query: string) => void;
  onQuerySubmit: () => void;
  onQueryClear: () => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;

  books: PhotoBookCardModel[];
  hasMore: boolean;
  loadedCount: number;
  total: number;
  onLoadMore: () => void;
  /** 每屏几列（本机偏好）；窄屏按可用宽度压小，不会硬塞。 */
  shelfColumns: number;
  onGridColumnCountChange: (columnCount: number) => void;

  emptyKind: PhotoShelfEmptyKind | null;
  emptyQuery: string;
  needsAccessCount: number;
  onAddRoot: () => void;
  onRefresh: () => void;
  onClearSearch: () => void;
  onClearFilters: () => void;
  onShowReading: () => void;

  drawer: PhotoShelfManageDrawerProps;
};

type OpenBookMenu = {
  menu: PhotoBookMenuModel;
  anchorRect: DOMRect;
  focusTarget: HTMLElement;
};

export function PhotoShelfSection({
  counts,
  message,
  onOpenManage,
  series,
  onBackToShelf,
  onContinueSeries,
  resumeItems,
  onShowAllReading,
  status,
  statusCounts,
  onStatusChange,
  rootId,
  rootOptions,
  onRootChange,
  tagKey,
  tagOptions,
  onTagChange,
  sortMode,
  sortOptions,
  onSortModeChange,
  sortDirection,
  sortDirectionOptions,
  onSortDirectionChange,
  query,
  matchCount,
  onQueryChange,
  onQuerySubmit,
  onQueryClear,
  hasActiveFilters,
  onResetFilters,
  books,
  hasMore,
  loadedCount,
  total,
  onLoadMore,
  shelfColumns,
  onGridColumnCountChange,
  emptyKind,
  emptyQuery,
  needsAccessCount,
  onAddRoot,
  onRefresh,
  onClearSearch,
  onClearFilters,
  onShowReading,
  drawer,
}: PhotoShelfSectionProps) {
  const gridRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const lastAutoLoadRef = useRef(0);
  const [openMenu, setOpenMenu] = useState<OpenBookMenu | null>(null);
  const openMenuRef = useRef<OpenBookMenu | null>(null);

  // 每屏列数由偏好定，但窄屏按可用宽度让步：一张卡窄过 --shelf-card-min 就没法读标题了。
  // 滚动条出现/消失会让 grid 宽度抖动几像素，所以只有列数真的变了才回调，
  // 否则 App 会被迫重算分页、整片网格跟着重渲染。
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) {
      return;
    }
    let lastColumnCount = 0;
    const measure = () => {
      const style = window.getComputedStyle(grid);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const cardMin = Number.parseFloat(style.getPropertyValue("--shelf-card-min")) || 140;
      const width = grid.getBoundingClientRect().width;
      if (width <= 0) {
        return;
      }
      const fitsByWidth = Math.max(2, Math.floor((width + gap) / (cardMin + gap)));
      const columnCount = Math.max(2, Math.min(shelfColumns, fitsByWidth));
      if (columnCount === lastColumnCount) {
        return;
      }
      lastColumnCount = columnCount;
      grid.style.setProperty("--shelf-columns", String(columnCount));
      onGridColumnCountChange(columnCount);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [books.length, onGridColumnCountChange, shelfColumns]);

  // 滚到底自动铺下一批：哨兵进入视口就加一批，按钮留着给键盘和「自动没触发」兜底。
  // 同一批（loadedCount 没变）只触发一次，避免观察回调连续触发把页码一次推好几批。
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore) {
      return;
    }
    const root = sentinel.closest(".photo-shelf");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || lastAutoLoadRef.current === loadedCount) {
            continue;
          }
          lastAutoLoadRef.current = loadedCount;
          onLoadMoreRef.current();
        }
      },
      { root, rootMargin: "0px 0px 320px 0px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadedCount]);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  const handleOpenBookMenu = useCallback((model: PhotoBookCardModel, anchor: HTMLElement) => {
    const next = { menu: model.menu, anchorRect: anchor.getBoundingClientRect(), focusTarget: anchor };
    openMenuRef.current = next;
    setOpenMenu(next);
  }, []);

  // 焦点还原是副作用，不能塞进 state updater：先取锚点、再关菜单、最后还原焦点。
  const closeBookMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    const target = openMenuRef.current?.focusTarget;
    openMenuRef.current = null;
    setOpenMenu(null);
    if (options?.restoreFocus && target) {
      target.focus();
    }
  }, []);

  return (
    <section className="photo-shelf" aria-label="书架">
      <PhotoShelfHeader counts={counts} message={message} onOpenManage={onOpenManage} />

      {series ? (
        <PhotoShelfCrumbs
          chapterCount={series.chapterCount}
          continueLabel={series.continueLabel}
          imageCount={series.imageCount}
          onBackToShelf={onBackToShelf}
          onContinue={onContinueSeries}
          readChapterCount={series.readChapterCount}
          seriesTitle={series.title}
        />
      ) : (
        <PhotoResumeBand items={resumeItems} onShowAllReading={onShowAllReading} />
      )}

      <PhotoShelfFilterTrack
        hasActiveFilters={hasActiveFilters}
        matchCount={matchCount}
        onQueryChange={onQueryChange}
        onQueryClear={onQueryClear}
        onQuerySubmit={onQuerySubmit}
        onResetFilters={onResetFilters}
        onRootChange={onRootChange}
        onSortDirectionChange={onSortDirectionChange}
        onSortModeChange={onSortModeChange}
        onStatusChange={onStatusChange}
        onTagChange={onTagChange}
        query={query}
        rootId={rootId}
        rootOptions={rootOptions}
        sortDirection={sortDirection}
        sortDirectionOptions={sortDirectionOptions}
        sortMode={sortMode}
        sortOptions={sortOptions}
        status={status}
        statusCounts={statusCounts}
        tagKey={tagKey}
        tagOptions={tagOptions}
        showFacets={!series}
      />

      {books.length ? (
        <>
          <section
            className="photo-shelf-grid"
            ref={(element) => {
              gridRef.current = element;
            }}
            aria-label={series ? `${series.title}的章节` : "书架全部书籍"}
          >
            {books.map((model) => (
              <PhotoBookCard key={model.id} model={model} onOpenMenu={handleOpenBookMenu} />
            ))}
          </section>
          <div className="photo-shelf-sentinel" ref={sentinelRef} aria-live="polite">
            {hasMore ? (
              <button className="secondary-button photo-shelf-more" type="button" onClick={onLoadMore}>
                继续加载（已显示 {loadedCount} / {total}）
              </button>
            ) : (
              <span className="photo-shelf-sentinel-end">已经到底了 · 共 {total} 本</span>
            )}
          </div>
        </>
      ) : emptyKind ? (
        <PhotoShelfEmptyState
          kind={emptyKind}
          needsAccessCount={needsAccessCount}
          onAddRoot={onAddRoot}
          onClearFilters={onClearFilters}
          onClearSearch={onClearSearch}
          onOpenManage={onOpenManage}
          onRefresh={onRefresh}
          onShowReading={onShowReading}
          query={emptyQuery}
        />
      ) : null}

      {openMenu ? (
        <PhotoBookMenu anchorRect={openMenu.anchorRect} menu={openMenu.menu} onClose={closeBookMenu} />
      ) : null}

      <PhotoShelfManageDrawer {...drawer} />
    </section>
  );
}
