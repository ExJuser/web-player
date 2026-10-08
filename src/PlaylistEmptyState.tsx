type PlaylistEmptyStateProps = {
  isDuplicatePlaylistActive: boolean;
  isSearchPending: boolean;
  isRatingPlaylistActive: boolean;
  message: string;
  playlistVideoCount: number;
  playlistScopeVideoCount: number;
  searchQuery: string;
  totalVideoCount: number;
  visibleVideoCount: number;
  onClearSearch: () => void;
};

export function PlaylistEmptyState({
  isDuplicatePlaylistActive,
  isSearchPending,
  isRatingPlaylistActive,
  message,
  playlistVideoCount,
  playlistScopeVideoCount,
  searchQuery,
  totalVideoCount,
  visibleVideoCount,
  onClearSearch,
}: PlaylistEmptyStateProps) {
  if (!totalVideoCount) {
    return <div className="empty-list">{message}</div>;
  }
  if (searchQuery.trim() && playlistScopeVideoCount && !visibleVideoCount) {
    if (isSearchPending) return null;
    return (
      <div className="empty-list playlist-search-empty">
        <span>没有找到与“<strong>{searchQuery.trim()}</strong>”匹配的影片</span>
        <button type="button" onClick={onClearSearch}>清空搜索</button>
      </div>
    );
  }
  if (isDuplicatePlaylistActive && !visibleVideoCount) {
    return <div className="empty-list">重复列表已清空</div>;
  }
  if (isRatingPlaylistActive && !visibleVideoCount) {
    return <div className="empty-list">评分列表已清空</div>;
  }
  if (!isDuplicatePlaylistActive && !isRatingPlaylistActive && !playlistVideoCount) {
    return <div className="empty-list">当前媒体库没有视频</div>;
  }
  if (playlistVideoCount && !isDuplicatePlaylistActive && !isRatingPlaylistActive && !visibleVideoCount) {
    return <div className="empty-list">还没有收藏的视频</div>;
  }
  return null;
}
