import type { ExploreSection } from "./appRoute";
import type { AppTheme } from "./appBrowserUtils";
import type { AppCommand } from "./commandTypes";
import type { IdleChannelController } from "./useIdleChannelController";
import type { CastEnhancementMode } from "./casting/castTypes";
import { cleanupSelectPageDisabledReason } from "./libraryCleanup";
import {
  holdRates,
  playbackModeOptions,
  playlistPageSizeOptions,
  playlistSortOptions,
  rates,
  seekSteps,
  volumeStep,
} from "./playerConstants";
import type {
  ActiveView,
  PlaybackMode,
  PlaylistSortMode,
} from "./playerTypes";

/**
 * 动作总线：把分散在 App.tsx 与各 controller 里的入口收敛成一份可检索的命令清单。
 *
 * 这里是纯函数（不依赖 React），因此可以用假的 context 单测；App 只负责把
 * 真实回调与状态塞进 CommandRegistryContext。
 */
export type CommandRegistryContext = {
  activeView: ActiveView;

  // —— 状态快照（用于守卫与 hint）——
  hasCurrentVideo: boolean;
  currentVideoLabel: string;
  /** 当前影片解析出的演员名；可能接近解析上限 100 位，展示时由调用方收窄。 */
  currentVideoActorNames: readonly string[];
  isCurrentVideoFavorite: boolean;
  isAiConfigured: boolean;
  /**
   * AI 正在生成（总结/问答/回顾）。
   * 生成中同一端点不能再入一次（两轮流会往同一个 state 拼答案），但"取消生成"必须可用。
   */
  isAiLoading: boolean;
  /** 取消当前 AI 生成；返回是否真的取消掉了。 */
  cancelAiGeneration: () => boolean;
  isPrivacyMode: boolean;
  /** 画面是否正在画中画小窗里（定制小窗与浏览器原生小窗都算），用于把"画中画"命令改写成"退出画中画"。 */
  isPictureInPicture: boolean;
  /**
   * 画中画是不是"定制小窗"。
   * 只影响提示文案：定制小窗里能拖进度、切上/下一集，说成原生小窗会让人找不到那些控件。
   */
  isDocumentPictureInPicture?: boolean;
  /** 定制小窗当前是否已收成置顶细条（画面隐藏、音频继续）。 */
  isDocumentPictureInPictureMinimized?: boolean;
  /** 最小化 / 还原定制画中画小窗；只有定制小窗开着时有意义。 */
  togglePictureInPictureMinimize?: () => void;
  /** 本机浏览器是否支持画中画；不支持时命令保留但给出明确原因。 */
  isPictureInPictureSupported?: boolean;
  isCinemaMode: boolean;
  theme: AppTheme;
  playbackMode: PlaybackMode;
  playbackRate: number;
  seekStep: number;
  holdPlaybackRate: number;
  playlistSortMode: PlaylistSortMode;
  isPlaylistSortReversed: boolean;
  playlistPageSize: number;
  isStartFromHighEnergy: boolean;
  hasSelectedSubtitle: boolean;
  canGenerateHighlightMontage: boolean;
  canRestoreWithLada: boolean;
  canDeleteCompatibleMedia: boolean;
  /** 当前影片能否生成兼容 MP4（无损转封装，或将不兼容编码按需转成 H.264/AAC）。 */
  canCreateCompatibleMedia: boolean;
  compatibleMediaDisabledReason?: string;
  hasActiveCompatibleMediaTask: boolean;
  hasPausedCompatibleMediaTask: boolean;
  hasMediaProcessingTask: boolean;
  /** 有影片处理任务真的在跑（失败/中断的留痕行不算）：只有它才占住"再发起一次"的入口。 */
  hasActiveMediaProcessingTask: boolean;
  /** 队列里还有等待中的任务：取消/置顶这两条命令要对它们说得清。 */
  hasQueuedMediaProcessingTask: boolean;
  /** 本次会话发起过的任务已经失败/取消/中断，且参数还留着：可以按原参数重试。 */
  canRetryMediaProcessingTask: boolean;
  /**
   * 缩略图生成队列里失败了几张（0 = 没有）。
   * 失败项以前只表现为一张空占位，既不知道为什么也没法重来，所以它必须有命令入口。
   */
  thumbnailQueueFailedCount: number;
  /** 重试失败的缩略图：未就绪的项本来就等于上次没成功的项。 */
  retryFailedThumbnails: () => void;
  /** 媒体库扫描是否在进行中：只有它能取消。 */
  isMediaScanRunning: boolean;
  /** 取消正在进行的媒体库扫描（大库一轮几十分钟，必须有出口）。 */
  cancelMediaScan: () => void;
  /**
   * 界面已不掌控、但服务端仍在进行的投屏会话（挂机投屏最常见：网页异常中断后电视还在播）。
   * 后台任务卡片给出断开按钮，命令面板走同一份清单，避免只做一个入口。
   */
  detachedCastSessions: Array<{ id: string; label: string }>;
  stopDetachedCast: (sessionId: string) => void;
  castEnhancementMode: CastEnhancementMode;
  castEnhancementDisabledReason?: string;
  castEnhancementProfiles: { anime: boolean; general: boolean };
  setCastEnhancementMode: (mode: CastEnhancementMode) => void;
  hasRatingEntry: boolean;
  hasSelectedPhotoAlbum: boolean;
  hasAvailablePhotoAlbums: boolean;
  /** 全库影片标签数（含已软删除的标签）：标签管理命令据此决定是否可用并给出数量提示。 */
  managedVideoTagCount: number;
  /** 打开标签管理弹窗：重命名标签、软删除（隐藏）标签。 */
  openTagManager: () => void;
  /** 打开标签搜索：自由组合包含与排除条件。 */
  openTagSearch: () => void;
  /** 已保存的搜索历史条数：为 0 时"清空搜索历史"保留条目并给出禁用原因。 */
  videoSearchHistoryCount: number;
  /** 清空搜索历史（localStorage 里的纯 UI 便利数据，不动 sqlite 偏好）。 */
  clearVideoSearchHistory: () => void;
  /**
   * 按关键词发起一次影片搜索：回填搜索框、记入历史并聚焦。
   * 搜索历史里的标签与 AI 意图（"搜索某某"）共用这一条；
   * 历史条目本身不逐条注册命令——服务端候选上限是 80 条，
   * 逐条注册会把真正常用的命令挤出模型视野。
   */
  startVideoSearch: (query: string) => void;
  duplicateVideoCandidateCount: number;
  isDuplicateVideoDetectionRunning: boolean;
  isPhotoImmersive: boolean;
  canDeleteCurrentPhoto: boolean;

  // —— 导航 ——
  goHome: () => void;
  /** 打开片库：以作品封面浏览全部影片。 */
  goLibrary: () => void;
  goRecommendationFeed: () => void;
  goIdle: () => void;
  idle?: IdleChannelController;
  idleEntryDisabledReason?: string;
  /** 挂机里"回到当前片段所属影片"：退出频道并在播放器里续看。 */
  openIdleCurrentVideo: () => void;
  /** 可移除的媒体库，用来为每个库注册一条移除命令。 */
  removableMediaRoots: Array<{ id: string; label: string; basename: string; path: string; source?: "browser" | "local"; localPath?: string }>;
  isLibraryScanning: boolean;
  requestRemoveMediaRoot: (root: { id: string; label: string; basename: string; path: string; source?: "browser" | "local"; localPath?: string }) => void;
  /** 重新排队刷片分析失败项。没有失败项时命令保留但给出禁用原因。 */
  retryRecommendationAnalysis: () => void;
  failedRecommendationAnalysisCount: number;
  /** 显式发起全库片段升级（进入刷片页只分析当前页，全库重算必须由用户点一下）。 */
  startRecommendationUpgrade: () => void;
  /** 媒体库里还需要分析的影片数：为 0 时升级命令保留但给出禁用原因。 */
  recommendationUpgradeCount: number;
  /** 暂停/继续刷片片段分析，标题与禁用原因都跟随当前状态。 */
  toggleRecommendationAnalysisPause: () => void;
  isRecommendationAnalysisPaused: boolean;
  hasRecommendationAnalysisWork: boolean;
  goExplore: () => void;
  goExploreSection: (section: ExploreSection) => void;
  goPhotos: () => void;
  goPhotoAlbumList: () => void;

  // —— 偏好 ——
  updatePlaylistSortMode: (mode: PlaylistSortMode) => void;
  togglePlaylistSortDirection: () => void;
  updatePlaylistPageSize: (size: number) => void;
  updatePlaybackMode: (mode: PlaybackMode) => void;
  updateSeekStep: (seconds: number) => void;
  updateHoldPlaybackRate: (rate: number) => void;
  toggleStartFromHighEnergy: () => void;
  setPlaybackRate: (rate: number) => void;
  toggleTheme: () => void;
  toggleCinemaMode: () => void;
  togglePrivacyMode: () => void;

  // —— 播放器 ——
  togglePlay: () => void;
  seekBy: (seconds: number) => void;
  seekTo: (seconds: number) => void;
  playNextInContext: () => void;
  playPreviousInContext: () => void;
  toggleCurrentFavorite: () => void;
  isCurrentVideoCompleted: boolean;
  markCurrentVideoWatched: () => void;
  markCurrentVideoUnwatched: () => void;
  toggleMute: () => void;
  toggleFullscreen: () => void;
  togglePictureInPicture: () => void;
  /** 回到播放器视图：画中画小窗与投屏会话共用这条出口（画面在别处时的"回去看"）。 */
  openPlayerView: () => void;
  rotateVideoClockwise: () => void;
  openCurrentVideoTags: () => void;
  openCurrentVideoRating: () => void;
  /** 用系统文件管理器定位当前影片（侧边播放列表的「打开所在文件夹」同一动作）。 */
  revealCurrentVideoInFolder: () => void;
  /** 当前影片所属媒体库有没有配置本机路径：没有时命令保留并给出禁用原因。 */
  currentVideoHasLocalPath: boolean;
  /** 复制当前影片的演员名（多演员时按每行一位复制整份演员表，与顶栏入口同一口径）。 */
  copyCurrentVideoActorNames: () => void;
  /** 打开当前影片的演员表弹窗：逐位复制或一次复制整份。 */
  openCurrentVideoActorList: () => void;
  /** 单演员时直接打开演员档案；多演员时退化为打开演员表弹窗（档案需要选一位）。 */
  openCurrentVideoActorArchive: () => void;
  /** 从 Amane 重新拉取演员资料（性别 / 身高 / 三围）；未配置时命令保留并给出原因。 */
  refreshActorProfiles?: () => void;
  isActorProfileSyncConfigured?: boolean;
  requestRenameCurrentVideo: () => void;
  requestDeleteCurrentVideo: () => void;
  requestScrapeCurrentVideo?: () => void;
  isMetadataScrapeConfigured?: boolean;
  chooseSubtitleFile: () => void;
  probeEmbeddedSubtitles: () => void;
  openAiSubtitlePanel: () => void;
  loadSubtitleSummary: () => void;
  askSubtitleQuestion: () => void;
  loadProgressRecap: () => void;
  markHighEnergySegment: () => void;
  openHighlightMontage: () => void;
  openLadaRestoration: () => void;
  openCompatibleMediaDelete: () => void;
  openCompatibleMediaCreate: () => void;
  pauseCompatibleMediaTask: () => void;
  resumeCompatibleMediaTask: () => void;
  cancelCompatibleMediaTask: () => void;
  reopenMediaProcessingTask: () => void;
  cancelMediaProcessingTask: () => void;
  /** 把排队中的影片处理任务移到队首：队列只按顺序放行。 */
  moveQueuedMediaProcessingTaskToFront: () => void;
  retryMediaProcessingTask: () => Promise<void> | void;

  // —— 系统与看图 ——
  openShortcutDialog: () => void;
  openCacheStatusDialog: () => void;
  requestAddMediaLibrary: () => void;
  /** 首页统一剪贴板入口：回首页、聚焦搜索框，并尝试读取一次剪贴板。 */
  openClipboardIntent: () => void;
  /** 正在读取/拉起中：命令不可用，避免重复点出多次外部启动。 */
  isClipboardIntentBusy: boolean;
  runDuplicateVideoDetection: () => void;
  openRandomPhotoAlbum: () => void;
  movePhoto: (delta: number) => void;
  togglePhotoAlbumFavorite: () => void;
  setPhotoImmersive: (value: boolean) => void;
  markPhotoAlbumCompleted: () => void;
  resetPhotoAlbumProgress: () => void;
  requestDeleteCurrentPhoto: () => void;

  // —— 库外文件清理 ——
  /** 有没有可扫描的媒体库（没有时清理页也没有意义）。 */
  hasMediaRoots: boolean;
  goCleanup: () => void;
  rescanCleanupMediaRoots: () => void;
  cleanupState: {
    phase: "idle" | "preparing" | "running" | "paused" | "completed" | "failed";
    isStale: boolean;
    suggestedCount: number;
    failedCount: number;
    /** 当前清单页可勾选的条目数；页面没打开过时为 0。 */
    pageSelectableCount: number;
    /** 已加载内容中还没进已选的条目数：为 0 表示继续追加不会新增。 */
    pagePendingCount: number;
    canGoBack: boolean;
    canGoForward: boolean;
    canGoUp: boolean;
    canUseDirectory: boolean;
    canOpenDirectory: boolean;
  };
  pauseCleanup: () => void;
  resumeCleanup: () => void;
  cancelCleanup: () => void;
  retryCleanupFailed: () => void;
  selectCleanupSuggested: () => void;
  /** 把当前已渐进加载的可选条目追加进已选。 */
  selectCleanupPage: () => void;
  cleanupBack: () => void;
  cleanupForward: () => void;
  cleanupUp: () => void;
  showCleanupFolders: () => void;
  showCleanupList: () => void;
  selectCleanupCurrentDirectory: () => void;
  openCleanupCurrentDirectory: () => void;
};

const needsVideoReason = "先打开一部影片";
const needsSubtitleReason = "先在播放器里选择一条字幕";
const needsAiReason = "未配置 DEEPSEEK_API_KEY";

export function createAppCommands(context: CommandRegistryContext): AppCommand[] {
  const {
    activeView,
    hasCurrentVideo,
    currentVideoLabel,
    currentVideoActorNames,
    isCurrentVideoFavorite,
    isCurrentVideoCompleted,
    isAiConfigured,
    isAiLoading,
    isPrivacyMode,
    isPictureInPicture,
    isDocumentPictureInPicture,
    isDocumentPictureInPictureMinimized,
    isPictureInPictureSupported,
    isCinemaMode,
    theme,
    playbackMode,
    playbackRate,
    seekStep,
    holdPlaybackRate,
    playlistSortMode,
    isPlaylistSortReversed,
    playlistPageSize,
    isStartFromHighEnergy,
    hasSelectedSubtitle,
    canGenerateHighlightMontage,
    canRestoreWithLada,
    canDeleteCompatibleMedia,
    canCreateCompatibleMedia,
    compatibleMediaDisabledReason,
    hasMediaProcessingTask,
    hasRatingEntry,
    hasSelectedPhotoAlbum,
    hasAvailablePhotoAlbums,
    duplicateVideoCandidateCount,
    isDuplicateVideoDetectionRunning,
    isMediaScanRunning,
    isPhotoImmersive,
    canDeleteCurrentPhoto,
  } = context;

  const commands: AppCommand[] = [];
  const videoDisabled = activeView === "idle" ? "挂机中请使用挂机控制命令" : hasCurrentVideo ? undefined : needsVideoReason;
  const videoHint = hasCurrentVideo && currentVideoLabel ? currentVideoLabel : undefined;
  // 演员可能接近 100 位：命令面板的 hint 只报人数，不能把整份名单塞进一行。
  const currentVideoActorCount = currentVideoActorNames.length;
  const currentVideoActorHint = currentVideoActorCount > 1 ? `共 ${currentVideoActorCount} 位` : currentVideoActorNames[0];
  const currentVideoActorDisabledReason = videoDisabled ?? (currentVideoActorCount ? undefined : "当前影片没有演员数据");
  /** AI 生成进行中：同一端点不能重入，但取消入口必须可用。 */
  const aiBusyReason = "AI 正在生成，请先等待或取消当前生成";
  const photoViewerDisabled = activeView === "photoViewer" && hasSelectedPhotoAlbum ? undefined : "先打开一本图集";

  const add = (command: AppCommand) => {
    // 统一兜底：不可用的命令即使被程序化调用（AI 意图、快捷键扩展等）也不会真正执行
    const { disabledReason, run } = command;
    commands.push({
      ...command,
      run: (payload) => {
        if (disabledReason) return undefined;
        return run(payload);
      },
    });
  };

  // —— 导航 ——
  add({ id: "view.home", title: "返回首页", group: "导航", keywords: ["home", "shouye"], run: () => context.goHome() });
  add({ id: "view.feed", title: "打开刷片模式", group: "导航", keywords: ["feed", "shuapian", "recommend"], run: () => context.goRecommendationFeed() });
  add({ id: "view.idle", title: "打开挂机频道", group: "导航", keywords: ["idle", "guaji", "gj", "挂机", "健身", "投屏"], disabledReason: context.idleEntryDisabledReason, run: () => context.goIdle() });
  const idle = context.idle;
  const idleDisabled = activeView !== "idle" ? "当前不在挂机模式" : undefined;
  const idleQueueDisabled = idleDisabled || (!idle?.current ? "挂机队列为空" : idle.castBusy ? "正在连接或控制电视" : undefined);
  add({ id: "idle.stop", title: "退出挂机", group: "导航", disabledReason: idleDisabled || (idle?.castBusy ? "正在连接或控制电视" : undefined), run: () => idle?.exit() });
  add({ id: "idle.skip", title: "挂机 · 跳过当前片段", group: "导航", disabledReason: idleQueueDisabled, run: () => idle?.skip() });
  add({ id: "idle.togglePause", title: idle?.phase === "preparing" ? "暂停挂机准备" : idle?.phase === "preparePaused" ? "继续挂机准备" : idle?.paused ? "继续挂机" : "暂停挂机", group: "导航", disabledReason: idleDisabled || (idle?.phase === "preparing" || idle?.phase === "preparePaused" ? undefined : idleQueueDisabled), run: () => idle?.togglePause() });
  add({ id: "idle.retry", title: "挂机 · 重试", group: "导航", disabledReason: idleDisabled || (idle?.castBusy ? "正在控制电视" : idle?.phase === "preparing" ? "正在准备队列" : undefined), run: () => idle?.retry() });
  add({ id: "idle.cast", title: "挂机 · 搜索投屏电视", group: "导航", disabledReason: idleQueueDisabled || idle?.castDisabledReason || (idle?.session ? "已经在投屏" : idle?.discovering ? "正在搜索电视" : undefined), run: () => idle?.discover() });
  add({ id: "idle.cast.stop", title: "挂机 · 停止投屏", group: "导航", disabledReason: idleDisabled || (!idle?.session ? "当前没有挂机投屏" : idle.castBusy ? "正在控制电视" : undefined), run: () => idle?.stopCast() });
  add({ id: "idle.mute", title: idle?.volume ? "挂机 · 静音" : "挂机 · 取消静音", group: "导航", disabledReason: idleQueueDisabled || (!idle?.canSetVolume ? "电视不支持音量控制" : undefined), run: () => idle?.changeVolume(idle.volume ? 0 : 0.7) });
  // 挂机没有常驻音量滑块，音量加减是"滚轮 / ↑↓"的等价命令入口，必须一起注册。
  const idleVolumeDisabled = idleQueueDisabled || (!idle?.canSetVolume ? "电视不支持音量控制" : undefined);
  add({ id: "idle.volumeUp", title: "挂机 · 调高音量", group: "导航", keywords: ["volume", "yinliang", "shengyin", "loud"], disabledReason: idleVolumeDisabled, run: () => idle?.adjustVolume(volumeStep) });
  add({ id: "idle.volumeDown", title: "挂机 · 调低音量", group: "导航", keywords: ["volume", "yinliang", "shengyin", "quiet"], disabledReason: idleVolumeDisabled, run: () => idle?.adjustVolume(-volumeStep) });
  add({ id: "idle.upgrade", title: "挂机 · 退出并前往片段升级", group: "导航", disabledReason: idleDisabled, run: () => idle?.leave(context.goRecommendationFeed) });
  add({ id: "idle.openVideo", title: "挂机 · 回到当前片段所属影片", group: "导航", keywords: ["open", "video", "film", "yuanpian", "huidao", "回到影片", "看原片"], disabledReason: idleQueueDisabled, run: () => context.openIdleCurrentVideo() });
  // 挂机投屏的画质增强：设置区在挂机页与播放器投屏里是同一份实现，命令也必须两条路都留入口。
  const idleEnhancementDisabled = idleDisabled || idle?.enhancementDisabledReason;
  add({
    id: "idle.cast.enhance.toggle",
    title: idle?.enhancementMode === "off" ? "挂机 · 开启实时画质增强" : "挂机 · 关闭实时画质增强",
    group: "导航",
    keywords: ["cast", "enhance", "upscale", "guaji", "touping", "huazhizengqiang", "chaofen", "挂机增强", "超分"],
    disabledReason: idleEnhancementDisabled,
    run: () => idle?.setEnhancementMode(idle.enhancementMode === "off" ? "auto" : "off"),
  });
  (["auto", "anime", "general"] as const).forEach((mode) => add({
    id: `idle.cast.enhance.${mode}`,
    title: `挂机 · 画质增强档位：${mode === "auto" ? "自动" : mode === "anime" ? "动画 / 线稿" : "通用实拍"}`,
    group: "导航",
    keywords: ["cast", "enhance", "upscale", "guaji", "touping", "huazhizengqiang", "chaofen"],
    disabledReason: idleEnhancementDisabled
      || (mode !== "auto" && !idle?.enhancementCapabilities?.profiles[mode]?.available ? "本机不支持该画质增强档位" : undefined),
    run: () => idle?.setEnhancementMode(mode),
  }));
  idle?.devices.forEach((device) => add({ id: `idle.cast.device.${device.id}`, title: `挂机 · 投屏到 ${device.name}`, group: "导航", disabledReason: idleQueueDisabled || (idle.session ? "已经在投屏" : undefined), run: () => idle.startCast(device.id) }));
  add({
    id: "feed.retry-failed-analysis",
    title: "刷片 · 重试分析失败项",
    group: "导航",
    keywords: ["retry", "chongshi", "shuapian", "analysis"],
    disabledReason: context.failedRecommendationAnalysisCount > 0
      ? undefined
      : "当前没有分析失败的影片",
    run: () => context.retryRecommendationAnalysis(),
  });
  add({
    id: "feed.upgrade-library",
    title: "刷片 · 升级全库片段",
    group: "导航",
    keywords: ["upgrade", "shengji", "shuapian", "analysis"],
    disabledReason: context.recommendationUpgradeCount > 0
      ? undefined
      : "当前媒体库没有需要升级的影片",
    run: () => context.startRecommendationUpgrade(),
  });
  add({
    id: "feed.toggle-analysis",
    title: context.isRecommendationAnalysisPaused ? "刷片 · 继续片段分析" : "刷片 · 暂停片段分析",
    group: "导航",
    keywords: ["pause", "resume", "zanting", "jixu", "shuapian", "analysis"],
    disabledReason: context.hasRecommendationAnalysisWork
      ? undefined
      : "当前没有正在进行的片段分析",
    run: () => context.toggleRecommendationAnalysisPause(),
  });
  add({ id: "view.library", title: "打开片库", group: "导航", keywords: ["library", "pianku", "browse", "films"], run: () => context.goLibrary() });
  add({ id: "view.explore", title: "打开探索视图", group: "导航", keywords: ["explore", "tansuo"], run: () => context.goExplore() });
  add({ id: "view.explore.overview", title: "打开概览视图", group: "导航", keywords: ["overview", "gailan"], run: () => context.goExploreSection("overview") });
  add({ id: "view.explore.actors", title: "打开演员视图", group: "导航", keywords: ["actors", "yanyuan", "yanyuan shitu"], run: () => context.goExploreSection("actors") });
  add({ id: "view.photos", title: "打开看图模式", group: "导航", keywords: ["photos", "kantu", "album"], run: () => context.goPhotos() });
  add({
    id: "view.photos.list",
    title: "看图 · 返回图集列表",
    group: "导航",
    keywords: ["album list"],
    disabledReason: hasSelectedPhotoAlbum ? undefined : "先打开一本图集",
    run: () => context.goPhotoAlbumList(),
  });

  // —— 媒体库偏好 ——
  // 每个媒体库一个"移除"命令：媒体库卡片上的移除按钮与命令面板走同一条路，
  // 选错目录/目录被删改名之后不必再去手改 config/app.json。
  context.removableMediaRoots.forEach((root) => {
    add({
      id: `library.remove.${root.id}`,
      title: `媒体库 · 移除「${root.label}」`,
      group: "媒体库",
      keywords: ["remove", "yichu", "shanchu", "media root"],
      disabledReason: context.isLibraryScanning ? "媒体库正在扫描，请扫描完成后再移除" : undefined,
      run: () => context.requestRemoveMediaRoot(root),
    });
  });  playlistSortOptions.forEach((option) => {
    add({
      id: `library.sort.${option.value}`,
      title: `排序：${option.label}`,
      group: "媒体库",
      keywords: ["sort", "paixu", option.value],
      hint: playlistSortMode === option.value ? "当前" : undefined,
      run: () => context.updatePlaylistSortMode(option.value),
    });
  });
  add({
    id: "library.sort.reverse",
    title: "反转排序方向",
    group: "媒体库",
    keywords: ["reverse", "fanzhuan"],
    hint: isPlaylistSortReversed ? "当前：倒序" : "当前：正序",
    run: () => context.togglePlaylistSortDirection(),
  });
  playlistPageSizeOptions.forEach((size) => {
    add({
      id: `library.pageSize.${size}`,
      title: `每页显示 ${size} 条`,
      group: "媒体库",
      keywords: ["page size", "meiye"],
      hint: playlistPageSize === size ? "当前" : undefined,
      run: () => context.updatePlaylistPageSize(size),
    });
  });

  // —— 播放偏好 ——
  playbackModeOptions.forEach((option) => {
    add({
      id: `playback.mode.${option.value}`,
      title: `播放模式：${option.label}`,
      group: "播放偏好",
      keywords: ["playback mode", "bofang moshi", option.value],
      hint: playbackMode === option.value ? "当前" : undefined,
      run: () => context.updatePlaybackMode(option.value),
    });
  });
  seekSteps.forEach((step) => {
    add({
      id: `playback.seekStep.${step}`,
      title: `快进步长：${step} 秒`,
      group: "播放偏好",
      keywords: ["seek step", "kuaijin"],
      hint: seekStep === step ? "当前" : undefined,
      run: () => context.updateSeekStep(step),
    });
  });
  holdRates.forEach((rate) => {
    add({
      id: `playback.holdRate.${rate}`,
      title: `按住倍速：${rate}x`,
      group: "播放偏好",
      keywords: ["hold rate", "beisu"],
      hint: holdPlaybackRate === rate ? "当前" : undefined,
      run: () => context.updateHoldPlaybackRate(rate),
    });
  });
  add({
    id: "playback.startFromHighEnergy",
    title: "从高能点开始播放",
    group: "播放偏好",
    keywords: ["high energy", "gaoneng"],
    hint: isStartFromHighEnergy ? "已开启" : "已关闭",
    run: () => context.toggleStartFromHighEnergy(),
  });

  // —— 播放控制 ——
  add({ id: "player.togglePlay", title: "播放 / 暂停", group: "播放", keywords: ["play", "pause", "bofang"], disabledReason: videoDisabled, hint: videoHint, run: () => context.togglePlay() });
  add({ id: "player.seekBackward", title: "快退一步", group: "播放", keywords: ["back", "kuaitui"], disabledReason: videoDisabled, run: () => context.seekBy(-seekStep) });
  add({ id: "player.seekForward", title: "快进一步", group: "播放", keywords: ["forward", "kuaijin"], disabledReason: videoDisabled, run: () => context.seekBy(seekStep) });
  add({
    id: "player.seekTo",
    title: "跳转到指定时间",
    group: "播放",
    keywords: ["seek to", "jump", "tiaozhuan"],
    input: "seconds",
    hint: "可以说「跳到 12:30」",
    disabledReason: videoDisabled,
    run: (payload) => context.seekTo(Math.max(0, payload?.seconds ?? 0)),
  });
  add({ id: "player.next", title: "下一集", group: "播放", keywords: ["next", "xiayiji"], disabledReason: videoDisabled, run: () => context.playNextInContext() });
  add({ id: "player.previous", title: "上一集", group: "播放", keywords: ["previous", "shangyiji"], disabledReason: videoDisabled, run: () => context.playPreviousInContext() });
  rates.forEach((rate) => {
    add({
      id: `player.rate.${rate}`,
      title: `播放倍速：${rate}x`,
      group: "播放",
      keywords: ["rate", "beisu"],
      hint: playbackRate === rate ? "当前" : undefined,
      disabledReason: videoDisabled,
      run: () => context.setPlaybackRate(rate),
    });
  });
  add({
    id: "player.favorite",
    title: isCurrentVideoFavorite ? "取消收藏当前影片" : "收藏当前影片",
    group: "播放",
    keywords: ["favorite", "shoucang"],
    hint: videoHint,
    disabledReason: videoDisabled,
    run: () => context.toggleCurrentFavorite(),
  });
  add({ id: "player.mute", title: "静音 / 取消静音", group: "播放", keywords: ["mute", "jingyin"], disabledReason: videoDisabled, run: () => context.toggleMute() });
  add({
    id: "player.markWatched",
    title: "标记当前影片为看完",
    group: "播放",
    keywords: ["watched", "finish", "kankanwan", "看完", "标记看完"],
    hint: videoHint,
    disabledReason: videoDisabled ?? (isCurrentVideoCompleted ? "当前影片已经是看完状态" : undefined),
    run: () => context.markCurrentVideoWatched(),
  });
  add({
    id: "player.markUnwatched",
    title: "标记当前影片为未看完",
    group: "播放",
    keywords: ["unwatched", "unfinish", "weikankan", "未看完", "标记未看"],
    hint: videoHint,
    disabledReason: videoDisabled ?? (!isCurrentVideoCompleted ? "当前影片还没有看完" : undefined),
    run: () => context.markCurrentVideoUnwatched(),
  });

  // —— 播放器工具 ——
  add({ id: "player.fullscreen", title: "进入 / 退出全屏", group: "播放器", keywords: ["fullscreen", "quanping"], disabledReason: videoDisabled, run: () => context.toggleFullscreen() });
  add({
    id: "player.pip",
    // 标题跟随真实状态：正在画中画时这条命令就是"退出画中画"，提示卡上的按钮用的是同一条。
    title: isPictureInPicture ? "退出画中画" : "画中画",
    group: "播放器",
    keywords: ["picture in picture", "huazhonghua"],
    // 说清是哪种小窗：定制小窗能拖进度、切上/下一集，原生小窗没有这些。
    hint: isPictureInPicture
      ? (isDocumentPictureInPicture ? "正在定制小窗播放" : "正在画中画窗口播放")
      : undefined,
    // 支持不了画中画时保留条目但给出原因，而不是点下去什么都不发生。
    disabledReason: videoDisabled ?? (isPictureInPictureSupported === false ? "当前浏览器不支持画中画" : undefined),
    run: () => context.togglePictureInPicture(),
  });
  add({
    id: "player.pipMinimize",
    // 与"画中画"命令分开：退出和最小化是两件事，不能用一个按钮在两种状态间来回猜。
    title: isDocumentPictureInPictureMinimized ? "还原画中画小窗" : "最小化画中画小窗",
    group: "播放器",
    keywords: ["picture in picture", "pip", "minimize", "hide", "zuixiaohua", "yincang", "huanyuan", "画中画", "最小化", "隐藏", "还原"],
    hint: isDocumentPictureInPicture
      ? (isDocumentPictureInPictureMinimized ? "当前已是最小化" : "收成置顶细条，不挡桌面")
      : undefined,
    // 原生小窗由浏览器绘制，页面没有可最小化的内容；只有定制小窗才给这条命令。
    disabledReason: videoDisabled ?? (!isDocumentPictureInPicture ? "当前没有定制画中画小窗" : undefined),
    run: () => context.togglePictureInPictureMinimize?.(),
  });
  add({ id: "player.rotate", title: "旋转画面", group: "播放器", keywords: ["rotate", "xuanzhuan"], disabledReason: videoDisabled, run: () => context.rotateVideoClockwise() });
  add({
    id: "player.returnToPlayer",
    title: "返回播放器",
    group: "播放器",
    keywords: ["player", "back", "fanhui", "bofangqi", "fanhuibofangqi", "huidaobofangqi", "返回播放器", "回到播放器"],
    hint: videoHint,
    // 已经在播放器视图就没有"回去"可言；后台任务里的画中画行与这条命令同源，守卫必须一致。
    disabledReason: hasCurrentVideo
      ? (activeView === "player" ? "已经在播放器视图" : undefined)
      : needsVideoReason,
    run: () => context.openPlayerView(),
  });
  add({ id: "player.cinema", title: "影院模式", group: "播放器", keywords: ["cinema", "yingyuan"], hint: isCinemaMode ? "已开启" : "已关闭", disabledReason: videoDisabled, run: () => context.toggleCinemaMode() });
  add({ id: "player.privacy", title: "隐私模式", group: "播放器", keywords: ["privacy", "yinsi"], hint: isPrivacyMode ? "已开启" : "已关闭", disabledReason: videoDisabled, run: () => context.togglePrivacyMode() });
  add({ id: "player.theme", title: theme === "dark" ? "切换到浅色主题" : "切换到深色主题", group: "播放器", keywords: ["theme", "zhuti", "dark", "light"], run: () => context.toggleTheme() });

  // —— 当前影片的整理与创作 ——
  add({ id: "player.tags.edit", title: "编辑当前影片标签", group: "整理", keywords: ["tag", "biaoqian"], disabledReason: videoDisabled, hint: videoHint, run: () => context.openCurrentVideoTags() });
  add({
    id: "library.tags.manage",
    title: "管理影片标签",
    group: "整理",
    keywords: ["tag", "biaoqian", "guanli", "rename", "chongmingming", "delete", "shanchu", "标签管理"],
    hint: context.managedVideoTagCount ? `${context.managedVideoTagCount} 个标签` : undefined,
    // 没有标签时保留条目并说明原因：命令面板不提供"点进去只有一个空列表"的入口。
    disabledReason: context.managedVideoTagCount ? undefined : "当前媒体库还没有影片标签",
    run: () => context.openTagManager(),
  });
  add({
    id: "library.tags.search",
    title: "搜索影片标签",
    group: "整理",
    keywords: ["tag", "biaoqian", "search", "sousuo", "标签搜索", "影片筛选"],
    hint: context.managedVideoTagCount ? `${context.managedVideoTagCount} 个可选标签` : undefined,
    disabledReason: context.managedVideoTagCount ? undefined : "当前媒体库还没有影片标签",
    run: () => context.openTagSearch(),
  });
  add({
    id: "library.search",
    title: "搜索影片",
    group: "整理",
    keywords: ["search", "sousuo", "chazhao", "查找", "影片搜索"],
    input: "text",
    hint: "可以说「搜索无职转生」",
    // 没有 text 时也走同一条：把焦点交回搜索框（并打开历史面板），而不是什么都不发生。
    run: (payload) => context.startVideoSearch(payload?.text ?? ""),
  });
  add({
    id: "library.search.clearHistory",
    title: "清空搜索历史",
    group: "整理",
    keywords: ["search", "history", "sousuo", "lishi", "qingkong", "clear", "搜索历史"],
    hint: context.videoSearchHistoryCount ? `${context.videoSearchHistoryCount} 条` : undefined,
    disabledReason: context.videoSearchHistoryCount ? undefined : "还没有搜索历史",
    run: () => context.clearVideoSearchHistory(),
  });
  add({
    id: "player.rating",
    title: "为当前影片评分",
    group: "整理",
    keywords: ["rating", "pingfen"],
    disabledReason: videoDisabled ?? (hasRatingEntry ? undefined : "当前媒体库不显示评分"),
    run: () => context.openCurrentVideoRating(),
  });
  add({
    id: "player.copyActorName",
    title: "复制当前影片演员名",
    group: "整理",
    keywords: ["copy", "actor", "fuzhi", "yanyuan"],
    hint: currentVideoActorHint,
    disabledReason: currentVideoActorDisabledReason,
    run: () => context.copyCurrentVideoActorNames(),
  });
  add({
    id: "player.actorList",
    title: "查看当前影片演员表",
    group: "整理",
    keywords: ["actor", "actors", "list", "yanyuan", "biao", "演员表", "演员列表", "复制演员"],
    hint: currentVideoActorCount ? `${currentVideoActorCount} 位` : undefined,
    disabledReason: currentVideoActorDisabledReason,
    run: () => context.openCurrentVideoActorList(),
  });
  add({
    id: "player.openActorArchive",
    title: currentVideoActorCount > 1 ? "查看当前影片演员表并打开档案" : "打开当前影片的演员档案",
    group: "整理",
    keywords: ["archive", "dangan", "yanyuan", "zuopin", "演员档案", "演员作品", "这位演员"],
    hint: currentVideoActorHint,
    disabledReason: currentVideoActorDisabledReason,
    run: () => context.openCurrentVideoActorArchive(),
  });
  add({
    id: "actor.refreshProfiles",
    title: "刷新演员资料（性别 / 身高 / 三围）",
    group: "整理",
    keywords: ["actor", "yanyuan", "profile", "ziliao", "shuaxin", "refresh", "身高", "三围"],
    hint: "从 Amane 同步",
    disabledReason: !context.refreshActorProfiles
      ? "尚未连接 Amane 刮削服务"
      : context.isActorProfileSyncConfigured === false
        ? "未配置 Amane 刮削服务"
        : undefined,
    run: () => context.refreshActorProfiles?.(),
  });
  add({
    id: "player.revealInFolder",
    title: "在文件管理器中打开当前影片所在文件夹",
    group: "整理",
    keywords: ["reveal", "folder", "explorer", "path", "dakai", "wenjianjia", "bendi", "本地路径"],
    hint: context.currentVideoLabel || undefined,
    disabledReason: videoDisabled ?? (context.currentVideoHasLocalPath ? undefined : "当前影片所属媒体库没有配置本机路径"),
    run: () => context.revealCurrentVideoInFolder(),
  });
  add({ id: "player.rename", title: "重命名当前影片", group: "整理", keywords: ["rename", "chongmingming"], disabledReason: videoDisabled, run: () => context.requestRenameCurrentVideo() });
  add({
    id: "player.metadata.scrape",
    title: "刮削当前影片元数据",
    group: "整理",
    keywords: ["scrape", "metadata", "nfo", "guaxiao", "yuanshuju"],
    hint: context.currentVideoLabel || undefined,
    disabledReason: videoDisabled
      ?? (!context.requestScrapeCurrentVideo
        ? "当前版本不支持刮削入口"
        : context.isMetadataScrapeConfigured === false
          ? "尚未配置 Amane 刮削服务"
          : undefined),
    run: () => context.requestScrapeCurrentVideo?.(),
  });
  add({ id: "player.delete", title: "删除当前影片", group: "整理", keywords: ["delete", "shanchu"], disabledReason: videoDisabled, run: () => context.requestDeleteCurrentVideo() });
  add({
    id: "player.highlight.mark",
    title: "标记高能片段",
    group: "整理",
    keywords: ["highlight", "gaoneng", "mark"],
    disabledReason: videoDisabled,
    run: () => context.markHighEnergySegment(),
  });
  add({
    id: "player.montage",
    title: "精彩混剪",
    group: "创造性输出",
    keywords: ["montage", "hunji", "clip"],
    disabledReason: videoDisabled ?? (canGenerateHighlightMontage ? undefined : "当前影片没有可混剪的片段"),
    run: () => context.openHighlightMontage(),
  });
  add({
    id: "player.lada",
    title: "LADA 马赛克修复",
    group: "创造性输出",
    keywords: ["lada", "mosaic", "xiufu"],
    disabledReason: videoDisabled ?? (canRestoreWithLada ? undefined : "本机没有可用的 lada-cli"),
    run: () => context.openLadaRestoration(),
  });
  add({
    id: "player.compatible.create",
    title: "生成或转码兼容 MP4",
    group: "创造性输出",
    keywords: ["compatible", "remux", "transcode", "jianrong", "zhuanfengzhuang", "zhuanma", "gf"],
    disabledReason: videoDisabled
      ?? (canCreateCompatibleMedia ? undefined : compatibleMediaDisabledReason ?? "当前影片不需要生成兼容 MP4"),
    run: () => context.openCompatibleMediaCreate(),
  });
  add({
    id: "player.compatible.delete",
    title: "删除兼容格式缓存",
    group: "创造性输出",
    keywords: ["compatible", "remux", "jianrong"],
    disabledReason: videoDisabled ?? (canDeleteCompatibleMedia ? undefined : "当前影片没有兼容格式缓存"),
    run: () => context.openCompatibleMediaDelete(),
  });
  add({
    id: "player.compatible.pause",
    title: "暂停兼容 MP4 任务",
    group: "创造性输出",
    keywords: ["compatible", "transcode", "pause", "zanting"],
    disabledReason: context.hasActiveCompatibleMediaTask ? undefined : "当前没有可暂停的兼容 MP4 任务",
    run: () => context.pauseCompatibleMediaTask(),
  });
  add({
    id: "player.compatible.resume",
    title: "继续兼容 MP4 任务",
    group: "创造性输出",
    keywords: ["compatible", "transcode", "resume", "jixu"],
    disabledReason: context.hasPausedCompatibleMediaTask ? undefined : "当前没有已暂停的兼容 MP4 任务",
    run: () => context.resumeCompatibleMediaTask(),
  });
  add({
    id: "player.compatible.cancel",
    title: "取消生成兼容 MP4",
    group: "创造性输出",
    keywords: ["compatible", "remux", "cancel", "quxiao"],
    disabledReason: context.hasActiveCompatibleMediaTask || context.hasPausedCompatibleMediaTask ? undefined : "当前没有正在生成的兼容 MP4",
    run: () => context.cancelCompatibleMediaTask(),
  });
  add({
    id: "player.task.reopen",
    title: "重新打开后台任务",
    group: "创造性输出",
    keywords: ["task", "renwu", "progress"],
    disabledReason: hasMediaProcessingTask ? undefined : "当前没有后台任务",
    run: () => context.reopenMediaProcessingTask(),
  });
  add({
    id: "player.task.cancel",
    title: "取消影片处理任务",
    group: "创造性输出",
    keywords: ["cancel", "quxiao", "task", "马赛克修复", "剪辑拼接", "高能识别"],
    // 排队中的任务也要能取消：排了两小时的任务收不回来，等于队列只能进不能出。
    disabledReason: context.hasActiveMediaProcessingTask || context.hasQueuedMediaProcessingTask
      ? undefined
      : "当前没有正在运行或排队中的马赛克修复 / 剪辑拼接任务",
    run: () => context.cancelMediaProcessingTask(),
  });
  add({
    id: "player.task.priority",
    title: "把排队中的影片处理任务置顶",
    group: "创造性输出",
    keywords: ["queue", "duilie", "priority", "zhiding", "置顶", "排队", "task"],
    disabledReason: context.hasQueuedMediaProcessingTask ? undefined : "当前没有排队中的影片处理任务",
    run: () => context.moveQueuedMediaProcessingTaskToFront(),
  });
  add({
    id: "player.task.retry",
    title: "重试上次影片处理任务",
    group: "创造性输出",
    keywords: ["retry", "chongshi", "task", "马赛克修复", "剪辑拼接"],
    // 参数只在本次会话里记着：刷新之后服务端没有存过请求体，这里要如实说清为什么给不出重试。
    disabledReason: context.canRetryMediaProcessingTask ? undefined : "没有可按原参数重试的失败任务（重试只在本次会话内有效）",
    run: () => { void context.retryMediaProcessingTask(); },
  });
  add({
    id: "player.thumbnail.retry",
    title: "重试失败的缩略图",
    group: "系统",
    keywords: ["thumbnail", "suolvetu", "retry", "chongshi", "缩略图", "封面"],
    // 失败项没有出口时只会表现为一张空占位：这条命令必须有，且要说清"为什么现在不能点"。
    disabledReason: context.thumbnailQueueFailedCount > 0 ? undefined : "当前没有生成失败的缩略图",
    run: () => context.retryFailedThumbnails(),
  });

  // —— 字幕与 AI ——
  add({ id: "player.subtitle.file", title: "手动选择字幕文件", group: "字幕与 AI", keywords: ["subtitle", "zimu"], disabledReason: videoDisabled, run: () => context.chooseSubtitleFile() });
  add({
    id: "player.subtitle.embedded",
    title: "检测并提取内封字幕",
    group: "字幕与 AI",
    keywords: ["embedded subtitle", "neifeng"],
    disabledReason: videoDisabled,
    run: () => context.probeEmbeddedSubtitles(),
  });
  add({
    id: "player.ai.panel",
    title: "打开 AI 字幕面板",
    group: "字幕与 AI",
    keywords: ["ai", "zimu"],
    disabledReason: videoDisabled ?? (hasSelectedSubtitle ? undefined : needsSubtitleReason) ?? (isAiConfigured ? undefined : needsAiReason),
    run: () => context.openAiSubtitlePanel(),
  });
  add({
    id: "player.ai.summary",
    title: "生成字幕总结",
    group: "字幕与 AI",
    keywords: ["summary", "zongjie", "ai"],
    // 已经在生成时不能再起一轮：两轮流一起追加 delta 会拼出前后不接的答案（审计文档 T-2）。
    disabledReason: (isAiLoading ? aiBusyReason : undefined)
      ?? (hasSelectedSubtitle ? undefined : needsSubtitleReason)
      ?? (isAiConfigured ? undefined : needsAiReason),
    run: () => context.loadSubtitleSummary(),
  });
  add({
    id: "player.ai.ask",
    title: "基于字幕提问",
    group: "字幕与 AI",
    keywords: ["ask", "question", "tiwen", "ai"],
    disabledReason: (isAiLoading ? aiBusyReason : undefined)
      ?? (hasSelectedSubtitle ? undefined : needsSubtitleReason)
      ?? (isAiConfigured ? undefined : needsAiReason),
    run: () => context.askSubtitleQuestion(),
  });
  add({
    id: "player.ai.recap",
    title: "无剧透回顾",
    group: "字幕与 AI",
    keywords: ["recap", "huigu", "ai"],
    disabledReason: (isAiLoading ? aiBusyReason : undefined)
      ?? (hasSelectedSubtitle ? undefined : needsSubtitleReason)
      ?? (isAiConfigured ? undefined : needsAiReason),
    run: () => context.loadProgressRecap(),
  });
  add({
    id: "player.ai.cancel",
    title: "取消 AI 生成",
    group: "字幕与 AI",
    keywords: ["cancel", "quxiao", "ai", "tingzhi"],
    // 长任务必须有退出通道，而且要同时能被命令面板/AI 意图触达（AGENTS「长任务与状态自检」）。
    disabledReason: isAiLoading ? undefined : "当前没有正在生成的 AI 结果",
    run: () => { context.cancelAiGeneration(); },
  });

  // —— 系统 ——
  add({ id: "system.shortcuts", title: "快捷键设置", group: "系统", keywords: ["shortcut", "kuaijiejian", "keymap"], run: () => context.openShortcutDialog() });
  add({ id: "system.cache", title: "本地缓存状态", group: "系统", keywords: ["cache", "huancun", "bendihuancun", "本地缓存"], run: () => context.openCacheStatusDialog() });
  add({ id: "system.addLibrary", title: "新增媒体库", group: "系统", keywords: ["library", "meitiku", "folder"], run: () => context.requestAddMediaLibrary() });
  add({
    id: "system.clipboardIntent",
    title: "从剪贴板识别（番号 / 磁力 / ed2k / 路径 / 网址）",
    group: "系统",
    keywords: [
      "clipboard", "jianqieban", "剪贴板", "magnet", "cilian", "磁力", "磁力链接", "ed2k", "thunder", "xunlei", "迅雷", "下载",
      "avid", "fanhao", "番号", "核对", "hejiao", "查重", "chazhong", "重复", "chongfu", "下载过",
      "path", "路径", "url", "网址",
    ],
    hint: "粘贴到首页搜索框，或点这里读取剪贴板",
    disabledReason: context.isPrivacyMode
      ? "隐私模式下不显示首页搜索框"
      : context.isClipboardIntentBusy ? "正在读取剪贴板或拉起迅雷" : undefined,
    run: () => context.openClipboardIntent(),
  });
  add({
    id: "system.scan.cancel",
    title: "取消媒体库扫描",
    group: "系统",
    keywords: ["scan", "saomiao", "cancel", "quxiao", "媒体库扫描", "扫描"],
    disabledReason: isMediaScanRunning ? undefined : "当前没有正在进行的媒体库扫描",
    run: () => context.cancelMediaScan(),
  });
  add({ id: "system.duplicate", title: "检测重复视频", group: "系统", keywords: ["duplicate", "chongfu"], disabledReason: isDuplicateVideoDetectionRunning ? "重复视频检测正在进行" : duplicateVideoCandidateCount < 2 ? "当前媒体库视频不足 2 个" : undefined, run: () => context.runDuplicateVideoDetection() });
  // 库外文件清理：入口、重新扫描、暂停/继续/取消、重试失败项、选择低风险项都要能在命令面板里跑。
  add({
    id: "system.cleanup",
    title: "媒体库清理（库外文件与空文件夹）",
    group: "系统",
    keywords: ["cleanup", "qingli", "kuwai", "库外文件", "空文件夹", "媒体库清理", "批量删除", "垃圾清理"],
    disabledReason: context.hasMediaRoots ? undefined : "还没有可扫描的媒体库",
    run: () => context.goCleanup(),
  });
  add({
    id: "cleanup.rescan",
    title: "清理 · 重新扫描媒体库",
    group: "系统",
    keywords: ["cleanup", "rescan", "chongxin saomiao", "qingli"],
    disabledReason: !context.hasMediaRoots ? "还没有可扫描的媒体库" : context.cleanupState.phase === "preparing" ? "媒体库正在扫描" : undefined,
    run: () => context.rescanCleanupMediaRoots(),
  });
  add({
    id: "cleanup.pause",
    title: "清理 · 暂停",
    group: "系统",
    keywords: ["cleanup", "pause", "zanting", "qingli"],
    disabledReason: context.cleanupState.phase === "running" ? undefined : "清理任务没有在运行",
    run: () => context.pauseCleanup(),
  });
  add({
    id: "cleanup.resume",
    title: "清理 · 继续",
    group: "系统",
    keywords: ["cleanup", "resume", "jixu", "qingli"],
    disabledReason: context.cleanupState.phase === "paused" ? undefined : "清理任务没有暂停",
    run: () => context.resumeCleanup(),
  });
  add({
    id: "cleanup.cancel",
    title: "清理 · 取消",
    group: "系统",
    keywords: ["cleanup", "cancel", "quxiao", "qingli"],
    disabledReason: context.cleanupState.phase === "running" || context.cleanupState.phase === "paused"
      ? undefined
      : "清理任务没有在运行",
    run: () => context.cancelCleanup(),
  });
  add({
    id: "cleanup.retryFailed",
    title: "清理 · 重试失败项",
    group: "系统",
    keywords: ["cleanup", "retry", "chongshi", "shibai", "qingli"],
    disabledReason: context.cleanupState.failedCount > 0 ? undefined : "没有失败项",
    run: () => context.retryCleanupFailed(),
  });
  add({
    id: "cleanup.selectPage",
    title: "清理 · 选择已加载内容（追加）",
    group: "系统",
    keywords: ["cleanup", "select all", "quanxuan", "dangqianliebiao", "zhui jia", "qingli", "全选", "追加"],
    // 禁用原因与页面按钮共用同一份口径：说得不一样会让用户以为是两个功能。
    disabledReason: context.cleanupState.isStale
      ? "清单已过期，请先重新扫描媒体库"
      : cleanupSelectPageDisabledReason({
          pageSelectableCount: context.cleanupState.pageSelectableCount,
          pagePendingCount: context.cleanupState.pagePendingCount,
        }),
    run: () => context.selectCleanupPage(),
  });
  add({
    id: "cleanup.selectSuggested",
    title: "清理 · 选择低风险项",
    group: "系统",
    keywords: ["cleanup", "suggested", "dixianfeng", "qingli"],
    disabledReason: context.cleanupState.isStale
      ? "清单已过期，请先重新扫描媒体库"
      : context.cleanupState.suggestedCount > 0 ? undefined : "没有低风险项",
    run: () => context.selectCleanupSuggested(),
  });
  add({ id: "cleanup.view.folders", title: "清理 · 切换文件夹视图", group: "系统", keywords: ["cleanup", "folder", "wenjianjia", "文件夹"], disabledReason: activeView === "cleanup" ? undefined : "请先打开媒体库清理", run: () => context.showCleanupFolders() });
  add({ id: "cleanup.view.list", title: "清理 · 切换清单视图", group: "系统", keywords: ["cleanup", "list", "qingdan", "清单"], disabledReason: activeView === "cleanup" ? undefined : "请先打开媒体库清理", run: () => context.showCleanupList() });
  add({ id: "cleanup.navigation.back", title: "清理 · 后退", group: "系统", keywords: ["cleanup", "back", "houtui", "后退"], disabledReason: activeView !== "cleanup" ? "请先打开媒体库清理" : context.cleanupState.canGoBack ? undefined : "没有更早的清理位置", run: () => context.cleanupBack() });
  add({ id: "cleanup.navigation.forward", title: "清理 · 前进", group: "系统", keywords: ["cleanup", "forward", "qianjin", "前进"], disabledReason: activeView !== "cleanup" ? "请先打开媒体库清理" : context.cleanupState.canGoForward ? undefined : "没有可前进的清理位置", run: () => context.cleanupForward() });
  add({ id: "cleanup.navigation.up", title: "清理 · 上一级", group: "系统", keywords: ["cleanup", "up", "shangyiji", "上一级"], disabledReason: activeView !== "cleanup" ? "请先打开媒体库清理" : context.cleanupState.canGoUp ? undefined : "已在全部媒体库", run: () => context.cleanupUp() });
  add({ id: "cleanup.selectDirectory", title: "清理 · 选择当前目录（含子文件夹）", group: "系统", keywords: ["cleanup", "select folder", "xuanze mulu", "含子文件夹"], disabledReason: activeView !== "cleanup" ? "请先打开媒体库清理" : context.cleanupState.canUseDirectory ? undefined : "当前位置不能按目录选择", run: () => context.selectCleanupCurrentDirectory() });
  add({ id: "cleanup.openDirectory", title: "清理 · 打开当前文件夹", group: "系统", keywords: ["cleanup", "open folder", "dakai wenjianjia", "打开文件夹"], disabledReason: activeView !== "cleanup" ? "请先打开媒体库清理" : context.cleanupState.canOpenDirectory ? undefined : "当前位置没有可打开的本机目录", run: () => context.openCleanupCurrentDirectory() });
  // 界面失去掌控的投屏会话（刷新、异常中断、服务重启）：不能在后台任务里点得到、命令面板里点不到。
  context.detachedCastSessions.forEach((session) => add({
    id: `cast.stop.${session.id}`,
    title: `投屏 · 断开「${session.label}」`,
    group: "系统",
    keywords: ["cast", "dlna", "stop", "touping", "duankai", "断开投屏", "停止投屏"],
    run: () => context.stopDetachedCast(session.id),
  }));
  add({
    id: "player.cast.enhance.toggle",
    title: context.castEnhancementMode === "off" ? "投屏 · 开启实时画质增强" : "投屏 · 关闭实时画质增强",
    group: "系统",
    keywords: ["cast", "enhance", "upscale", "touping", "huazhizengqiang", "chaofen", "投屏增强", "超分"],
    disabledReason: context.castEnhancementDisabledReason,
    run: () => context.setCastEnhancementMode(context.castEnhancementMode === "off" ? "auto" : "off"),
  });
  (["auto", "anime", "general"] as const).forEach((mode) => add({
    id: `player.cast.enhance.${mode}`,
    title: `投屏 · 画质增强档位：${mode === "auto" ? "自动" : mode === "anime" ? "动画 / 线稿" : "通用实拍"}`,
    group: "系统",
    keywords: ["cast", "enhance", "upscale", "touping", "huazhizengqiang", "chaofen"],
    disabledReason: context.castEnhancementDisabledReason
      || (mode !== "auto" && !context.castEnhancementProfiles[mode] ? "本机不支持该画质增强档位" : undefined),
    run: () => context.setCastEnhancementMode(mode),
  }));

  // —— 看图 ——
  add({ id: "photos.random", title: "随机打开一本图集", group: "看图", keywords: ["random", "suiji"], disabledReason: hasAvailablePhotoAlbums ? undefined : "当前没有可打开的图集", run: () => context.openRandomPhotoAlbum() });
  add({
    id: "photos.next",
    title: "看图 · 下一张",
    group: "看图",
    keywords: ["next image", "xiayizhang"],
    disabledReason: photoViewerDisabled,
    run: () => context.movePhoto(1),
  });
  add({
    id: "photos.previous",
    title: "看图 · 上一张",
    group: "看图",
    keywords: ["previous image", "shangyizhang"],
    disabledReason: photoViewerDisabled,
    run: () => context.movePhoto(-1),
  });
  add({
    id: "photos.favorite",
    title: "收藏当前图集",
    group: "看图",
    keywords: ["favorite album", "shoucang"],
    disabledReason: photoViewerDisabled,
    run: () => context.togglePhotoAlbumFavorite(),
  });
  add({
    id: "photos.immersive",
    title: isPhotoImmersive ? "退出沉浸式阅读" : "进入沉浸式阅读",
    group: "看图",
    keywords: ["immersive", "chenjinshi"],
    hint: isPhotoImmersive ? "已开启" : "已关闭",
    disabledReason: photoViewerDisabled,
    run: () => context.setPhotoImmersive(!isPhotoImmersive),
  });
  add({
    id: "photos.markCompleted",
    title: "看图 · 标记整本已读",
    group: "看图",
    keywords: ["completed", "yidu"],
    disabledReason: photoViewerDisabled,
    run: () => context.markPhotoAlbumCompleted(),
  });
  add({
    id: "photos.resetProgress",
    title: "看图 · 重读整本",
    group: "看图",
    keywords: ["reset", "chongdu"],
    disabledReason: photoViewerDisabled,
    run: () => context.resetPhotoAlbumProgress(),
  });
  add({
    id: "photos.deleteCurrent",
    title: "删除当前图片",
    group: "看图",
    keywords: ["delete image", "shanchu"],
    disabledReason: canDeleteCurrentPhoto ? undefined : "当前没有可删除的图片",
    run: () => context.requestDeleteCurrentPhoto(),
  });

  return commands;
}

export function findCommandById(commands: AppCommand[], id: string) {
  return commands.find((command) => command.id === id) ?? null;
}

export function getRunnableCommands(commands: AppCommand[]) {
  return commands.filter((command) => !command.disabledReason);
}

export function assertUniqueCommandIds(commands: AppCommand[]) {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  commands.forEach((command) => {
    if (seen.has(command.id)) duplicates.push(command.id);
    seen.add(command.id);
  });
  return duplicates;
}
