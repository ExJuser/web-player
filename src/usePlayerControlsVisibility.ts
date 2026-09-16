import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { controlsAutoHideDelay } from "./playerConstants";
import { isPointerInControlRevealZone } from "./playerInteractionUtils";
import type { VideoItem } from "./playerTypes";

type UsePlayerControlsVisibilityOptions = {
  currentVideo: VideoItem | null;
  isCinemaMode: boolean;
  isFullscreen: boolean;
  isPlaying: boolean;
  playerRef: RefObject<HTMLDivElement | null>;
  controlBarRef: RefObject<HTMLDivElement | null>;
};

export function usePlayerControlsVisibility({
  currentVideo,
  playerRef,
  controlBarRef,
}: UsePlayerControlsVisibilityOptions) {
  const controlsHideTimerRef = useRef<number | null>(null);
  const [areControlsVisible, setAreControlsVisible] = useState(true);
  const shouldAutoHideControls = Boolean(currentVideo);

  const clearControlsHideTimer = useCallback(() => {
    if (!controlsHideTimerRef.current) return;
    window.clearTimeout(controlsHideTimerRef.current);
    controlsHideTimerRef.current = null;
  }, []);

  const scheduleControlsHide = useCallback(() => {
    if (!shouldAutoHideControls) return;
    clearControlsHideTimer();
    controlsHideTimerRef.current = window.setTimeout(() => {
      setAreControlsVisible(false);
      controlsHideTimerRef.current = null;
    }, controlsAutoHideDelay);
  }, [clearControlsHideTimer, shouldAutoHideControls]);

  const revealControls = useCallback(() => {
    setAreControlsVisible(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const keepControlsVisible = useCallback(() => {
    setAreControlsVisible(true);
    clearControlsHideTimer();
  }, [clearControlsHideTimer]);

  const hideControls = useCallback(() => {
    setAreControlsVisible(false);
    clearControlsHideTimer();
  }, [clearControlsHideTimer]);

  const showControls = useCallback(() => {
    setAreControlsVisible(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  /**
   * 控制条的唤出入口收窄到画面底部：指针落到控制条本体或它上方的热区才展开。
   * 原来挂在整个 .player-frame 上的 mousemove 会让指针划过画面任意位置都弹出控制条。
   * 每次移动都续期收起计时（和原实现一致）：指针停住不动仍会按原节奏收起。
   */
  const handlePlayerPointerMove = useCallback(
    (event: { clientY: number; target: EventTarget | null }) => {
      const bar = controlBarRef.current;
      if (bar && event.target instanceof Node && bar.contains(event.target)) {
        revealControls();
        return;
      }

      const frame = playerRef.current;
      if (!frame) return;
      const frameRect = frame.getBoundingClientRect();
      const barRect = bar?.getBoundingClientRect() ?? null;
      const isInRevealZone = isPointerInControlRevealZone({
        pointerClientY: event.clientY,
        frameBottom: frameRect.bottom,
        frameHeight: frameRect.height,
        controlBarTop: barRect?.top ?? Number.NaN,
        controlBarBottom: barRect?.bottom ?? Number.NaN,
      });
      if (isInRevealZone) revealControls();
    },
    [controlBarRef, playerRef, revealControls],
  );

  useEffect(() => {
    if (!shouldAutoHideControls) {
      setAreControlsVisible(true);
      clearControlsHideTimer();
      return;
    }

    scheduleControlsHide();
    return clearControlsHideTimer;
  }, [clearControlsHideTimer, scheduleControlsHide, shouldAutoHideControls]);

  return {
    areControlsVisible,
    handlePlayerPointerMove,
    hideControls,
    keepControlsVisible,
    revealControls,
    scheduleControlsHide,
    showControls,
  };
}
