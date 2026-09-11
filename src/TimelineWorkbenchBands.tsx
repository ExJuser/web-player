import { useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

import { clamp } from "./playerInteractionUtils";
import { percentOfDuration, type TimelineHeatStrip, type TimelineMarker } from "./timelineMarkers";

/**
 * 时间轴工作台的两条新信息带：AI 摘要锚点 与 弹幕热区。
 *
 * 位置在既有 34px 轨道内的两条空带（高能带下方 / 剪辑带上方的 5px 间隙），
 * 因此不需要改轨道高度，也不会额外遮挡画面。
 * 弹幕热区固定桶数渲染（一条渐变），绝不逐条渲染弹幕。
 */

type WorkbenchHover = {
  id: string;
  leftPercent: number;
  title: string;
  detail: string;
};

type TimelineWorkbenchBandsProps = {
  duration: number;
  formatTime: (time: number) => string;
  /** kind === "ai" 的标记 */
  aiAnchors: TimelineMarker[];
  heatStrip: TimelineHeatStrip;
  heatGradient: string;
  onSeek: (time: number) => void;
};

export function TimelineWorkbenchBands({
  duration,
  formatTime,
  aiAnchors,
  heatStrip,
  heatGradient,
  onSeek,
}: TimelineWorkbenchBandsProps) {
  const [hover, setHover] = useState<WorkbenchHover | null>(null);

  const showHover = (next: WorkbenchHover) => {
    setHover((current) => (current?.id === next.id && current.detail === next.detail ? current : next));
  };

  const handleHeatHover = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (!duration || !heatStrip.total) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = clamp((event.clientX - rect.left) / (rect.width || 1), 0, 1);
    const bucketIndex = Math.min(heatStrip.bucketCount - 1, Math.floor(ratio * heatStrip.bucketCount));
    const count = heatStrip.counts[bucketIndex] ?? 0;
    const bucketStart = (bucketIndex / heatStrip.bucketCount) * duration;
    showHover({
      id: `danmaku-${bucketIndex}`,
      leftPercent: ratio * 100,
      title: `${heatStrip.total} 条弹幕 · 此处 ${count} 条`,
      detail: `约 ${formatTime(bucketStart)} 起 · 点击跳转`,
    });
  };

  return (
    <>
      {duration && aiAnchors.length ? (
        <div className="timeline-ai-anchors" aria-label="AI 摘要锚点（时间由字幕推断）">
          {aiAnchors.map((anchor) => {
            const spanPercent = percentOfDuration(Math.max(0, (anchor.end ?? anchor.start) - anchor.start), duration);
            return (
              <button
                key={anchor.id}
                className="timeline-ai-anchor"
                type="button"
                aria-label={`AI 推断锚点 ${formatTime(anchor.start)}：${anchor.label}`}
                style={{
                  left: `${percentOfDuration(anchor.start, duration)}%`,
                  width: `${clamp(spanPercent, 0.6, 100)}%`,
                }}
                onClick={() => onSeek(anchor.start)}
                onMouseEnter={() =>
                  showHover({
                    id: anchor.id,
                    leftPercent: percentOfDuration((anchor.start + (anchor.end ?? anchor.start)) / 2, duration),
                    title: anchor.label,
                    detail: `${formatTime(anchor.start)} - ${formatTime(anchor.end ?? anchor.start)} · AI 推断`,
                  })
                }
                onFocus={() =>
                  showHover({
                    id: anchor.id,
                    leftPercent: percentOfDuration((anchor.start + (anchor.end ?? anchor.start)) / 2, duration),
                    title: anchor.label,
                    detail: `${formatTime(anchor.start)} - ${formatTime(anchor.end ?? anchor.start)} · AI 推断`,
                  })
                }
                onMouseLeave={() => setHover(null)}
                onBlur={() => setHover(null)}
              />
            );
          })}
        </div>
      ) : null}

      {duration && heatStrip.total ? (
        <div className="timeline-danmaku-heat" role="presentation">
          <button
            className="timeline-danmaku-heat-hit"
            type="button"
            aria-label={`弹幕热区，共 ${heatStrip.total} 条，点击跳转到对应位置`}
            style={{ backgroundImage: heatGradient } as CSSProperties}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = clamp((event.clientX - rect.left) / (rect.width || 1), 0, 1);
              onSeek(ratio * duration);
            }}
            onMouseMove={handleHeatHover}
            onMouseLeave={() => setHover(null)}
          />
        </div>
      ) : null}

      {hover ? (
        <span
          className="timeline-workbench-tip"
          role="presentation"
          style={{ "--workbench-tip-left": `${clamp(hover.leftPercent, 0, 100)}%` } as CSSProperties}
        >
          <strong>{hover.title}</strong>
          <em>{hover.detail}</em>
        </span>
      ) : null}
    </>
  );
}
