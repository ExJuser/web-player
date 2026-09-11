import { clamp } from "./playerInteractionUtils";
import { moveMarkerRange, resizeMarkerRange } from "./timelineMarkers";

/**
 * 时间轴标记拖拽的纯计算部分（不依赖 React，便于单测）。
 * 交互编排在 useTimelineMarkerDrag 里。
 */

export type TimelineMarkerDragKind = "highlight" | "edit";
export type TimelineMarkerDragMode = "start" | "end" | "move";

export type TimelineMarkerDragSession = {
  kind: TimelineMarkerDragKind;
  id: string;
  mode: TimelineMarkerDragMode;
  pointerId: number;
  startClientX: number;
  /** 整条轨道的宽度，用于把像素位移换算成时间 */
  trackWidth: number;
  duration: number;
  initialStart: number;
  initialEnd: number;
};

export type TimelineMarkerDragPreview = {
  kind: TimelineMarkerDragKind;
  id: string;
  start: number;
  end: number;
  mode: TimelineMarkerDragMode;
};

/** 标记两端各留出多少比例的命中区用于调整边界（其余部分用于整体移动） */
export const markerEdgeHitRatio = 0.28;
/** 小于这个像素位移视为点击而不是拖拽 */
export const markerDragThresholdPx = 3;

export function resolveMarkerDragMode(offsetX: number, width: number): TimelineMarkerDragMode {
  if (!Number.isFinite(offsetX) || !Number.isFinite(width) || width <= 0) return "move";
  const ratio = clamp(offsetX / width, 0, 1);
  if (ratio <= markerEdgeHitRatio) return "start";
  if (ratio >= 1 - markerEdgeHitRatio) return "end";
  return "move";
}

export function computeMarkerDragRange(session: TimelineMarkerDragSession, deltaTime: number) {
  if (session.mode === "move") {
    return moveMarkerRange({
      start: session.initialStart,
      end: session.initialEnd,
      duration: session.duration,
      deltaTime,
    });
  }
  return resizeMarkerRange({
    start: session.initialStart,
    end: session.initialEnd,
    duration: session.duration,
    edge: session.mode,
    deltaTime,
  });
}

/** 像素位移 → 时间位移；轨道宽度非法时返回 0，避免整段跳变 */
export function pixelDeltaToTime(deltaPx: number, trackWidth: number, duration: number) {
  if (!Number.isFinite(deltaPx) || !Number.isFinite(trackWidth) || trackWidth <= 0 || !Number.isFinite(duration)) return 0;
  return (deltaPx / trackWidth) * duration;
}
