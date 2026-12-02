import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { PhotoAlbumEmptyState } from "./PhotoAlbumEmptyState";
import { PhotoAlbumPagination } from "./PhotoAlbumPagination";
import { PhotoAlbumSearchRow, type PhotoAlbumSearchResult } from "./PhotoAlbumSearchRow";
import { PhotoAlbumStats } from "./PhotoAlbumStats";
import { PhotoBookCard, PhotoBookMenu, type PhotoBookCardModel } from "./PhotoBookCard";
import { PhotoTagStats } from "./PhotoTagStats";
import { PhotoAlbumToolbar, type PhotoAlbumViewFilter } from "./PhotoAlbumToolbar";
import { PhotoRootStatusCard } from "./PhotoRootStatusCard";
import type { PhotoAlbum, PhotoAlbumLibraryRoot, PhotoAlbumSortDirection, PhotoAlbumSortMode, PlayerMediaRootStatus } from "./playerTypes";

type PhotoDashboardSectionProps = {
  appliedSearchQuery: string;
  currentPage: number;
  end: number;
  filter: PhotoAlbumViewFilter;
  isLoading: boolean;
  message: string;
  pageCount: number;
  /** 网格里的一格：系列卡或单本卡（聚合成什么样由 photoShelf.ts 决定）。 */
  pagedBooks: PhotoBookCardModel[];
  photoLibraryRoots: PhotoAlbumLibraryRoot[];
  photoRootStatuses: PlayerMediaRootStatus[];
  searchQuery: string;
  searchResultCount: number;
  searchResults: PhotoAlbumSearchResult[];
  sortDirection: PhotoAlbumSortDirection;
  sortDirectionOptions: Array<{ value: PhotoAlbumSortDirection; label: string }>;
  sortMode: PhotoAlbumSortMode;
  sortOptions: Array<{ value: PhotoAlbumSortMode; label: string }>;
  start: number;
  stats: {
    completed: number;
    favorites: number;
    images: number;
    total: number;
  };
  tagStats: {
    coverage: number;
    taggedAlbums: number;
    tags: Array<{ key: string; label: string; albumCount: number }>;
    totalTags: number;
  };
  tagFilterKey: string | null;
  totalVisibleAlbums: number;
  onChooseDirectory: () => void;
  onFilterChange: (filter: PhotoAlbumViewFilter) => void;
  onGridColumnCountChange: (columnCount: number) => void;
  onPageChange: (page: number) => void;
  onRandomAlbum: () => void;
  onRefresh: () => void;
  onRemoveRoot: (root: PhotoAlbumLibraryRoot) => void;
  onReauthorizeRoot: (root: PhotoAlbumLibraryRoot) => void;
  /** 系列内的章节列表在网格上方显示面包屑（返回全部 / 系列名 / 话数）。 */
  shelfHeader?: ReactNode;
  onSearchChange: (query: string) => void;
  onSearchClear: () => void;
  onSearchSubmit: () => void;
  onSelectSearchResult: (album: PhotoAlbum) => void;
  onSelectTag: (key: string | null) => void;
  onSortDirectionChange: (sortDirection: PhotoAlbumSortDirection) => void;
  onSortModeChange: (sortMode: PhotoAlbumSortMode) => void;
};

type OpenBookMenu = {
  menu: PhotoBookCardModel["menu"];
  anchorRect: DOMRect;
  /** Esc 关闭时把焦点还给打开它的那个按钮 / 卡片。 */
  focusTarget: HTMLElement;
};

export function PhotoDashboardSection({
  appliedSearchQuery,
  currentPage,
  end,
  filter,
  isLoading,
  message,
  pageCount,
  pagedBooks,
  photoLibraryRoots,
  photoRootStatuses,
  searchQuery,
  searchResultCount,
  searchResults,
  sortDirection,
  sortDirectionOptions,
  sortMode,
  sortOptions,
  start,
  stats,
  tagStats,
  tagFilterKey,
  totalVisibleAlbums,
  onChooseDirectory,
  onFilterChange,
  onGridColumnCountChange,
  onPageChange,
  onRandomAlbum,
  onRefresh,
  onRemoveRoot,
  onReauthorizeRoot,
  shelfHeader,
  onSearchChange,
  onSearchClear,
  onSearchSubmit,
  onSelectSearchResult,
  onSelectTag,
  onSortDirectionChange,
  onSortModeChange,
}: PhotoDashboardSectionProps) {
  const albumGridRef = useRef<HTMLElement>(null);
  const utilityDockRef = useRef<HTMLDivElement>(null);
  const [openUtilityPanel, setOpenUtilityPanel] = useState<"tags" | "roots" | null>(null);
  const [openBookMenu, setOpenBookMenu] = useState<OpenBookMenu | null>(null);

  useEffect(() => {
    const grid = albumGridRef.current;
    if (!grid) return;

    // 列数由 CSS 的 auto-fill 决定，这里只是把结果告诉分页，不再反写卡宽。
    const updateGridLayout = () => {
      const styles = window.getComputedStyle(grid);
      const gap = Number.parseFloat(styles.columnGap) || 0;
      const cardMin = Number.parseFloat(styles.getPropertyValue("--shelf-card-min")) || 156;
      const width = grid.getBoundingClientRect().width;
      const columnCount = Math.max(2, Math.floor((width + gap) / (cardMin + gap)));
      onGridColumnCountChange(columnCount);
    };

    updateGridLayout();
    const observer = new ResizeObserver(updateGridLayout);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [onGridColumnCountChange]);

  const handleOpenBookMenu = useCallback((model: PhotoBookCardModel, anchor: HTMLElement) => {
    setOpenBookMenu({
      menu: model.menu,
      anchorRect: anchor.getBoundingClientRect(),
      focusTarget: anchor,
    });
  }, []);

  const closeBookMenu = useCallback((options?: { restoreFocus?: boolean }) => {
    setOpenBookMenu((current) => {
      if (current && options?.restoreFocus) current.focusTarget.focus();
      return null;
    });
  }, []);

  useEffect(() => {
    if (!openUtilityPanel) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!utilityDockRef.current?.contains(event.target as Node)) setOpenUtilityPanel(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenUtilityPanel(null);
    };

    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openUtilityPanel]);

  return (
    <section className="photo-dashboard" aria-label="看图">
      <div className="photo-command-deck">
        <PhotoAlbumToolbar
          filter={filter}
          isLoading={isLoading}
          message={message}
          sortDirection={sortDirection}
          sortDirectionOptions={sortDirectionOptions}
          sortMode={sortMode}
          sortOptions={sortOptions}
          onFilterChange={onFilterChange}
          onRandomAlbum={onRandomAlbum}
          onRefresh={onRefresh}
          onSortDirectionChange={onSortDirectionChange}
          onSortModeChange={onSortModeChange}
          randomDisabled={isLoading || !totalVisibleAlbums}
        />

        <PhotoAlbumSearchRow query={searchQuery} resultCount={searchResultCount} results={searchResults} onChange={onSearchChange} onClear={onSearchClear} onSubmit={onSearchSubmit} onSelect={onSelectSearchResult} />

        <PhotoAlbumStats stats={stats} />
      </div>

      <div className="photo-dashboard-utilities" ref={utilityDockRef}>
        <PhotoTagStats {...tagStats} selectedTagKey={tagFilterKey} isOpen={openUtilityPanel === "tags"} onSelectTag={onSelectTag} onToggle={() => setOpenUtilityPanel((current) => current === "tags" ? null : "tags")} />

        <PhotoRootStatusCard
          isLoading={isLoading}
          roots={photoLibraryRoots}
          statuses={photoRootStatuses}
          isOpen={openUtilityPanel === "roots"}
          onAdd={onChooseDirectory}
          onRefresh={onRefresh}
          onRemove={onRemoveRoot}
          onReauthorize={onReauthorizeRoot}
          onToggle={() => setOpenUtilityPanel((current) => current === "roots" ? null : "roots")}
        />
      </div>

      {shelfHeader}

      {totalVisibleAlbums ? (
        <>
          <section ref={albumGridRef} className="photo-shelf-grid">
            {pagedBooks.map((model) => (
              <PhotoBookCard key={model.id} model={model} onOpenMenu={handleOpenBookMenu} />
            ))}
          </section>
          <PhotoAlbumPagination
            currentPage={currentPage}
            end={end}
            pageCount={pageCount}
            start={start}
            total={totalVisibleAlbums}
            onPageChange={onPageChange}
          />
        </>
      ) : (
        <PhotoAlbumEmptyState
          filter={filter}
          isLoading={isLoading}
          searchQuery={appliedSearchQuery}
          onChooseDirectory={onChooseDirectory}
        />
      )}

      {openBookMenu ? (
        <PhotoBookMenu
          menu={openBookMenu.menu}
          anchorRect={openBookMenu.anchorRect}
          onClose={closeBookMenu}
        />
      ) : null}
    </section>
  );
}
