import { clamp } from "./playerInteractionUtils";

/**
 * 时间轴工作台的纯逻辑：把高能片段与 AI 摘要锚点统一成同一种标记模型。
 * 这里只做归一化 + 轨道计算，不碰 DOM，便于单测。
 */

export type TimelineMarkerKind = "highlight" | "ai";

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

/** 与 HighEnergyTagDialog 一致的最小区间跨度（秒） */
export const timelineMinMarkerSpan = 0.2;

export function percentOfDuration(time: number, duration: number) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return 0;
  return clamp((time / duration) * 100, 0, 100);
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

