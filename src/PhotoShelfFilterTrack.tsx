import { Search, X } from "lucide-react";

import { ControlSelect } from "./ControlSelect";
import { photoShelfStatusOptions, type PhotoShelfStatus } from "./photoShelfState";
import type { PhotoAlbumSortDirection, PhotoAlbumSortMode } from "./playerTypes";

/**
 * 书架筛选轨。
 *
 * 一行之内三组：状态（五档单选）/ 来源 + 标签（各一个下拉，选了就自己显示值并带独立 ×）/
 * 排序 + 方向 + 搜索。所有取值都由调用方写进 URL，这里只负责把值显示成 chip。
 */

export type PhotoShelfFacetOption = { value: string; label: string };

type PhotoShelfFilterTrackProps = {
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
  // 系列层只留排序与搜索：状态 / 来源 / 标签分面在书架层才有意义。
  showFacets?: boolean;
};

export function PhotoShelfFilterTrack({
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
  showFacets = true,
}: PhotoShelfFilterTrackProps) {
  return (
    <div className="photo-shelf-filter-wrap">
      <div className="photo-shelf-filter-track">
        {showFacets ? (
          <>
            <div className="photo-shelf-chips" role="group" aria-label="按阅读状态筛选">
              {photoShelfStatusOptions.map((option) => (
                <button
                  key={option.value}
                  className={`photo-shelf-chip${status === option.value ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={status === option.value}
                  onClick={() => onStatusChange(option.value)}
                >
                  {option.label}
                  <span className="photo-shelf-chip-count">{statusCounts[option.value] ?? 0}</span>
                </button>
              ))}
            </div>

            <span className="photo-filter-divider" aria-hidden="true" />

            <div className="photo-shelf-facets">
              <div className={`photo-shelf-facet${rootId ? " is-set" : ""}`}>
                <ControlSelect
                  ariaLabel="按来源媒体库筛选"
                  className="photo-shelf-chip-select"
                  hideLabel
                  label="来源"
                  placement="down"
                  prefix="来源："
                  value={rootId ?? ""}
                  options={rootOptions}
                  onChange={(value) => onRootChange(value || null)}
                />
                {rootId ? (
                  <button
                    className="photo-shelf-chip-clear"
                    type="button"
                    aria-label="清除来源筛选"
                    onClick={() => onRootChange(null)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <div className={`photo-shelf-facet${tagKey ? " is-set" : ""}`}>
                <ControlSelect
                  ariaLabel="按标签筛选"
                  className="photo-shelf-chip-select"
                  hideLabel
                  label="标签"
                  placement="down"
                  prefix="标签："
                  value={tagKey ?? ""}
                  options={tagOptions}
                  onChange={(value) => onTagChange(value || null)}
                />
                {tagKey ? (
                  <button
                    className="photo-shelf-chip-clear"
                    type="button"
                    aria-label="清除标签筛选"
                    onClick={() => onTagChange(null)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            <span className="photo-filter-divider" aria-hidden="true" />
          </>
        ) : null}

        <div className="photo-shelf-facets">
          <ControlSelect
            ariaLabel="排序方式"
            className="photo-shelf-chip-select"
            hideLabel
            label="排序"
            placement="down"
            prefix="排序："
            value={sortMode}
            options={sortOptions}
            onChange={(value) => onSortModeChange(value as PhotoAlbumSortMode)}
          />
          <ControlSelect
            ariaLabel="排序方向"
            className="photo-shelf-chip-select"
            hideLabel
            label="方向"
            placement="down"
            prefix="方向："
            value={sortDirection}
            options={sortDirectionOptions}
            onChange={(value) => onSortDirectionChange(value as PhotoAlbumSortDirection)}
          />
          {hasActiveFilters ? (
            <button className="photo-shelf-chip is-quiet" type="button" onClick={onResetFilters}>
              清除筛选
            </button>
          ) : null}
        </div>

        <div className="photo-shelf-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder="搜书名、话名、路径"
            aria-label="搜索书架"
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onQuerySubmit();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                onQueryClear();
              }
            }}
          />
          {query ? (
            <button className="photo-shelf-search-clear" type="button" aria-label="清除搜索" onClick={onQueryClear}>
              <X size={13} aria-hidden="true" />
            </button>
          ) : null}
          {query.trim() ? <span className="photo-shelf-search-count">{matchCount} 命中</span> : null}
        </div>
      </div>
    </div>
  );
}
