import type { ShortcutAction, ShortcutMap, VideoHighlightSegment } from "./playerTypes";

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function formatShortcutKey(code: string) {
  if (code === "Space") return "空格";
  if (code === "Slash") return "?";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "ArrowLeft") return "←";
  if (code === "ArrowRight") return "→";
  if (code === "ArrowUp") return "↑";
  if (code === "ArrowDown") return "↓";
  if (code.startsWith("Numpad")) return `小键盘 ${code.slice(6)}`;
  return code.replace(/([a-z])([A-Z])/g, "$1 $2");
}

type ShortcutKeyboardEvent = {
  code?: string;
  key: string;
  shiftKey: boolean;
};

export type ShortcutScope = "global" | "privacy" | "playback";

const shortcutActionsByScope: Record<ShortcutScope, readonly ShortcutAction[]> = {
  global: ["toggleShortcuts", "togglePrivacy", "toggleCinema"],
  privacy: ["seekBackward", "seekForward"],
  playback: [
    "togglePlay",
    "toggleMute",
    "toggleFullscreen",
    "toggleFavorite",
    "playNext",
    "playPrevious",
    "seekBackward",
    "holdSpeed",
    "seekForward",
    "volumeUp",
    "volumeDown",
  ],
};

export function shortcutCodeFromEvent(event: ShortcutKeyboardEvent) {
  if (event.code === "Slash" && event.shiftKey) return "Slash";
  return event.code || event.key;
}

export function resolveShortcutAction(shortcuts: ShortcutMap, eventCode: string, scope: ShortcutScope) {
  return shortcutActionsByScope[scope].find((action) => shortcuts[action] === eventCode);
}

export function getShortcutConflict(shortcuts: ShortcutMap, action: ShortcutAction, nextCode: string) {
  return (Object.keys(shortcuts) as ShortcutAction[]).find(
    (candidate) =>
      candidate !== action &&
      shortcuts[candidate] === nextCode &&
      !(
        (action === "seekForward" && candidate === "holdSpeed") ||
        (action === "holdSpeed" && candidate === "seekForward")
      ),
  );
}

/**
 * 主播放器底部的控制面板默认收起：指针要落到画面底部这一条区域才唤出。
 * 热区上沿 = 画面底边 - max(控制条实测高度, 最小高度) - 余量；控制条高度取展开时的实测值，
 * 取不到（首帧、控制条收起成 5px 的兜底态）时退回最小高度，避免整片画面都算热区。
 * 控制条在隐私模式下走布局流、贴在画面下方，此时热区上沿还要抬到控制条底边，
 * 否则画面最后一行的位置也会唤出控制条。
 */
export const controlRevealExtraBottomPx = 24;
export const controlRevealMinBarHeightPx = 64;

export function isPointerInControlRevealZone({
  pointerClientY,
  frameBottom,
  controlBarTop,
  controlBarBottom,
  controlBarHeight,
}: {
  pointerClientY: number;
  frameBottom: number;
  controlBarTop: number;
  controlBarBottom: number;
  controlBarHeight: number;
}) {
  if (!Number.isFinite(pointerClientY) || !Number.isFinite(frameBottom)) return false;

  // 控制条不是浮层（隐私模式下走布局流、贴在画面下方）时，指针落在条上也算命中。
  if (Number.isFinite(controlBarTop) && Number.isFinite(controlBarBottom)) {
    if (pointerClientY >= controlBarTop && pointerClientY <= controlBarBottom) return true;
  }

  const measuredBarHeight = Number.isFinite(controlBarHeight) && controlBarHeight > 0 ? controlBarHeight : 0;
  const barHeight = Math.max(measuredBarHeight, controlRevealMinBarHeightPx);
  // 控制条在流的布局里位于画面下方，这部分不能算进画面底部热区，否则画面最后一行字幕也会唤出控制条。
  const frameHotZoneTop = frameBottom - barHeight - controlRevealExtraBottomPx;
  const zoneTop = Number.isFinite(controlBarTop)
    ? Math.max(frameHotZoneTop, controlBarBottom)
    : frameHotZoneTop;
  return pointerClientY >= zoneTop && pointerClientY <= frameBottom;
}

export function resolveInitialPlaybackTime({
  progressTime,
  progressCompleted = false,
  progressDuration = 0,
  highlights,
  startFromHighEnergy,
  forceBeginning = false,
}: {
  progressTime?: number;
  progressCompleted?: boolean;
  progressDuration?: number;
  highlights?: VideoHighlightSegment[];
  startFromHighEnergy: boolean;
  forceBeginning?: boolean;
}) {
  if (forceBeginning) return 0;

  if (startFromHighEnergy && highlights?.length) {
    const firstHighlight = highlights
      .filter((highlight) => Number.isFinite(highlight.startTime) && highlight.startTime >= 0)
      .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime)[0];
    if (firstHighlight) return firstHighlight.startTime;
  }

  return !progressCompleted &&
    typeof progressTime === "number" &&
    Number.isFinite(progressTime) &&
    progressTime < Math.max(0, progressDuration - 8)
    ? progressTime
    : 0;
}
