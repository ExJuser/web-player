import { Film } from "lucide-react";
import { useCallback, useSyncExternalStore } from "react";

import { RatingChip, TagChips } from "./MetadataChips";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import type { VideoSearchResultViewModel } from "./videoSearchModel";

type VideoSearchResultItemProps = {
  optionId: string;
  result: VideoSearchResultViewModel;
  isActive: boolean;
  isCurrent: boolean;
  /** pending 时结果还是上一轮查询的，按钮禁用，避免打开不匹配的影片。 */
  isDisabled?: boolean;
  playlistThumbnailStore: PlaylistThumbnailStore;
  onMouseEnter: () => void;
  onOpen: (videoId: string) => void;
  onThumbnailError: (videoId: string) => void;
};

export function VideoSearchResultItem({
  optionId,
  result,
  isActive,
  isCurrent,
  isDisabled = false,
  playlistThumbnailStore,
  onMouseEnter,
  onOpen,
  onThumbnailError,
}: VideoSearchResultItemProps) {
  const { video } = result;
  const subscribeToThumbnail = useCallback(
    (listener: () => void) => playlistThumbnailStore.subscribe(video.id, listener),
    [playlistThumbnailStore, video.id],
  );
  const getThumbnailSnapshot = useCallback(
    () => playlistThumbnailStore.get(video.id),
    [playlistThumbnailStore, video.id],
  );
  const playlistThumbnail = useSyncExternalStore(subscribeToThumbnail, getThumbnailSnapshot, getThumbnailSnapshot);
  const thumbnailUrl = playlistThumbnail?.url ?? video.thumbnailUrl;
  const matchReasons = result.searchMatch?.reasons ?? [];
  const visibleReasons = matchReasons.slice(0, 2);
  const hiddenReasonCount = matchReasons.length - visibleReasons.length;
  const reasonTitle = matchReasons.map((reason) => `${reason.label}：${reason.value}`).join("\n");

  return (
    <button
      className={`video-search-result${isActive ? " is-active" : ""}${isCurrent ? " is-current" : ""}`}
      id={optionId}
      type="button"
      role="option"
      aria-selected={isActive}
      aria-current={isCurrent ? "true" : undefined}
      disabled={isDisabled}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={onMouseEnter}
      onClick={() => onOpen(video.id)}
    >
      <span className={`video-search-thumbnail ${thumbnailUrl ? "has-image" : ""}`} aria-hidden="true">
        {thumbnailUrl ? (
          <img src={thumbnailUrl} alt="" decoding="async" loading="lazy" draggable={false} onError={() => onThumbnailError(video.id)} />
        ) : (
          <Film size={22} />
        )}
      </span>
      <span className="video-search-result-body">
        <strong>{video.name}</strong>
        <small>
          {result.libraryLabel ? (
            <>
              <span className="video-search-library">{result.libraryLabel}</span>
              {video.relativePath ? " · " : ""}
            </>
          ) : null}
          {video.relativePath}
        </small>
        <span className="video-search-metadata">
          <TagChips tags={result.tags} actorTags={result.actorTags} systemTags={result.systemTags} limit={4} compact />
          <RatingChip rating={result.rating} />
        </span>
        {result.comment?.trim() ? <small className="video-search-comment">备注：{result.comment.trim()}</small> : null}
        {visibleReasons.length ? (
          <small className="video-search-reasons" title={reasonTitle}>
            {visibleReasons.map((reason) => (
              <span key={`${reason.field}:${reason.value}`}><b>{reason.label}</b> · {reason.value}</span>
            ))}
            {hiddenReasonCount ? <span>+{hiddenReasonCount}</span> : null}
          </small>
        ) : null}
      </span>
    </button>
  );
}
