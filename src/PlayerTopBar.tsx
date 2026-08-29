import { Brain, Clapperboard, Compass, Film, FolderOpen, Images, Info, LoaderCircle, Moon, Scissors, Search, Sparkles, Sun, X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { forwardRef, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import { RatingChip, TagChips } from "./MetadataChips";
import { PlayerVersionSwitcher, type PlayerVersionSwitcherItem } from "./PlayerVersionSwitcher";
import type { PlaylistSearchMatch } from "./playerPlaylistSearch";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import type { VideoItem } from "./playerTypes";

type VideoMetadataRow = readonly [string, string];
type HomeSearchResult = {
  video: VideoItem;
  tags: string[];
  actorTags: string[];
  systemTags: string[];
  rating?: number;
  comment?: string;
  searchMatch?: PlaylistSearchMatch;
};

type PlayerTopBarProps = {
  currentVideoId: string | null;
  canShowExplore: boolean;
  homeSearchQuery: string;
  homeSearchResultCount: number;
  homeSearchResults: readonly HomeSearchResult[];
  isExploreViewVisible: boolean;
  isHomeSearchPending: boolean;
  mediaProcessingTask: MediaProcessingTaskState | null;
  isHomeViewVisible: boolean;
  isNonPlayerViewVisible: boolean;
  isPrivacyMode: boolean;
  isScanning: boolean;
  metadataRows: readonly VideoMetadataRow[];
  playlistThumbnailStore: PlaylistThumbnailStore;
  summaryFallbackText: string;
  theme: "dark" | "light";
  videoCount: number;
  versionItems: PlayerVersionSwitcherItem[];
  playabilityMessage: string;
  recommendationFeedTitle: string;
  onAddMediaLibrary: () => void;
  onOpenMediaProcessingTask: () => void;
  onThumbnailError: (videoId: string) => void;
  onChangeHomeSearch: (query: string) => void;
  onClearHomeSearch: () => void;
  onFocusHomeSearch: () => void;
  onSelectHomeSearchResult: (videoId: string) => void;
  onShowExplore: () => void;
  onShowFeed: () => void;
  onShowHome: () => void;
  onShowPhotoAlbums: () => void;
  onPreloadExplore?: () => void;
  onPreloadPhotoAlbums?: () => void;
  onToggleTheme: () => void;
  onManageVersions: () => void;
  onSelectVersion: (videoId: string) => void;
};

export const PlayerTopBar = forwardRef<HTMLElement, PlayerTopBarProps>(function PlayerTopBar(
  {
    currentVideoId,
    canShowExplore,
    homeSearchQuery,
    homeSearchResultCount,
    homeSearchResults,
    isExploreViewVisible,
    isHomeSearchPending,
    mediaProcessingTask,
    isHomeViewVisible,
    isNonPlayerViewVisible,
    isPrivacyMode,
    isScanning,
    metadataRows,
    playlistThumbnailStore,
    summaryFallbackText,
    theme,
    videoCount,
    versionItems,
    playabilityMessage,
    recommendationFeedTitle,
    onAddMediaLibrary,
    onOpenMediaProcessingTask,
    onThumbnailError,
    onChangeHomeSearch,
    onClearHomeSearch,
    onFocusHomeSearch,
    onSelectHomeSearchResult,
    onShowExplore,
    onShowFeed,
    onShowHome,
    onShowPhotoAlbums,
    onPreloadExplore,
    onPreloadPhotoAlbums,
    onToggleTheme,
    onManageVersions,
    onSelectVersion,
  },
  ref
) {
  const [isMetadataPinnedOpen, setIsMetadataPinnedOpen] = useState(false);
  const [isHomeSearchFocused, setIsHomeSearchFocused] = useState(false);
  const [activeHomeSearchIndex, setActiveHomeSearchIndex] = useState(-1);
  const isHomeSearchComposingRef = useRef(false);
  const metadataCardRef = useRef<HTMLButtonElement>(null);
  const homeSearchOptionIdPrefix = `home-search-option-${useId().replace(/:/g, "")}`;
  const shouldShowMetadata = Boolean(currentVideoId) && !isPrivacyMode && !isNonPlayerViewVisible;
  const isPlayerTopRail = !isNonPlayerViewVisible;
  const hasHomeSearchQuery = Boolean(homeSearchQuery.trim());
  const homeSearchResultIds = homeSearchResults.map((result) => result.video.id).join("\u0000");
  const activeHomeSearchOptionId = !isHomeSearchPending && activeHomeSearchIndex >= 0 && activeHomeSearchIndex < homeSearchResults.length
    ? `${homeSearchOptionIdPrefix}-${activeHomeSearchIndex}`
    : undefined;
  const themeToggleLabel = theme === "dark" ? "切换到白天模式" : "切换到黑夜模式";

  useEffect(() => {
    setActiveHomeSearchIndex(-1);
  }, [homeSearchQuery, homeSearchResultCount, homeSearchResultIds]);

  useEffect(() => {
    if (!activeHomeSearchOptionId) return;
    document.getElementById(activeHomeSearchOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeHomeSearchOptionId]);

  useEffect(() => {
    if (!isMetadataPinnedOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (metadataCardRef.current?.contains(event.target as Node)) return;
      setIsMetadataPinnedOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isMetadataPinnedOpen]);

  const selectHomeSearchResult = useCallback((videoId: string) => {
    setActiveHomeSearchIndex(-1);
    setIsHomeSearchFocused(false);
    onSelectHomeSearchResult(videoId);
  }, [onSelectHomeSearchResult]);

  const handleHomeSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || isHomeSearchComposingRef.current || event.key === "Process") return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!isHomeSearchPending && homeSearchResults.length) {
        event.preventDefault();
        setActiveHomeSearchIndex(moveListboxIndex(activeHomeSearchIndex, homeSearchResults.length, event.key as ListboxNavigationKey));
      }
      return;
    }
    if ((event.key === "Home" || event.key === "End") && activeHomeSearchIndex >= 0 && homeSearchResults.length) {
      event.preventDefault();
      setActiveHomeSearchIndex(moveListboxIndex(activeHomeSearchIndex, homeSearchResults.length, event.key as ListboxNavigationKey));
      return;
    }
    if (event.key === "Enter") {
      if (isHomeSearchPending) return;
      const selectedResult = homeSearchResults[activeHomeSearchIndex] ?? homeSearchResults[0];
      if (!selectedResult) return;
      event.preventDefault();
      selectHomeSearchResult(selectedResult.video.id);
      return;
    }
    if (event.key === "Escape" && isHomeSearchFocused && hasHomeSearchQuery) {
      event.preventDefault();
      setActiveHomeSearchIndex(-1);
      setIsHomeSearchFocused(false);
    }
  };

  return (
    <header className={`top-bar${isPlayerTopRail ? " player-top-rail" : ""}`} ref={ref}>
      <nav className="top-workspace-nav" aria-label="当前工作区">
        {!isPrivacyMode && isHomeViewVisible && canShowExplore ? (
          <button className="secondary-button top-home-button" type="button" onClick={onShowExplore} onFocus={onPreloadExplore} onMouseEnter={onPreloadExplore}>
            <Compass size={17} />探索
          </button>
        ) : null}
        {!isPrivacyMode && isHomeViewVisible && videoCount ? (
          <button className="secondary-button top-home-button" type="button" onClick={onShowFeed}><Clapperboard size={17} />刷片</button>
        ) : null}
        {!isPrivacyMode && (videoCount || isExploreViewVisible) && !isHomeViewVisible ? (
          <button className="secondary-button top-home-button" type="button" onClick={onShowHome}>首页</button>
        ) : null}
        {!isPrivacyMode && isHomeViewVisible ? (
          <button className="secondary-button top-home-button" type="button" onClick={onShowPhotoAlbums} onFocus={onPreloadPhotoAlbums} onMouseEnter={onPreloadPhotoAlbums}>
            <Images size={17} />看图
          </button>
        ) : null}
      </nav>
      <div className={`video-summary${shouldShowMetadata ? " has-metadata" : ""}`}>
        {shouldShowMetadata ? (
          <>
            <button
              ref={metadataCardRef}
              className={`video-metadata-card${isMetadataPinnedOpen ? " is-expanded" : ""}`}
              type="button"
              aria-expanded={isMetadataPinnedOpen}
              aria-label={isMetadataPinnedOpen ? "收起影片信息详情" : "展开影片信息详情"}
              onClick={() => {
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed && metadataCardRef.current?.contains(selection.anchorNode)) return;
                setIsMetadataPinnedOpen((isOpen) => !isOpen);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                setIsMetadataPinnedOpen(false);
              }}
            >
              <span className="video-metadata-summary">
                <Info size={14} />
                <span>影片信息</span>
              </span>
              <span className="video-metadata-details">
                <span className="current-video-meta">
                  {metadataRows.map(([label, value]) => (
                    <span key={label} className={label === "文件名" ? "current-video-file-chip" : undefined}>
                      <span className="current-video-meta-label">{label}</span>
                      <strong className="current-video-meta-value">{value}</strong>
                    </span>
                  ))}
                </span>
                {playabilityMessage ? <span className="compatible-media-status">{playabilityMessage}</span> : null}
              </span>
            </button>
            <p className="player-top-current-title" title={summaryFallbackText}>{summaryFallbackText}</p>
          </>
        ) : isHomeViewVisible ? (
          <form
            className="home-top-search"
            role="search"
            onFocus={(event) => {
              if (event.currentTarget.contains(event.relatedTarget)) return;
              setIsHomeSearchFocused(true);
              onFocusHomeSearch();
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setActiveHomeSearchIndex(-1);
                setIsHomeSearchFocused(false);
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              const firstResult = homeSearchResults[0];
              if (firstResult && !isHomeSearchPending) selectHomeSearchResult(firstResult.video.id);
            }}
          >
            <Search className="home-top-search-icon" size={17} aria-hidden="true" />
            <input
              type="search"
              value={homeSearchQuery}
              onChange={(event) => onChangeHomeSearch(event.target.value)}
              onKeyDown={handleHomeSearchKeyDown}
              onCompositionStart={() => { isHomeSearchComposingRef.current = true; }}
              onCompositionEnd={() => { isHomeSearchComposingRef.current = false; }}
              placeholder="搜索片名、演员、标签或路径"
              aria-label="搜索影片"
              role="combobox"
              aria-autocomplete="list"
              aria-controls="home-search-results"
              aria-expanded={isHomeSearchFocused && hasHomeSearchQuery}
              aria-activedescendant={activeHomeSearchOptionId}
              aria-busy={isHomeSearchPending}
            />
            {hasHomeSearchQuery ? (
              <span className="home-top-search-actions">
                {isHomeSearchPending ? <LoaderCircle className="home-top-search-loading" size={15} aria-hidden="true" /> : <span role="status" aria-live="polite" aria-label={`${homeSearchResultCount} 个结果`}>{homeSearchResultCount}</span>}
                <button type="button" onClick={onClearHomeSearch} title="清空搜索" aria-label="清空搜索">
                  <X size={15} />
                </button>
              </span>
            ) : null}
            {isHomeSearchFocused && hasHomeSearchQuery ? (
              <div className="home-top-search-results" id="home-search-results" role="listbox" aria-label="影片搜索结果">
                {isHomeSearchPending ? (
                  <div className="home-top-search-status" role="status" aria-live="polite">正在搜索...</div>
                ) : homeSearchResults.length ? (
                  homeSearchResults.map((result, index) => (
                    <HomeSearchResultItem
                      key={result.video.id}
                      optionId={`${homeSearchOptionIdPrefix}-${index}`}
                      result={result}
                      isActive={index === activeHomeSearchIndex}
                      playlistThumbnailStore={playlistThumbnailStore}
                      onMouseEnter={() => setActiveHomeSearchIndex(index)}
                      onSelect={selectHomeSearchResult}
                      onThumbnailError={onThumbnailError}
                    />
                  ))
                ) : (
                  <div className="home-top-search-status" role="status" aria-live="polite">没有找到匹配影片</div>
                )}
              </div>
            ) : null}
          </form>
        ) : recommendationFeedTitle ? (
          <p className="current-video-title" title={recommendationFeedTitle}>{recommendationFeedTitle}</p>
        ) : summaryFallbackText ? (
          <p className="current-video-title">{summaryFallbackText}</p>
        ) : null}
      </div>
      {isPlayerTopRail && currentVideoId && versionItems.length ? (
        <PlayerVersionSwitcher currentVideoId={currentVideoId} items={versionItems} onManage={onManageVersions} onSelect={onSelectVersion} />
      ) : null}
      <div className="top-actions" aria-label="管理与外观工具">
        <div className="top-management-tools" aria-label="媒体库与任务">
          {mediaProcessingTask ? (
            <button className="secondary-button highlight-montage-top-status" type="button" onClick={onOpenMediaProcessingTask} title={mediaProcessingTask.status}>
              {mediaProcessingTask.kind === "lada" ? <Sparkles size={16} className="spin-icon" /> : mediaProcessingTask.kind === "highlight-analysis" ? <Brain size={16} className="spin-icon" /> : <Scissors size={16} className="spin-icon" />}
              <span>{Math.round(mediaProcessingTask.progress)}%</span><small>{mediaProcessingTask.videoName}</small>
            </button>
          ) : null}
          {!isPrivacyMode && isHomeViewVisible ? (
            <button className="primary-button top-add-library-button" type="button" onClick={onAddMediaLibrary} disabled={isScanning}>
              <FolderOpen size={18} />{isScanning ? "扫描中" : "新增媒体库"}
            </button>
          ) : null}
        </div>
        <div className="top-utility-tools" aria-label="外观工具">
          <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} title={themeToggleLabel} aria-label={themeToggleLabel}>
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </div>
    </header>
  );
});

function HomeSearchResultItem({
  optionId,
  result,
  isActive,
  playlistThumbnailStore,
  onSelect,
  onMouseEnter,
  onThumbnailError,
}: {
  optionId: string;
  result: HomeSearchResult;
  isActive: boolean;
  playlistThumbnailStore: PlaylistThumbnailStore;
  onSelect: (videoId: string) => void;
  onMouseEnter: () => void;
  onThumbnailError: (videoId: string) => void;
}) {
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

  return (
    <button
      className={`home-top-search-result${isActive ? " is-active" : ""}`}
      id={optionId}
      type="button"
      role="option"
      aria-selected={isActive}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={onMouseEnter}
      onClick={() => onSelect(video.id)}
    >
      <span className={`home-top-search-thumbnail ${thumbnailUrl ? "has-image" : ""}`} aria-hidden="true">
        {thumbnailUrl ? (
          <img src={thumbnailUrl} alt="" decoding="async" loading="lazy" draggable={false} onError={() => onThumbnailError(video.id)} />
        ) : (
          <Film size={22} />
        )}
      </span>
      <span className="home-top-search-result-body">
        <strong>{video.name}</strong>
        <small>{video.relativePath}</small>
        {result.searchMatch?.reasons.length ? <HomeSearchMatchReasons match={result.searchMatch} /> : null}
        <TagChips tags={result.tags} actorTags={result.actorTags} systemTags={result.systemTags} limit={4} compact />
        <RatingChip rating={result.rating} comment={result.comment} />
      </span>
    </button>
  );
}

function HomeSearchMatchReasons({ match }: { match: PlaylistSearchMatch }) {
  const visibleReasons = match.reasons.slice(0, 2);
  const hiddenCount = match.reasons.length - visibleReasons.length;
  const title = match.reasons.map((reason) => `${reason.label}：${reason.value}`).join("\n");

  return (
    <small className="home-top-search-reasons" title={title}>
      {visibleReasons.map((reason) => (
        <span key={`${reason.field}:${reason.value}`}><b>{reason.label}</b> · {reason.value}</span>
      ))}
      {hiddenCount ? <span>+{hiddenCount}</span> : null}
    </small>
  );
}
