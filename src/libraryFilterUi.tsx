import { Check, ChevronDown, RotateCcw, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { libraryFacetGroups, type LibraryFacetView } from "./libraryFacets";
import { libraryViewPresets, type LibraryViewId } from "./libraryBrowse";
import { playlistSortOptions } from "./playerConstants";
import type { PlaylistSortMode } from "./playerTypes";

/** 选项浏览器每批 40 个：一屏能看完，又不会为了"全展开"造出上千个按钮。 */
const OPTION_PAGE = 40;
/** 少于这个数量就不必给搜索框：翻两下就到底了。 */
const OPTION_SEARCH_MIN = 13;
/** 已选项置顶的上限：选了几十个还全列在上面，就失去"置顶"的意义了。 */
const PINNED_LIMIT = 24;

const POPUP_WIDTH = 344;

function useViewportWidth() {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 1280 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

type LibraryPopupProps = {
  isOpen: boolean;
  anchorRect: DOMRect | null;
  label: string;
  width?: number;
  onClose: (restoreFocus: boolean) => void;
  children: ReactNode;
};

/**
 * 片库浮层：筛选面板与排序菜单共用。
 *
 * 位置按"打开那一刻锚点的矩形"算，不跟 DOM 元素绑定——筛选项一选中，chip 会从
 * "未设置"换成"已设置"的另一种节点，跟着元素算会让面板跳到左上角。
 */
export function LibraryPopup({ isOpen, anchorRect, label, width = POPUP_WIDTH, onClose, children }: LibraryPopupProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const viewportWidth = useViewportWidth();
  // ≤620 走 CSS 的贴底抽屉形态，位置交给样式，不再算坐标。
  const isSheetMode = viewportWidth <= 620;

  useLayoutEffect(() => {
    if (!isOpen) {
      setBox(null);
      return undefined;
    }
    if (isSheetMode) {
      setBox(null);
      return undefined;
    }
    const measure = () => {
      const panel = panelRef.current;
      if (!panel) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gutter = 12;
      const gap = 8;
      const panelWidth = Math.min(width, vw - gutter * 2);
      panel.style.width = `${panelWidth}px`;
      const panelHeight = panel.getBoundingClientRect().height;
      const anchorLeft = anchorRect?.left ?? gutter;
      const anchorTop = anchorRect?.top ?? gutter;
      const anchorBottom = anchorRect?.bottom ?? gutter;
      const left = Math.min(Math.max(gutter, anchorLeft), Math.max(gutter, vw - gutter - panelWidth));
      let top = anchorBottom + gap;
      if (top + panelHeight > vh - gutter) top = Math.max(gutter, anchorTop - gap - panelHeight);
      setBox({ left, top, width: panelWidth });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    if (panelRef.current && observer) observer.observe(panelRef.current);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [anchorRect, isOpen, isSheetMode, width]);

  useEffect(() => {
    if (!isOpen) return undefined;
    panelRef.current?.focus({ preventScroll: true });

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      // 点在另一个 chip / 触发键上：交给它自己的 onClick 处理，否则会"关了又开"。
      if (target instanceof Element && target.closest("[data-library-popup-anchor]")) return;
      onClose(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose(true);
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <>
      {isSheetMode ? <div className="library-popup-scrim" onPointerDown={() => onClose(false)} /> : null}
      <div
        className={`library-popup${isSheetMode ? " is-sheet" : ""}`}
        ref={panelRef}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        style={isSheetMode ? undefined : { left: box?.left ?? 0, top: box?.top ?? 0, width: box?.width ?? width, visibility: box ? "visible" : "hidden" }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

type LibraryChipProps = {
  facet: LibraryFacetView;
  isOpen: boolean;
  onToggle: (event: React.MouseEvent<HTMLElement>) => void;
  onClear: () => void;
};

/** 一个筛选维度 = 一个 chip；未设置显示 `＋`，已设置直接把值写在上面。 */
export function LibraryChip({ facet, isOpen, onToggle, onClear }: LibraryChipProps) {
  const Icon = facet.def.icon;
  const expanded = isOpen ? "true" : "false";

  if (facet.def.kind === "toggle") {
    return (
      <button
        className={`library-chip library-chip-toggle${facet.isSet ? " is-set" : ""}`}
        type="button"
        aria-pressed={facet.isSet}
        data-library-popup-anchor
        onClick={onToggle}
      >
        <Icon size={13} aria-hidden="true" fill={facet.isSet ? "currentColor" : "none"} />
        <span className="library-chip-key">{facet.def.label}</span>
        {facet.isSet ? <span className="library-chip-val">{facet.valueText}</span> : null}
      </button>
    );
  }

  if (!facet.isSet) {
    return (
      <button
        className={`library-chip${isOpen ? " is-open" : ""}`}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-library-popup-anchor
        onClick={onToggle}
      >
        <Icon size={13} aria-hidden="true" />
        <span className="library-chip-key">{facet.def.label}</span>
        <span className="library-chip-plus" aria-hidden="true">＋</span>
      </button>
    );
  }

  return (
    <span className={`library-chip-set${isOpen ? " is-open" : ""}`}>
      <button
        className="library-chip-main"
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-library-popup-anchor
        onClick={onToggle}
      >
        <Icon size={13} aria-hidden="true" />
        <span className="library-chip-key">{facet.def.label}</span>
        <span className="library-chip-val" title={facet.valueText}>{facet.valueText}</span>
      </button>
      <button
        className="library-chip-x"
        type="button"
        aria-label={`清除${facet.def.label}筛选`}
        title={`清除${facet.def.label}筛选`}
        onClick={onClear}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

type OptionBrowserProps = {
  facet: LibraryFacetView;
  onPick: (option: { key: string; label: string } | null) => void;
  /** 单选维度选完就收面板；多选维度留在原地继续勾。 */
  closeOnPick: boolean;
  onRequestClose: () => void;
  /** 抽屉里是整套维度一起滚，这里不再各自出滚动条。 */
  autoFocusSearch?: boolean;
};

function OptionBrowser({ facet, onPick, closeOnPick, onRequestClose, autoFocusSearch }: OptionBrowserProps) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(OPTION_PAGE);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matched = useMemo(
    () => (normalizedQuery
      ? facet.options.filter((option) =>
        option.label.toLocaleLowerCase().includes(normalizedQuery)
        || (option.detail?.toLocaleLowerCase().includes(normalizedQuery) ?? false)
        || (option.title?.toLocaleLowerCase().includes(normalizedQuery) ?? false))
      : facet.options),
    [facet.options, normalizedQuery],
  );

  const pinned = useMemo(() => {
    if (normalizedQuery || !facet.selectedKeys.size) return [];
    return matched.filter((option) => facet.selectedKeys.has(option.key)).slice(0, PINNED_LIMIT);
  }, [facet.selectedKeys, matched, normalizedQuery]);

  const rest = useMemo(
    () => matched.filter((option) => !facet.selectedKeys.has(option.key)),
    [facet.selectedKeys, matched],
  );

  const visibleRest = rest.slice(0, Math.max(OPTION_PAGE, limit - pinned.length));
  const remaining = rest.length - visibleRest.length;
  const hiddenPinned = normalizedQuery ? 0 : Math.max(0, matched.filter((option) => facet.selectedKeys.has(option.key)).length - pinned.length);

  const pick = (option: { key: string; label: string } | null) => {
    onPick(option);
    if (closeOnPick) onRequestClose();
  };

  return (
    <div className="library-option-browser">
      {facet.options.length >= OPTION_SEARCH_MIN ? (
        <input
          className="library-option-search"
          type="search"
          value={query}
          placeholder={`在 ${facet.options.length} 个${facet.def.label}里搜…`}
          aria-label={`搜索${facet.def.label}`}
          autoFocus={autoFocusSearch}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(OPTION_PAGE);
          }}
        />
      ) : null}

      {facet.isSet ? (
        <button className="library-option is-reset" type="button" onClick={() => pick(null)}>
          <RotateCcw size={12} aria-hidden="true" />
          <span>不限{facet.def.label}</span>
        </button>
      ) : null}

      <div className="library-option-list" role="group" aria-label={`${facet.def.label}选项`}>
        {pinned.map((option) => (
          <button
            className="library-option is-selected"
            type="button"
            aria-pressed="true"
            key={`pinned-${option.key}`}
            title={option.title}
            onClick={() => pick(option)}
          >
            <Check size={12} aria-hidden="true" />
            <span className="library-option-label">{option.label}</span>
            {option.detail ? <small>{option.detail}</small> : null}
            {typeof option.count === "number" ? <small>{option.count.toLocaleString("zh-CN")}</small> : null}
          </button>
        ))}
        {visibleRest.map((option) => (
          <button
            className="library-option"
            type="button"
            aria-pressed="false"
            key={option.key}
            title={option.title}
            onClick={() => pick(option)}
          >
            <span className="library-option-label">{option.label}</span>
            {option.detail ? <small>{option.detail}</small> : null}
            {typeof option.count === "number" ? <small>{option.count.toLocaleString("zh-CN")}</small> : null}
          </button>
        ))}
      </div>

      {!matched.length ? <p className="library-option-empty">没有匹配的{facet.def.label}</p> : null}
      {hiddenPinned ? (
        <p className="library-option-note">已选 {facet.selectedKeys.size} 个，上面只列了前 {PINNED_LIMIT} 个，剩下的用搜索框定位。</p>
      ) : null}
      {remaining > 0 ? (
        <button className="library-option-more" type="button" onClick={() => setLimit((value) => value + OPTION_PAGE)}>
          再显示 {Math.min(OPTION_PAGE, remaining)} 个（还有 {remaining}）
        </button>
      ) : null}
    </div>
  );
}

type FacetPanelProps = {
  facet: LibraryFacetView;
  onRequestClose: () => void;
};

/** 单个维度的面板：chip 点开就是它，不用进「全部筛选」再找一遍。 */
export function LibraryFacetPanel({ facet, onRequestClose }: FacetPanelProps) {
  return (
    <div className="library-facet-panel">
      <header className="library-popup-head">
        <span className="library-popup-title">{facet.def.label}</span>
        {facet.def.hint ? <span className="library-popup-hint">{facet.def.hint}</span> : null}
      </header>
      <OptionBrowser
        autoFocusSearch={false}
        closeOnPick={facet.def.kind === "single"}
        facet={facet}
        onPick={(option) => (option ? facet.select(option) : facet.clear())}
        onRequestClose={onRequestClose}
      />
    </div>
  );
}

type FilterSheetProps = {
  facets: LibraryFacetView[];
  activeFilterCount: number;
  onClearAll: () => void;
  onRequestClose: () => void;
};

/** 抽屉里的一段维度：分组标题 + 每个维度自己的选项浏览器。 */
function SheetFacet({ facet }: { facet: LibraryFacetView }) {
  return (
    <div className="library-sheet-facet">
      <div className="library-sheet-facet-head">
        <span>{facet.def.label}</span>
        {facet.def.hint ? <small>{facet.def.hint}</small> : null}
      </div>
      <OptionBrowser
        closeOnPick={facet.def.kind === "single"}
        facet={facet}
        onPick={(option) => (option ? facet.select(option) : facet.clear())}
        onRequestClose={() => undefined}
      />
    </div>
  );
}

/** 「全部筛选」：主轨放不下的维度（厂牌 / 导演）与窄屏下的完整入口。 */
export function LibraryFilterSheet({ facets, activeFilterCount, onClearAll, onRequestClose }: FilterSheetProps) {
  const drawerFacets = facets.filter((facet) => facet.def.group === null);
  return (
    <div className="library-filter-sheet">
      <header className="library-popup-head">
        <span className="library-popup-title">全部筛选</span>
        <button
          className="library-popup-close"
          type="button"
          aria-label="关闭全部筛选"
          onClick={onRequestClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      <div className="library-sheet-body">
        {libraryFacetGroups.map((group) => {
          const groupFacets = facets.filter((facet) => facet.def.group === group.id);
          if (!groupFacets.length) return null;
          return (
            <section className="library-sheet-section" key={group.id} aria-label={group.label}>
              <h3>{group.label}</h3>
              {groupFacets.map((facet) => <SheetFacet facet={facet} key={facet.def.id} />)}
            </section>
          );
        })}
        {drawerFacets.length ? (
          <section className="library-sheet-section" aria-label="出品">
            <h3>出品</h3>
            {drawerFacets.map((facet) => <SheetFacet facet={facet} key={facet.def.id} />)}
          </section>
        ) : null}
        <section className="library-sheet-section" aria-label="说明">
          <p className="library-sheet-note">
            厂牌与导演是资料类维度、取值多且互有重叠，只在「更多」里出现；分辨率与时长要等 ffprobe 探测结果落库后才可靠，暂不做筛选项。
          </p>
        </section>
      </div>
      <footer className="library-sheet-foot">
        <span>{activeFilterCount ? `已设置 ${activeFilterCount} 项条件` : "未设置筛选条件"}</span>
        <button className="library-sheet-clear" type="button" disabled={!activeFilterCount} onClick={onClearAll}>
          清除全部
        </button>
      </footer>
    </div>
  );
}

const sortGroups: Array<{ id: string; label: string; values: PlaylistSortMode[] }> = [
  { id: "time", label: "时间", values: ["modified", "releaseDate"] },
  { id: "video", label: "影片", values: ["name", "size", "actor"] },
  { id: "mine", label: "我的", values: ["rating", "playedDuration", "playIntensity", "playCount", "emissionCount"] },
];

/** 片库按文件时间排序时叫"最近添加"更贴近浏览语义；底层仍是播放列表的 modified 口径。 */
export function librarySortLabel(mode: PlaylistSortMode) {
  const option = playlistSortOptions.find((item) => item.value === mode);
  return mode === "modified" ? "最近添加" : option?.label ?? mode;
}

/** 方向按钮上的文字随口径变：时间说新→旧、评分说高→低、文件名说 A→Z。 */
export function librarySortDirectionLabel(mode: PlaylistSortMode, isReversed: boolean) {
  const ascending = (() => {
    switch (mode) {
      case "size":
        return isReversed ? "小→大" : "大→小";
      case "name":
      case "actor":
        return isReversed ? "Z→A" : "A→Z";
      case "rating":
      case "playIntensity":
      case "playCount":
      case "emissionCount":
      case "playedDuration":
        return isReversed ? "低→高" : "高→低";
      default:
        return isReversed ? "旧→新" : "新→旧";
    }
  })();
  return ascending;
}

type SortMenuProps = {
  sortMode: PlaylistSortMode;
  isSortReversed: boolean;
  onSelect: (mode: PlaylistSortMode) => void;
  onToggleReversed: () => void;
  onRequestClose: () => void;
};

export function LibrarySortMenu({ sortMode, isSortReversed, onSelect, onToggleReversed, onRequestClose }: SortMenuProps) {
  return (
    <div className="library-sort-menu">
      <header className="library-popup-head">
        <span className="library-popup-title">排序</span>
        <span className="library-popup-hint">{librarySortDirectionLabel(sortMode, isSortReversed)}</span>
      </header>
      {sortGroups.map((group) => {
        const options = playlistSortOptions.filter((option) => group.values.includes(option.value as PlaylistSortMode));
        if (!options.length) return null;
        return (
          <section className="library-sort-section" key={group.id} aria-label={group.label}>
            <h3>{group.label}</h3>
            {options.map((option) => {
              const active = option.value === sortMode;
              return (
                <button
                  className={`library-sort-item${active ? " is-active" : ""}`}
                  type="button"
                  aria-checked={active}
                  role="menuitemradio"
                  key={option.value}
                  onClick={() => {
                    onSelect(option.value as PlaylistSortMode);
                    onRequestClose();
                  }}
                >
                  <span className="library-sort-item-label">{option.value === "modified" ? "最近添加" : option.label}</span>
                  {active ? <Check size={13} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </section>
        );
      })}
      <footer className="library-sort-foot">
        <button className="library-sort-reverse" type="button" onClick={onToggleReversed}>
          <ChevronDown className={isSortReversed ? "is-flipped" : ""} size={14} aria-hidden="true" />
          {isSortReversed ? "当前为反序，切回正序" : `当前为正序，切成${librarySortDirectionLabel(sortMode, true)}`}
        </button>
      </footer>
    </div>
  );
}

type ViewMenuProps = {
  viewId: LibraryViewId | "custom";
  onSelect: (id: LibraryViewId) => void;
};

export function LibraryViewMenu({ viewId, onSelect }: ViewMenuProps) {
  return (
    <div className="library-view-menu">
      <header className="library-popup-head">
        <span className="library-popup-title">视图</span>
        <span className="library-popup-hint">一套常用条件</span>
      </header>
      {libraryViewPresets.map((preset) => (
        <button
          className={`library-view-item${preset.id === viewId ? " is-active" : ""}`}
          type="button"
          aria-checked={preset.id === viewId}
          role="menuitemradio"
          key={preset.id}
          onClick={() => onSelect(preset.id)}
        >
          <span>
            <span className="library-view-item-label">{preset.label}</span>
            <small>{preset.hint}</small>
          </span>
          {preset.id === viewId ? <Check size={13} aria-hidden="true" /> : null}
        </button>
      ))}
      {viewId === "custom" ? (
        <p className="library-view-note">当前是手动组合的条件，选中上面任一视图会覆盖它。</p>
      ) : null}
    </div>
  );
}
