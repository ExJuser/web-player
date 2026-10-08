import { ArrowDownUp, ArrowUp, LocateFixed } from "lucide-react";

import { ControlSelect } from "./ControlSelect";
import { PlaylistFilterControl } from "./PlaylistFilterControl";
import type { PlaylistFilter, PlaylistSortMode } from "./playerTypes";

type PlaylistToolsProps = {
  hasModeFilteredVideos: boolean;
  hasVisibleVideos: boolean;
  isCurrentVideoVisible: boolean;
  isDuplicatePlaylistActive: boolean;
  isVersionPlaylistActive: boolean;
  isTagPlaylistActive: boolean;
  isPlaylistSortReversed: boolean;
  isRatingPlaylistActive: boolean;
  playlistFilter: PlaylistFilter;
  playlistSortMode: PlaylistSortMode;
  playlistSortOptions: Array<{ value: PlaylistSortMode; label: string }>;
  playlistScrollTop: number;
  onChangePlaylistFilter: (filter: PlaylistFilter) => void;
  onChangePlaylistSortMode: (sortMode: PlaylistSortMode) => void;
  onClearDuplicatePlaylist: () => void;
  onClearTagPlaylist: () => void;
  onClearVersionPlaylist: () => void;
  onClearRatingPlaylist: () => void;
  onScrollPlaylistToCurrent: () => void;
  onScrollPlaylistToTop: () => void;
  onTogglePlaylistSortDirection: () => void;
};

export function PlaylistTools({
  hasModeFilteredVideos,
  hasVisibleVideos,
  isCurrentVideoVisible,
  isDuplicatePlaylistActive,
  isVersionPlaylistActive,
  isTagPlaylistActive,
  isPlaylistSortReversed,
  isRatingPlaylistActive,
  playlistFilter,
  playlistScrollTop,
  playlistSortMode,
  playlistSortOptions,
  onChangePlaylistFilter,
  onChangePlaylistSortMode,
  onClearDuplicatePlaylist,
  onClearTagPlaylist,
  onClearVersionPlaylist,
  onClearRatingPlaylist,
  onScrollPlaylistToCurrent,
  onScrollPlaylistToTop,
  onTogglePlaylistSortDirection,
}: PlaylistToolsProps) {
  const isPlaylistListLocked = isDuplicatePlaylistActive || isVersionPlaylistActive || isRatingPlaylistActive;

  return (
    <div className="playlist-tools">
      <ControlSelect
        label="排序"
        ariaLabel="播放列表排序方式"
        value={playlistSortMode}
        options={playlistSortOptions}
        onChange={onChangePlaylistSortMode}
        className="playlist-sort-control"
        disabled={isPlaylistListLocked || !hasModeFilteredVideos}
      />
      <button
        className={`playlist-order-button ${isPlaylistSortReversed ? "active" : ""}`}
        type="button"
        onClick={onTogglePlaylistSortDirection}
        disabled={isPlaylistListLocked || !hasModeFilteredVideos}
        title={isPlaylistSortReversed ? "切换为正序" : "切换为倒序"}
        aria-label={isPlaylistSortReversed ? "切换为正序" : "切换为倒序"}
      >
        <ArrowDownUp size={16} />
      </button>
      <button
        className="playlist-top-button"
        type="button"
        onClick={onScrollPlaylistToTop}
        disabled={!hasVisibleVideos || playlistScrollTop <= 0}
        title="回到顶部"
        aria-label="回到顶部"
      >
        <ArrowUp size={16} />
      </button>
      <button
        className="playlist-locate-button"
        type="button"
        onClick={onScrollPlaylistToCurrent}
        disabled={!isCurrentVideoVisible}
        title={isCurrentVideoVisible ? "回到当前播放" : "当前播放不在列表筛选结果中"}
        aria-label={isCurrentVideoVisible ? "回到当前播放" : "当前播放不在列表筛选结果中"}
      >
        <LocateFixed size={16} />
      </button>
      {isDuplicatePlaylistActive ? (
        <button className="playlist-clear-button" type="button" onClick={onClearDuplicatePlaylist} title="退出重复列表">
          退出
        </button>
      ) : isVersionPlaylistActive ? (
        <button className="playlist-clear-button" type="button" onClick={onClearVersionPlaylist} title="退出版本列表">
          退出
        </button>
      ) : isRatingPlaylistActive ? (
        <button className="playlist-clear-button" type="button" onClick={onClearRatingPlaylist} title="退出评分列表">
          退出
        </button>
      ) : isTagPlaylistActive ? (
        <button className="playlist-clear-button" type="button" onClick={onClearTagPlaylist} title="退出标签片单">
          退出
        </button>
      ) : (
        <PlaylistFilterControl disabled={!hasModeFilteredVideos} filter={playlistFilter} onChange={onChangePlaylistFilter} />
      )}
    </div>
  );
}
