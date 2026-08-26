import { Check, Play, Scissors, Square, Zap } from "lucide-react";

import { formatTime } from "./playerFormatUtils";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";
import { getPlaybackSegmentLabel, type PlaybackSegment, type PlaybackSegmentFilter } from "./playbackSegmentUtils";

type PlaybackSegmentPanelProps = {
  activeSegmentId: string | null;
  completedSegmentIds: Set<string>;
  filter: PlaybackSegmentFilter;
  isActive: boolean;
  playbackRuntime: PlaybackRuntimeApi;
  segments: PlaybackSegment[];
  videoNamesById: ReadonlyMap<string, string>;
  onChangeFilter: (filter: PlaybackSegmentFilter) => void;
  onStart: (segmentId?: string) => void;
  onStop: () => void;
};

const filterOptions: Array<{ value: PlaybackSegmentFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "highlight", label: "高能" },
  { value: "edit", label: "剪辑" },
];

export function PlaybackSegmentPanel({
  activeSegmentId,
  completedSegmentIds,
  filter,
  isActive,
  playbackRuntime,
  segments,
  videoNamesById,
  onChangeFilter,
  onStart,
  onStop,
}: PlaybackSegmentPanelProps) {
  const { currentTime } = usePlaybackSnapshot(playbackRuntime);
  const totalDuration = segments.reduce((total, segment) => total + segment.endTime - segment.startTime, 0);
  const videoCount = new Set(segments.map((segment) => segment.videoId)).size;
  const activeIndex = segments.findIndex((segment) => segment.id === activeSegmentId);

  return (
    <section className="playback-segment-panel" role="tabpanel" aria-label="片段列表">
      <div className="playback-segment-heading">
        <div>
          <span>特殊模式媒体库</span>
          <strong>全库片段连播</strong>
        </div>
        {isActive ? (
          <button className="playback-segment-stop" type="button" onClick={onStop} title="退出片段连播" aria-label="退出片段连播">
            <Square size={15} fill="currentColor" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="playback-segment-filters" role="group" aria-label="片段类型">
        {filterOptions.map((option) => (
          <button
            key={option.value}
            className={filter === option.value ? "active" : ""}
            type="button"
            aria-pressed={filter === option.value}
            onClick={() => onChangeFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="playback-segment-summary">
        <span>{segments.length} 个片段</span>
        <span>{videoCount} 部影片</span>
        <span>精简至 {formatTime(totalDuration)}</span>
        <button type="button" onClick={() => onStart()} disabled={!segments.length}>
          <Play size={15} fill="currentColor" aria-hidden="true" />
          {isActive ? "重新播放" : "播放全部"}
        </button>
      </div>

      {segments.length ? (
        <div className="playback-segment-list playlist" aria-label="可播放片段">
          {segments.map((segment, index) => {
            const isCurrent = segment.id === activeSegmentId;
            const isCompleted = completedSegmentIds.has(segment.id);
            const progress = isCurrent
              ? Math.min(100, Math.max(0, ((currentTime - segment.startTime) / (segment.endTime - segment.startTime)) * 100))
              : isCompleted ? 100 : 0;
            return (
              <button
                key={segment.id}
                className={`playback-segment-item${isCurrent ? " active" : ""}${isCompleted ? " completed" : ""}`}
                type="button"
                onClick={() => onStart(segment.id)}
                aria-current={isCurrent ? "true" : undefined}
              >
                <span className="playback-segment-index" aria-hidden="true">
                  {isCompleted ? <Check size={14} /> : String(index + 1).padStart(2, "0")}
                </span>
                <span className="playback-segment-copy">
                  <span className="playback-segment-video" title={videoNamesById.get(segment.videoId)}>
                    {videoNamesById.get(segment.videoId) || "未知影片"}
                  </span>
                  <strong>{getPlaybackSegmentLabel(segment, index)}</strong>
                  <span className="playback-segment-time">
                    {segment.sources.includes("highlight") ? <Zap size={12} aria-label="高能" /> : null}
                    {segment.sources.includes("edit") ? <Scissors size={12} aria-label="剪辑" /> : null}
                    {formatTime(segment.startTime)} - {formatTime(segment.endTime)}
                    <small>{formatTime(segment.endTime - segment.startTime)}</small>
                  </span>
                </span>
                <span className="playback-segment-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="playback-segment-empty">特殊模式媒体库还没有可播放片段。</div>
      )}

      {isActive && activeIndex >= 0 ? (
        <div className="playback-segment-now" aria-live="polite">
          正在播放 {activeIndex + 1} / {segments.length}
        </div>
      ) : null}
    </section>
  );
}
