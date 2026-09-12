import { Clapperboard, Compass, Copy, FolderOpen, Images, Info, ListTodo, Moon, Sun } from "lucide-react";
import { forwardRef, useEffect, useRef, useState } from "react";

import { BackgroundTasksCard, type BackgroundTasksCardProps } from "./BackgroundTasksCard";
import { PlayerVersionSwitcher, type PlayerVersionSwitcherItem } from "./PlayerVersionSwitcher";
import type { PlaylistThumbnailStore } from "./playlistThumbnailStore";
import { VideoSearchView } from "./VideoSearchView";
import type { VideoSearchResultViewModel, VideoSearchScope } from "./videoSearchModel";

type VideoMetadataRow = readonly [string, string];

type PlayerTopBarProps = {
  currentVideoId: string | null;
  /** 当前影片唯一一位演员的名字；没有演员或有多个演员时为空串（此时不提供复制入口）。 */
  currentVideoActorName: string;
  canShowExplore: boolean;
  videoSearchQuery: string;
  videoSearchPage: number;
  videoSearchPageCount: number;
  videoSearchPageSize: number;
  videoSearchResultCount: number;
  videoSearchResults: readonly VideoSearchResultViewModel[];
  videoSearchScope: VideoSearchScope;
  isExploreViewVisible: boolean;
  isVideoSearchPending: boolean;
  backgroundTasks: BackgroundTasksCardProps;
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
  onThumbnailError: (videoId: string) => void;
  onChangeVideoSearch: (query: string) => void;
  onClearVideoSearch: () => void;
  onOpenVideoSearchResult: (videoId: string) => void;
  onCopyCurrentVideoAvid: () => void;
  onCopyCurrentVideoActorName: () => void;
  onRequestVideoSearchPage: (page: number) => void;
  onShowExplore: () => void;
  onShowFeed: () => void;
  onShowIdle: () => void;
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
    currentVideoActorName,
    canShowExplore,
    videoSearchQuery,
    videoSearchPage,
    videoSearchPageCount,
    videoSearchPageSize,
    videoSearchResultCount,
    videoSearchResults,
    videoSearchScope,
    isExploreViewVisible,
    isVideoSearchPending,
    backgroundTasks,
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
    onThumbnailError,
    onChangeVideoSearch,
    onClearVideoSearch,
    onOpenVideoSearchResult,
    onCopyCurrentVideoAvid,
    onCopyCurrentVideoActorName,
    onRequestVideoSearchPage,
    onShowExplore,
    onShowFeed,
    onShowIdle,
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
  const [isTasksOpen, setIsTasksOpen] = useState(false);
  const tasksRef = useRef<HTMLDivElement>(null);
  const tasksButtonRef = useRef<HTMLButtonElement>(null);
  const taskCount = backgroundTasks.downloads.length
    + (backgroundTasks.task ? 1 : 0)
    + (backgroundTasks.mediaScan ? 1 : 0)
    + (backgroundTasks.duplicateDetection ? 1 : 0)
    + (backgroundTasks.recommendationAnalysis ? 1 : 0)
    + (backgroundTasks.castSession ? 1 : 0);
  const [isMetadataPinnedOpen, setIsMetadataPinnedOpen] = useState(false);
  const metadataCardRef = useRef<HTMLButtonElement>(null);
  const shouldShowMetadata = Boolean(currentVideoId) && !isPrivacyMode && !isNonPlayerViewVisible;
  const isPlayerTopRail = !isNonPlayerViewVisible;
  const themeToggleLabel = theme === "dark" ? "切换到白天模式" : "切换到黑夜模式";

  useEffect(() => {
    if (!isTasksOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!tasksRef.current?.contains(event.target as Node)) setIsTasksOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isTasksOpen]);

  useEffect(() => {
    if (!isMetadataPinnedOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (metadataCardRef.current?.contains(event.target as Node)) return;
      setIsMetadataPinnedOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isMetadataPinnedOpen]);

  return (
    <header className={`top-bar${isPlayerTopRail ? " player-top-rail" : ""}`} ref={ref}>
      <nav className="top-workspace-nav" aria-label="当前工作区">
        {!isPrivacyMode && isHomeViewVisible ? <button className="secondary-button top-home-button" type="button" onClick={onShowIdle}>挂机</button> : null}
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
            <button
              className="player-top-current-title"
              type="button"
              onClick={onCopyCurrentVideoAvid}
              title={`${summaryFallbackText}\n点击提取并复制番号`}
              aria-label="提取并复制当前影片番号"
            >
              {summaryFallbackText}
            </button>
            {currentVideoActorName ? (
              <button
                className="player-top-current-actor"
                type="button"
                onClick={onCopyCurrentVideoActorName}
                title={`演员：${currentVideoActorName}\n点击复制演员名`}
                aria-label={`复制演员名：${currentVideoActorName}`}
              >
                <span>{currentVideoActorName}</span>
                <Copy size={13} aria-hidden="true" />
              </button>
            ) : null}
          </>
        ) : isHomeViewVisible ? (
          <VideoSearchView
            currentVideoId={currentVideoId}
            isPending={isVideoSearchPending}
            isPopup
            isVisible
            page={videoSearchPage}
            pageCount={videoSearchPageCount}
            pageSize={videoSearchPageSize}
            query={videoSearchQuery}
            resultCount={videoSearchResultCount}
            results={videoSearchResults}
            scope={videoSearchScope}
            playlistThumbnailStore={playlistThumbnailStore}
            onChangeQuery={onChangeVideoSearch}
            onClear={onClearVideoSearch}
            onOpenResult={onOpenVideoSearchResult}
            onRequestPage={onRequestVideoSearchPage}
            onThumbnailError={onThumbnailError}
          />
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
          <div
            className="background-tasks-entry"
            ref={tasksRef}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setIsTasksOpen(true); }}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse" && !tasksRef.current?.contains(document.activeElement)) setIsTasksOpen(false);
            }}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsTasksOpen(false); }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              setIsTasksOpen(false);
              tasksButtonRef.current?.focus();
            }}
          >
            <button ref={tasksButtonRef} className="secondary-button highlight-montage-top-status" type="button" aria-expanded={isTasksOpen} aria-controls="background-tasks-panel" onClick={() => setIsTasksOpen((open) => !open)}>
              <ListTodo size={16} /><span>后台任务{taskCount ? `（${taskCount}）` : ""}</span>
            </button>
            <div id="background-tasks-panel" className="background-tasks-panel" hidden={!isTasksOpen}>
              <BackgroundTasksCard
                {...backgroundTasks}
                onOpenCast={() => { setIsTasksOpen(false); backgroundTasks.onOpenCast(); }}
                onOpenDuplicateDetection={() => { setIsTasksOpen(false); backgroundTasks.onOpenDuplicateDetection(); }}
                onOpenRecommendationAnalysis={() => { setIsTasksOpen(false); backgroundTasks.onOpenRecommendationAnalysis(); }}
                onOpenTask={() => { setIsTasksOpen(false); backgroundTasks.onOpenTask(); }}
                onDismissTask={() => { setIsTasksOpen(false); backgroundTasks.onDismissTask(); }}
              />
            </div>
          </div>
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
