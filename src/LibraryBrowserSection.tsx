import { AlertTriangle, ArrowDownUp, ChevronDown, LibraryBig, Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { LibraryVideoCard } from "./LibraryVideoCard";
import { libraryFacetGroups, useLibraryFacets, type LibraryFacetId, type LibraryFacetView } from "./libraryFacets";
import {
  LibraryChip,
  LibraryFacetPanel,
  LibraryFilterSheet,
  LibraryPopup,
  LibrarySortMenu,
  LibraryViewMenu,
  librarySortDirectionLabel,
  librarySortLabel,
} from "./libraryFilterUi";
import { libraryViewPresets } from "./libraryBrowse";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import type { HomeVideoCard, VideoItem } from "./playerTypes";
import type { LibraryBrowseController } from "./useLibraryBrowseController";

type LibraryBrowserSectionProps = {
  controller: LibraryBrowseController;
  mediaRoots: LocalMediaRoot[];
  unreadableRoots: string[];
  isScanning: boolean;
  favoriteVideoIds: ReadonlySet<string>;
  metadataTaskBadgeByVideoId: ReadonlyMap<string, MetadataTaskBadge>;
  createCard: (video: VideoItem) => HomeVideoCard;
  onAddMediaLibrary: () => void;
  onGoHome: () => void;
  onOpenDetail: (video: VideoItem) => void;
  onOpenVideo: (video: VideoItem) => void;
  onThumbnailError: (videoId: string) => void;
  onToggleFavorite: (video: VideoItem) => void;
};

type LibraryEmptyStateProps = {
  hasMediaRoots: boolean;
  hasAnyFilter: boolean;
  isScanning: boolean;
  isSearchPending: boolean;
  totalCount: number;
  onAddMediaLibrary: () => void;
  onClearFilters: () => void;
  onGoHome: () => void;
};

function LibraryEmptyState({
  hasMediaRoots,
  hasAnyFilter,
  isScanning,
  isSearchPending,
  totalCount,
  onAddMediaLibrary,
  onClearFilters,
  onGoHome,
}: LibraryEmptyStateProps) {
  let title = "片库里还没有影片";
  let description = "回到首页确认媒体库是否已扫描，或添加一个新的媒体库。";
  let action = <button className="primary-button" type="button" onClick={onGoHome}>回首页检查媒体库</button>;

  if (!hasMediaRoots) {
    title = "还没有媒体库";
    description = "先添加一个本地影片文件夹，扫描完成后片库会出现在这里。";
    action = <button className="primary-button" type="button" onClick={onAddMediaLibrary}>添加媒体库</button>;
  } else if (totalCount === 0 && isScanning) {
    title = "正在扫描媒体库";
    description = "扫描完成后，影片会按封面出现在这里；扫描期间可以先回首页看进度。";
    action = <button className="secondary-button" type="button" onClick={onGoHome}>回首页看扫描进度</button>;
  } else if (hasAnyFilter) {
    title = isSearchPending ? "正在搜索…" : "没有符合筛选的影片";
    description = isSearchPending
      ? "搜索结果返回前先保留当前筛选条件。"
      : "搜索覆盖片名、演员、厂牌、导演与标签；试试少几个条件，或者直接清除筛选。";
    action = <button className="primary-button" type="button" onClick={onClearFilters}>清除筛选</button>;
  }

  return (
    <div className="library-empty" role="status">
      <span className="library-empty-icon" aria-hidden="true"><LibraryBig size={30} /></span>
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
    </div>
  );
}

/** 单个已选条件的紧凑 chip：窄屏横向轨道上只保留"看一眼 + 点掉"两个动作。 */
function MiniChip({ facet }: { facet: LibraryFacetView }) {
  const Icon = facet.def.icon;
  return (
    <button
      className="library-mini-chip"
      type="button"
      title={`清除${facet.def.label}筛选`}
      aria-label={`清除${facet.def.label}筛选：${facet.valueText}`}
      onClick={facet.clear}
    >
      <Icon size={12} aria-hidden="true" />
      <span className="library-mini-chip-val">{facet.valueText}</span>
      <X size={11} aria-hidden="true" />
    </button>
  );
}

export function LibraryBrowserSection({
  controller,
  mediaRoots,
  unreadableRoots,
  isScanning,
  favoriteVideoIds,
  metadataTaskBadgeByVideoId,
  createCard,
  onAddMediaLibrary,
  onGoHome,
  onOpenDetail,
  onOpenVideo,
  onThumbnailError,
  onToggleFavorite,
}: LibraryBrowserSectionProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const anchorElRef = useRef<HTMLElement | null>(null);

  const [openFacetId, setOpenFacetId] = useState<LibraryFacetId | null>(null);
  const [openMenu, setOpenMenu] = useState<"sort" | "view" | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const { facets, byId } = useLibraryFacets(controller, mediaRoots);

  const drawerFacets = useMemo(() => facets.filter((facet) => facet.def.group === null), [facets]);
  const activeFacets = useMemo(() => facets.filter((facet) => facet.isSet), [facets]);
  const moreBadge = drawerFacets.filter((facet) => facet.isSet).length;

  const { filters, sortMode, isSortReversed } = controller;
  const hasAnyFilter = controller.activeFilterCount > 0 || Boolean(controller.searchQuery.trim());
  const viewLabel = controller.viewId === "custom"
    ? "全部影片"
    : libraryViewPresets.find((preset) => preset.id === controller.viewId)?.label ?? "全部影片";

  // 筛选 / 搜索 / 排序变化后回到顶部：无限加载保留的是"已经滚了多远"，
  // 换了结果集还停在半腰会让人以为列表没变。
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [filters, controller.searchQuery, sortMode, isSortReversed]);

  // 滚到底附近自动补一批；按钮仍然保留，键盘和 IntersectionObserver 不可用时都能继续。
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || !controller.hasMore || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) controller.loadMore();
    }, { root, rootMargin: "600px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [controller.hasMore, controller.loadMore, controller.loadedCount]);

  // `/` 聚焦搜索：只在没有别的输入框占着焦点时抢，否则在筛选面板里打字会被打断。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement
        && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const closeAllPopups = useCallback((restoreFocus: boolean) => {
    setOpenFacetId(null);
    setOpenMenu(null);
    controller.closeFilterSheet();
    if (restoreFocus) window.requestAnimationFrame(() => anchorElRef.current?.focus());
  }, [controller]);

  /** chip / 触发键的统一切换：打开时记下锚点矩形，再点同一个就关上。 */
  const togglePopup = useCallback((
    next: { facet: LibraryFacetId } | { menu: "sort" | "view" } | { sheet: true },
    target: HTMLElement,
  ) => {
    const anchor = target.getBoundingClientRect();
    const isSame = "facet" in next
      ? openFacetId === next.facet && !controller.isFilterSheetOpen
      : "menu" in next
        ? openMenu === next.menu && !openFacetId && !controller.isFilterSheetOpen
        : controller.isFilterSheetOpen;

    setAnchorRect(anchor);
    anchorElRef.current = target;

    if (isSame) {
      closeAllPopups(false);
      return;
    }

    if ("facet" in next) {
      setOpenMenu(null);
      controller.closeFilterSheet();
      setOpenFacetId(next.facet);
      return;
    }
    if ("menu" in next) {
      setOpenFacetId(null);
      controller.closeFilterSheet();
      setOpenMenu(next.menu);
      return;
    }
    setOpenFacetId(null);
    setOpenMenu(null);
    controller.openFilterSheet();
  }, [closeAllPopups, controller, openFacetId, openMenu]);

  const cards = useMemo(
    () => controller.videos.map((video) => createCard(video)),
    [controller.videos, createCard],
  );

  const loadedRatio = controller.filteredCount
    ? Math.min(100, Math.round((controller.loadedCount / controller.filteredCount) * 100))
    : 0;

  const sortDirectionText = librarySortDirectionLabel(sortMode, isSortReversed);
  const activeFacet = openFacetId ? byId.get(openFacetId) ?? null : null;

  return (
    <section className="library-browser" aria-label="片库">
      <header className="library-header">
        <div className="library-heading">
          <div className="library-title-row">
            <h1>{viewLabel}</h1>
            <button
              className={`library-view-trigger${openMenu === "view" ? " is-open" : ""}`}
              type="button"
              aria-expanded={openMenu === "view"}
              aria-haspopup="dialog"
              data-library-popup-anchor
              onClick={(event) => togglePopup({ menu: "view" }, event.currentTarget)}
            >
              视图
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          </div>
          <p className="library-sub">
            <b>{controller.totalCount.toLocaleString("zh-CN")}</b> 部影片
            <span className="library-sub-sep" aria-hidden="true">·</span>
            {mediaRoots.length} 个媒体库
            {isScanning ? <span className="library-sub-warn">扫描中</span> : null}
          </p>
        </div>
        <div className="library-search">
          {controller.isSearchPending ? (
            <Loader2 className="spin-icon" size={15} aria-hidden="true" />
          ) : (
            <Search size={15} aria-hidden="true" />
          )}
          <input
            ref={searchRef}
            type="search"
            value={controller.searchQuery}
            placeholder="搜索片名、演员、厂牌、导演、标签…"
            aria-label="搜索片库，按斜杠快速聚焦"
            onChange={(event) => controller.setSearchQuery(event.target.value)}
          />
          {controller.searchQuery ? (
            <button
              className="library-search-clear"
              type="button"
              aria-label="清除搜索"
              title="清除搜索"
              onClick={() => controller.setSearchQuery("")}
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      {unreadableRoots.length ? (
        <div className="library-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{unreadableRoots.join("、")} 暂时读不到，列表里可能缺少这些媒体库的影片。</span>
          <button type="button" onClick={onGoHome}>回首页处理</button>
        </div>
      ) : null}

      <div className="library-rail">
        <div className="library-rail-full">
          {libraryFacetGroups.map((group, index) => {
            const groupFacets = facets.filter((facet) => facet.def.group === group.id);
            if (!groupFacets.length) return null;
            return (
              <Fragment key={group.id}>
                {index > 0 ? <span className="library-rail-div" aria-hidden="true" /> : null}
                {groupFacets.map((facet) => (
                  <LibraryChip
                    facet={facet}
                    isOpen={openFacetId === facet.def.id && !controller.isFilterSheetOpen}
                    key={facet.def.id}
                    onClear={facet.clear}
                    onToggle={(event) => {
                      // 开关型（收藏）点了就地取反，不再开一个只有一项的面板。
                      if (facet.def.kind === "toggle") {
                        facet.toggle();
                        return;
                      }
                      togglePopup({ facet: facet.def.id }, event.currentTarget);
                    }}
                  />
                ))}
              </Fragment>
            );
          })}
          <span className="library-rail-div" aria-hidden="true" />
          <button
            className={`library-chip library-chip-more${moreBadge ? " is-set" : ""}${controller.isFilterSheetOpen ? " is-open" : ""}`}
            type="button"
            aria-expanded={controller.isFilterSheetOpen}
            aria-haspopup="dialog"
            data-library-popup-anchor
            onClick={(event) => togglePopup({ sheet: true }, event.currentTarget)}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span className="library-chip-key">更多</span>
            {moreBadge ? <span className="library-chip-num">{moreBadge}</span> : <span className="library-chip-plus" aria-hidden="true">＋</span>}
          </button>
        </div>

        <div className="library-rail-mini">
          <button
            className={`library-chip library-chip-sheet${controller.isFilterSheetOpen ? " is-open" : ""}`}
            type="button"
            aria-expanded={controller.isFilterSheetOpen}
            aria-haspopup="dialog"
            data-library-popup-anchor
            onClick={(event) => togglePopup({ sheet: true }, event.currentTarget)}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            筛选
            {controller.activeFilterCount ? <span className="library-chip-num">{controller.activeFilterCount}</span> : null}
          </button>
          {activeFacets.length ? (
            <div className="library-rail-mini-track custom-scrollbar" aria-label="当前筛选条件">
              {activeFacets.map((facet) => <MiniChip facet={facet} key={facet.def.id} />)}
            </div>
          ) : null}
        </div>

        <span className="library-rail-spacer" aria-hidden="true" />

        <button
          className="library-chip-clear"
          type="button"
          disabled={!hasAnyFilter}
          onClick={controller.clearFilters}
        >
          {controller.activeFilterCount ? `清除 ${controller.activeFilterCount}` : "清除筛选"}
        </button>
      </div>

      <div className="library-results">
        <p className="library-results-count">
          <strong>{controller.filteredCount.toLocaleString("zh-CN")}</strong>
          <span className="library-results-scope">部匹配</span>
          <span className="library-results-of">
            <span aria-hidden="true">/</span> 全库 {controller.totalCount.toLocaleString("zh-CN")}
          </span>
          {controller.loadedCount < controller.filteredCount ? (
            <span className="library-results-loaded">已加载 {controller.loadedCount.toLocaleString("zh-CN")}</span>
          ) : null}
        </p>
        <div className="library-sort-group">
          <button
            className={`library-sort-trigger${openMenu === "sort" ? " is-open" : ""}`}
            type="button"
            aria-expanded={openMenu === "sort"}
            aria-haspopup="dialog"
            data-library-popup-anchor
            onClick={(event) => togglePopup({ menu: "sort" }, event.currentTarget)}
          >
            <span className="library-sort-key">排序</span>
            <span className="library-sort-val">{librarySortLabel(sortMode)}</span>
          </button>
          <button
            className={`library-sort-dir${isSortReversed ? " is-reversed" : ""}`}
            type="button"
            aria-label={`当前${sortDirectionText}，点击切换方向`}
            title={`当前${sortDirectionText}，点击切换方向`}
            onClick={controller.toggleSortReversed}
          >
            <span className="library-sort-dir-text">{sortDirectionText}</span>
            <ArrowDownUp size={13} aria-hidden="true" />
          </button>
        </div>
        <span className="library-results-fill" style={{ width: `${loadedRatio}%` }} aria-hidden="true" />
      </div>

      <div className="library-scroll custom-scrollbar" ref={scrollRef}>
        {cards.length ? (
          <>
            <div className="library-grid">
              {cards.map((card) => (
                <LibraryVideoCard
                  card={card}
                  isFavorite={favoriteVideoIds.has(card.video.id)}
                  key={card.video.id}
                  metadataTaskBadge={metadataTaskBadgeByVideoId.get(card.video.id)}
                  onOpen={onOpenVideo}
                  onOpenDetail={onOpenDetail}
                  onThumbnailError={onThumbnailError}
                  onToggleFavorite={onToggleFavorite}
                  scrollRoot={scrollRef}
                />
              ))}
            </div>
            {controller.filteredCount > controller.batchSize ? (
              <div className="library-load-more" ref={sentinelRef} aria-live="polite">
                {controller.hasMore ? (
                  <button className="secondary-button" type="button" onClick={controller.loadMore}>
                    加载更多
                  </button>
                ) : (
                  <span>已全部加载</span>
                )}
                <small>
                  {controller.hasMore
                    ? `已加载 ${controller.loadedCount.toLocaleString("zh-CN")} / ${controller.filteredCount.toLocaleString("zh-CN")} 部`
                    : `共 ${controller.filteredCount.toLocaleString("zh-CN")} 部`}
                </small>
              </div>
            ) : null}
          </>
        ) : (
          <LibraryEmptyState
            hasAnyFilter={hasAnyFilter}
            hasMediaRoots={mediaRoots.length > 0}
            isScanning={isScanning}
            isSearchPending={controller.isSearchPending}
            onAddMediaLibrary={onAddMediaLibrary}
            onClearFilters={controller.clearFilters}
            onGoHome={onGoHome}
            totalCount={controller.totalCount}
          />
        )}
      </div>

      <LibraryPopup
        anchorRect={anchorRect}
        isOpen={Boolean(activeFacet)}
        label={activeFacet ? `${activeFacet.def.label}筛选` : "筛选"}
        onClose={closeAllPopups}
      >
        {activeFacet ? <LibraryFacetPanel facet={activeFacet} onRequestClose={() => closeAllPopups(true)} /> : null}
      </LibraryPopup>

      <LibraryPopup
        anchorRect={anchorRect}
        isOpen={openMenu === "sort"}
        label="片库排序"
        onClose={closeAllPopups}
      >
        <LibrarySortMenu
          isSortReversed={isSortReversed}
          onRequestClose={() => closeAllPopups(true)}
          onSelect={controller.setSortMode}
          onToggleReversed={controller.toggleSortReversed}
          sortMode={sortMode}
        />
      </LibraryPopup>

      <LibraryPopup
        anchorRect={anchorRect}
        isOpen={openMenu === "view"}
        label="片库视图"
        width={280}
        onClose={closeAllPopups}
      >
        <LibraryViewMenu
          onSelect={(id) => {
            controller.applyView(id);
            closeAllPopups(true);
          }}
          viewId={controller.viewId}
        />
      </LibraryPopup>

      <LibraryPopup
        anchorRect={anchorRect}
        isOpen={controller.isFilterSheetOpen}
        label="全部筛选"
        width={420}
        onClose={closeAllPopups}
      >
        <LibraryFilterSheet
          activeFilterCount={controller.activeFilterCount}
          facets={facets}
          onClearAll={controller.clearFilters}
          onRequestClose={() => closeAllPopups(true)}
        />
      </LibraryPopup>
    </section>
  );
}
