import { ChevronDown } from "lucide-react";
import type { FocusEvent, KeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import type { SeriesOption } from "./playerUiState";

type SeriesMenuProps = {
  isOpen: boolean;
  options: SeriesOption[];
  selectedSeriesKey: string;
  onSelectSeries: (seriesKey: string) => void;
  onToggleOpen: () => void;
};

function formatSeriesLabel(series: SeriesOption) {
  return [series.title, series.mediaRootLabel].filter(Boolean).join(" · ");
}

export function SeriesMenu({
  isOpen,
  options,
  selectedSeriesKey,
  onSelectSeries,
  onToggleOpen,
}: SeriesMenuProps) {
  const [activeIndex, setActiveIndex] = useState(-1);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isClosingRef = useRef(false);
  const listboxId = `series-menu-${useId().replace(/:/g, "")}`;
  const selectedSeries = options.find((series) => series.key === selectedSeriesKey);
  const selectedLabel = selectedSeriesKey === "all" || !selectedSeries ? "全部系列" : formatSeriesLabel(selectedSeries);
  const selectedIndex = Math.max(0, options.findIndex((series) => series.key === selectedSeriesKey) + 1);
  const optionCount = options.length + 1;
  const optionKeys = options.map((series) => series.key).join("\u0000");

  useEffect(() => {
    setActiveIndex(optionCount ? selectedIndex : -1);
  }, [optionCount, optionKeys, selectedIndex]);

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;

    const frame = window.requestAnimationFrame(() => {
      const option = optionRefs.current[activeIndex];
      if (!option) return;
      option.focus({ preventScroll: true });
      option.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeIndex, isOpen]);

  const closeMenu = (restoreFocus: boolean) => {
    if (isOpen && !isClosingRef.current) {
      isClosingRef.current = true;
      onToggleOpen();
    }
    window.requestAnimationFrame(() => {
      isClosingRef.current = false;
      if (restoreFocus) triggerRef.current?.focus();
    });
  };

  useEffect(() => {
    if (!isOpen) return;

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !menuRef.current?.contains(target)) closeMenu(false);
    };

    document.addEventListener("pointerdown", closeOnPointerDown);
    return () => document.removeEventListener("pointerdown", closeOnPointerDown);
  }, [isOpen, onToggleOpen]);

  const openMenu = () => {
    if (!options.length) return;
    setActiveIndex(selectedIndex);
    if (!isOpen) onToggleOpen();
  };

  const selectSeries = (seriesKey: string) => {
    isClosingRef.current = true;
    onSelectSeries(seriesKey);
    window.requestAnimationFrame(() => {
      isClosingRef.current = false;
      triggerRef.current?.focus();
    });
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) openMenu();
      return;
    }
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActiveIndex(moveListboxIndex(index, optionCount, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectSeries(index === 0 ? "all" : options[index - 1].key);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (!isClosingRef.current && isOpen && (!(nextTarget instanceof Node) || !menuRef.current?.contains(nextTarget))) closeMenu(false);
  };

  return (
    <div className="series-menu" ref={menuRef} onBlur={handleBlur}>
      <button
        ref={triggerRef}
        className="series-menu-trigger"
        type="button"
        onClick={onToggleOpen}
        disabled={!options.length}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-label="选择系列"
        title="选择系列"
        onKeyDown={handleTriggerKeyDown}
      >
        <span>{selectedLabel}</span>
        <ChevronDown className="series-menu-chevron" size={15} aria-hidden="true" />
      </button>
      {isOpen ? (
        <div className="series-menu-list" id={listboxId} role="listbox" aria-label="选择系列">
          <button
            ref={(element) => { optionRefs.current[0] = element; }}
            className={[selectedSeriesKey === "all" ? "active" : "", activeIndex === 0 ? "is-highlighted" : ""].filter(Boolean).join(" ")}
            type="button"
            role="option"
            aria-selected={selectedSeriesKey === "all"}
            tabIndex={activeIndex === 0 ? 0 : -1}
            onFocus={() => setActiveIndex(0)}
            onMouseEnter={() => setActiveIndex(0)}
            onKeyDown={(event) => handleOptionKeyDown(event, 0)}
            onClick={() => selectSeries("all")}
          >
            全部系列
          </button>
          {options.map((series, index) => (
            <button
              key={series.key}
              ref={(element) => { optionRefs.current[index + 1] = element; }}
              className={[selectedSeriesKey === series.key ? "active" : "", activeIndex === index + 1 ? "is-highlighted" : ""].filter(Boolean).join(" ")}
              type="button"
              role="option"
              aria-selected={selectedSeriesKey === series.key}
              tabIndex={activeIndex === index + 1 ? 0 : -1}
              onFocus={() => setActiveIndex(index + 1)}
              onMouseEnter={() => setActiveIndex(index + 1)}
              onKeyDown={(event) => handleOptionKeyDown(event, index + 1)}
              onClick={() => selectSeries(series.key)}
            >
              {formatSeriesLabel(series)} ({series.count})
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
