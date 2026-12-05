import { Fragment, useEffect, useRef, useState } from "react";
import { RotateCcw, Settings2 } from "lucide-react";

import type {
  PhotoAutoPlayInterval,
  PhotoContinuousPageGap,
  PhotoReaderBackground,
  PhotoSingleFitMode,
  PhotoSinglePageLayout,
  PhotoSpreadCoverMode,
  PhotoSpreadDirection,
} from "./playerTypes";
import type { PhotoReaderSettingsGroup, PhotoReaderSettingsGroupId } from "./photoReaderState";

/**
 * 阅读设置面板只有这一份。
 *
 * 以前非沉浸版在 `PhotoViewerHeader`、沉浸版在 `PhotoViewerSection` 各写一遍：
 * 只差一个 `role="menuitemradio"` / `aria-checked`，键盘和读屏体验就不一样。
 * 现在两处都用它，`variant` 只决定「带不带自己的触发按钮」。
 */

export type PhotoReaderSettingsProps = {
  /** menu：触发按钮 + 浮层；inline：只有面板（预览与测试用）。 */
  variant?: "menu" | "inline";
  groups: PhotoReaderSettingsGroup[];
  onReaderBackgroundChange: (background: PhotoReaderBackground) => void;
  onPageGapChange: (pageGap: PhotoContinuousPageGap) => void;
  onSingleFitModeChange: (fitMode: PhotoSingleFitMode) => void;
  onPageLayoutChange?: (layout: PhotoSinglePageLayout) => void;
  onSpreadDirectionChange?: (direction: PhotoSpreadDirection) => void;
  onSpreadCoverModeChange?: (coverMode: PhotoSpreadCoverMode) => void;
  onAutoPlayIntervalChange?: (interval: PhotoAutoPlayInterval) => void;
  onResetDisplaySettings: () => void;
  /** 只在 menu 形态用到。 */
  triggerLabel?: string;
  triggerClassName?: string;
  /** 受控开合；不传则内部自管。 */
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
};

export function PhotoReaderSettings({
  variant = "menu",
  groups,
  onReaderBackgroundChange,
  onPageGapChange,
  onSingleFitModeChange,
  onPageLayoutChange,
  onSpreadDirectionChange,
  onSpreadCoverModeChange,
  onAutoPlayIntervalChange,
  onResetDisplaySettings,
  triggerLabel = "阅读设置",
  triggerClassName,
  isOpen,
  onOpenChange,
}: PhotoReaderSettingsProps) {
  const [isOpenLocally, setIsOpenLocally] = useState(false);
  const isControlled = isOpen !== undefined;
  const isPanelOpen = isControlled ? isOpen : isOpenLocally;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const setPanelOpen = (next: boolean) => {
    if (!isControlled) setIsOpenLocally(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!isPanelOpen || variant === "inline") return;

    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setPanelOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setPanelOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener("pointerdown", closeOnOutsidePointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  });

  const selectOption = (groupId: PhotoReaderSettingsGroupId, value: string) => {
    if (groupId === "background") onReaderBackgroundChange(value as PhotoReaderBackground);
    else if (groupId === "pageGap") onPageGapChange(value as PhotoContinuousPageGap);
    else if (groupId === "pageLayout") onPageLayoutChange?.(value as PhotoSinglePageLayout);
    else if (groupId === "spreadDirection") onSpreadDirectionChange?.(value as PhotoSpreadDirection);
    else if (groupId === "spreadCover") onSpreadCoverModeChange?.(value as PhotoSpreadCoverMode);
    else if (groupId === "autoPlay") onAutoPlayIntervalChange?.(value as PhotoAutoPlayInterval);
    else onSingleFitModeChange(value as PhotoSingleFitMode);
  };

  const optionsGridClassName = (groupId: PhotoReaderSettingsGroupId, optionCount: number) => {
    if (groupId === "fitMode") return "photo-reader-setting-options photo-reader-single-fit-options";
    if (optionCount === 2) return "photo-reader-setting-options photo-reader-two-options";
    if (optionCount === 4) return "photo-reader-setting-options photo-reader-four-options";
    return "photo-reader-setting-options";
  };

  const panel = (
    <div
      aria-label="阅读设置"
      className="photo-action-options photo-reader-settings"
      ref={panelRef}
      role="menu"
    >
      {groups.map((group) => (
        <Fragment key={group.id}>
          <span>{group.label}</span>
          <div className={optionsGridClassName(group.id, group.options.length)}>
            {group.options.map((option) => {
              const isActive = option.value === group.value;
              return (
                <button
                  aria-checked={isActive}
                  className={isActive ? "active" : ""}
                  key={option.value}
                  role="menuitemradio"
                  type="button"
                  onClick={() => selectOption(group.id, option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </Fragment>
      ))}
      <button className="photo-reader-reset" role="menuitem" type="button" onClick={onResetDisplaySettings}>
        <RotateCcw size={14} />
        恢复显示默认值
      </button>
    </div>
  );

  if (variant === "inline") return panel;

  return (
    <div className="photo-action-menu">
      <button
        aria-expanded={isPanelOpen}
        aria-haspopup="menu"
        className={triggerClassName}
        ref={triggerRef}
        type="button"
        onClick={() => setPanelOpen(!isPanelOpen)}
      >
        <Settings2 size={16} />
        {triggerLabel}
      </button>
      {isPanelOpen ? panel : null}
    </div>
  );
}
