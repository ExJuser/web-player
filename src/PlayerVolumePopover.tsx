import { Volume1, Volume2, VolumeX } from "lucide-react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { volumeStep } from "./playerConstants";
import { useAnchoredPanel } from "./useAnchoredPanel";
import { useHoverPopover } from "./useHoverPopover";

type PlayerVolumePopoverProps = {
  canChangeVolume: boolean;
  hasCurrentVideo: boolean;
  isMuted: boolean;
  volume: number;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
};

/** 面板宽度（桌面档）。窄屏也保持这个宽度：竖条滑轨整宽会变成一根孤零零的细线。 */
const PANEL_WIDTH = 54;

function clampVolume(value: number) {
  return Math.min(1, Math.max(0, value));
}

/**
 * 底栏音量：平时只剩一个喇叭图标，指针悬上去（或点一下）从图标上方长出竖向滑轨。
 *
 * 为什么不再常驻横向滑轨：底栏横向位置已经排到"上集/播放/下集/字幕/投屏/标签/齿轮/全屏"，
 * 一条 84px 的滑轨常年占着一整格，却只在调音量那两秒有用。B 站把这格压成一个图标，
 * 竖向滑轨挂在浮层里，拖动时数值实时显示——同一块地方换来一排能认出来的图标。
 *
 * 点击语义按设备分开：鼠标点喇叭是静音切换（和改版前一致，别让人改习惯），
 * 触屏点喇叭是展开滑轨（手指没有悬停），键盘回车/空格也是展开并把焦点送进滑轨。
 */
export function PlayerVolumePopover({
  canChangeVolume,
  hasCurrentVideo,
  isMuted,
  volume,
  onChangeVolume,
  onToggleMute,
}: PlayerVolumePopoverProps) {
  const isDisabled = !hasCurrentVideo || !canChangeVolume;
  const { isOpen, open, close, toggle, triggerRef, panelRef, triggerHandlers, panelHandlers } = useHoverPopover({
    disabled: isDisabled,
  });
  const { portalTarget, panelStyle } = useAnchoredPanel({
    isOpen,
    triggerRef,
    panelRef,
    width: PANEL_WIDTH,
    gap: 8,
    align: "center",
    sheetThreshold: 0,
  });
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const lastPointerTypeRef = useRef("mouse");
  // 只有键盘召出的面板才抢焦点：鼠标悬停时抢走焦点会让底栏的 Tab 顺序突然跳走。
  const focusSliderOnOpenRef = useRef(false);

  const volumePercent = Math.round(clampVolume(volume) * 100);
  // 静音时滑轨归零、数字显示 0——B 站也是这么表达的：静音 = 没有音量，不是"还记得上次的 60"。
  const shownPercent = isMuted ? 0 : volumePercent;
  const fillPercent = `${shownPercent}%`;

  useEffect(() => {
    if (!isOpen || !focusSliderOnOpenRef.current) return;
    focusSliderOnOpenRef.current = false;
    const frame = window.requestAnimationFrame(() => sliderRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const handleTriggerPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    lastPointerTypeRef.current = event.pointerType;
  };

  const handleTriggerClick = (event: MouseEvent<HTMLButtonElement>) => {
    // detail === 0 是键盘回车/空格合成的 click：键盘用户要的是展开滑轨，不是静音。
    if (event.detail === 0) {
      if (isOpen) {
        close({ restoreFocus: true });
        return;
      }
      focusSliderOnOpenRef.current = true;
      open();
      return;
    }
    if (lastPointerTypeRef.current !== "mouse") {
      toggle();
      return;
    }
    onToggleMute();
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    if (isDisabled) return;
    onChangeVolume(clampVolume(volume + (event.key === "ArrowUp" ? volumeStep : -volumeStep)));
  };

  const volumeIcon = shownPercent === 0 ? <VolumeX size={18} /> : shownPercent < 50 ? <Volume1 size={18} /> : <Volume2 size={18} />;
  const volumeLabel = `音量 ${shownPercent}%`;

  const panel = isOpen && portalTarget
    ? createPortal(
        <div
          className="volume-popover"
          ref={panelRef}
          role="group"
          aria-label="音量"
          style={panelStyle}
          {...panelHandlers}
        >
          <span className="volume-popover-value" aria-hidden="true">{shownPercent}</span>
          <div className="volume-popover-track">
            <input
              ref={sliderRef}
              className="volume-popover-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={shownPercent}
              aria-label="音量"
              aria-valuetext={`${shownPercent}%`}
              onChange={(event) => onChangeVolume(Number(event.target.value) / 100)}
              style={{ "--volume-fill": fillPercent } as CSSProperties}
            />
          </div>
        </div>,
        portalTarget,
      )
    : null;

  return (
    <div className="volume-control">
      <button
        ref={triggerRef}
        className={`icon-button volume-toggle ${isOpen ? "active" : ""}`}
        type="button"
        aria-label={volumeLabel}
        aria-expanded={isOpen}
        disabled={isDisabled}
        onPointerDown={handleTriggerPointerDown}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        {...triggerHandlers}
      >
        {volumeIcon}
      </button>
      {panel}
    </div>
  );
}
