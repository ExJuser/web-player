import { clamp } from "./playerInteractionUtils";
import type { VideoEditSegment, VideoHighlightSegment } from "./playerTypes";

/**
 * 时间轴工作台的纯逻辑：把片段、高能与 AI 摘要锚点统一成同一种标记模型。
 *
 * 现有两类标记（高能 VideoHighlightSegment、剪辑 VideoEditSegment）本来就是同构区间，
 * 这里只做归一化 + 轨道计算，不碰 DOM，便于单测。
 */

export type TimelineMarkerKind = "highlight" | "edit" | "ai";

export type TimelineMarker = {
  id: string;
  kind: TimelineMarkerKind;
  start: number;
  /** 点标记（如 AI 锚点）可以没有 end */
  end?: number;
  label: string;
  tag?: string;
  /** AI 锚点的时间是客户端从字幕推断的，UI 必须显式标注 */
  inferred?: boolean;
};

/** 与 createVideoEditSegment / HighEnergyTagDialog 一致的最小区间跨度（秒） */
export const timelineMinMarkerSpan = 0.2;

export function percentOfDuration(time: number, duration: number) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return 0;
  return clamp((time / duration) * 100, 0, 100);
}

export function createHighlightMarkers(highlights: VideoHighlightSegment[] | undefined): TimelineMarker[] {
  return (highlights ?? [])
    .filter((highlight) => Number.isFinite(highlight.startTime) && Number.isFinite(highlight.endTime))
    .map((highlight) => ({
      id: highlight.id,
      kind: "highlight" as const,
      start: Math.min(highlight.startTime, highlight.endTime),
      end: Math.max(highlight.startTime, highlight.endTime),
      tag: highlight.tag?.trim() || undefined,
    }))
    .sort((left, right) => left.start - right.start)
    // 编号按时间顺序生成，与时间轴上的左右顺序一致
    .map((marker, index) => ({
      ...marker,
      label: marker.tag || `高能片段 ${index + 1}`,
    }));
}

export function createEditSegmentMarkers(segments: VideoEditSegment[] | undefined): TimelineMarker[] {
  return (segments ?? [])
    .filter((segment) => Number.isFinite(segment.startTime) && Number.isFinite(segment.endTime))
    .map((segment) => ({
      id: segment.id,
      kind: "edit" as const,
      start: Math.min(segment.startTime, segment.endTime),
      end: Math.max(segment.startTime, segment.endTime),
    }))
    .sort((left, right) => left.start - right.start)
    .map((marker, index) => ({
      ...marker,
      label: `剪辑片段 ${index + 1}`,
    }));
}

/** 把区间夹到 [0, duration] 并保证最小跨度 */
export function clampMarkerRange(input: { start: number; end: number; duration: number; minSpan?: number }) {
  const minSpan = input.minSpan ?? timelineMinMarkerSpan;
  const duration = Number.isFinite(input.duration) && input.duration > 0 ? input.duration : Math.max(input.end, input.start);
  const rawStart = Number.isFinite(input.start) ? input.start : 0;
  const rawEnd = Number.isFinite(input.end) ? input.end : rawStart + minSpan;

  let start = clamp(Math.min(rawStart, rawEnd), 0, Math.max(0, duration - minSpan));
  let end = clamp(Math.max(rawStart, rawEnd), start + minSpan, duration);
  // duration 过小时退化为 [0, duration]；用 epsilon 容忍浮点误差，避免把窄区间误判成退化
  if (end - start < minSpan - 1e-6) {
    start = 0;
    end = Math.max(minSpan, duration);
  }
  return { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) };
}

export function moveMarkerRange(input: {
  start: number;
  end: number;
  duration: number;
  deltaTime: number;
  minSpan?: number;
}) {
  const minSpan = input.minSpan ?? timelineMinMarkerSpan;
  const span = Math.max(minSpan, input.end - input.start);
  const maxStart = Math.max(0, input.duration - span);
  const start = clamp(input.start + input.deltaTime, 0, maxStart);
  return { start: Number(start.toFixed(3)), end: Number((start + span).toFixed(3)) };
}

export type MarkerEdge = "start" | "end";

export function resizeMarkerRange(input: {
  start: number;
  end: number;
  duration: number;
  edge: MarkerEdge;
  deltaTime: number;
  minSpan?: number;
}) {
  const minSpan = input.minSpan ?? timelineMinMarkerSpan;
  if (input.edge === "start") {
    const start = clamp(input.start + input.deltaTime, 0, input.end - minSpan);
    return { start: Number(start.toFixed(3)), end: Number(input.end.toFixed(3)) };
  }
  const end = clamp(input.end + input.deltaTime, input.start + minSpan, input.duration);
  return { start: Number(input.start.toFixed(3)), end: Number(end.toFixed(3)) };
}

/** 轨道按时间排序后返回，便于渲染与相邻判断 */
export function sortTimelineMarkers(markers: TimelineMarker[]) {
  return markers.slice().sort((left, right) => left.start - right.start || (left.end ?? left.start) - (right.end ?? right.start));
}

export function getMarkerLabelParts(marker: TimelineMarker) {
  return {
    primary: marker.label,
    secondary: marker.inferred ? "AI 推断" : marker.kind === "highlight" ? "高能" : marker.kind === "edit" ? "剪辑" : "AI 锚点",
  };
}
