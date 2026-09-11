import { clamp } from "./playerInteractionUtils";
import type { VideoEditSegment, VideoHighlightSegment } from "./playerTypes";

/**
 * 时间轴工作台的纯逻辑：把片段、高能、AI 摘要锚点、弹幕热区统一成同一种标记模型。
 *
 * 现有两类标记（高能 VideoHighlightSegment、剪辑 VideoEditSegment）本来就是同构区间，
 * 这里只做归一化 + 轨道计算，不碰 DOM，便于单测。
 */

export type TimelineMarkerKind = "highlight" | "edit" | "ai" | "danmaku";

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

export type TimelineHeatStrip = {
  bucketCount: number;
  /** 每个桶的原始弹幕条数 */
  counts: number[];
  /** 0..1 的显示权重（开方压缩，弱化极端峰值） */
  weights: number[];
  total: number;
  max: number;
};

/** 与 createVideoEditSegment / HighEnergyTagDialog 一致的最小区间跨度（秒） */
export const timelineMinMarkerSpan = 0.2;
/** 弹幕热区固定桶数：禁止把上万条弹幕逐条渲染到轨道 */
export const danmakuHeatBucketCount = 200;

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

/**
 * 把任意数量的弹幕聚合成固定桶数，一次 O(n) 遍历。
 * 越界或非法时间的弹幕被忽略；duration 非法时返回全 0。
 */
export function createDanmakuHeatStrip(
  comments: Array<{ time: number }> | undefined,
  duration: number,
  bucketCount = danmakuHeatBucketCount,
): TimelineHeatStrip {
  const safeBucketCount = Math.max(1, Math.floor(bucketCount));
  const counts = new Array<number>(safeBucketCount).fill(0);
  if (!Number.isFinite(duration) || duration <= 0) {
    return { bucketCount: safeBucketCount, counts, weights: counts.slice(), total: 0, max: 0 };
  }

  let total = 0;
  for (const comment of comments ?? []) {
    const time = comment?.time;
    if (typeof time !== "number" || !Number.isFinite(time) || time < 0 || time > duration) continue;
    const index = Math.min(safeBucketCount - 1, Math.floor((time / duration) * safeBucketCount));
    counts[index] += 1;
    total += 1;
  }

  const max = counts.reduce((peak, count) => Math.max(peak, count), 0);
  const weights = max > 0 ? counts.map((count) => Math.sqrt(count / max)) : counts.slice();
  return { bucketCount: safeBucketCount, counts, weights, total, max };
}

/**
 * 生成热区渐变：用 CSS 渐变代替逐条/逐桶 DOM。
 * 每桶一个色标，桶边界取中点，避免出现缝隙。
 */
export function createDanmakuHeatGradient(strip: TimelineHeatStrip, color = "56, 199, 238") {
  if (!strip.total) return "none";
  const stops: string[] = [];
  for (let index = 0; index < strip.bucketCount; index += 1) {
    const weight = strip.weights[index] ?? 0;
    const startPercent = (index / strip.bucketCount) * 100;
    const endPercent = ((index + 1) / strip.bucketCount) * 100;
    const alpha = weight > 0 ? (0.18 + weight * 0.72).toFixed(3) : "0";
    stops.push(`rgba(${color}, ${alpha}) ${startPercent.toFixed(3)}% ${endPercent.toFixed(3)}%`);
  }
  return `linear-gradient(90deg, ${stops.join(", ")})`;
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
    secondary: marker.inferred ? "AI 推断" : marker.kind === "highlight" ? "高能" : marker.kind === "edit" ? "剪辑" : "弹幕",
  };
}
