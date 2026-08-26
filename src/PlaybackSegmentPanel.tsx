import { ChevronLeft, ChevronRight, Check, LoaderCircle, Play, Scissors, Square, Zap } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { formatTime } from "./playerFormatUtils";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";
import { getPlaybackSegmentLabel, type PlaybackSegment, type PlaybackSegmentFilter } from "./playbackSegmentUtils";
import { segmentThumbnailStore } from "./segmentThumbnailStore";
import { createSegmentThumbnailKey, getSegmentThumbnailSeekTime } from "./segmentThumbnailUtils";
import type { VideoItem } from "./playerTypes";

type PlaybackSegmentPanelProps = {
  activeSegmentId: string | null;
  completedSegmentIds: Set<string>;
  filter: PlaybackSegmentFilter;
  isActive: boolean;
  libraryId: string | null;
  playbackRuntime: PlaybackRuntimeApi;
  segments: PlaybackSegment[];
  videosById: ReadonlyMap<string, VideoItem>;
  onChangeFilter: (filter: PlaybackSegmentFilter) => void;
  onStart: (segmentId?: string) => void;
  onStop: () => void;
};

const segmentPageSize = 10;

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
  libraryId,
  playbackRuntime,
  segments,
  videosById,
  onChangeFilter,
  onStart,
  onStop,
}: PlaybackSegmentPanelProps) {
  const { currentTime } = usePlaybackSnapshot(playbackRuntime);
  const totalDuration = segments.reduce((total, segment) => total + segment.endTime - segment.startTime, 0);
  const videoCount = new Set(segments.map((segment) => segment.videoId)).size;
  const activeIndex = segments.findIndex((segment) => segment.id === activeSegmentId);
  const pageCount = Math.max(1, Math.ceil(segments.length / segmentPageSize));
  const [page, setPage] = useState(1);
  const visiblePage = Math.min(page, pageCount);
  const pageStartIndex = (visiblePage - 1) * segmentPageSize;
  const pagedSegments = segments.slice(pageStartIndex, pageStartIndex + segmentPageSize);

  useEffect(() => setPage(1), [filter]);
  useEffect(() => setPage((current) => Math.min(current, pageCount)), [pageCount]);
  useEffect(() => {
    if (activeIndex >= 0) setPage(Math.floor(activeIndex / segmentPageSize) + 1);
  }, [activeIndex]);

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
          {pagedSegments.map((segment, pageIndex) => {
            const index = pageStartIndex + pageIndex;
            const isCurrent = segment.id === activeSegmentId;
            const isCompleted = completedSegmentIds.has(segment.id);
            const progress = isCurrent
              ? Math.min(100, Math.max(0, ((currentTime - segment.startTime) / (segment.endTime - segment.startTime)) * 100))
              : isCompleted ? 100 : 0;
            const sourceClass = segment.sources.length > 1
              ? "source-mixed"
              : segment.sources[0] === "highlight" ? "source-highlight" : "source-edit";
            const video = videosById.get(segment.videoId);
            return (
              <button
                key={segment.id}
                className={`playback-segment-item ${sourceClass}${isCurrent ? " active" : ""}${isCompleted ? " completed" : ""}`}
                type="button"
                onClick={() => onStart(segment.id)}
                aria-current={isCurrent ? "true" : undefined}
              >
                {video ? (
                  <PlaybackSegmentThumbnail
                    libraryId={libraryId}
                    segment={segment}
                    video={video}
                    index={index}
                    isCompleted={isCompleted}
                    isCurrent={isCurrent}
                  />
                ) : (
                  <span className="playback-segment-thumbnail fallback" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                )}
                <span className="playback-segment-copy">
                  <span className="playback-segment-video" title={video?.name}>
                    {video?.name || "未知影片"}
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

      {pageCount > 1 ? (
        <nav className="playback-segment-pagination" aria-label="片段分页">
          <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={visiblePage === 1} aria-label="上一页">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span>{visiblePage} / {pageCount}</span>
          <button type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={visiblePage === pageCount} aria-label="下一页">
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      ) : null}

      {isActive && activeIndex >= 0 ? (
        <div className="playback-segment-now" aria-live="polite">
          正在播放 {activeIndex + 1} / {segments.length}
        </div>
      ) : null}
    </section>
  );
}

function PlaybackSegmentThumbnail({
  libraryId,
  segment,
  video,
  index,
  isCompleted,
  isCurrent,
}: {
  libraryId: string | null;
  segment: PlaybackSegment;
  video: VideoItem;
  index: number;
  isCompleted: boolean;
  isCurrent: boolean;
}) {
  const seekTime = getSegmentThumbnailSeekTime(segment.startTime, segment.endTime);
  const thumbnailKey = createSegmentThumbnailKey(libraryId, segment.id, seekTime);
  const subscribe = useCallback(
    (listener: () => void) => segmentThumbnailStore.subscribe(thumbnailKey, listener),
    [thumbnailKey],
  );
  const getSnapshot = useCallback(() => segmentThumbnailStore.get(thumbnailKey), [thumbnailKey]);
  const thumbnail = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const thumbnailUrl = thumbnail.status === "ready" ? thumbnail.url : undefined;

  useEffect(() => {
    segmentThumbnailStore.load(thumbnailKey, libraryId, segment.id, seekTime, video);
  }, [libraryId, seekTime, segment.id, thumbnailKey, video]);

  return (
    <span className={`playback-segment-thumbnail${thumbnailUrl ? " has-image" : " fallback"}`} aria-hidden="true">
      {thumbnailUrl ? (
        <img
          src={thumbnailUrl}
          alt=""
          decoding="async"
          loading="lazy"
          draggable={false}
          onError={() => segmentThumbnailStore.markFailed(thumbnailKey)}
        />
      ) : thumbnail.status === "loading"
        ? <LoaderCircle className="playback-segment-thumbnail-loading" size={18} />
        : <span>{String(index + 1).padStart(2, "0")}</span>}
      {isCurrent ? <span className="playback-segment-thumbnail-state"><Play size={13} fill="currentColor" /></span> : null}
      {isCompleted && !isCurrent ? <span className="playback-segment-thumbnail-state completed"><Check size={13} /></span> : null}
    </span>
  );
}
