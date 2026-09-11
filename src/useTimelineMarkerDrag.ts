import { useCallback, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import {
  computeMarkerDragRange,
  markerDragThresholdPx,
  pixelDeltaToTime,
  resolveMarkerDragMode,
  type TimelineMarkerDragKind,
  type TimelineMarkerDragPreview,
  type TimelineMarkerDragSession,
} from "./timelineMarkerDrag";

/**
 * 时间轴标记的拖拽编排：拖动区间两端调整边界，拖动中段整体平移。
 *
 * 与既有取帧预览协同：拖拽过程中只更新本地预览区间（不写库），
 * 松手时一次性提交，避免每个 pointermove 都落盘。
 */

export type {
  TimelineMarkerDragKind,
  TimelineMarkerDragMode,
  TimelineMarkerDragPreview,
  TimelineMarkerDragSession,
} from "./timelineMarkerDrag";

export function useTimelineMarkerDrag(input: {
  duration: number;
  onCommit: (kind: TimelineMarkerDragKind, id: string, range: { start: number; end: number }) => void;
  /** 拖拽过程中同步取帧预览（复用既有 80ms 节流通道） */
  onPreviewTime?: (time: number, isDragging: boolean) => void;
}) {
  const { duration, onCommit, onPreviewTime } = input;
  const sessionRef = useRef<TimelineMarkerDragSession | null>(null);
  const didDragRef = useRef(false);
  const [preview, setPreview] = useState<TimelineMarkerDragPreview | null>(null);

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, marker: { kind: TimelineMarkerDragKind; id: string; start: number; end: number }) => {
      if (event.button !== 0 || !Number.isFinite(duration) || duration <= 0) return;
      const button = event.currentTarget;
      const rect = button.getBoundingClientRect();
      const session: TimelineMarkerDragSession = {
        kind: marker.kind,
        id: marker.id,
        mode: resolveMarkerDragMode(event.clientX - rect.left, rect.width || 1),
        pointerId: event.pointerId,
        startClientX: event.clientX,
        // 位移按整条轨道宽度换算，而不是标记自身宽度
        trackWidth: button.parentElement?.getBoundingClientRect().width || rect.width || 1,
        duration,
        initialStart: marker.start,
        initialEnd: marker.end,
      };
      sessionRef.current = session;
      didDragRef.current = false;
      button.setPointerCapture(event.pointerId);
    },
    [duration],
  );

  const updateDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      const deltaPx = event.clientX - session.startClientX;
      if (!didDragRef.current && Math.abs(deltaPx) < markerDragThresholdPx) return;
      didDragRef.current = true;
      const range = computeMarkerDragRange(session, pixelDeltaToTime(deltaPx, session.trackWidth, session.duration));
      setPreview({ kind: session.kind, id: session.id, mode: session.mode, start: range.start, end: range.end });
      onPreviewTime?.(session.mode === "end" ? range.end : range.start, true);
    },
    [onPreviewTime],
  );

  const endDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      sessionRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (!didDragRef.current) {
        setPreview(null);
        return;
      }
      const deltaPx = event.clientX - session.startClientX;
      const range = computeMarkerDragRange(session, pixelDeltaToTime(deltaPx, session.trackWidth, session.duration));
      setPreview(null);
      onCommit(session.kind, session.id, range);
    },
    [onCommit],
  );

  const cancelDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    sessionRef.current = null;
    didDragRef.current = false;
    setPreview(null);
  }, []);

  /** 供 onClick 使用：刚刚发生过拖拽时吞掉这次点击，避免误开弹层 */
  const consumeDragClick = useCallback(() => {
    if (!didDragRef.current) return false;
    didDragRef.current = false;
    return true;
  }, []);

  const getRange = useCallback(
    (kind: TimelineMarkerDragKind, id: string, start: number, end: number) => {
      if (preview && preview.kind === kind && preview.id === id) {
        return { start: preview.start, end: preview.end };
      }
      return { start, end };
    },
    [preview],
  );

  return { preview, startDrag, updateDrag, endDrag, cancelDrag, consumeDragClick, getRange };
}
