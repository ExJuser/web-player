import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import {
  photoReaderImmersiveBottomRevealPx,
  photoReaderImmersiveRevealDelayMs,
  photoReaderImmersiveTopRevealPx,
} from "./photoReaderState";

/**
 * 沉浸模式下的控件显隐。
 *
 * 之前这套逻辑散在 `PhotoViewerSection` 里：四个入口各调一次 `reveal`、
 * 一个定时器、两个硬编码的像素阈值。现在收在一个 hook 里，
 * 阈值与延迟都从 `photoReaderState` 取（和 CSS 里的边缘带同源）。
 */
export function useImmersiveControls(isImmersive: boolean) {
  const [areControlsVisible, setAreControlsVisible] = useState(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current === null) return;
    window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  }, []);

  const reveal = useCallback(() => {
    setAreControlsVisible(true);
    clearHideTimer();
    if (!isImmersive || isSettingsOpen) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setAreControlsVisible(false);
    }, photoReaderImmersiveRevealDelayMs);
  }, [clearHideTimer, isImmersive, isSettingsOpen]);

  useEffect(() => {
    if (isImmersive) reveal();
    else setIsSettingsOpen(false);
    return clearHideTimer;
  }, [clearHideTimer, isImmersive, reveal]);

  const hideNow = useCallback(() => {
    clearHideTimer();
    setAreControlsVisible(false);
  }, [clearHideTimer]);

  /** 指针贴到上下边缘就算「想用控件」；触摸不走这条路。 */
  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isImmersive || event.pointerType === "touch") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - bounds.top;
    if (y <= photoReaderImmersiveTopRevealPx || y >= bounds.height - photoReaderImmersiveBottomRevealPx) reveal();
  };

  /** 触摸屏点一下切换显隐，但点在按钮或已展开的浮层里不算。 */
  const handlePointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isImmersive || event.pointerType !== "touch") return;
    if ((event.target as Element).closest("button, .photo-action-options")) return;
    if (areControlsVisible) hideNow();
    else reveal();
    setIsSettingsOpen(false);
  };

  return {
    areControlsVisible,
    isSettingsOpen,
    setIsSettingsOpen,
    reveal,
    handlePointerMove,
    handlePointerUp,
  };
}
