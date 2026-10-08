import { useState } from "react";
import type { CSSProperties } from "react";

import { clamp } from "./playerInteractionUtils";
import { percentOfDuration, type TimelineMarker } from "./timelineMarkers";

/**
 * 时间轴工作台的信息带：AI 摘要锚点。
 *
 * 位置在既有 34px 轨道内的空带（高能带下方的 5px 间隙），
 * 因此不需要改轨道高度，也不会额外遮挡画面。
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
  onSeek: (time: number) => void;
};

export function TimelineWorkbenchBands({
  duration,
  formatTime,
  aiAnchors,
  onSeek,
}: TimelineWorkbenchBandsProps) {
  const [hover, setHover] = useState<WorkbenchHover | null>(null);

  const showHover = (next: WorkbenchHover) => {
    setHover((current) => (current?.id === next.id && current.detail === next.detail ? current : next));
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
