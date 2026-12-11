import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  Dices,
  Eye,
  Film,
  Heart,
  RotateCcw,
  Ruler,
  Sparkles,
  Tag,
  UserCheck,
  X,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";

import {
  actorAgeRangeOptions,
  actorBustRangeOptions,
  actorHeightRangeOptions,
  actorHipRangeOptions,
  actorMinVideosOptions,
  actorSortOptions,
  actorWaistRangeOptions,
  actorWatchFilterOptions,
  countActiveActorFilters,
  defaultActorFilters,
  getActorSortOption,
  type ActorFacetCounts,
  type ActorFilterState,
  type ActorSort,
  type ActorSortDirection,
} from "./actorDiscovery";
import { LibraryPopup } from "./libraryFilterUi";

type ActorFacetId = "cup" | "height" | "age" | "measurements" | "watch" | "tags" | "minVideos";

const OPTION_PAGE = 40;
const OPTION_SEARCH_MIN = 13;
const PINNED_LIMIT = 24;

type ChipProps = {
  icon: ReactNode;
  label: string;
  valueText: string;
  isSet: boolean;
  isOpen: boolean;
  onToggle: (event: React.MouseEvent<HTMLElement>) => void;
  onClear: () => void;
};

function ActorFilterChip({ icon, label, valueText, isSet, isOpen, onToggle, onClear }: ChipProps) {
  if (!isSet) {
    return (
      <button
        className={`library-chip${isOpen ? " is-open" : ""}`}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-library-popup-anchor
        onClick={onToggle}
      >
        {icon}
        <span className="library-chip-key">{label}</span>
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
        {icon}
        <span className="library-chip-key">{label}</span>
        <span className="library-chip-val" title={valueText}>{valueText}</span>
      </button>
      <button
        className="library-chip-x"
        type="button"
        aria-label={`清除${label}筛选`}
        title={`清除${label}筛选`}
        onClick={onClear}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

function ActorTagOptionBrowser({
  options,
  selected,
  onToggle,
}: {
  options: { value: string; label: string; count: number }[];
  selected: readonly string[];
  onToggle: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(OPTION_PAGE);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const normalizedQuery = query.trim().toLocaleLowerCase();

  const matched = useMemo(
    () => (normalizedQuery
      ? options.filter((option) => option.label.toLocaleLowerCase().includes(normalizedQuery))
      : options),
    [normalizedQuery, options],
  );

  const pinned = useMemo(() => {
    if (normalizedQuery || !selectedSet.size) return [];
    return matched.filter((option) => selectedSet.has(option.value)).slice(0, PINNED_LIMIT);
  }, [matched, normalizedQuery, selectedSet]);

  const rest = useMemo(
    () => matched.filter((option) => !selectedSet.has(option.value)),
    [matched, selectedSet],
  );

  const visibleRest = rest.slice(0, Math.max(OPTION_PAGE, limit - pinned.length));
  const remaining = rest.length - visibleRest.length;

  return (
    <div className="library-option-browser">
      {options.length >= OPTION_SEARCH_MIN ? (
        <input
          className="library-option-search"
          type="search"
          value={query}
          placeholder={`在 ${options.length} 个标签里搜…`}
          aria-label="搜索演员标签"
          autoFocus
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(OPTION_PAGE);
          }}
        />
      ) : null}
      {pinned.length ? (
        <div className="library-option-group">
          <div className="library-option-group-label">已选（{selected.length}）</div>
          <div className="library-option-grid">
            {pinned.map((option) => (
              <button
                key={option.value}
                type="button"
                className="library-option-chip is-selected"
                aria-pressed="true"
                onClick={() => onToggle(option.value)}
              >
                <span className="library-option-name">{option.label}</span>
                <span className="library-option-count">{option.count}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {visibleRest.length ? (
        <div className="library-option-grid">
          {visibleRest.map((option) => {
            const isSelected = selectedSet.has(option.value);
            return (
              <button
                key={option.value}
                type="button"
                className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                aria-pressed={isSelected}
                onClick={() => onToggle(option.value)}
              >
                <span className="library-option-name">{option.label}</span>
                <span className="library-option-count">{option.count}</span>
              </button>
            );
          })}
        </div>
      ) : !pinned.length ? (
        <p className="library-option-empty">没有匹配「{query.trim()}」的标签</p>
      ) : null}
      {remaining > 0 ? (
        <button
          type="button"
          className="library-option-more"
          onClick={() => setLimit((value) => value + OPTION_PAGE)}
        >
          再显示 {Math.min(OPTION_PAGE, remaining)} 个（还有 {remaining}）
        </button>
      ) : null}
    </div>
  );
}

type ActorFilterTrackProps = {
  filters: ActorFilterState;
  facetCounts: ActorFacetCounts;
  onChange: (next: ActorFilterState) => void;
  onReset: () => void;
};

export function ActorFilterTrack({ filters, facetCounts, onChange, onReset }: ActorFilterTrackProps) {
  const [openFacet, setOpenFacet] = useState<ActorFacetId | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);

  const activeCount = countActiveActorFilters(filters);

  const closePopup = useCallback((restoreFocus: boolean) => {
    setOpenFacet(null);
    if (restoreFocus) {
      window.requestAnimationFrame(() => lastTriggerRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  const toggleFacet = (facetId: ActorFacetId, event: React.MouseEvent<HTMLElement>) => {
    if (openFacet === facetId) {
      closePopup(false);
      return;
    }
    const trigger = event.currentTarget;
    lastTriggerRef.current = trigger;
    setAnchorRect(trigger.getBoundingClientRect());
    setOpenFacet(facetId);
  };

  const cupValueText = filters.cups.length <= 2
    ? filters.cups.map((cup) => `${cup}杯`).join(" / ")
    : `${filters.cups[0]}杯 +${filters.cups.length - 1}`;

  const heightValueText = actorHeightRangeOptions.find((item) => item.value === filters.heightRange)?.label ?? "";
  const ageValueText = actorAgeRangeOptions.find((item) => item.value === filters.ageRange)?.label ?? "";

  const measurementParts: string[] = [];
  if (filters.bustRange) {
    const label = actorBustRangeOptions.find((item) => item.value === filters.bustRange)?.label ?? "";
    if (label) measurementParts.push(`胸${label.replace("cm", "")}`);
  }
  if (filters.waistRange) {
    const label = actorWaistRangeOptions.find((item) => item.value === filters.waistRange)?.label ?? "";
    if (label) measurementParts.push(`腰${label.replace("cm", "")}`);
  }
  if (filters.hipRange) {
    const label = actorHipRangeOptions.find((item) => item.value === filters.hipRange)?.label ?? "";
    if (label) measurementParts.push(`臀${label.replace("cm", "")}`);
  }
  const hasMeasurementsFilter = measurementParts.length > 0;
  const measurementsValueText = measurementParts.join(" · ");

  const watchValueText = actorWatchFilterOptions.find((item) => item.value === filters.watchState)?.label ?? "";
  const tagsValueText = filters.tags.length <= 2
    ? filters.tags.join("、")
    : `${filters.tags[0]} +${filters.tags.length - 1}`;
  const minVideosValueText = actorMinVideosOptions.find((item) => item.value === filters.minVideos)?.label ?? "";

  const toggleCup = (cup: string) => {
    const exists = filters.cups.includes(cup);
    const nextCups = exists ? filters.cups.filter((item) => item !== cup) : [...filters.cups, cup];
    onChange({ ...filters, cups: nextCups });
  };

  const toggleTag = (tag: string) => {
    const exists = filters.tags.includes(tag);
    const nextTags = exists ? filters.tags.filter((item) => item !== tag) : [...filters.tags, tag];
    onChange({ ...filters, tags: nextTags });
  };

  const popupMeta: Record<ActorFacetId, { title: string; hint?: string; clear: () => void; isSet: boolean }> = {
    cup: {
      title: "罩杯",
      hint: "可多选（满足任一）",
      isSet: filters.cups.length > 0,
      clear: () => onChange({ ...filters, cups: [] }),
    },
    height: {
      title: "身高",
      isSet: filters.heightRange !== null,
      clear: () => onChange({ ...filters, heightRange: null }),
    },
    age: {
      title: "年龄",
      isSet: filters.ageRange !== null,
      clear: () => onChange({ ...filters, ageRange: null }),
    },
    measurements: {
      title: "三围",
      hint: "胸 / 腰 / 臀可组合",
      isSet: hasMeasurementsFilter,
      clear: () => onChange({ ...filters, bustRange: null, waistRange: null, hipRange: null }),
    },
    watch: {
      title: "观看状态",
      isSet: filters.watchState !== null,
      clear: () => onChange({ ...filters, watchState: null }),
    },
    tags: {
      title: "常演标签",
      hint: "多选需同时满足",
      isSet: filters.tags.length > 0,
      clear: () => onChange({ ...filters, tags: [] }),
    },
    minVideos: {
      title: "作品数",
      isSet: filters.minVideos !== null,
      clear: () => onChange({ ...filters, minVideos: null }),
    },
  };

  const currentMeta = openFacet ? popupMeta[openFacet] : null;

  return (
    <div className="actor-filter-track" role="region" aria-label="演员筛选条件">
      <div className="actor-filter-chips">
        <ActorFilterChip
          icon={<Sparkles size={13} aria-hidden="true" />}
          label="罩杯"
          valueText={cupValueText}
          isSet={filters.cups.length > 0}
          isOpen={openFacet === "cup"}
          onToggle={(event) => toggleFacet("cup", event)}
          onClear={() => onChange({ ...filters, cups: [] })}
        />
        <ActorFilterChip
          icon={<Ruler size={13} aria-hidden="true" />}
          label="身高"
          valueText={heightValueText}
          isSet={filters.heightRange !== null}
          isOpen={openFacet === "height"}
          onToggle={(event) => toggleFacet("height", event)}
          onClear={() => onChange({ ...filters, heightRange: null })}
        />
        <ActorFilterChip
          icon={<Calendar size={13} aria-hidden="true" />}
          label="年龄"
          valueText={ageValueText}
          isSet={filters.ageRange !== null}
          isOpen={openFacet === "age"}
          onToggle={(event) => toggleFacet("age", event)}
          onClear={() => onChange({ ...filters, ageRange: null })}
        />
        <ActorFilterChip
          icon={<Heart size={13} aria-hidden="true" />}
          label="三围"
          valueText={measurementsValueText}
          isSet={hasMeasurementsFilter}
          isOpen={openFacet === "measurements"}
          onToggle={(event) => toggleFacet("measurements", event)}
          onClear={() => onChange({ ...filters, bustRange: null, waistRange: null, hipRange: null })}
        />
        <span className="library-rail-sep" aria-hidden="true" />
        <ActorFilterChip
          icon={<Eye size={13} aria-hidden="true" />}
          label="观看"
          valueText={watchValueText}
          isSet={filters.watchState !== null}
          isOpen={openFacet === "watch"}
          onToggle={(event) => toggleFacet("watch", event)}
          onClear={() => onChange({ ...filters, watchState: null })}
        />
        <ActorFilterChip
          icon={<Tag size={13} aria-hidden="true" />}
          label="标签"
          valueText={tagsValueText}
          isSet={filters.tags.length > 0}
          isOpen={openFacet === "tags"}
          onToggle={(event) => toggleFacet("tags", event)}
          onClear={() => onChange({ ...filters, tags: [] })}
        />
        <ActorFilterChip
          icon={<Film size={13} aria-hidden="true" />}
          label="作品数"
          valueText={minVideosValueText}
          isSet={filters.minVideos !== null}
          isOpen={openFacet === "minVideos"}
          onToggle={(event) => toggleFacet("minVideos", event)}
          onClear={() => onChange({ ...filters, minVideos: null })}
        />
        <button
          className={`library-chip library-chip-toggle${filters.onlyWithProfile ? " is-set" : ""}`}
          type="button"
          aria-pressed={filters.onlyWithProfile}
          title={`只显示已收录身材/年龄资料的演员（共 ${facetCounts.withProfileCount} 位）`}
          onClick={() => onChange({ ...filters, onlyWithProfile: !filters.onlyWithProfile })}
        >
          <UserCheck size={13} aria-hidden="true" />
          <span className="library-chip-key">有资料</span>
          {filters.onlyWithProfile ? <span className="library-chip-val">{facetCounts.withProfileCount}</span> : null}
        </button>
      </div>

      <button
        className="library-rail-clear"
        type="button"
        disabled={activeCount === 0}
        onClick={onReset}
      >
        <RotateCcw size={12} aria-hidden="true" />
        {activeCount > 0 ? `清除 ${activeCount}` : "清除筛选"}
      </button>

      <LibraryPopup
        isOpen={openFacet !== null}
        anchorRect={anchorRect}
        label={currentMeta ? `筛选${currentMeta.title}` : "筛选"}
        width={openFacet === "measurements" ? 380 : 344}
        onClose={closePopup}
      >
        {openFacet && currentMeta ? (
          <div className="library-facet-panel">
            <div className="library-panel-head">
              <strong>{currentMeta.title}</strong>
              {currentMeta.hint ? <span className="library-panel-hint">{currentMeta.hint}</span> : null}
            </div>
            <div className="library-panel-body">
              {openFacet === "cup" ? (
                facetCounts.cups.length ? (
                  <div className="library-option-grid">
                    {facetCounts.cups.map((option) => {
                      const isSelected = filters.cups.includes(option.value);
                      return (
                        <button
                          key={option.value}
                          type="button"
                          className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                          aria-pressed={isSelected}
                          onClick={() => toggleCup(option.value)}
                        >
                          <span className="library-option-name">{option.label}</span>
                          <span className="library-option-count">{option.count}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="library-option-empty">暂无已收录罩杯的演员，同步 Amane 资料后会出现在这里。</p>
                )
              ) : null}

              {openFacet === "height" ? (
                <div className="library-option-grid">
                  {actorHeightRangeOptions.map((option) => {
                    const isSelected = filters.heightRange === option.value;
                    const count = facetCounts.heights[option.value];
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        disabled={count === 0 && !isSelected}
                        onClick={() => {
                          onChange({ ...filters, heightRange: isSelected ? null : option.value });
                          closePopup(false);
                        }}
                      >
                        <span className="library-option-name">{option.label}</span>
                        <span className="library-option-count">{count}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {openFacet === "age" ? (
                <div className="library-option-grid">
                  {actorAgeRangeOptions.map((option) => {
                    const isSelected = filters.ageRange === option.value;
                    const count = facetCounts.ages[option.value];
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        disabled={count === 0 && !isSelected}
                        onClick={() => {
                          onChange({ ...filters, ageRange: isSelected ? null : option.value });
                          closePopup(false);
                        }}
                      >
                        <span className="library-option-name">{option.label}</span>
                        <span className="library-option-count">{count}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {openFacet === "measurements" ? (
                <div className="actor-measurement-sections">
                  <div className="library-option-group">
                    <div className="library-option-group-label">胸围（B）</div>
                    <div className="library-option-grid">
                      {actorBustRangeOptions.map((option) => {
                        const isSelected = filters.bustRange === option.value;
                        const count = facetCounts.busts[option.value];
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                            aria-pressed={isSelected}
                            disabled={count === 0 && !isSelected}
                            onClick={() => onChange({ ...filters, bustRange: isSelected ? null : option.value })}
                          >
                            <span className="library-option-name">{option.label}</span>
                            <span className="library-option-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="library-option-group">
                    <div className="library-option-group-label">腰围（W）</div>
                    <div className="library-option-grid">
                      {actorWaistRangeOptions.map((option) => {
                        const isSelected = filters.waistRange === option.value;
                        const count = facetCounts.waists[option.value];
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                            aria-pressed={isSelected}
                            disabled={count === 0 && !isSelected}
                            onClick={() => onChange({ ...filters, waistRange: isSelected ? null : option.value })}
                          >
                            <span className="library-option-name">{option.label}</span>
                            <span className="library-option-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="library-option-group">
                    <div className="library-option-group-label">臀围（H）</div>
                    <div className="library-option-grid">
                      {actorHipRangeOptions.map((option) => {
                        const isSelected = filters.hipRange === option.value;
                        const count = facetCounts.hips[option.value];
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                            aria-pressed={isSelected}
                            disabled={count === 0 && !isSelected}
                            onClick={() => onChange({ ...filters, hipRange: isSelected ? null : option.value })}
                          >
                            <span className="library-option-name">{option.label}</span>
                            <span className="library-option-count">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {openFacet === "watch" ? (
                <div className="library-option-grid">
                  {actorWatchFilterOptions.map((option) => {
                    const isSelected = filters.watchState === option.value;
                    const count = facetCounts.watchStates[option.value];
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        disabled={count === 0 && !isSelected}
                        onClick={() => {
                          onChange({ ...filters, watchState: isSelected ? null : option.value });
                          closePopup(false);
                        }}
                      >
                        <span className="library-option-name">{option.label}</span>
                        <span className="library-option-count">{count}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {openFacet === "tags" ? (
                facetCounts.tags.length ? (
                  <ActorTagOptionBrowser
                    options={facetCounts.tags}
                    selected={filters.tags}
                    onToggle={toggleTag}
                  />
                ) : (
                  <p className="library-option-empty">当前片库里还没有可用的常演标签。</p>
                )
              ) : null}

              {openFacet === "minVideos" ? (
                <div className="library-option-grid">
                  {actorMinVideosOptions.map((option) => {
                    const isSelected = filters.minVideos === option.value;
                    const count = facetCounts.minVideos[option.value];
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`library-option-chip${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        disabled={count === 0 && !isSelected}
                        onClick={() => {
                          onChange({ ...filters, minVideos: isSelected ? null : option.value });
                          closePopup(false);
                        }}
                      >
                        <span className="library-option-name">{option.label}</span>
                        <span className="library-option-count">{count}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            <div className="library-panel-foot">
              <span className="library-panel-status">{currentMeta.isSet ? "已生效" : "未筛选"}</span>
              <div className="library-panel-actions">
                {currentMeta.isSet ? (
                  <button type="button" className="library-panel-clear" onClick={currentMeta.clear}>清除</button>
                ) : null}
                <button type="button" className="library-panel-done" onClick={() => closePopup(true)}>完成</button>
              </div>
            </div>
          </div>
        ) : null}
      </LibraryPopup>
    </div>
  );
}

type ActorResultBarProps = {
  matchedCount: number;
  totalCount: number;
  visibleCount: number;
  hasActiveCriteria: boolean;
  sort: ActorSort;
  sortDirection: ActorSortDirection;
  onChangeSort: (sort: ActorSort, direction: ActorSortDirection) => void;
  onPickRandom: () => void;
};

const sortGroups: readonly { key: "archive" | "body" | "viewing"; label: string }[] = [
  { key: "archive", label: "档案" },
  { key: "body", label: "身材与资料" },
  { key: "viewing", label: "观看记录" },
];

export function ActorResultBar({
  matchedCount,
  totalCount,
  visibleCount,
  hasActiveCriteria,
  sort,
  sortDirection,
  onChangeSort,
  onPickRandom,
}: ActorResultBarProps) {
  const [sortOpen, setSortOpen] = useState(false);
  const [sortRect, setSortRect] = useState<DOMRect | null>(null);
  const sortButtonRef = useRef<HTMLButtonElement | null>(null);

  const currentSort = getActorSortOption(sort);
  const directionLabel = sortDirection === "desc" ? currentSort.descLabel : currentSort.ascLabel;
  const nextDirection: ActorSortDirection = sortDirection === "desc" ? "asc" : "desc";
  const nextDirectionLabel = nextDirection === "desc" ? currentSort.descLabel : currentSort.ascLabel;
  const loadedRatio = matchedCount > 0 ? Math.min(1, visibleCount / matchedCount) : 1;

  const closeSort = useCallback((restoreFocus: boolean) => {
    setSortOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => sortButtonRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  return (
    <div className="actor-result-bar">
      <div className="actor-result-summary">
        {hasActiveCriteria ? (
          <>
            <strong>{matchedCount}</strong>
            <span>位匹配</span>
            <span className="actor-result-total">/ {totalCount}</span>
          </>
        ) : (
          <>
            <strong>{totalCount}</strong>
            <span>位演员</span>
          </>
        )}
        {visibleCount < matchedCount ? (
          <span className="actor-result-loaded">已加载 {visibleCount}</span>
        ) : null}
      </div>

      <div className="actor-result-controls">
        <button
          className="actor-random-pick-button"
          type="button"
          disabled={matchedCount === 0}
          title="从当前筛选结果中随机打开一位演员档案"
          onClick={onPickRandom}
        >
          <Dices size={14} aria-hidden="true" />
          <span>随机一位</span>
        </button>

        <div className="library-sort-split">
          <button
            ref={sortButtonRef}
            className={`library-sort-field${sortOpen ? " is-open" : ""}`}
            type="button"
            aria-expanded={sortOpen}
            aria-haspopup="menu"
            data-library-popup-anchor
            onClick={(event) => {
              if (sortOpen) {
                closeSort(false);
                return;
              }
              setSortRect(event.currentTarget.getBoundingClientRect());
              setSortOpen(true);
            }}
          >
            <span className="library-sort-prefix">排序</span>
            <span className="library-sort-label">{currentSort.label}</span>
            <span className="library-sort-dir-text">{directionLabel}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          <button
            className="library-sort-dir-btn"
            type="button"
            aria-label={`当前${directionLabel}，点击切换到${nextDirectionLabel}`}
            title={`当前 ${directionLabel}，点击切换到 ${nextDirectionLabel}`}
            onClick={() => onChangeSort(sort, nextDirection)}
          >
            {sortDirection === "desc" ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {visibleCount < matchedCount ? (
        <span className="actor-load-line" style={{ width: `${Math.round(loadedRatio * 100)}%` }} aria-hidden="true" />
      ) : null}

      <LibraryPopup
        isOpen={sortOpen}
        anchorRect={sortRect}
        label="选择演员排序方式"
        width={216}
        onClose={closeSort}
      >
        <div className="library-menu" role="menu">
          {sortGroups.map((group) => (
            <div className="library-menu-group" key={group.key}>
              <div className="library-menu-group-label">{group.label}</div>
              {actorSortOptions
                .filter((option) => option.group === group.key)
                .map((option) => {
                  const isActive = option.value === sort;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      className={`library-menu-item${isActive ? " is-active" : ""}`}
                      onClick={() => {
                        onChangeSort(option.value, isActive ? sortDirection : option.defaultDirection);
                        closeSort(true);
                      }}
                    >
                      <span>{option.label}</span>
                      {isActive ? <Check size={14} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
      </LibraryPopup>
    </div>
  );
}

export { defaultActorFilters };
