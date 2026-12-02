import { ChevronDown } from "lucide-react";
import type { FocusEvent, KeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";

type ControlSelectValue = string | number;

type ControlSelectOption<T extends ControlSelectValue> = {
  value: T;
  label: string;
};

type ControlSelectProps<T extends ControlSelectValue> = {
  label: ReactNode;
  ariaLabel: string;
  value: T;
  options: ControlSelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  disabled?: boolean;
  /**
   * 展开方向：默认向上（播放器控制条、列表底部那些控件需要它）。
   * 工具栏里的控件必须传 `"down"`——向上弹会盖住上面的页头/状态条。
   */
  placement?: "up" | "down";
  /**
   * 调用方自己在行首画了标签（播放设置那种「名字 1fr / 控件 132px」的表格行）时传 true：
   * 视觉标签让位给行标签，语义仍由 ariaLabel 兜住，DOM 里不再留一个空 span 蹭间距。
   */
  hideLabel?: boolean;
  /**
   * 触发器里显示在值前面的短前缀（如「来源：」）。列表项里不重复它，
   * 这样窄容器里的选项不会被前缀挤到只剩省略号。
   */
  prefix?: string;
};

export function ControlSelect<T extends ControlSelectValue>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  className = "",
  disabled = false,
  placement = "up",
  hideLabel = false,
  prefix,
}: ControlSelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const selectRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = `control-select-${useId().replace(/:/g, "")}`;
  const selectedOption = options.find((option) => option.value === value) ?? options[0];
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const optionKeys = options.map((option) => `${String(option.value)}\u0000${option.label}`).join("\u0001");

  useEffect(() => {
    setActiveIndex(options.length ? selectedIndex : -1);
  }, [optionKeys, options.length, selectedIndex]);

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

  useEffect(() => {
    if (!isOpen) return;

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !selectRef.current?.contains(target)) {
        setIsOpen(false);
      }
    };

    document.addEventListener("pointerdown", closeOnPointerDown);
    return () => document.removeEventListener("pointerdown", closeOnPointerDown);
  }, [isOpen]);

  const closeMenu = (restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const selectOption = (nextValue: T) => {
    if (disabled) return;
    onChange(nextValue);
    closeMenu(true);
  };

  const openMenu = () => {
    if (disabled || !options.length) return;
    setActiveIndex(selectedIndex);
    setIsOpen(true);
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (isOpen) return;
      openMenu();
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
      setActiveIndex(moveListboxIndex(index, options.length, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectOption(options[index].value);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget;
    if (isOpen && (!(nextTarget instanceof Node) || !selectRef.current?.contains(nextTarget))) {
      closeMenu(false);
    }
  };

  return (
    <div className={`control-group ${className}`.trim()}>
      {hideLabel ? null : <span className="control-group-label">{label}</span>}
      <div className="control-select" ref={selectRef} onBlur={handleBlur}>
        <button
          ref={triggerRef}
          className="control-select-trigger"
          type="button"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          title={ariaLabel}
          disabled={disabled}
          onClick={() => (isOpen ? closeMenu(false) : openMenu())}
          onKeyDown={handleTriggerKeyDown}
        >
          {prefix ? <span className="control-select-prefix">{prefix}</span> : null}
          <span>{selectedOption?.label ?? ""}</span>
          <ChevronDown className="control-select-chevron" size={15} aria-hidden="true" />
        </button>
        {isOpen ? (
          <div className={`control-select-list${placement === "down" ? " is-below" : ""}`} id={listboxId} role="listbox" aria-label={ariaLabel}>
            {options.map((option, index) => (
              <button
                key={String(option.value)}
                ref={(element) => { optionRefs.current[index] = element; }}
                className={[option.value === value ? "active" : "", index === activeIndex ? "is-highlighted" : ""].filter(Boolean).join(" ")}
                type="button"
                role="option"
                aria-selected={option.value === value}
                tabIndex={index === activeIndex ? 0 : -1}
                onFocus={() => setActiveIndex(index)}
                onMouseEnter={() => setActiveIndex(index)}
                onKeyDown={(event) => handleOptionKeyDown(event, index)}
                onClick={() => selectOption(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
