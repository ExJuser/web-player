import { ArrowLeft, Film, Heart, LoaderCircle, Play, RefreshCw, SkipForward, Star, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { setNormalizedMediaVolume } from "./audioNormalization";
import { formatTime } from "./playerFormatUtils";
import { createPlaybackRateOptions, createRateSelectOptions, rates } from "./playerConstants";
import { savePlayerFavorite } from "./playerStorage";
import { getNextPlaybackRate } from "./documentPipWindow";
import { isDocumentVisible, resolvePollingDelayMs } from "./pollingSchedule";
import type { BackgroundTasksCardProps } from "./BackgroundTasksCard";
import { BackgroundTasksEntry, ThemeToggleButton } from "./PlayerTopBarTools";
import {
  loadRecommendationFeed,
  loadRecommendationFeedStatus,
  sendRecommendationFeedback,
  stripHiddenFeedTags,
  type RecommendationAnalysisAction,
  type RecommendationAnalysisState,
  type RecommendationFeedFilter,
  type RecommendationFeedItem,
  type RecommendationOpenVideo,
} from "./recommendationFeedClient";
import {
  isPersonalReason,
  originalEntryTime,
  resolveSegmentWindow,
  segmentDurationLabel,
  segmentTimeFromRatio,
  viewStateLabel,
} from "./recommendationFeedWindow";
import { useTimelinePreviewController } from "./useTimelinePreviewController";

type RecommendationFeedSectionProps = {
  active: boolean;
  /** 服务端分析状态（App 统一持有）：页面头部要显示暂停/让路原因与升级入口。 */
  analysis: RecommendationAnalysisState | null;
  onClose: () => void;
  onActiveTitleChange: (title: string) => void;
  onAnalysisStateChange: (state: RecommendationAnalysisState) => void;
  onControlAnalysis: (action: RecommendationAnalysisAction) => void;
  /** 失败项重试走 App 的同一份实现（与后台任务卡片、命令面板共用，不在这里另写一份请求）。 */
  onRetryRecommendationFailures: () => void;
  /**
   * 后台任务入口与主题切换。刷片视图会隐藏全局顶栏（沉浸视图的既有做法），
   * 这两个入口必须搬进器械轨，否则投屏/画中画会话在刷片页就看不到、也断不掉。
   */
  backgroundTasks: BackgroundTasksCardProps;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onOpenOriginal: (video: RecommendationOpenVideo, startTime: number) => void;
  /** 当前被"不感兴趣：这类标签"屏蔽的标签（全局黑名单），用于就地管理。 */
  blockedTags: string[];
  /** 已被标签管理软删除的标签 key：刷片卡上的标签也要跟着不显示。 */
  hiddenTagKeys: ReadonlySet<string>;
  onRestoreBlockedTags: (tags: string[]) => void;
  /** "这类标签"生效后通知 App：弹一次带"撤销"的提示条。 */
  onTagsDismissed: (tags: string[]) => void;
  /**
   * 音量与静音沿用播放器同一份设置（App 持有并落库）：
   * 刷片只是"不再默认静音"，音量调节本身保留，且与播放器/画中画共用一个音量档。
   * 这里不直接调播放器的 toggleMute：那个入口在"还没有当前影片"时会空转，而刷片本来就能出声。
   */
  volume: number;
  isMuted: boolean;
  onVolumeChange: (volume: number) => void;
  onSetMuted: (muted: boolean) => void;
};

const MAX_RETAINED_ITEMS = 40;
const VIDEO_WINDOW_RADIUS = 2;
const FEED_PAGE_SIZE = 8;
/** 悬停缩略图半宽（与 `.recommendation-feed-preview` 的 min(230px, …) 对齐），用于把槽位夹进舞台。 */
const PREVIEW_HALF_WIDTH = 115;
/** 悬停位置按时间直接给出，控制器里的轨道 ref 用不到，但接口要求非空。 */
const emptyTimelineRef = { current: null as HTMLInputElement | null };

/** 理由来源口径：检片卡按这个说明"这段为什么被挑出来"。 */
const SOURCE_LABELS: Record<RecommendationFeedItem["source"], string> = {
  behavior: "来自你",
  manual: "人工高能",
  signals: "画面与声音",
  fallback: "兜底片段",
};

const FEED_FILTER_OPTIONS: Array<{ value: RecommendationFeedFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "untouched", label: "没看过" },
  { value: "partial", label: "看到一半" },
  { value: "favorites", label: "已收藏" },
];
const FEED_FILTER_STORAGE_KEY = "recommendationFeedFilter";

function readStoredFeedFilter(): RecommendationFeedFilter {
  try {
    const value = window.localStorage.getItem(FEED_FILTER_STORAGE_KEY);
    return FEED_FILTER_OPTIONS.some((option) => option.value === value)
      ? value as RecommendationFeedFilter
      : "all";
  } catch {
    return "all";
  }
}

/** 让路原因必须分开写：合并成"处理中"用户会以为卡住了。 */
const YIELD_REASON_LABELS: Record<Exclude<RecommendationAnalysisState["yieldReason"], "">, string> = {
  playback: "给播放让路",
  "other-task": "给其他任务让路",
  "cast-enhancement": "给投屏画质增强让路",
};

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

/**
 * 全片量规的窗口位置。时长还没读到时返回 null：宁可不画，
 * 也不拿"兜底窗口"冒充"这一段在整片里的位置"。
 */
function filmWindowRange(item: RecommendationFeedItem) {
  const duration = item.duration;
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const start = Math.max(0, Math.min(duration, item.startTime));
  const end = Math.max(start, Math.min(duration, item.endTime));
  return {
    left: (start / duration) * 100,
    width: Math.max(0.6, ((end - start) / duration) * 100),
  };
}

/** 全片量规上的片段窗口：答"这一段在片子的哪里"，纯展示、不可拖拽。 */
function FilmWindow({ item }: { item: RecommendationFeedItem }) {
  const range = filmWindowRange(item);
  if (!range) return null;
  return (
    <span
      className="recommendation-feed-film-window"
      style={{ left: `${range.left}%`, width: `${range.width}%` }}
      aria-hidden="true"
    />
  );
}

/**
 * 换片预告：只对当前条目、且只剩 3 秒以内时成立。
 * 量规的剩余段会改虚线、读数改成倒计时，用户不会在毫无预告的情况下被切走。
 */
export function isSegmentEndingSoon(item: RecommendationFeedItem, isActive: boolean, currentTime: number) {
  if (!isActive) return false;
  const remaining = item.endTime - currentTime;
  return remaining > 0 && remaining <= 3;
}

export function trackPendingRequest(pending: Set<number>, requestId: number) {
  pending.add(requestId);
  return pending.size;
}

export function finishPendingRequest(pending: Set<number>, requestId: number) {
  pending.delete(requestId);
  return pending.size;
}

export function RecommendationFeedSection({ active, analysis, onActiveTitleChange, onAnalysisStateChange, onControlAnalysis, onRetryRecommendationFailures, backgroundTasks, theme, onToggleTheme, onClose, onOpenOriginal, blockedTags, hiddenTagKeys, onRestoreBlockedTags, onTagsDismissed, volume, isMuted, onVolumeChange, onSetMuted }: RecommendationFeedSectionProps) {
  const [isBlockedPanelOpen, setIsBlockedPanelOpen] = useState(false);
  const [isAnalysisPanelOpen, setIsAnalysisPanelOpen] = useState(false);
  const [items, setItems] = useState<RecommendationFeedItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [feedFilter, setFeedFilter] = useState<RecommendationFeedFilter>(readStoredFeedFilter);
  // 只删了"默认静音"这条规格：默认按播放器音量出声，音量条与 M 快捷键照旧保留。
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [analysisQueued, setAnalysisQueued] = useState(0);
  const [openDismissId, setOpenDismissId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 当前条目的舞台，用来实测宽度把悬停缩略图夹在画面内。 */
  const activeStageRef = useRef<HTMLDivElement | null>(null);
  const stageObserverRef = useRef<ResizeObserver | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());
  const requestIdRef = useRef(0);
  const pendingLoadRequestIdsRef = useRef(new Set<number>());
  const lastQueuedRef = useRef<number | null>(null);
  const completedItemIdsRef = useRef(new Set<string>());
  const skippedItemIdsRef = useRef(new Set<string>());
  const previousActiveIndexRef = useRef(0);
  const sessionSeedRef = useRef("");
  const seenItemIdsRef = useRef(new Set<string>());
  const activeItem = items[activeIndex] ?? null;

  /**
   * 进度条悬停缩略图：与主播放器共用同一套取帧逻辑（隐藏 video 定位后画到 canvas）。
   * 这里合成一个只带 id/url 的来源对象——推荐流条目不是播放器的 VideoItem，
   * 取帧只关心"有没有可 seek 的媒体 URL"和"换片后要清旧帧"。
   */
  const previewSource = useMemo(
    () => (activeItem ? { id: activeItem.id, url: activeItem.playbackUrl } : null),
    [activeItem?.id, activeItem?.playbackUrl],
  );
  const {
    hideTimelinePreview,
    stopTimelineDragPreview,
    timelinePreview,
    updateTimelinePreviewFromTime,
  } = useTimelinePreviewController({
    currentVideo: previewSource,
    duration: activeItem?.duration ?? 0,
    isPrivacyMode: false,
    previewCanvasRef,
    previewVideoRef,
    // 悬停位置由进度条换算成时间后直接给出，控制器不需要再按 clientX 量轨道。
    timelineRef: emptyTimelineRef,
  });

  /**
   * 悬停槽位：先把"悬停时间占片段的比例"换算成像素，再按缩略图半宽夹进舞台，
   * 让缩略图既跟着鼠标走、又不会在两端被舞台裁掉。
   *
   * 这里直接算最终像素值，不走 `--preview-left` + CSS `clamp()`：
   * 自定义属性参与 `clamp()`/`calc()` 的替换结果会让整条 `left` 失效回落成 `auto`，
   * 缩略图就会固定贴在舞台某一侧（实测就是这个问题）。
   */
  const measureStage = useCallback((element: HTMLDivElement | null) => {
    stageObserverRef.current?.disconnect();
    activeStageRef.current = element;
    if (!element) return;
    setStageWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setStageWidth(element.clientWidth));
    observer.observe(element);
    stageObserverRef.current = observer;
  }, []);
  /** 悬停槽位（像素）：舞台宽度取"实测值优先，state 兜底"，避免首帧还没测到宽度时贴边。 */
  const resolvePreviewLeft = useCallback((time: number) => {
    if (!activeItem) return 0;
    const width = activeStageRef.current?.clientWidth || stageWidth;
    const ratio = clampPercent(((time - activeItem.startTime) / Math.max(0.1, activeItem.endTime - activeItem.startTime)) * 100);
    if (!width || width < PREVIEW_HALF_WIDTH * 2 + 12) return (ratio / 100) * width;
    const desired = (ratio / 100) * width;
    const half = Math.min(PREVIEW_HALF_WIDTH, width * 0.45) + 6;
    return Math.max(half, Math.min(width - half, desired));
  }, [activeItem, stageWidth]);
  const previewLeft = useMemo(
    () => resolvePreviewLeft(timelinePreview.time),
    [resolvePreviewLeft, timelinePreview.time],
  );

  // 隐藏取帧器的片源跟随当前片段：条目一换就接管，悬停取到的永远是这一段的帧。
  const previewSourceUrlRef = useRef("");
  previewSourceUrlRef.current = previewSource?.url ?? "";
  useEffect(() => {
    const previewVideo = previewVideoRef.current;
    const url = previewSourceUrlRef.current;
    if (!previewVideo || !url || previewVideo.getAttribute("src") === url) return;
    previewVideo.src = url;
  }, [previewSource?.url]);

  const loadPage = useCallback(async (cursor?: string | null, append = false) => {
    if (pendingLoadRequestIdsRef.current.size) return;
    const requestId = ++requestIdRef.current;
    setIsLoading(trackPendingRequest(pendingLoadRequestIdsRef.current, requestId) > 0);
    setError("");
    try {
      const response = await loadRecommendationFeed(cursor, sessionSeedRef.current, feedFilter);
      if (requestId !== requestIdRef.current) return;
      if (!append) seenItemIdsRef.current.clear();
      const nextItems = stripHiddenFeedTags(response.items, hiddenTagKeys).filter((item) => {
        if (seenItemIdsRef.current.has(item.id)) return false;
        seenItemIdsRef.current.add(item.id);
        return true;
      });
      setItems((current) => append ? [...current, ...nextItems] : nextItems);
      setNextCursor(response.nextCursor);
      setAnalysisQueued(response.analysis.queued);
      onAnalysisStateChange(response.analysis);
      if (!append) setActiveIndex(0);
    } catch (loadError) {
      if (requestId === requestIdRef.current) {
        setError(loadError instanceof Error ? loadError.message : "推荐流加载失败。");
      }
    } finally {
      setIsLoading(finishPendingRequest(pendingLoadRequestIdsRef.current, requestId) > 0);
    }
  }, [onAnalysisStateChange, hiddenTagKeys, feedFilter]);

  // 后台分析完成后，把当前页里仍是兜底的条目按 videoId 原位替换为正式片段；
  // 不重置 activeIndex，也不改动列表长度，避免打断用户正在看的位置。
  const refreshCurrentPage = useCallback(async () => {
    const cursor = String(Math.floor(activeIndex / FEED_PAGE_SIZE) * FEED_PAGE_SIZE);
    const requestId = ++requestIdRef.current;
    try {
      const response = await loadRecommendationFeed(cursor, sessionSeedRef.current, feedFilter);
      if (requestId !== requestIdRef.current) return;
      const visibleItems = stripHiddenFeedTags(response.items, hiddenTagKeys);
      setItems((current) => current.map((existing) => {
        // 只升级仍是兜底的条目：已经拿到正式片段的条目保持不动。
        // 服务端会避开"本会话已经播过的窗口"重新轮换，若不设这道闸，刷新会把看完/略过的条目换成另一段。
        if (existing.duration > 0 && existing.source !== "fallback") return existing;
        const fresh = visibleItems.find((item) => item.id === existing.id);
        return fresh ?? existing;
      }));
    } catch {
      // 刷新失败保留现有条目，等待下一次轮询。
    }
  }, [activeIndex, hiddenTagKeys, feedFilter]);

  useEffect(() => {
    if (!active) return;
    requestIdRef.current += 1;
    pendingLoadRequestIdsRef.current.clear();
    setIsLoading(false);
    sessionSeedRef.current = crypto.randomUUID();
    seenItemIdsRef.current.clear();
    setItems([]);
    setNextCursor(null);
    setActiveIndex(0);
    lastQueuedRef.current = null;
    scrollRef.current?.scrollTo({ top: 0 });
    void loadPage(null, false);
    // active 与筛选都是"重新取流"的边界；loadPage 故意不放进依赖，避免 loading 状态变化把列表重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, feedFilter]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timerId: number | null = null;
    function schedule() {
      // 页面不可见时停下（回到可见立刻补一次）：刷片状态 3 秒一跳，后台标签页不该继续全速打接口。
      const delay = resolvePollingDelayMs({ visible: isDocumentVisible(), visibleMs: 3_000 });
      if (delay === null || cancelled) return;
      timerId = window.setTimeout(() => { void poll(); }, delay);
    }
    async function poll() {
      timerId = null;
      try {
        const status = await loadRecommendationFeedStatus();
        if (cancelled) return;
        setAnalysisQueued(status.queued);
        onAnalysisStateChange(status);
        const last = lastQueuedRef.current;
        lastQueuedRef.current = status.queued;
        // 队列从非空变为清空，说明本轮兜底条目基本都有正式片段了，刷新当前页替换。
        if (last != null && last > 0 && status.queued === 0) void refreshCurrentPage();
      } catch {
        // 读不到状态不该让轮询停摆，也不该清掉已有状态：按节奏重试即可。
      }
      schedule();
    }
    const onVisibilityChange = () => {
      if (isDocumentVisible() && timerId === null && !cancelled) void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, onAnalysisStateChange, refreshCurrentPage]);

  useEffect(() => {
    onActiveTitleChange(active ? activeItem?.title ?? "刷片" : "");
  }, [active, activeItem?.title, onActiveTitleChange]);

  useEffect(() => {
    const previousIndex = previousActiveIndexRef.current;
    previousActiveIndexRef.current = activeIndex;
    if (previousIndex === activeIndex) return;
    const previous = items[previousIndex];
    if (!previous || completedItemIdsRef.current.has(previous.id) || skippedItemIdsRef.current.has(previous.id)) return;
    skippedItemIdsRef.current.add(previous.id);
    void sendRecommendationFeedback(previous.videoId, "skip", previous.startTime).catch(() => undefined);
  }, [activeIndex, items]);

  useEffect(() => {
    videoRefs.current.forEach((video, id) => {
      const shouldPlay = active && id === activeItem?.id;
      video.playbackRate = playbackRate;
      setNormalizedMediaVolume(video, volume, isMuted);
      if (shouldPlay) {
        if (video.readyState >= HTMLMediaElement.HAVE_METADATA && activeItem && (video.currentTime < activeItem.startTime || video.currentTime >= activeItem.endTime)) {
          video.currentTime = activeItem.startTime;
        }
        void video.play().catch(() => undefined);
      } else {
        video.pause();
      }
    });
  }, [active, activeItem, isMuted, playbackRate, volume]);

  useEffect(() => {
    if (!active || !nextCursor || activeIndex < items.length - 3 || isLoading) return;
    void loadPage(nextCursor, true);
  }, [active, activeIndex, isLoading, items.length, loadPage, nextCursor]);

  useLayoutEffect(() => {
    const overflow = items.length - MAX_RETAINED_ITEMS;
    if (overflow <= 0) return;
    const scroll = scrollRef.current;
    const viewport = scroll?.clientHeight || 1;
    previousActiveIndexRef.current = Math.max(0, previousActiveIndexRef.current - overflow);
    setItems((current) => current.slice(Math.max(0, current.length - MAX_RETAINED_ITEMS)));
    setActiveIndex((index) => Math.max(0, index - overflow));
    scroll?.scrollTo({ top: Math.max(0, scroll.scrollTop - overflow * viewport) });
  }, [items.length]);

  useEffect(() => {
    if (activeIndex < items.length) return;
    setActiveIndex(Math.max(0, items.length - 1));
  }, [activeIndex, items.length]);

  // 切换条目时收起"不感兴趣"菜单与两个浮层，避免它们悬在错误的卡片上。
  useEffect(() => {
    setOpenDismissId(null);
    setIsAnalysisPanelOpen(false);
  }, [activeIndex]);

  const moveTo = useCallback((index: number) => {
    const nextIndex = Math.max(0, Math.min(items.length - 1, index));
    scrollRef.current?.scrollTo({ top: nextIndex * (scrollRef.current.clientHeight || 1), behavior: "smooth" });
    setActiveIndex(nextIndex);
  }, [items.length]);

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate((current) => getNextPlaybackRate(current, rates));
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    // 取消静音时若音量恰好是 0，先给回默认音量，否则"开启声音"之后仍然没声音。
    if (!nextMuted && volume === 0) onVolumeChange(0.8);
    onSetMuted(nextMuted);
  }, [isMuted, onSetMuted, onVolumeChange, volume]);

  const changeFeedFilter = useCallback((nextFilter: RecommendationFeedFilter) => {
    setFeedFilter(nextFilter);
    try {
      window.localStorage.setItem(FEED_FILTER_STORAGE_KEY, nextFilter);
    } catch {
      // 隐私模式/存储禁用时只是不记忆筛选，不影响本次使用。
    }
  }, []);

  const togglePlayActive = useCallback(() => {
    if (!activeItem) return;
    const video = videoRefs.current.get(activeItem.id);
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }, [activeItem]);

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingTarget = Boolean(target
        && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable));
      if (isTypingTarget) return;
      if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        moveTo(activeIndex + 1);
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        moveTo(activeIndex - 1);
      } else if (event.key === " ") {
        // 焦点在按钮上时把空格让给按钮本身（触发点击），不劫持。
        if (target?.tagName === "BUTTON") return;
        event.preventDefault();
        togglePlayActive();
      } else if (event.key === "m" || event.key === "M") {
        toggleMute();
      } else if (event.key === "s" || event.key === "S") {
        cyclePlaybackRate();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, activeIndex, cyclePlaybackRate, moveTo, toggleMute, togglePlayActive]);

  const progress = activeItem
    ? Math.max(0, Math.min(1, (currentTime - activeItem.startTime) / Math.max(1, activeItem.endTime - activeItem.startTime)))
    : 0;
  const playbackRateOptions = useMemo(() => createRateSelectOptions(createPlaybackRateOptions(playbackRate)), [playbackRate]);
  const positionLabel = useMemo(() => items.length ? `${activeIndex + 1} / ${items.length}${nextCursor ? "+" : ""}` : "", [activeIndex, items.length, nextCursor]);
  /** 齿孔轨一格代表本页的一条：页内下标与"刷过/当前/未到"三态都在这里定。 */
  const pageStart = Math.floor(activeIndex / FEED_PAGE_SIZE) * FEED_PAGE_SIZE;
  const pageEnd = Math.min(items.length, pageStart + FEED_PAGE_SIZE);

  // 头部只报告真实状态：暂停、让路原因、待分析数量都要说得出为什么，不能只显示一句"片段已就绪"。
  const analysisPaused = Boolean(analysis?.paused);
  const analysisHasWork = Boolean(analysis?.analyzing || analysis?.queued || analysis?.upgrade);
  const analysisYieldReason = analysis?.yieldReason ?? "";
  const canStartUpgrade = !analysisHasWork && !analysisPaused && (analysis?.outdated ?? 0) > 0;
  // 全库升级是一条长尾：只说"后台分析 N 部"看不出还要多久，把 done/total 一起报出来。
  const analysisUpgradeLabel = analysis?.upgrade
    ? `全库升级 ${analysis.upgrade.done}/${analysis.upgrade.total}`
    : "";
  const analysisState = analysisPaused
    ? `${analysisUpgradeLabel ? `${analysisUpgradeLabel} · ` : ""}分析已暂停`
    : analysisYieldReason
      ? YIELD_REASON_LABELS[analysisYieldReason]
      : analysisQueued
        ? <><LoaderCircle className="spin-icon" size={14} /> {analysisUpgradeLabel || `待分析 ${analysisQueued} 部`}{analysisUpgradeLabel ? ` · 剩余 ${analysisQueued} 部` : ""}</>
        : canStartUpgrade
          ? `${analysis?.outdated ?? 0} 部还没有片段池`
          : "片段已就绪";
  /** 信息轨只放"此刻该点的那一个"动作：取消与重试留在分析面板里。 */
  const primaryAnalysisAction = canStartUpgrade
    ? { label: `升级全库片段（${analysis?.outdated ?? 0} 部）`, run: () => onControlAnalysis("upgrade") }
    : analysisPaused
      ? { label: "继续分析", run: () => onControlAnalysis("resume") }
      : analysisHasWork
        ? { label: "暂停分析", run: () => onControlAnalysis("pause") }
        : null;
  const analysisWorkingLabel = analysisPaused
    ? "已暂停，队列原样保留"
    : analysisYieldReason
      ? `${YIELD_REASON_LABELS[analysisYieldReason]}，队列原样保留`
      : analysis?.analyzing
        ? `正在分析${analysis.active?.[0]?.title ? `「${analysis.active[0].title}」` : ""}（并发 2）`
        : "空闲";

  const dismiss = useCallback((item: RecommendationFeedItem) => {
    void sendRecommendationFeedback(item.videoId, "dismiss").catch(() => undefined);
    setOpenDismissId(null);
    setItems((current) => current.filter((candidate) => candidate.videoId !== item.videoId));
  }, []);

  /** 不感兴趣：这类标签 —— 屏蔽当前影片及其全部标签，其他带同标签的影片也不再推荐。 */
  const dismissTags = useCallback((item: RecommendationFeedItem) => {
    const tags = item.tags.filter(Boolean);
    void sendRecommendationFeedback(item.videoId, "dismiss", undefined, { scope: "tags", tags }).catch(() => undefined);
    setOpenDismissId(null);
    setItems((current) => current.filter((candidate) => candidate.videoId !== item.videoId));
    // 这是写进 settings 的全局黑名单：必须让用户知道，并给一次就地撤销。
    onTagsDismissed(tags);
  }, [onTagsDismissed]);

  const toggleFavorite = useCallback((item: RecommendationFeedItem) => {
    const nextValue = !item.isFavorite;
    // 乐观更新：先改本地状态，接口失败再回滚，避免刷片节奏被网络打断。
    setItems((current) => current.map((candidate) =>
      candidate.videoId === item.videoId ? { ...candidate, isFavorite: nextValue } : candidate));
    void savePlayerFavorite(item.videoId, nextValue).catch(() => {
      setItems((current) => current.map((candidate) =>
        candidate.videoId === item.videoId ? { ...candidate, isFavorite: !nextValue } : candidate));
    });
  }, []);

  const finishItem = useCallback((item: RecommendationFeedItem) => {
    if (!completedItemIdsRef.current.has(item.id)) {
      completedItemIdsRef.current.add(item.id);
      void sendRecommendationFeedback(item.videoId, "complete", item.startTime).catch(() => undefined);
    }
    if (activeIndex < items.length - 1) moveTo(activeIndex + 1);
  }, [activeIndex, items.length, moveTo]);

  /**
   * 换一段：同一部影片内轮换片段池，不把「这段不好」记成「这部不好」。
   * 服务端把池随条目一起下发；这里只替换当前条目的时间窗，并记一条 swap 曝光，
   * 下次轮换会避开刚看过的窗口。池里只有一段时按钮禁用，不假装能换。
   */
  const swapSegment = useCallback((item: RecommendationFeedItem) => {
    const pool = item.segments?.filter((segment) => segment.endTime > segment.startTime) ?? [];
    if (pool.length < 2) return;
    const currentIndex = Math.max(0, item.segmentIndex ?? 0);
    const nextIndex = (currentIndex + 1) % pool.length;
    const next = pool[nextIndex];
    if (!next) return;
    void sendRecommendationFeedback(item.videoId, "swap", item.startTime).catch(() => undefined);
    setItems((current) => current.map((candidate) => candidate.id === item.id
      ? {
          ...candidate,
          id: `${item.videoId}@swap-${Date.now()}-${nextIndex}`,
          startTime: next.startTime,
          endTime: next.endTime,
          source: next.source,
          reasons: next.reasons,
          segmentIndex: nextIndex,
          segmentCount: pool.length,
        }
      : candidate));
    setCurrentTime(next.startTime);
  }, []);

  return (
    <section className="recommendation-feed" hidden={!active} aria-label="刷片推荐流">
      <header className="recommendation-feed-header">
        <button className="icon-button" type="button" onClick={onClose} title="返回首页" aria-label="返回首页"><ArrowLeft size={18} /></button>
        <div>
          <strong title={activeItem?.title}>{activeItem?.title ?? "刷片"}</strong>
          <span>{positionLabel || "正在准备"}</span>
        </div>
        <p>
          <span className="recommendation-feed-analysis-state">{analysisState}</span>
          {primaryAnalysisAction ? (
            <button type="button" className="secondary-button is-primary" onClick={primaryAnalysisAction.run}>
              {primaryAnalysisAction.label}
            </button>
          ) : null}
          {/* "这类标签"写的是全局黑名单：屏蔽了什么必须看得见，也要能恢复。 */}
          {blockedTags.length ? (
            <button
              type="button"
              className="secondary-button"
              aria-expanded={isBlockedPanelOpen}
              onClick={() => {
                setIsBlockedPanelOpen((isOpen) => !isOpen);
                setIsAnalysisPanelOpen(false);
              }}
            >
              已屏蔽 {blockedTags.length}<span className="recommendation-feed-blocked-unit"> 个标签</span>
            </button>
          ) : null}
          <button
            type="button"
            className="icon-button"
            aria-expanded={isAnalysisPanelOpen}
            aria-label="分析状态与失败项"
            title="分析状态与失败项"
            onClick={() => {
              setIsAnalysisPanelOpen((isOpen) => !isOpen);
              setIsBlockedPanelOpen(false);
            }}
          >⋯</button>
        </p>
        {/* 隐藏顶栏的代价由这里补上：后台任务（含投屏/画中画会话）与主题切换保持可达，且沿用全局控件与分组。 */}
        <div className="recommendation-feed-tools">
          <div className="top-management-tools">
            <BackgroundTasksEntry backgroundTasks={backgroundTasks} />
          </div>
          <div className="top-utility-tools">
            <ThemeToggleButton theme={theme} onToggleTheme={onToggleTheme} />
          </div>
        </div>
      </header>

      <div className="recommendation-feed-filters" role="group" aria-label="刷片筛选">
        <span className="recommendation-feed-filter-label">筛选</span>
        {FEED_FILTER_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={feedFilter === option.value ? "is-active" : undefined}
            aria-pressed={feedFilter === option.value}
            onClick={() => changeFeedFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {/*
        分析面板：把 status 接口的每个数字都说清楚（分子分母、失败、读不到、让路原因），
        并给暂停/继续/取消/重试/升级的出口。这几个动作与后台任务卡片、命令面板共用同一份 App 实现。
      */}
      {isAnalysisPanelOpen ? (
        <div className="recommendation-feed-analysis-panel" role="group" aria-label="片段分析状态">
          <p className="recommendation-feed-analysis-title">片段分析</p>
          <dl className="recommendation-feed-analysis-rows">
            <div><dt>进行中</dt><dd>{analysisWorkingLabel}</dd></div>
            <div><dt>已完成</dt><dd>{analysis?.analyzed ?? 0} 部拿到了片段池</dd></div>
            <div><dt>待分析</dt><dd>{analysis?.outdated ?? 0} 部（含从未分析过的）</dd></div>
            <div><dt>失败</dt><dd>{(analysis?.failed ?? 0) > 0 ? `${analysis?.failed} 部 · 1 小时后自动重试` : "没有失败项"}</dd></div>
            <div><dt>读不到</dt><dd>{(analysis?.unavailable ?? 0) > 0 ? `${analysis?.unavailable} 部 · 目录未绑定本机路径，重试不会成功` : "没有读不到的影片"}</dd></div>
            {analysis?.upgrade ? <div><dt>升级</dt><dd>{analysis.upgrade.done} / {analysis.upgrade.total}</dd></div> : null}
          </dl>
          <div className="recommendation-feed-analysis-actions">
            {(analysis?.failed ?? 0) > 0 ? (
              <button type="button" className="secondary-button" onClick={onRetryRecommendationFailures}>立即重试失败项</button>
            ) : null}
            {analysisPaused ? (
              <button type="button" className="secondary-button" onClick={() => onControlAnalysis("resume")}>继续分析</button>
            ) : analysisHasWork ? (
              <button type="button" className="secondary-button" onClick={() => onControlAnalysis("pause")}>暂停分析</button>
            ) : null}
            {analysisHasWork ? (
              <button type="button" className="secondary-button" onClick={() => onControlAnalysis("cancel")}>取消分析</button>
            ) : null}
            {canStartUpgrade ? (
              <button type="button" className="secondary-button" onClick={() => onControlAnalysis("upgrade")}>
                升级全库片段（{analysis?.outdated ?? 0} 部）
              </button>
            ) : null}
            <button type="button" className="secondary-button" onClick={() => setIsAnalysisPanelOpen(false)}>收起</button>
          </div>
        </div>
      ) : null}

      {isBlockedPanelOpen && blockedTags.length ? (
        <div className="recommendation-feed-blocked-panel" role="group" aria-label="已屏蔽的标签">
          <p>带这些标签的影片不会再进入推荐流（点击"恢复"即可重新推荐）：</p>
          <div className="recommendation-feed-blocked-tags">
            {blockedTags.map((tag) => (
              <span key={tag} className="recommendation-feed-blocked-tag">
                {tag}
                <button type="button" onClick={() => onRestoreBlockedTags([tag])} aria-label={`恢复标签 ${tag}`}>恢复</button>
              </span>
            ))}
          </div>
          {blockedTags.length > 1 ? (
            <button type="button" className="secondary-button" onClick={() => onRestoreBlockedTags(blockedTags)}>
              全部恢复
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="recommendation-feed-state">
          <strong>推荐流暂时无法加载</strong><span>{error}</span>
          <button type="button" className="primary-button" onClick={() => void loadPage(null, false)}>重新加载</button>
          <button type="button" className="secondary-button" onClick={onClose}>返回首页</button>
        </div>
      ) : !items.length ? (
        <div className="recommendation-feed-state">
          {isLoading ? <LoaderCircle className="spin-icon" size={30} /> : <Film size={30} />}
          <strong>{isLoading ? "正在挑选片段" : feedFilter === "all" ? "媒体库里还没有影片" : "这个筛选下暂时没有影片"}</strong>
          <span>{isLoading ? "先从兜底片段开始，深度分析会在后台继续。" : feedFilter === "all" ? "请先向媒体库添加影片。" : "换一个筛选，或先把影片加入收藏/看到一半。"}</span>
          {isLoading ? null : feedFilter === "all" ? (
            <button type="button" className="secondary-button" onClick={onClose}>返回首页</button>
          ) : (
            <>
              <button type="button" className="primary-button" onClick={() => changeFeedFilter("all")}>查看全部</button>
              <button type="button" className="secondary-button" onClick={onClose}>返回首页</button>
            </>
          )}
        </div>
      ) : (
        <div
          className="recommendation-feed-scroll"
          ref={scrollRef}
          onScroll={(event) => {
            const viewport = event.currentTarget.clientHeight || 1;
            const index = Math.round(event.currentTarget.scrollTop / viewport);
            if (index !== activeIndex) setActiveIndex(Math.max(0, Math.min(items.length - 1, index)));
          }}
        >
          {items.map((item, index) => (
            <article className={`recommendation-feed-card${index === activeIndex ? " is-active" : ""}`} key={item.id} aria-current={index === activeIndex ? "true" : undefined}>
              <div
                ref={index === activeIndex ? measureStage : undefined}
                className={`recommendation-feed-stage ${index === activeIndex && timelinePreview.isVisible ? "preview-visible" : ""}`}
              >
                {/*
                  齿孔轨：一格一条，答"我刷到第几条"。只挂在当前条目上，
                  免得 40 张卡片各渲染 8 个按钮，把辅助技术的按钮清单淹掉。
                */}
                {index === activeIndex && pageEnd > pageStart ? (
                  <nav className="recommendation-feed-rail" aria-label="本页片段">
                    {items.slice(pageStart, pageEnd).map((candidate, offset) => {
                      const target = pageStart + offset;
                      const holeState = target === activeIndex ? "current" : target < activeIndex ? "past" : "upcoming";
                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          className={`recommendation-feed-rail-hole is-${holeState}`}
                          aria-current={target === activeIndex ? "true" : undefined}
                          aria-label={`第 ${target + 1} 条：${candidate.title}`}
                          title={`第 ${target + 1} 条 · ${candidate.title}`}
                          onClick={() => moveTo(target)}
                        />
                      );
                    })}
                  </nav>
                ) : null}

                <div className="recommendation-feed-frame">
                  {Math.abs(index - activeIndex) <= VIDEO_WINDOW_RADIUS ? (
                    <video
                      ref={(element) => {
                        if (element) videoRefs.current.set(item.id, element);
                        else videoRefs.current.delete(item.id);
                      }}
                      src={item.playbackUrl}
                      poster={item.thumbnailUrl}
                      preload={index === activeIndex ? "auto" : "metadata"}
                      playsInline
                      onLoadedMetadata={(event) => {
                        const video = event.currentTarget;
                        video.playbackRate = playbackRate;
                        const window = resolveSegmentWindow(item, video.duration);
                        video.currentTime = Math.min(window.start, Math.max(0, video.duration - 0.1));
                        // 把修正后的窗口持久化到条目上，让进度条与时间文案与实际播放一致。
                        if (window.start !== item.startTime || window.end !== item.endTime) {
                          setItems((current) => current.map((candidate) => candidate.id === item.id
                            ? { ...candidate, startTime: window.start, endTime: window.end, duration: video.duration }
                            : candidate));
                        }
                        if (index === activeIndex && active) void video.play().catch(() => undefined);
                      }}
                      onTimeUpdate={(event) => {
                        if (index !== activeIndex) return;
                        const video = event.currentTarget;
                        setCurrentTime(video.currentTime);
                        const window = resolveSegmentWindow(item, video.duration);
                        if (video.currentTime >= window.end - 0.15) finishItem(item);
                      }}
                      onEnded={() => finishItem(item)}
                      onClick={(event) => {
                        if (event.currentTarget.paused) void event.currentTarget.play().catch(() => undefined);
                        else event.currentTarget.pause();
                      }}
                    />
                  ) : item.thumbnailUrl ? (
                    <img className="recommendation-feed-poster" src={item.thumbnailUrl} alt="" loading="lazy" />
                  ) : (
                    <div className="recommendation-feed-poster" aria-hidden="true" />
                  )}
                </div>

                {/* 边码 + 双量规：段内可拖拽，全片只看窗口位置（时长没读到就不画）。 */}
                <div className="recommendation-feed-ruler">
                  <div className="recommendation-feed-edgecode">
                    <span>{formatTime(item.startTime)}</span>
                    <span className="recommendation-feed-edgecode-arrow" aria-hidden="true">▸</span>
                    <span>{formatTime(item.endTime)}</span>
                    <span className="recommendation-feed-segment-length" title={segmentDurationLabel(item.startTime, item.endTime)}>
                      {isSegmentEndingSoon(item, index === activeIndex, currentTime)
                        ? `即将换片 · 还剩 ${Math.max(1, Math.ceil(item.endTime - currentTime))} 秒`
                        : `段长 ${formatTime(item.endTime - item.startTime)}`}
                    </span>
                  </div>
                  <input
                    className={`recommendation-feed-progress${isSegmentEndingSoon(item, index === activeIndex, currentTime) ? " is-ending" : ""}`}
                    type="range"
                    min={item.startTime}
                    max={Math.max(item.startTime + 0.1, item.endTime)}
                    step="0.1"
                    value={index === activeIndex ? Math.max(item.startTime, Math.min(item.endTime, currentTime)) : item.startTime}
                    disabled={index !== activeIndex}
                    aria-label={`跳转片段进度：${formatTime(index === activeIndex ? currentTime : item.startTime)}`}
                    style={{ "--feed-progress": `${(index === activeIndex ? progress : 0) * 100}%` } as CSSProperties}
                    onChange={(event) => {
                      const nextTime = Number(event.currentTarget.value);
                      const video = videoRefs.current.get(item.id);
                      if (!video || !Number.isFinite(nextTime)) return;
                      video.currentTime = nextTime;
                      if (index === activeIndex) setCurrentTime(nextTime);
                    }}
                    onPointerMove={(event) => {
                      if (index !== activeIndex) return;
                      // 悬停只预览、不 seek：真实跳转仍交给拖动/点击进度条。
                      const rect = event.currentTarget.getBoundingClientRect();
                      const ratio = rect.width ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0;
                      const video = videoRefs.current.get(item.id);
                      const sourceDuration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : item.duration;
                      // 进度条量的是片段窗口内的绝对时间，悬停时间必须按窗口换算：
                      // 直接乘整片时长会落到片段之外，缩略图被夹死在最左侧，取到的帧也不对。
                      updateTimelinePreviewFromTime(segmentTimeFromRatio(item, sourceDuration, ratio), false);
                    }}
                    onPointerDown={() => hideTimelinePreview()}
                    onPointerLeave={() => hideTimelinePreview()}
                    onPointerCancel={() => hideTimelinePreview()}
                    onPointerUp={() => stopTimelineDragPreview()}
                  />
                  <div className="recommendation-feed-film-gauge">
                    <span className="recommendation-feed-film-track">
                      <FilmWindow item={item} />
                    </span>
                    <span className="recommendation-feed-gauge-label">
                      {item.duration > 0 ? `全片 ${formatTime(item.duration)}` : "全片时长待读取"}
                    </span>
                  </div>
                </div>

                {index === activeIndex ? (
                  <output
                    className="recommendation-feed-preview"
                    style={{ left: `${previewLeft}px` }}
                    aria-hidden="true"
                  >
                    <span className="timeline-preview-frame">
                      {timelinePreview.imageUrl ? (
                        <img src={timelinePreview.imageUrl} alt="" draggable={false} />
                      ) : (
                        <span className="timeline-preview-placeholder">
                          {timelinePreview.isLoadingFrame ? "" : formatTime(timelinePreview.time)}
                        </span>
                      )}
                      <span className="timeline-preview-time">{formatTime(timelinePreview.time)}</span>
                    </span>
                  </output>
                ) : null}
              </div>

              <aside className="recommendation-feed-info">
                <div className="recommendation-feed-copy">
                  <h1>{item.title}</h1>
                  <p title={item.relativePath}>{item.relativePath}</p>
                  <div className="recommendation-feed-reasons">
                    <p className="recommendation-feed-reasons-title">
                      为什么是这一段
                      <span className={`recommendation-feed-reasons-source is-${item.source}`}>{SOURCE_LABELS[item.source] ?? item.source}</span>
                    </p>
                    {item.reasons.map((reason, reasonIndex) => (
                      <span key={reason} className={`recommendation-feed-reason${isPersonalReason(item, reasonIndex) ? " reason-personal" : ""}`}>
                        {isPersonalReason(item, reasonIndex) ? <Heart size={12} fill="currentColor" /> : null}
                        {reason}
                      </span>
                    ))}
                    {item.source === "fallback" ? (
                      <p className="recommendation-feed-reasons-note">这部还没分析完，先从片中取一段，深度分析会在后台继续。</p>
                    ) : null}
                  </div>
                  {item.tags.length ? <div className="recommendation-feed-tags">{item.tags.slice(0, 6).map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
                </div>

                <dl className="recommendation-feed-fields">
                  <div className="recommendation-feed-field">
                    <dt>位置</dt>
                    <dd>第 {index + 1} / {items.length}{nextCursor ? "+" : ""} 条</dd>
                  </div>
                  <div className="recommendation-feed-field">
                    <dt>本片</dt>
                    <dd title={typeof item.segmentCount === "number" && item.segmentCount > 1 ? `这部影片共有 ${item.segmentCount} 段可用片段，下次刷到会换一段` : undefined}>
                      {[
                        typeof item.segmentCount === "number" && item.segmentCount > 1 ? `第 ${(item.segmentIndex ?? 0) + 1} / ${item.segmentCount} 段` : "",
                        item.duration > 0 ? formatTime(item.duration) : "时长待读取",
                      ].filter(Boolean).join(" · ")}
                    </dd>
                  </div>
                  <div className="recommendation-feed-field">
                    <dt>你看过</dt>
                    <dd className={`is-view-${item.viewState ?? "untouched"}`}>{viewStateLabel(item)}</dd>
                  </div>
                  {typeof item.rating === "number" ? (
                    <div className="recommendation-feed-field">
                      <dt>评分</dt>
                      <dd className="is-rating"><Star size={12} fill="currentColor" aria-hidden="true" />{item.rating} / 10</dd>
                    </div>
                  ) : null}
                </dl>

                <label className="recommendation-feed-volume">
                  <Volume2 size={17} aria-hidden="true" />
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={volume}
                    aria-label="刷片音量"
                    onChange={(event) => {
                      const nextVolume = Number(event.currentTarget.value);
                      if (Number.isFinite(nextVolume)) onVolumeChange(nextVolume);
                    }}
                  />
                  <span>{Math.round(volume * 100)}%</span>
                </label>

                <div className="recommendation-feed-actions">
                  <div className="recommendation-feed-actions-row">
                    <button
                      type="button"
                      className={`recommendation-feed-favorite${item.isFavorite ? " active" : ""}`}
                      aria-pressed={item.isFavorite}
                      onClick={() => toggleFavorite(item)}
                    >
                      <Star size={18} fill={item.isFavorite ? "currentColor" : "none"} />{item.isFavorite ? "已收藏" : "收藏"}
                    </button>
                    <div className="recommendation-feed-rate">
                      <select
                        value={playbackRate}
                        aria-label="刷片倍速"
                        title="刷片倍速（快捷键 S 循环切换）"
                        onChange={(event) => {
                          const nextRate = Number(event.currentTarget.value);
                          if (Number.isFinite(nextRate) && nextRate > 0) setPlaybackRate(nextRate);
                        }}
                      >
                        {playbackRateOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </div>
                    <button
                      type="button"
                      aria-pressed={isMuted}
                      onClick={toggleMute}
                    >
                      {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}{isMuted ? "开启声音" : "静音"}
                    </button>
                  </div>
                  <div className="recommendation-feed-actions-row recommendation-feed-nav-row">
                    <button
                      type="button"
                      className="recommendation-feed-swap"
                      onClick={() => swapSegment(item)}
                      disabled={(item.segments?.length ?? 0) < 2}
                      title={(item.segments?.length ?? 0) < 2 ? "这部影片只有一个可用片段" : "换这部影片的另一段"}
                    >
                      <RefreshCw size={17} />换一段
                    </button>
                    <button
                      type="button"
                      className="recommendation-feed-next"
                      onClick={() => moveTo(index + 1)}
                      disabled={index >= items.length - 1 && !nextCursor}
                    >
                      <SkipForward size={18} />下一条
                    </button>
                  </div>
                  <div className="recommendation-feed-actions-row recommendation-feed-ghost-row">
                    <button type="button" className="recommendation-feed-ghost" onClick={() => onOpenOriginal({
                      videoId: item.videoId,
                      title: item.title,
                      relativePath: item.relativePath,
                      mediaRootId: item.mediaRootId,
                      playbackUrl: item.playbackUrl,
                      thumbnailUrl: item.thumbnailUrl,
                      duration: item.duration,
                    }, originalEntryTime(item, index === activeIndex, currentTime))}><Play size={16} />看原片</button>
                    {openDismissId === item.id ? (
                      <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss" title="收起" onClick={() => setOpenDismissId(null)}><X size={16} />收起</button>
                    ) : (
                      <button
                        type="button"
                        className="recommendation-feed-ghost recommendation-feed-dismiss"
                        title="不感兴趣"
                        onClick={() => setOpenDismissId(item.id)}
                      ><X size={16} />不感兴趣</button>
                    )}
                  </div>
                  {/*
                    "不感兴趣"的两个选项代价不同：这部片只影响自己，"这类标签"写的是全局黑名单，
                    必须把后果与恢复入口写在按钮旁边，不能只给两个同样形状的词。
                  */}
                  {openDismissId === item.id ? (
                    <div className="recommendation-feed-dismiss-menu" role="group" aria-label="不再推荐">
                      <p className="recommendation-feed-dismiss-title">不再推荐</p>
                      <button
                        type="button"
                        className="recommendation-feed-ghost recommendation-feed-dismiss is-option"
                        onClick={() => dismiss(item)}
                      >
                        <span className="recommendation-feed-dismiss-label"><X size={16} />这部片</span>
                        <small>只影响这一部</small>
                      </button>
                      <button
                        type="button"
                        className="recommendation-feed-ghost recommendation-feed-dismiss is-option is-global"
                        disabled={!item.tags.length}
                        onClick={() => dismissTags(item)}
                      >
                        <span className="recommendation-feed-dismiss-label"><X size={16} />这类标签</span>
                        <small>{item.tags.length ? "会把带这些标签的影片一起排除，可在顶部「已屏蔽」里恢复" : "这部片没有标签可选"}</small>
                      </button>
                      <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss-cancel" onClick={() => setOpenDismissId(null)}>取消</button>
                    </div>
                  ) : null}
                </div>
                <p className="recommendation-feed-shortcuts">
                  <span><kbd>↑↓</kbd>换条</span>
                  <span><kbd>空格</kbd>暂停</span>
                  <span><kbd>M</kbd>静音</span>
                  <span><kbd>S</kbd>倍速</span>
                  <span>进度条悬停看帧</span>
                </p>
              </aside>
            </article>
          ))}
        </div>
      )}

      {/*
        进度条悬停缩略图的取帧器：隐藏 video 负责 seek，canvas 负责定帧。
        两个元素只挂一份，跟随当前片段换源；取帧逻辑与主播放器共用 useTimelinePreviewController。
      */}
      <video
        ref={previewVideoRef}
        className="timeline-preview-video"
        muted
        preload="metadata"
        playsInline
        disablePictureInPicture
        tabIndex={-1}
      />
      <canvas ref={previewCanvasRef} className="timeline-preview-canvas" width={192} height={108} />
    </section>
  );
}
