import { Check, LoaderCircle, Pencil, Play, Scissors, Square, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { PlaylistPagination } from "./PlaylistPagination";
import { playlistPageSizeOptions } from "./playerConstants";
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
  onEditHighlight: (videoId: string, highlightId: string) => void;
  onRemoveHighlight: (videoId: string, highlightId: string) => void;
  onStart: (segmentId?: string) => void;
  onStop: () => void;
};

const segmentPageSizeSelectOptions = playlistPageSizeOptions.map((size) => ({ value: size, label: `${size}/页` }));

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
  onEditHighlight,
  onRemoveHighlight,
  onStart,
  onStop,
}: PlaybackSegmentPanelProps) {
  const { currentTime } = usePlaybackSnapshot(playbackRuntime);
  const totalDuration = segments.reduce((total, segment) => total + segment.endTime - segment.startTime, 0);
  const videoCount = new Set(segments.map((segment) => segment.videoId)).size;
  const activeIndex = segments.findIndex((segment) => segment.id === activeSegmentId);
  const [pageSize, setPageSize] = useState<number>(playlistPageSizeOptions[0]);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const pageCount = Math.max(1, Math.ceil(segments.length / pageSize));
  const visiblePage = Math.min(page, pageCount);
  const pageStartIndex = (visiblePage - 1) * pageSize;
  const pagedSegments = segments.slice(pageStartIndex, pageStartIndex + pageSize);
  const pagedSegmentGroups = pagedSegments.reduce<Array<{ pageStartIndex: number; videoId: string; segments: PlaybackSegment[] }>>((groups, segment, index) => {
    const previousGroup = groups.at(-1);
    if (previousGroup?.videoId === segment.videoId) {
      previousGroup.segments.push(segment);
    } else {
      groups.push({ pageStartIndex: index, videoId: segment.videoId, segments: [segment] });
    }
    return groups;
  }, []);
  const requestPage = useCallback((requestedPage: number) => {
    const nextPage = Math.min(pageCount, Math.max(1, Math.trunc(requestedPage)));
    setPage(nextPage);
    setPageInput(String(nextPage));
  }, [pageCount]);
  const commitPageInput = useCallback(() => {
    const requestedPage = Number.parseInt(pageInput, 10);
    if (Number.isFinite(requestedPage)) requestPage(requestedPage);
    else setPageInput(String(visiblePage));
  }, [pageInput, requestPage, visiblePage]);

  useEffect(() => {
    setPage(1);
    setPageInput("1");
  }, [filter]);
  useEffect(() => {
    if (page !== visiblePage) setPage(visiblePage);
    setPageInput(String(visiblePage));
  }, [page, visiblePage]);
  useEffect(() => {
    if (activeIndex >= 0) requestPage(Math.floor(activeIndex / pageSize) + 1);
  }, [activeIndex, pageSize, requestPage]);

  return (
    <section className="playback-segment-panel" role="tabpanel" aria-label="片段列表">
      <div className="playback-segment-heading">
        <div className="playback-segment-heading-copy">
          <span>特殊模式媒体库</span>
          <strong>全库片段连播</strong>
        </div>
        {isActive ? (
          <div className="playback-segment-heading-actions">
            {activeIndex >= 0 ? (
              <div className="playback-segment-now" aria-live="polite">
                <Play size={12} fill="currentColor" aria-hidden="true" />
                正在播放 {activeIndex + 1} / {segments.length}
              </div>
            ) : null}
            <button className="playback-segment-stop" type="button" onClick={onStop} title="退出片段连播" aria-label="退出片段连播">
              <Square size={15} fill="currentColor" aria-hidden="true" />
            </button>
          </div>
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
          {pagedSegmentGroups.map((group) => {
            const video = videosById.get(group.videoId);
            return (
              <div className="playback-segment-group" key={`${group.videoId}:${group.segments[0].id}`}>
                <div className="playback-segment-group-heading">
                  <strong title={video?.name}>{video?.name || "未知影片"}</strong>
                  <span>本页 {group.segments.length} 个片段</span>
                </div>
                {group.segments.map((segment, groupIndex) => {
                  const index = pageStartIndex + group.pageStartIndex + groupIndex;
                  const isCurrent = segment.id === activeSegmentId;
                  const isCompleted = completedSegmentIds.has(segment.id);
                  const progress = isCurrent
                    ? Math.min(100, Math.max(0, ((currentTime - segment.startTime) / (segment.endTime - segment.startTime)) * 100))
                    : isCompleted ? 100 : 0;
                  const sourceClass = segment.sources.length > 1
                    ? "source-mixed"
                    : segment.sources[0] === "highlight" ? "source-highlight" : "source-edit";
                  return (
                    <div
                      key={segment.id}
                      className={`playback-segment-item ${sourceClass}${isCurrent ? " active" : ""}${isCompleted ? " completed" : ""}`}
                      onClick={() => onStart(segment.id)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onStart(segment.id);
                        }
                      }}
                      role="button"
                      tabIndex={0}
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
                        <strong>{getPlaybackSegmentLabel(segment, index)}</strong>
                        <span className="playback-segment-time">
                          {segment.sources.includes("highlight") ? <Zap size={12} aria-label="高能" /> : null}
                          {segment.sources.includes("edit") ? <Scissors size={12} aria-label="剪辑" /> : null}
                          {formatTime(segment.startTime)} - {formatTime(segment.endTime)}
                          <small>{formatTime(segment.endTime - segment.startTime)}</small>
                        </span>
                      </span>
                      <span className="playback-segment-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>
                      {segment.sources.includes("highlight") ? (
                        <span className="playback-segment-actions" onClick={(event) => event.stopPropagation()}>
                          {segment.highlightIds.map((highlightId) => (
                            <PlaybackHighlightAction
                              key={highlightId}
                              highlightId={highlightId}
                              videoId={segment.videoId}
                              onEdit={onEditHighlight}
                              onRemove={onRemoveHighlight}
                            />
                          ))}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="playback-segment-empty">特殊模式媒体库还没有可播放片段。</div>
      )}

      <PlaylistPagination
        endLabel={pageStartIndex + pagedSegments.length}
        page={visiblePage}
        pageCount={pageCount}
        pageInput={pageInput}
        pageSize={pageSize}
        pageSizeOptions={segmentPageSizeSelectOptions}
        startLabel={segments.length ? pageStartIndex + 1 : 0}
        total={segments.length}
        onCommitPageInput={commitPageInput}
        onPageInputChange={setPageInput}
        onPageSizeChange={(nextPageSize) => {
          setPageSize(nextPageSize);
          setPage(1);
          setPageInput("1");
        }}
        onRequestPage={requestPage}
      />
    </section>
  );
}

function PlaybackHighlightAction({
  highlightId,
  videoId,
  onEdit,
  onRemove,
}: {
  highlightId: string;
  videoId: string;
  onEdit: (videoId: string, highlightId: string) => void;
  onRemove: (videoId: string, highlightId: string) => void;
}) {
  return (
    <>
      <button type="button" className="playback-segment-action" aria-label="编辑高能片段" title="编辑高能片段" onClick={() => onEdit(videoId, highlightId)}>
        <Pencil size={13} aria-hidden="true" />
      </button>
      <button type="button" className="playback-segment-action danger" aria-label="删除高能片段" title="删除高能片段" onClick={() => onRemove(videoId, highlightId)}>
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </>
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
