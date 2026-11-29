import type { KeyboardEvent } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import { useAnchoredPanel } from "./useAnchoredPanel";
import { useHoverPopover } from "./useHoverPopover";

type PlayerRateMenuProps = {
  disabled: boolean;
  /** 当前生效的倍速（可能是长按倍速的临时档）。 */
  value: number;
  /** 可选档位，来自 usePlaybackRate 的 createPlaybackRateOptions（升序、含当前档）。 */
  options: Array<{ value: number; label: string }>;
  onChange: (rate: number) => void;
};

/** 面板宽度：只放得下「2.0x」这种四五个字符，宽了反而离触发键太远。 */
const PANEL_WIDTH = 84;

/**
 * B 站那枚倍速列表的档位写法：整数档补一位小数（1.0x、2.0x），
 * 非整数档原样（1.25x、0.75x）——一眼能看出哪些是"整倍"哪些是"微调"。
 */
function formatRateLabel(rate: number) {
  return Number.isInteger(rate) ? `${rate.toFixed(1)}x` : `${rate}x`;
}

/**
 * 底栏倍速：文字芯片「倍速 1x」点开一个向上的深色胶囊列表，点一档即生效并收起。
 *
 * 原来这里是一个 ControlSelect（默认显示当前档、点开一个带标签的列表），问题有两个：
 * 一是它占着一整格 60px 的固定宽度，档位文字长短不一时还会抖；
 * 二是向上弹出的列表跟着按钮走，底栏贴近视口下沿时下半截会被裁。
 * 现在触发键是一枚窄芯片（"倍速" + 当前档），列表走 useAnchoredPanel 自己算位置，
 * 永远完整落在视口里。列表降序排列，和 B 站一致：越往上越快。
 */
export function PlayerRateMenu({ disabled, value, options, onChange }: PlayerRateMenuProps) {
  const { isOpen, open, close, toggle, triggerRef, panelRef } = useHoverPopover({ openOnHover: false, disabled });
  const { portalTarget, panelStyle } = useAnchoredPanel({
    isOpen,
    triggerRef,
    panelRef,
    width: PANEL_WIDTH,
    gap: 8,
    align: "center",
    sheetThreshold: 0,
  });
  const [activeIndex, setActiveIndex] = useState(-1);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = `rate-menu-${useId().replace(/:/g, "")}`;

  // 越快越靠上：降序排一份，选中项下标也按这份算。
  const sortedOptions = useMemo(() => options.slice().sort((left, right) => right.value - left.value), [options]);
  const selectedIndex = sortedOptions.findIndex((option) => option.value === value);

  useEffect(() => {
    if (!isOpen) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [isOpen, selectedIndex]);

  // 面板在门户里，不主动接焦的话键盘用户按了回车还停在芯片上，列表等于没打开。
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

  const selectRate = (rate: number) => {
    if (disabled) return;
    onChange(rate);
    close({ restoreFocus: true });
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    if (isOpen) return;
    open();
  };

  const handleOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActiveIndex(moveListboxIndex(index, sortedOptions.length, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectRate(sortedOptions[index].value);
    }
  };

  const panel = isOpen && portalTarget
    ? createPortal(
        <div
          className="rate-menu-list"
          id={listboxId}
          role="listbox"
          aria-label="播放速度"
          ref={panelRef}
          style={panelStyle}
        >
          {sortedOptions.map((option, index) => (
            <button
              key={option.value}
              ref={(element) => { optionRefs.current[index] = element; }}
              className={[
                option.value === value ? "is-selected" : "",
                index === activeIndex ? "is-highlighted" : "",
              ].filter(Boolean).join(" ")}
              type="button"
              role="option"
              aria-selected={option.value === value}
              tabIndex={index === activeIndex ? 0 : -1}
              onFocus={() => setActiveIndex(index)}
              onMouseEnter={() => setActiveIndex(index)}
              onKeyDown={(event) => handleOptionKeyDown(event, index)}
              onClick={() => selectRate(option.value)}
            >
              {formatRateLabel(option.value)}
            </button>
          ))}
        </div>,
        portalTarget,
      )
    : null;

  return (
    <div className="rate-menu">
      <button
        ref={triggerRef}
        className={`rate-menu-trigger ${isOpen ? "active" : ""}`}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-label={`播放速度 ${formatRateLabel(value)}`}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="rate-menu-label">倍速</span>
        <span className="rate-menu-value">{formatRateLabel(value)}</span>
      </button>
      {panel}
    </div>
  );
}
