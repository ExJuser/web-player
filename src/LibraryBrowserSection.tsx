import { AlertTriangle, ArrowDownUp, ChevronDown, Clapperboard, Heart, LibraryBig, Loader2, Search, Tags, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ControlSelect } from "./ControlSelect";
import type { LibraryActorFilter, LibraryRatingFilter, LibraryScrapeFilter, LibraryWatchFilter } from "./libraryBrowse";
import { LibraryVideoCard } from "./LibraryVideoCard";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { MetadataTaskBadge } from "./metadataScrapeClient";
import { playlistSortOptions } from "./playerConstants";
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

const watchFilterOptions: Array<{ value: LibraryWatchFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "unwatched", label: "未看" },
  { value: "inProgress", label: "在看" },
  { value: "completed", label: "看完" },
];

const scrapeFilterOptions: Array<{ value: LibraryScrapeFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "scraped", label: "已刮削" },
  { value: "unscraped", label: "未刮削" },
  { value: "invalid", label: "NFO 异常" },
];

const ratingFilterOptions: Array<{ value: LibraryRatingFilter; label: string }> = [
  { value: "all", label: "不限" },
  { value: "rated", label: "仅已评分" },
  { value: "atLeast7", label: "≥ 7 分" },
  { value: "atLeast8", label: "≥ 8 分" },
  { value: "atLeast9", label: "≥ 9 分" },
];

// 片库按文件时间排序时叫"最近添加"更贴近浏览语义；底层仍是播放列表的 modified 口径。
const librarySortOptions = playlistSortOptions.map((option) =>
  option.value === "modified" ? { ...option, label: "最近添加" } : option,
);

/** 标签/演员/厂牌/导演筛选项共用同一套"搜索 + 截断"口径，避免几处各写一遍。 */
function filterFacetOptions<T extends { label: string }>(options: T[], query: string, limit: number) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return options.slice(0, limit);
  return options.filter((option) => option.label.toLocaleLowerCase().includes(normalizedQuery)).slice(0, limit);
}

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
      : "试试减少标签、演员、厂牌、导演或评分条件，或者清除筛选看全库。";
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
  const [tagQuery, setTagQuery] = useState("");
  const [actorQuery, setActorQuery] = useState("");
  const [studioQuery, setStudioQuery] = useState("");
  const [directorQuery, setDirectorQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // 筛选 / 搜索 / 排序变化后回到顶部：无限加载保留的是"已经滚了多远"，
  // 换了结果集还停在半腰会让人以为列表没变。
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [controller.filters, controller.searchQuery, controller.sortMode, controller.isSortReversed]);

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

  const cards = useMemo(
    () => controller.videos.map((video) => createCard(video)),
    [controller.videos, createCard],
  );

  const mediaRootOptions = useMemo(
    () => [{ value: "", label: "全部媒体库" }, ...mediaRoots.map((root) => ({ value: root.id, label: root.label }))],
    [mediaRoots],
  );

  const selectedTagKeys = useMemo(
    () => new Set(controller.filters.tags.map((tag) => tag.key)),
    [controller.filters.tags],
  );

  const visibleTagOptions = useMemo(
    () => filterFacetOptions(controller.tagOptions, tagQuery, 300),
    [controller.tagOptions, tagQuery],
  );
  const visibleActorOptions = useMemo(
    () => filterFacetOptions(controller.actorOptions, actorQuery, 200),
    [controller.actorOptions, actorQuery],
  );

  const visibleStudioOptions = useMemo(
    () => filterFacetOptions(controller.studioOptions, studioQuery, 200),
    [controller.studioOptions, studioQuery],
  );
  const selectedDirectorKeys = useMemo(
    () => new Set(controller.filters.directors.map((director) => director.key)),
    [controller.filters.directors],
  );
  const visibleDirectorOptions = useMemo(
    () => filterFacetOptions(controller.directorOptions, directorQuery, 200),
    [controller.directorOptions, directorQuery],
  );
  // 「出品」一个入口管两个维度：厂牌单选、导演多选，避免筛选行再挤两个下拉。
  const productionFilterCount = (controller.filters.studio ? 1 : 0) + controller.filters.directors.length;

  const mediaRootLabel = controller.filters.mediaRootId
    ? mediaRoots.find((root) => root.id === controller.filters.mediaRootId)?.label ?? controller.filters.mediaRootId
    : "";
  const hasAnyFilter = controller.activeFilterCount > 0 || Boolean(controller.searchQuery.trim());
  const countLabel = hasAnyFilter
    ? `筛选后 ${controller.filteredCount.toLocaleString("zh-CN")} / 全库 ${controller.totalCount.toLocaleString("zh-CN")} 部`
    : `全库 ${controller.totalCount.toLocaleString("zh-CN")} 部`;

  return (
    <section className="library-browser" aria-label="片库">
      <header className="library-header">
        <div className="library-heading">
          <span className="library-eyebrow">片库</span>
          <h1>全部影片</h1>
          <p>
            {countLabel}
            {isScanning ? " · 媒体库扫描中" : ""}
          </p>
        </div>
        <div className="library-header-tools">
          <div className="library-search">
            {controller.isSearchPending ? (
              <Loader2 className="spin-icon" size={15} aria-hidden="true" />
            ) : (
              <Search size={15} aria-hidden="true" />
            )}
            <input
              type="search"
              value={controller.searchQuery}
              placeholder="搜索片名、演员、厂牌、导演、标签…"
              aria-label="搜索片库"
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
        </div>
      </header>

      {unreadableRoots.length ? (
        <div className="library-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{unreadableRoots.join("、")} 暂时读不到，列表里可能缺少这些媒体库的影片。</span>
          <button type="button" onClick={onGoHome}>回首页处理</button>
        </div>
      ) : null}

      <div className="library-filter-row">
        <ControlSelect
          ariaLabel="按媒体库筛选"
          label="媒体库"
          onChange={(value) => controller.setMediaRootId(value || null)}
          options={mediaRootOptions}
          placement="down"
          value={controller.filters.mediaRootId ?? ""}
        />

        <details className="library-filter-menu" data-dismiss-on-outside>
          <summary className={`library-filter-trigger${controller.filters.tags.length ? " is-active" : ""}`}>
            <Tags size={14} aria-hidden="true" />
            <span>标签</span>
            {controller.filters.tags.length ? <span className="library-filter-count">{controller.filters.tags.length}</span> : null}
            <ChevronDown size={13} aria-hidden="true" />
          </summary>
          <div className="library-filter-panel">
            <input
              className="library-filter-search"
              type="search"
              value={tagQuery}
              placeholder="筛选标签…"
              aria-label="筛选标签"
              onChange={(event) => setTagQuery(event.target.value)}
            />
            <div className="library-filter-options custom-scrollbar">
              {visibleTagOptions.map((option) => (
                <label className={`library-filter-option${selectedTagKeys.has(option.key) ? " is-selected" : ""}`} key={option.key}>
                  <input
                    type="checkbox"
                    checked={selectedTagKeys.has(option.key)}
                    onChange={() => controller.toggleTag(option)}
                  />
                  <span>{option.label}</span>
                  <small>{option.count ?? 0}</small>
                </label>
              ))}
              {!visibleTagOptions.length ? <p className="library-filter-empty">没有匹配的标签</p> : null}
            </div>
            <div className="library-filter-panel-footer">
              <small>{controller.filters.tags.length ? `已选 ${controller.filters.tags.length} 个，需同时满足` : "可多选，结果需同时包含所选标签"}</small>
              {controller.filters.tags.length ? (
                <button type="button" onClick={controller.clearTags}>清除</button>
              ) : null}
            </div>
          </div>
        </details>

        <details className="library-filter-menu" data-dismiss-on-outside>
          <summary className={`library-filter-trigger${controller.filters.actor ? " is-active" : ""}`}>
            <UserRound size={14} aria-hidden="true" />
            <span>{controller.filters.actor ? controller.filters.actor.label : "演员"}</span>
            {controller.filters.actor ? <span className="library-filter-count">1</span> : null}
            <ChevronDown size={13} aria-hidden="true" />
          </summary>
          <div className="library-filter-panel">
            <input
              className="library-filter-search"
              type="search"
              value={actorQuery}
              placeholder="搜索演员…"
              aria-label="筛选演员"
              onChange={(event) => setActorQuery(event.target.value)}
            />
            <div className="library-filter-options custom-scrollbar">
              <label className={`library-filter-option${controller.filters.actor ? "" : " is-selected"}`}>
                <input
                  type="radio"
                  name="library-actor-filter"
                  checked={!controller.filters.actor}
                  onChange={() => controller.setActor(null)}
                />
                <span>全部演员</span>
              </label>
              {visibleActorOptions.map((option: LibraryActorFilter) => (
                <label className={`library-filter-option${controller.filters.actor?.key === option.key ? " is-selected" : ""}`} key={option.key}>
                  <input
                    type="radio"
                    name="library-actor-filter"
                    checked={controller.filters.actor?.key === option.key}
                    onChange={() => controller.setActor(option)}
                  />
                  <span>{option.label}</span>
                  <small>{option.count ?? 0}</small>
                </label>
              ))}
              {!visibleActorOptions.length ? <p className="library-filter-empty">没有匹配的演员</p> : null}
            </div>
            <div className="library-filter-panel-footer">
              <small>{actorQuery.trim() ? "只显示匹配的演员" : "按演员名下影片数排序，最多显示 200 位"}</small>
            </div>
          </div>
        </details>

        <details className="library-filter-menu" data-dismiss-on-outside>
          <summary className={`library-filter-trigger${productionFilterCount ? " is-active" : ""}`}>
            <Clapperboard size={14} aria-hidden="true" />
            <span>{controller.filters.studio ? controller.filters.studio.label : "出品"}</span>
            {productionFilterCount ? <span className="library-filter-count">{productionFilterCount}</span> : null}
            <ChevronDown size={13} aria-hidden="true" />
          </summary>
          <div className="library-filter-panel">
            <p className="library-filter-group-title">厂牌</p>
            <input
              className="library-filter-search"
              type="search"
              value={studioQuery}
              placeholder="搜索厂牌…"
              aria-label="筛选厂牌"
              onChange={(event) => setStudioQuery(event.target.value)}
            />
            <div className="library-filter-options is-compact custom-scrollbar">
              <label className={`library-filter-option${controller.filters.studio ? "" : " is-selected"}`}>
                <input
                  type="radio"
                  name="library-studio-filter"
                  checked={!controller.filters.studio}
                  onChange={() => controller.setStudio(null)}
                />
                <span>全部厂牌</span>
              </label>
              {visibleStudioOptions.map((option) => (
                <label className={`library-filter-option${controller.filters.studio?.key === option.key ? " is-selected" : ""}`} key={option.key}>
                  <input
                    type="radio"
                    name="library-studio-filter"
                    checked={controller.filters.studio?.key === option.key}
                    onChange={() => controller.setStudio(option)}
                  />
                  <span>{option.label}</span>
                  <small>{option.count ?? 0}</small>
                </label>
              ))}
              {!visibleStudioOptions.length ? <p className="library-filter-empty">没有匹配的厂牌</p> : null}
            </div>

            <p className="library-filter-group-title">导演</p>
            <input
              className="library-filter-search"
              type="search"
              value={directorQuery}
              placeholder="搜索导演…"
              aria-label="筛选导演"
              onChange={(event) => setDirectorQuery(event.target.value)}
            />
            <div className="library-filter-options is-compact custom-scrollbar">
              {visibleDirectorOptions.map((option) => (
                <label className={`library-filter-option${selectedDirectorKeys.has(option.key) ? " is-selected" : ""}`} key={option.key}>
                  <input
                    type="checkbox"
                    checked={selectedDirectorKeys.has(option.key)}
                    onChange={() => controller.toggleDirector(option)}
                  />
                  <span>{option.label}</span>
                  <small>{option.count ?? 0}</small>
                </label>
              ))}
              {!visibleDirectorOptions.length ? <p className="library-filter-empty">没有匹配的导演</p> : null}
            </div>
            <div className="library-filter-panel-footer">
              <small>
                {controller.filters.directors.length
                  ? `已选 ${controller.filters.directors.length} 位导演，命中任一位即可`
                  : "导演可多选，命中任一位即可；厂牌单选"}
              </small>
              {controller.filters.directors.length ? (
                <button type="button" onClick={() => controller.filters.directors.forEach((director) => controller.removeDirector(director.key))}>
                  清除
                </button>
              ) : null}
            </div>
          </div>
        </details>

        <ControlSelect
          ariaLabel="按观看状态筛选"
          label="观看"
          onChange={controller.setWatch}
          options={watchFilterOptions}
          placement="down"
          value={controller.filters.watch}
        />        <ControlSelect
          ariaLabel="按刮削状态筛选"
          label="刮削"
          onChange={controller.setScrape}
          options={scrapeFilterOptions}
          placement="down"
          value={controller.filters.scrape}
        />
        <ControlSelect
          ariaLabel="按评分筛选"
          label="评分"
          onChange={controller.setRating}
          options={ratingFilterOptions}
          placement="down"
          value={controller.filters.rating}
        />

        <button
          className={`library-filter-toggle${controller.filters.favoritesOnly ? " is-active" : ""}`}
          type="button"
          aria-pressed={controller.filters.favoritesOnly}
          onClick={controller.toggleFavoritesOnly}
        >
          <Heart size={14} fill={controller.filters.favoritesOnly ? "currentColor" : "none"} aria-hidden="true" />
          收藏
        </button>

        <button
          className="library-filter-clear"
          type="button"
          disabled={!hasAnyFilter}
          onClick={controller.clearFilters}
        >
          清除筛选{controller.activeFilterCount ? ` (${controller.activeFilterCount})` : ""}
        </button>

        <span className="library-filter-spacer" aria-hidden="true" />

        <ControlSelect
          ariaLabel="片库排序方式"
          label="排序"
          onChange={controller.setSortMode}
          options={librarySortOptions}
          placement="down"
          value={controller.sortMode}
        />
        <button
          className={`library-order-button${controller.isSortReversed ? " is-active" : ""}`}
          type="button"
          aria-label={controller.isSortReversed ? "切换为正序" : "切换为倒序"}
          title={controller.isSortReversed ? "切换为正序" : "切换为倒序"}
          onClick={controller.toggleSortReversed}
        >
          <ArrowDownUp size={15} aria-hidden="true" />
        </button>
      </div>

      {controller.filters.tags.length || controller.filters.actor || controller.filters.studio || controller.filters.directors.length || mediaRootLabel ? (
        <div className="library-active-filters" aria-label="当前筛选条件">
          {mediaRootLabel ? (
            <button type="button" onClick={() => controller.setMediaRootId(null)}>
              媒体库：{mediaRootLabel}<X size={12} aria-hidden="true" />
            </button>
          ) : null}
          {controller.filters.tags.map((tag) => (
            <button type="button" key={tag.key} onClick={() => controller.removeTag(tag.key)}>
              {tag.label}<X size={12} aria-hidden="true" />
            </button>
          ))}
          {controller.filters.actor ? (
            <button type="button" onClick={() => controller.setActor(null)}>
              演员：{controller.filters.actor.label}<X size={12} aria-hidden="true" />
            </button>
          ) : null}
          {controller.filters.studio ? (
            <button type="button" onClick={() => controller.setStudio(null)}>
              厂牌：{controller.filters.studio.label}<X size={12} aria-hidden="true" />
            </button>
          ) : null}
          {controller.filters.directors.map((director) => (
            <button type="button" key={director.key} onClick={() => controller.removeDirector(director.key)}>
              导演：{director.label}<X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}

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
    </section>
  );
}
