import { holdRates } from "./playerConstants";
import type { ShortcutAction, ShortcutMap, VideoHighlightSegment } from "./playerTypes";

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * 长按倍速进行中，上/下方向键在预设档位之间调加速倍率。
 *
 * 档位与设置里的"按住倍速"是同一份列表（`holdRates`），所以调完要写回偏好而不是只影响这一次：
 * 用户按住右键调出来的倍率就是他想要的档位，下次长按仍然按新档位。
 * 两端夹住不回环——回环会让人分不清当前档位；当前值不在档位里（旧偏好、临时值）时，
 * 按方向取最近的下一档，而不是跳回第一档。
 */
export function stepHoldPlaybackRate(
  currentRate: number,
  direction: number,
  rates: readonly number[] = holdRates,
) {
  if (!rates.length || !Number.isFinite(currentRate) || direction === 0) return currentRate;
  const ascending = [...rates].sort((a, b) => a - b);
  if (direction > 0) {
    return ascending.find((rate) => rate > currentRate + 0.001) ?? ascending[ascending.length - 1];
  }
  return [...ascending].reverse().find((rate) => rate < currentRate - 0.001) ?? ascending[0];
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
 * 热区高度 = clamp(画面高度 × 18%, 最小 140px, 最多 320px)：
 * 固定的"控制条高度 + 24px"在矮窗口里只剩几十像素，用户得精确指到进度条上才唤得出来，
 * 所以改成按画面高度成比例；画面很高时再用 320px 封顶，避免整个下半屏都算热区。
 * 控制条在隐私模式下走布局流、贴在画面下方（条底边明显低于画面底边），此时热区上沿要抬到控制条底边，
 * 否则画面最后一行的位置也会唤出控制条；控制条是常态的浮层（底边和画面底边重合）时不受这条约束，
 * 否则热区会被压回控制条自身那条窄带。
 */
export const controlRevealMinZoneHeightPx = 140;
export const controlRevealMaxZoneHeightPx = 320;
export const controlRevealZoneHeightRatio = 0.18;

export function resolveControlRevealZoneHeight(frameHeight: number) {
  const safeFrameHeight = Number.isFinite(frameHeight) && frameHeight > 0 ? frameHeight : 0;
  return clamp(
    Math.round(safeFrameHeight * controlRevealZoneHeightRatio),
    controlRevealMinZoneHeightPx,
    controlRevealMaxZoneHeightPx,
  );
}

export function isPointerInControlRevealZone({
  pointerClientY,
  frameBottom,
  frameHeight,
  controlBarTop,
  controlBarBottom,
}: {
  pointerClientY: number;
  frameBottom: number;
  frameHeight: number;
  controlBarTop: number;
  controlBarBottom: number;
}) {
  if (!Number.isFinite(pointerClientY) || !Number.isFinite(frameBottom)) return false;

  // 控制条不是浮层（隐私模式下走布局流、贴在画面下方）时，指针落在条上也算命中。
  if (Number.isFinite(controlBarTop) && Number.isFinite(controlBarBottom)) {
    if (pointerClientY >= controlBarTop && pointerClientY <= controlBarBottom) return true;
  }

  const frameHotZoneTop = frameBottom - resolveControlRevealZoneHeight(frameHeight);
  const isBarBelowFrame =
    Number.isFinite(controlBarBottom) && controlBarBottom > frameBottom;
  const zoneTop = isBarBelowFrame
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
