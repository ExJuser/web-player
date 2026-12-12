import { ChartColumn, Check, ChevronDown, Copy, FolderOpen, Home, Images, Info, LayoutGrid, Library, MessageSquareText, PlayCircle, Search, UserRound, Users } from "lucide-react";
import { forwardRef, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { createActorCopyEntryModel } from "./actorCopyCore.mjs";
import { ThemeToggleButton } from "./PlayerTopBarTools";
import type { VideoSearchHistoryEntry } from "./videoSearchHistory";
import { VideoSearchView, type VideoSearchIntentView } from "./VideoSearchView";
import type { VideoSearchResultViewModel, VideoSearchScope } from "./videoSearchModel";
import { buildWorkspaceNavItems, getWorkspaceLabel, type AppWorkspaceId } from "./workspaceNavigation";

type VideoMetadataRow = readonly [string, string];

/** 搜索相关的十六项：数据 + 回调一起打包，避免调用点铺四十多行。 */
export type PlayerTopBarSearchProps = {
  query: string;
  page: number;
  pageCount: number;
  pageSize: number;
  resultCount: number;
  results: readonly VideoSearchResultViewModel[];
  scope: VideoSearchScope;
  /** 最近搜索过的关键词（最新在前）：首页浮层在没有关键词时展示它。 */
  history: readonly VideoSearchHistoryEntry[];
  /** 待处理的聚焦请求（0 表示没有）：外部发起搜索后把焦点送回搜索框。 */
  focusToken: number;
  isPending: boolean;
  /**
   * 播放器视图顶栏搜索浮层是否展开：播放器里的主要找片入口，
   * 有了它就不必先回首页再搜（回首页会离开正在播放的画面）。
   */
  isPlayerSearchOpen: boolean;
  onOpenPlayerSearch: () => void;
  /**
   * 收起顶栏浮层。默认按"临时面板关闭"处理；选中结果时传 keepQuery，
   * 保留这次搜索会话，侧栏顺势切成搜索结果队列。
   */
  onClosePlayerSearch: (options?: { keepQuery?: boolean }) => void;
  /** 首页统一剪贴板入口；播放器侧栏不传。 */
  intent?: VideoSearchIntentView;
  clipboardHint?: string;
  isClipboardReading?: boolean;
  onChange: (query: string) => void;
  onClear: () => void;
  onClearClipboardHint?: () => void;
  onClearHistory: () => void;
  onPasteImage?: () => void;
  onPasteText?: (text: string) => "handled" | void;
  onReadClipboard?: () => void;
  onSelectHistory: (query: string) => void;
  /** 聚焦请求已处理：父级据此把 token 归零。 */
  onHandleFocusRequest: () => void;
  onOpenResult: (videoId: string) => void;
  onRequestPage: (page: number) => void;
  /** 搜索词命中的演员：结果列表上方的直达档案入口。 */
  actorMatch?: { actorId: string; name: string; videoCount: number } | null;
  onOpenActor?: (actorId: string) => void;
};

/** 视图切换与预加载的回调：从任意工作区都能直接跳转到其他工作区。 */
export type PlayerTopBarNavigationProps = {
  onShowExploreOverview: () => void;
  onShowExploreActors: () => void;
  onShowHome: () => void;
  onShowLibrary: () => void;
  onShowPhotoAlbums: () => void;
  onShowPlayer: () => void;
  onPreloadActors?: () => void;
  onPreloadPhotoAlbums?: () => void;
};

/** 顶栏展示的信息：元数据行、无影片时的兜底标题、兼容性提示、片单标题。 */
export type PlayerTopBarInfoProps = {
  metadataRows: readonly VideoMetadataRow[];
  summaryFallbackText: string;
  playabilityMessage: string;
};

type PlayerTopBarProps = {
  currentVideoId: string | null;
  /**
   * 当前影片解析出的演员名（NFO 与用户手动归属同一份口径）。
   * 可能接近解析上限 100 位，顶栏只展示"首位 + 剩余人数"，完整名单在弹窗里。
   */
  currentVideoActorNames: readonly string[];
  /**
   * 当前影片只归到一位演员时，这里给出该演员 id：顶栏姓名直接变成档案入口。
   * 多演员或解析不到唯一 actorId 时为 null，姓名入口保持原来的复制/演员表语义。
   */
  currentVideoSingleActorId: string | null;
  /** 打开某位演员的档案（带来源影片，档案页可以「返回播放」）。 */
  onOpenActorArchive: (actorId: string) => void;
  canShowExplore: boolean;
  /** 搜索相关的十六项（数据 + 回调）打包：原先平铺在这里，调用点要铺四十多行。 */
  search: PlayerTopBarSearchProps;
  activeWorkspace: AppWorkspaceId;
  isHomeViewVisible: boolean;
  isNonPlayerViewVisible: boolean;
  isPrivacyMode: boolean;
  isScanning: boolean;
  /** 顶栏要显示的信息（元数据行 / 兜底标题 / 兼容提示 / 片单标题）打包。 */
  info: PlayerTopBarInfoProps;
  theme: "dark" | "light";
  onAddMediaLibrary: () => void;
  onThumbnailError: (videoId: string) => void;
  onCopyCurrentVideoAvid: () => void;
  /** 单演员时直接复制；多演员时保留给命令总线，顶栏入口改为打开演员表。 */
  onCopyCurrentVideoActorNames: () => void;
  /** 打开演员表弹窗（逐位复制 / 整份复制）；多演员顶栏入口与命令总线共用。 */
  onOpenCurrentVideoActorList: () => void;
  /** 打开当前影片的详情抽屉（含简介、剧照定位与 JavDB 社区短评）。 */
  onOpenCurrentVideoDetail?: () => void;
  /** 视图切换与预加载（7 个回调打包，原先平铺在 props 里）。 */
  navigation: PlayerTopBarNavigationProps;
  onToggleTheme: () => void;
};

export const PlayerTopBar = forwardRef<HTMLElement, PlayerTopBarProps>(function PlayerTopBar(
  {
    currentVideoId,
    currentVideoActorNames,
    currentVideoSingleActorId,
    onOpenActorArchive,
    canShowExplore,
    search,
    activeWorkspace,
    isHomeViewVisible,
    isNonPlayerViewVisible,
    isPrivacyMode,
    isScanning,
    info,
    theme,
    onAddMediaLibrary,
    onThumbnailError,
    onCopyCurrentVideoAvid,
    onCopyCurrentVideoActorNames,
    onOpenCurrentVideoActorList,
    onOpenCurrentVideoDetail,
    navigation,
    onToggleTheme,
  },
  ref
) {
  // 搜索相关的十六项从 search 里解构回原名：组件内部两百多行引用一个字都不用改，
  // 收敛的收益落在调用点（App 那边四十多行 props 变成一段 search={{...}}）。
  const {
    query: videoSearchQuery,
    page: videoSearchPage,
    pageCount: videoSearchPageCount,
    pageSize: videoSearchPageSize,
    resultCount: videoSearchResultCount,
    results: videoSearchResults,
    scope: videoSearchScope,
    history: videoSearchHistory,
    focusToken: videoSearchFocusToken,
    isPending: isVideoSearchPending,
    isPlayerSearchOpen,
    onOpenPlayerSearch,
    onClosePlayerSearch,
    intent: videoSearchIntent,
    clipboardHint: videoSearchClipboardHint,
    isClipboardReading: isVideoSearchClipboardReading,
    onChange: onChangeVideoSearch,
    onClear: onClearVideoSearch,
    onClearClipboardHint: onClearVideoSearchClipboardHint,
    onClearHistory: onClearVideoSearchHistory,
    onPasteImage: onPasteVideoSearchImage,
    onPasteText: onPasteVideoSearchText,
    onReadClipboard: onReadVideoSearchClipboard,
    onSelectHistory: onSelectVideoSearchHistory,
    onHandleFocusRequest: onHandleVideoSearchFocusRequest,
    onOpenResult: onOpenVideoSearchResult,
    onRequestPage: onRequestVideoSearchPage,
    actorMatch: videoSearchActorMatch,
    onOpenActor: onOpenVideoSearchActor,
  } = search;
  // 同上：导航相关的回调解构回原名。
  const {
    onShowExploreOverview,
    onShowExploreActors,
    onShowHome,
    onShowLibrary,
    onShowPhotoAlbums,
    onShowPlayer,
    onPreloadActors,
    onPreloadPhotoAlbums,
  } = navigation;
  // 同上：顶栏信息的五项解构回原名。
  const { metadataRows, summaryFallbackText, playabilityMessage } = info;
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const modeMenuButtonRef = useRef<HTMLButtonElement>(null);
  const modeMenuPanelRef = useRef<HTMLDivElement>(null);
  const [isMetadataPinnedOpen, setIsMetadataPinnedOpen] = useState(false);
  const metadataCardRef = useRef<HTMLButtonElement>(null);
  const shouldShowMetadata = Boolean(currentVideoId) && !isPrivacyMode && !isNonPlayerViewVisible;
  const isPlayerTopRail = !isNonPlayerViewVisible;
  const isFullPageWorkspace = activeWorkspace !== "home" && activeWorkspace !== "player";

  /**
   * 播放器顶栏搜索浮层：点触发按钮打开，Escape、点浮层外、选中结果后收起。
   * 它是用户主动展开的临时面板（不是常驻控件），所以允许压在画面上。
   */
  const playerSearchRef = useRef<HTMLDivElement>(null);
  const isPlayerSearchVisible = isPlayerSearchOpen && isPlayerTopRail && !isPrivacyMode;

  useEffect(() => {
    if (!isPlayerSearchVisible) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (playerSearchRef.current?.contains(event.target as Node)) return;
      onClosePlayerSearch();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isPlayerSearchVisible, onClosePlayerSearch]);

  /**
   * 首页浮层与播放器顶栏浮层共用同一个搜索视图：数据、分页、结果回调只有一份。
   * 意图面板与剪贴板粘贴是首页专属能力（播放时不该接管粘贴），由 withHomeIntent 决定传不传。
   */
  const renderVideoSearchView = (options: {
    withHomeIntent: boolean;
    onDismiss?: () => void;
    onSelectResult?: (videoId: string) => void;
  }) => (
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
      actorMatch={videoSearchActorMatch}
      onOpenActor={onOpenVideoSearchActor}
      searchHistory={videoSearchHistory}
      focusRequestToken={videoSearchFocusToken}
      intent={options.withHomeIntent ? videoSearchIntent : undefined}
      clipboardHint={options.withHomeIntent ? videoSearchClipboardHint : undefined}
      isClipboardReading={options.withHomeIntent ? isVideoSearchClipboardReading : undefined}
      onChangeQuery={onChangeVideoSearch}
      onClear={onClearVideoSearch}
      onClearClipboardHint={options.withHomeIntent ? onClearVideoSearchClipboardHint : undefined}
      onClearSearchHistory={onClearVideoSearchHistory}
      onDismiss={options.onDismiss}
      onFocusRequestHandled={onHandleVideoSearchFocusRequest}
      onOpenResult={options.onSelectResult ?? onOpenVideoSearchResult}
      onPasteImage={options.withHomeIntent ? onPasteVideoSearchImage : undefined}
      onPasteText={options.withHomeIntent ? onPasteVideoSearchText : undefined}
      onReadClipboard={options.withHomeIntent ? onReadVideoSearchClipboard : undefined}
      onRequestPage={onRequestVideoSearchPage}
      onSelectSearchHistory={onSelectVideoSearchHistory}
      onThumbnailError={onThumbnailError}
    />
  );

  // 播放器里的"找别的片"入口：图标 + 文字，不用记快捷键也知道可以点。
  const playerTopSearchTrigger = isPlayerTopRail && !isPrivacyMode ? (
    <button
      className="player-top-search-trigger"
      type="button"
      onClick={onOpenPlayerSearch}
      aria-label="搜索影片"
      title="搜索影片：在浮层里找片，不打断当前播放"
    >
      <Search size={15} aria-hidden="true" />
    </button>
  ) : null;
  // 多演员时顶栏只留"首位 + 剩余人数"：名单可能接近 100 位，不能让入口被撑开或把
  // 完整名单写进 tooltip；逐个复制与整份复制都交给演员表弹窗。
  const actorCopyEntry = useMemo(() => createActorCopyEntryModel(currentVideoActorNames), [currentVideoActorNames]);

  const workspaceItems = useMemo(() => {
    const iconByWorkspace: Record<AppWorkspaceId, ReactNode> = {
      home: <Home size={16} aria-hidden="true" />,
      library: <Library size={16} aria-hidden="true" />,
      photos: <Images size={16} aria-hidden="true" />,
      actors: <Users size={16} aria-hidden="true" />,
      overview: <ChartColumn size={16} aria-hidden="true" />,
      player: <PlayCircle size={16} aria-hidden="true" />,
    };
    const actionByWorkspace: Record<AppWorkspaceId, () => void> = {
      home: onShowHome,
      library: onShowLibrary,
      photos: onShowPhotoAlbums,
      actors: onShowExploreActors,
      overview: onShowExploreOverview,
      player: onShowPlayer,
    };
    const preloadByWorkspace: Partial<Record<AppWorkspaceId, () => void>> = {
      photos: onPreloadPhotoAlbums,
      actors: onPreloadActors,
    };
    return buildWorkspaceNavItems({
      activeWorkspace,
      canShowExplore,
      hasCurrentVideo: Boolean(currentVideoId),
    }).map((item) => ({
      ...item,
      icon: iconByWorkspace[item.id],
      run: actionByWorkspace[item.id],
      preload: preloadByWorkspace[item.id],
    }));
  }, [
    activeWorkspace,
    canShowExplore,
    currentVideoId,
    onPreloadActors,
    onPreloadPhotoAlbums,
    onShowExploreActors,
    onShowExploreOverview,
    onShowHome,
    onShowLibrary,
    onShowPhotoAlbums,
    onShowPlayer,
  ]);

  // 切换工作区后自动收起模式菜单，避免返回该视图时菜单仍停留在展开态。
  useEffect(() => {
    setIsModeMenuOpen(false);
  }, [activeWorkspace]);

  useEffect(() => {
    if (!isModeMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!modeMenuRef.current?.contains(event.target as Node)) setIsModeMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isModeMenuOpen]);

  const focusMenuItemAt = (index: number) => {
    const items = Array.from(modeMenuPanelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const targetIndex = ((index % items.length) + items.length) % items.length;
    items[targetIndex]?.focus();
  };

  const handleModeMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      setIsModeMenuOpen(false);
      modeMenuButtonRef.current?.focus();
      return;
    }

    if (!isModeMenuOpen) {
      if (event.key === "ArrowDown" && event.target === modeMenuButtonRef.current) {
        event.preventDefault();
        setIsModeMenuOpen(true);
        window.requestAnimationFrame(() => focusMenuItemAt(0));
      }
      return;
    }

    const items = Array.from(modeMenuPanelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusMenuItemAt(currentIndex >= 0 ? currentIndex + 1 : 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusMenuItemAt(currentIndex >= 0 ? currentIndex - 1 : items.length - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusMenuItemAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusMenuItemAt(items.length - 1);
    }
  };

  // 非首页视图（播放器与紧凑工作区导航）已在左侧提供独立的「首页」直达按钮，
  // 模式下拉菜单不再重复列出「首页」。
  const modeMenuItems = useMemo(
    () => (isHomeViewVisible ? workspaceItems : workspaceItems.filter((item) => item.id !== "home")),
    [isHomeViewVisible, workspaceItems]
  );

  const currentWorkspaceItem = workspaceItems.find((item) => item.id === activeWorkspace);
  const modeMenuTriggerIcon = isFullPageWorkspace
    ? (currentWorkspaceItem?.icon ?? <LayoutGrid size={17} aria-hidden="true" />)
    : <LayoutGrid size={17} aria-hidden="true" />;
  const modeMenuTriggerLabel = isFullPageWorkspace ? getWorkspaceLabel(activeWorkspace) : "模式";

  const renderModeMenu = (extraClassName?: string) => (
    <div
      className={extraClassName ? `mode-menu-entry ${extraClassName}` : "mode-menu-entry"}
      ref={modeMenuRef}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsModeMenuOpen(false); }}
      onKeyDown={handleModeMenuKeyDown}
    >
      <button
        ref={modeMenuButtonRef}
        className="secondary-button top-home-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={isModeMenuOpen}
        aria-controls="top-mode-menu"
        aria-label={isFullPageWorkspace ? `切换工作区（当前：${modeMenuTriggerLabel}）` : "切换工作区"}
        onClick={() => setIsModeMenuOpen((isOpen) => !isOpen)}
      >
        {modeMenuTriggerIcon}
        <span>{modeMenuTriggerLabel}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id="top-mode-menu" ref={modeMenuPanelRef} className="mode-menu-panel" role="menu" hidden={!isModeMenuOpen}>
        {modeMenuItems.map((item) => (
          <button
            key={item.id}
            className={`mode-menu-item${item.isCurrent ? " is-active" : ""}`}
            type="button"
            role="menuitem"
            aria-current={item.isCurrent ? "page" : undefined}
            onFocus={item.preload}
            onMouseEnter={item.preload}
            onClick={() => { setIsModeMenuOpen(false); item.run(); }}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.isCurrent ? <Check size={14} className="mode-menu-item-check" aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </div>
  );

  useEffect(() => {
    if (!isMetadataPinnedOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (metadataCardRef.current?.contains(event.target as Node)) return;
      setIsMetadataPinnedOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isMetadataPinnedOpen]);

  // ---- 顶栏标题：可拖选，单击复制番号 ----
  // 标题是按钮，但文字必须能拖选——想复制番号后面那段片名时，"点一下复制番号"不够用。
  // 坑在"拖选收尾的那一下 click"：不识别的话，松手瞬间就把刚选的文字换成番号写进剪贴板。
  // 判据是"此刻选区非空且落在标题里"，不看 pointerdown 位置：拖到按钮外再松手同样算拖选。
  const handleTitleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      const { anchorNode, focusNode } = selection;
      const isInsideTitle = (node: Node | null) => Boolean(node && event.currentTarget.contains(node));
      if (isInsideTitle(anchorNode) || isInsideTitle(focusNode)) return;
    }
    onCopyCurrentVideoAvid();
  };

  return (
    <header className={`top-bar${isPlayerTopRail ? " player-top-rail" : ""}`} ref={ref}>
      <nav className="top-workspace-nav" aria-label="当前工作区">
        {!isPrivacyMode ? (
          isHomeViewVisible ? (
            renderModeMenu()
          ) : isFullPageWorkspace ? (
            <>
              <div className="workspace-switcher" role="group" aria-label="工作区直达切换">
                {workspaceItems.map((item) => (
                  <button
                    key={item.id}
                    className={`workspace-switcher-item${item.isCurrent ? " is-active" : ""}`}
                    data-workspace={item.id}
                    type="button"
                    aria-current={item.isCurrent ? "page" : undefined}
                    onFocus={item.preload}
                    onMouseEnter={item.preload}
                    onClick={item.run}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              <div className="workspace-compact-nav">
                <button className="secondary-button top-home-button" type="button" onClick={onShowHome}><Home size={17} />首页</button>
                {renderModeMenu()}
              </div>
            </>
          ) : (
            <>
              <button className="secondary-button top-home-button" type="button" onClick={onShowHome}><Home size={17} />首页</button>
              {renderModeMenu()}
            </>
          )
        ) : null}
      </nav>
      <div className={`video-summary${shouldShowMetadata ? " has-metadata" : ""}${isPlayerSearchVisible ? " has-player-search" : ""}`}>
        {isPlayerSearchVisible ? (
          <div className="player-top-search" ref={playerSearchRef}>
            {renderVideoSearchView({
              withHomeIntent: false,
              onDismiss: () => onClosePlayerSearch(),
              // 选中结果：先收起浮层（保留搜索会话），再打开影片。
              onSelectResult: (videoId) => {
                onClosePlayerSearch({ keepQuery: true });
                onOpenVideoSearchResult(videoId);
              },
            })}
          </div>
        ) : shouldShowMetadata ? (
          <>
            <button
              className="player-top-current-title"
              type="button"
              onClick={handleTitleClick}
              title={`${summaryFallbackText}\n点击复制番号 · 可拖选复制任意片段`}
              aria-label="当前影片标题：点击复制番号，拖选可复制任意片段"
            >
              {summaryFallbackText}
            </button>
            <div className="player-top-tools">
              {actorCopyEntry.count ? (
                currentVideoSingleActorId ? (
                  <span className="player-top-current-actor">
                    <button
                      className="player-top-current-actor-name-button"
                      type="button"
                      title={`打开 ${actorCopyEntry.primaryName} 的演员档案`}
                      aria-label={`打开 ${actorCopyEntry.primaryName} 的演员档案`}
                      onClick={() => onOpenActorArchive(currentVideoSingleActorId)}
                    >
                      <span className="player-top-current-actor-name">{actorCopyEntry.primaryName}</span>
                      <UserRound size={12} aria-hidden="true" />
                    </button>
                    <button
                      className="player-top-current-actor-copy"
                      type="button"
                      title="复制演员名"
                      aria-label="复制演员名"
                      onClick={onCopyCurrentVideoActorNames}
                    >
                      <Copy size={11} aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <button
                    className={`player-top-current-actor${actorCopyEntry.isMulti ? " is-multi" : ""}`}
                    type="button"
                    aria-haspopup={actorCopyEntry.isMulti ? "dialog" : undefined}
                    onClick={actorCopyEntry.isMulti ? onOpenCurrentVideoActorList : onCopyCurrentVideoActorNames}
                    title={actorCopyEntry.title}
                    aria-label={actorCopyEntry.ariaLabel}
                  >
                    <span className="player-top-current-actor-name">{actorCopyEntry.primaryName}</span>
                    {actorCopyEntry.extraCount ? (
                      <span className="player-top-current-actor-more">+{actorCopyEntry.extraCount}</span>
                    ) : null}
                    {actorCopyEntry.isMulti ? <Users size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                  </button>
                )
              ) : null}
              {onOpenCurrentVideoDetail ? (
                <button
                  className="player-top-detail-trigger"
                  type="button"
                  onClick={onOpenCurrentVideoDetail}
                  title="打开影片详情与社区短评"
                  aria-label="打开影片详情与社区短评"
                >
                  <MessageSquareText size={14} aria-hidden="true" />
                  <span>详情 · 短评</span>
                </button>
              ) : null}
              <button
                ref={metadataCardRef}
                className={`video-metadata-card${isMetadataPinnedOpen ? " is-expanded" : ""}`}
                type="button"
                aria-expanded={isMetadataPinnedOpen}
                aria-label={isMetadataPinnedOpen ? "收起影片信息详情" : "展开影片信息详情"}
                title="文件信息与兼容性"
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
                  <Info size={15} aria-hidden="true" />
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
              {playerTopSearchTrigger}
            </div>
          </>
        ) : isHomeViewVisible ? (
          renderVideoSearchView({ withHomeIntent: true })
        ) : summaryFallbackText ? (
          <>
            <p className="current-video-title">{summaryFallbackText}</p>
            {playerTopSearchTrigger}
          </>
        ) : null}
      </div>
      <div className="top-actions" aria-label="管理与外观工具">
        <div className="top-management-tools" aria-label="媒体库管理">
          {!isPrivacyMode && isHomeViewVisible ? (
            <button className="primary-button top-add-library-button" type="button" onClick={onAddMediaLibrary} disabled={isScanning}>
              <FolderOpen size={18} />{isScanning ? "扫描中" : "新增媒体库"}
            </button>
          ) : null}
        </div>
        <div className="top-utility-tools" aria-label="外观工具">
          <ThemeToggleButton theme={theme} onToggleTheme={onToggleTheme} />
        </div>
      </div>
    </header>
  );
});
