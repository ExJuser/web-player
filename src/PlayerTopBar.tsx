import { ChartColumn, ChevronDown, Copy, FolderOpen, Home, Images, Info, LayoutGrid, Library, UserRound, Users } from "lucide-react";
import { forwardRef, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { createActorCopyEntryModel } from "./actorCopyCore.mjs";
import { shortenForNotice, type PlayerTitleCopyTargets } from "./playerTitleCopyCore.mjs";
import { BackgroundTasksEntry, ThemeToggleButton } from "./PlayerTopBarTools";
import type { BackgroundTasksCardProps } from "./BackgroundTasksCard";
import type { VideoSearchHistoryEntry } from "./videoSearchHistory";
import { VideoSearchView, type VideoSearchIntentView } from "./VideoSearchView";
import type { VideoSearchResultViewModel, VideoSearchScope } from "./videoSearchModel";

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
  /** 待处理的聚焦请求（0 表示没有）：命令面板 / AI 发起搜索后把焦点送回搜索框。 */
  focusToken: number;
  isPending: boolean;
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

/** 视图切换与预加载的 9 个回调：原先平铺在 props 里，调用点要铺 9 行。 */
export type PlayerTopBarNavigationProps = {
  onShowExploreOverview: () => void;
  onShowExploreActors: () => void;
  onShowHome: () => void;
  onShowLibrary: () => void;
  onShowPhotoAlbums: () => void;
  onPreloadActors?: () => void;
  onPreloadPhotoAlbums?: () => void;
};

/** 顶栏展示的信息：元数据行、无影片时的兜底标题、兼容性提示、片单标题。 */
export type PlayerTopBarInfoProps = {
  metadataRows: readonly VideoMetadataRow[];
  summaryFallbackText: string;
  playabilityMessage: string;
  /**
   * 顶栏标题的三段可选文本（完整标题 / 去番号标题 / 番号）。
   * 口径在 `src/playerTitleCopyCore.mjs`：标题右键菜单与命令面板读同一份，不各写一条去番号逻辑。
   */
  titleCopy: PlayerTitleCopyTargets;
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
  isExploreViewVisible: boolean;
  backgroundTasks: BackgroundTasksCardProps;
  isHomeViewVisible: boolean;
  isLibraryViewVisible: boolean;
  isNonPlayerViewVisible: boolean;
  isPrivacyMode: boolean;
  isScanning: boolean;
  /** 顶栏要显示的信息（元数据行 / 兜底标题 / 兼容提示 / 片单标题）打包。 */
  info: PlayerTopBarInfoProps;
  theme: "dark" | "light";
  videoCount: number;
  onAddMediaLibrary: () => void;
  onThumbnailError: (videoId: string) => void;
  onCopyCurrentVideoAvid: () => void;
  /** 标题右键菜单里的"复制完整标题 / 复制去番号标题"：写剪贴板与提示条都在 App。 */
  onCopyCurrentVideoTitle: (part: "full" | "withoutAvid") => void;
  /** 单演员时直接复制；多演员时保留给命令总线，顶栏入口改为打开演员表。 */
  onCopyCurrentVideoActorNames: () => void;
  /** 打开演员表弹窗（逐位复制 / 整份复制）；多演员顶栏入口与命令总线共用。 */
  onOpenCurrentVideoActorList: () => void;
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
    isExploreViewVisible,
    backgroundTasks,
    isHomeViewVisible,
    isLibraryViewVisible,
    isNonPlayerViewVisible,
    isPrivacyMode,
    isScanning,
    info,
    theme,
    videoCount,
    onAddMediaLibrary,
    onThumbnailError,
    onCopyCurrentVideoAvid,
    onCopyCurrentVideoTitle,
    onCopyCurrentVideoActorNames,
    onOpenCurrentVideoActorList,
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
  // 同上：导航相关的 9 个回调解构回原名，组件内部引用不动。
  const {
    onShowExploreOverview,
    onShowExploreActors,
    onShowHome,
    onShowLibrary,
    onShowPhotoAlbums,
    onPreloadActors,
    onPreloadPhotoAlbums,
  } = navigation;
  // 同上：顶栏信息的五项解构回原名。
  const { metadataRows, summaryFallbackText, playabilityMessage, titleCopy } = info;
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const modeMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [isMetadataPinnedOpen, setIsMetadataPinnedOpen] = useState(false);
  const metadataCardRef = useRef<HTMLButtonElement>(null);
  const shouldShowMetadata = Boolean(currentVideoId) && !isPrivacyMode && !isNonPlayerViewVisible;
  const isPlayerTopRail = !isNonPlayerViewVisible;
  // 多演员时顶栏只留"首位 + 剩余人数"：名单可能接近 100 位，不能让入口被撑开或把
  // 完整名单写进 tooltip；逐个复制与整份复制都交给演员表弹窗。
  const actorCopyEntry = useMemo(() => createActorCopyEntryModel(currentVideoActorNames), [currentVideoActorNames]);
  // 视图入口收成一个下拉：每个入口的显示条件、预加载与原来逐个按钮时完全一致，
  // 新增入口只加一条菜单项，左上角宽度不再随入口数量增长。
  const modeMenuItems: { id: string; label: string; icon: ReactNode; available: boolean; run: () => void; preload?: () => void }[] = [
    { id: "library", label: "片库", icon: <Library size={17} />, available: true, run: onShowLibrary },
    // 概览与演员是并列的两种整页视图，不再共享一个「探索」入口：
    // 各自直接进模式菜单，点开就是对应的页面，不需要先在页内再切一次。
    { id: "overview", label: "概览", icon: <ChartColumn size={17} />, available: canShowExplore, run: onShowExploreOverview },
    { id: "actors", label: "演员", icon: <Users size={17} />, available: canShowExplore, run: onShowExploreActors, preload: onPreloadActors },
    { id: "photos", label: "看图", icon: <Images size={17} />, available: true, run: onShowPhotoAlbums, preload: onPreloadPhotoAlbums },
  ];
  const availableModeItems = modeMenuItems.filter((item) => item.available);

  // 切走首页时收起模式菜单：菜单只会挂在首页顶栏上，返回时不应该还是展开状态。
  useEffect(() => {
    if (!isHomeViewVisible) setIsModeMenuOpen(false);
  }, [isHomeViewVisible]);

  useEffect(() => {
    if (!isModeMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!modeMenuRef.current?.contains(event.target as Node)) setIsModeMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isModeMenuOpen]);

  useEffect(() => {
    if (!isMetadataPinnedOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (metadataCardRef.current?.contains(event.target as Node)) return;
      setIsMetadataPinnedOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isMetadataPinnedOpen]);

  // ---- 顶栏标题：可拖选 + 右键复制菜单 ----
  // 标题整块原来只是"点一下复制番号"的按钮，用户想复制其中一段（比如番号后面的片名）时无从下手。
  // 现在：文字可拖选；普通单击仍复制番号，但"拖选收尾的那一下 click"不复制，
  // 免得刚选好的选区被番号覆盖进剪贴板；右键 / Shift+F10 / 菜单键给出三段复制入口。
  const titleButtonRef = useRef<HTMLButtonElement>(null);
  const titleMenuRef = useRef<HTMLDivElement>(null);
  const [titleMenuPosition, setTitleMenuPosition] = useState<{ left: number; top: number } | null>(null);

  const closeTitleCopyMenu = (restoreFocus = false) => {
    setTitleMenuPosition(null);
    if (restoreFocus) titleButtonRef.current?.focus();
  };

  const openTitleCopyMenu = () => {
    const rect = titleButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // 菜单是 fixed 定位：顶栏在页面顶部，正常向下展开就够；窗口很矮时翻到标题上方，
    // 左右都留 8px 边距，避免贴边被裁掉。高度按三项 + 内边距估算。
    const menuWidth = 236;
    const estimatedHeight = 168;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
    const belowTop = rect.bottom + 6;
    const top = belowTop + estimatedHeight > window.innerHeight - 8
      ? Math.max(8, rect.top - estimatedHeight - 6)
      : belowTop;
    setTitleMenuPosition({ left, top });
  };

  useEffect(() => {
    if (!titleMenuPosition) return;
    titleMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [titleMenuPosition]);

  useEffect(() => {
    if (!titleMenuPosition) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // 点标题本身交给 onClick / onContextMenu 处理，不然菜单刚开就被这里关掉。
      if (titleMenuRef.current?.contains(target) || titleButtonRef.current?.contains(target)) return;
      setTitleMenuPosition(null);
    };
    const handleClose = () => setTitleMenuPosition(null);
    document.addEventListener("pointerdown", handlePointerDown);
    // fixed 菜单的锚点会随窗口尺寸和滚动漂走：直接收起，比跟着重算省心。
    window.addEventListener("resize", handleClose);
    window.addEventListener("scroll", handleClose, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleClose);
      window.removeEventListener("scroll", handleClose, true);
    };
  }, [titleMenuPosition]);

  /** 拖选收尾那一下的 click 不复制番号：判据是"此刻选区非空且落在标题里"。 */
  const isTitleTextSelected = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return false;
    const button = titleButtonRef.current;
    if (!button) return false;
    const anchorNode = selection.anchorNode;
    const focusNode = selection.focusNode;
    return Boolean(
      (anchorNode && button.contains(anchorNode)) || (focusNode && button.contains(focusNode)),
    );
  };

  const handleTitleClick = () => {
    // 菜单开着时再点标题当作"收起"：不然点一下既复制番号又留着菜单，看不出点到了什么。
    if (titleMenuPosition) {
      closeTitleCopyMenu(true);
      return;
    }
    if (isTitleTextSelected()) return;
    onCopyCurrentVideoAvid();
  };

  const handleTitleContextMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openTitleCopyMenu();
  };

  const handleTitleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const opensMenu = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey) || (event.key === "ArrowDown" && event.altKey);
    if (!opensMenu) return;
    event.preventDefault();
    event.stopPropagation();
    openTitleCopyMenu();
  };

  const handleTitleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      closeTitleCopyMenu(true);
      return;
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    if (!items.length) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(activeIndex + 1) % items.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(activeIndex - 1 + items.length) % items.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1].focus();
    }
  };

  const runTitleCopyItem = (run: () => void) => {
    closeTitleCopyMenu(true);
    run();
  };

  // 菜单每项都带上"将要复制成什么"：三段文本口径不同，光看标签分不清去番号版长什么样。
  const titleCopyItems = [
    {
      id: "full",
      label: "复制完整标题",
      preview: shortenForNotice(titleCopy.full, 30) || "没有可复制的标题",
      hint: "复制顶栏显示的标题原文（含番号）",
      disabled: !titleCopy.canCopyFull,
      run: () => onCopyCurrentVideoTitle("full"),
    },
    {
      id: "withoutAvid",
      label: "复制标题（去番号）",
      preview: titleCopy.canCopyWithoutAvid
        ? shortenForNotice(titleCopy.withoutAvid, 30)
        : titleCopy.hasAvid
          ? "去掉番号后没有剩余文字"
          : "文件名里没有识别到番号",
      hint: titleCopy.canCopyWithoutAvid
        ? "复制去掉番号后的标题，适合粘到搜索框"
        : "当前标题没有可去掉的番号",
      disabled: !titleCopy.canCopyWithoutAvid,
      run: () => onCopyCurrentVideoTitle("withoutAvid"),
    },
    {
      id: "avid",
      label: "复制番号",
      preview: titleCopy.avid || "文件名里没有识别到番号",
      hint: "从文件名识别出的番号（与点击标题一致）",
      disabled: !titleCopy.avid,
      run: () => onCopyCurrentVideoAvid(),
    },
  ];

  return (
    <header className={`top-bar${isPlayerTopRail ? " player-top-rail" : ""}`} ref={ref}>
      <nav className="top-workspace-nav" aria-label="当前工作区">
        {!isPrivacyMode && isHomeViewVisible ? (
          <div
            className="mode-menu-entry"
            ref={modeMenuRef}
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsModeMenuOpen(false); }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              setIsModeMenuOpen(false);
              modeMenuButtonRef.current?.focus();
            }}
          >
            <button ref={modeMenuButtonRef} className="secondary-button top-home-button" type="button" aria-haspopup="menu" aria-expanded={isModeMenuOpen} aria-controls="top-mode-menu" onClick={() => setIsModeMenuOpen((isOpen) => !isOpen)}>
              <LayoutGrid size={17} />模式<ChevronDown size={14} aria-hidden="true" />
            </button>
            <div id="top-mode-menu" className="mode-menu-panel" role="menu" hidden={!isModeMenuOpen}>
              {availableModeItems.map((item) => (
                <button
                  key={item.id}
                  className="mode-menu-item"
                  type="button"
                  role="menuitem"
                  onFocus={item.preload}
                  onMouseEnter={item.preload}
                  onClick={() => { setIsModeMenuOpen(false); item.run(); }}
                >
                  {item.icon}<span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {!isPrivacyMode && (videoCount || isExploreViewVisible || isLibraryViewVisible) && !isHomeViewVisible ? (
          <>
            <button className="secondary-button top-home-button" type="button" onClick={onShowHome}><Home size={17} />首页</button>
            {!isLibraryViewVisible ? (
              <button className="secondary-button top-home-button top-library-button" type="button" onClick={onShowLibrary}><Library size={17} />片库</button>
            ) : null}
          </>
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
              ref={titleButtonRef}
              className={`player-top-current-title${titleMenuPosition ? " is-copy-menu-open" : ""}`}
              type="button"
              aria-haspopup="menu"
              aria-expanded={Boolean(titleMenuPosition)}
              onClick={handleTitleClick}
              onContextMenu={handleTitleContextMenu}
              onKeyDown={handleTitleKeyDown}
              title={`${summaryFallbackText}\n点击复制番号 · 右键复制标题 · 可拖选复制任意片段`}
              aria-label="当前影片标题：点击复制番号，右键或 Shift+F10 复制完整标题/去番号标题，拖选可复制任意片段"
            >
              {summaryFallbackText}
            </button>
            {titleMenuPosition ? (
              <div
                ref={titleMenuRef}
                className="player-title-copy-menu"
                role="menu"
                aria-label="复制标题"
                style={{ left: `${titleMenuPosition.left}px`, top: `${titleMenuPosition.top}px` }}
                onKeyDown={handleTitleMenuKeyDown}
              >
                <p className="player-title-copy-menu-note" role="presentation">拖选标题可复制任意片段</p>
                {titleCopyItems.map((item) => (
                  <button
                    key={item.id}
                    className="player-title-copy-menu-item"
                    type="button"
                    role="menuitem"
                    title={item.hint}
                    disabled={item.disabled}
                    onClick={() => runTitleCopyItem(item.run)}
                  >
                    <span className="player-title-copy-menu-label">{item.label}</span>
                    <small className="player-title-copy-menu-preview">{item.preview}</small>
                  </button>
                ))}
              </div>
            ) : null}
            {actorCopyEntry.count ? (
              currentVideoSingleActorId ? (
                // 单演员：姓名本身是档案入口，旁边的小图标保留原来的复制动作。
                // 之前点一下直接复制，用户看完片想"再找 TA 的片"却无处可点。
                <span className="player-top-current-actor">
                  <button
                    className="player-top-current-actor-name-button"
                    type="button"
                    title={`打开 ${actorCopyEntry.primaryName} 的演员档案`}
                    aria-label={`打开 ${actorCopyEntry.primaryName} 的演员档案`}
                    onClick={() => onOpenActorArchive(currentVideoSingleActorId)}
                  >
                    <span className="player-top-current-actor-name">{actorCopyEntry.primaryName}</span>
                    <UserRound size={13} aria-hidden="true" />
                  </button>
                  <button
                    className="player-top-current-actor-copy"
                    type="button"
                    title="复制演员名"
                    aria-label="复制演员名"
                    onClick={onCopyCurrentVideoActorNames}
                  >
                    <Copy size={12} aria-hidden="true" />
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
                  {actorCopyEntry.isMulti ? <Users size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                </button>
              )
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
            actorMatch={videoSearchActorMatch}
            onOpenActor={onOpenVideoSearchActor}
            searchHistory={videoSearchHistory}
            focusRequestToken={videoSearchFocusToken}
            intent={videoSearchIntent}
            clipboardHint={videoSearchClipboardHint}
            isClipboardReading={isVideoSearchClipboardReading}
            onChangeQuery={onChangeVideoSearch}
            onClear={onClearVideoSearch}
            onClearClipboardHint={onClearVideoSearchClipboardHint}
            onClearSearchHistory={onClearVideoSearchHistory}
            onFocusRequestHandled={onHandleVideoSearchFocusRequest}
            onOpenResult={onOpenVideoSearchResult}
            onPasteImage={onPasteVideoSearchImage}
            onPasteText={onPasteVideoSearchText}
            onReadClipboard={onReadVideoSearchClipboard}
            onRequestPage={onRequestVideoSearchPage}
            onSelectSearchHistory={onSelectVideoSearchHistory}
            onThumbnailError={onThumbnailError}
          />
        ) : summaryFallbackText ? (
          <p className="current-video-title">{summaryFallbackText}</p>
        ) : null}
      </div>
      <div className="top-actions" aria-label="管理与外观工具">
        <div className="top-management-tools" aria-label="媒体库与任务">
          <BackgroundTasksEntry backgroundTasks={backgroundTasks} />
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