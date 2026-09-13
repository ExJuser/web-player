import { ArrowLeft, Film, Heart, LoaderCircle, Play, SkipForward, Star, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { formatTime } from "./playerFormatUtils";
import { savePlayerFavorite } from "./playerStorage";
import type { HomeMediaMode } from "./playerTypes";
import {
  loadRecommendationFeed,
  loadRecommendationFeedStatus,
  sendRecommendationFeedback,
  type RecommendationAnalysisAction,
  type RecommendationAnalysisState,
  type RecommendationFeedItem,
  type RecommendationOpenVideo,
} from "./recommendationFeedClient";
import {
  isPersonalReason,
  originalEntryTime,
  resolveSegmentWindow,
  segmentDurationLabel,
  viewStateLabel,
} from "./recommendationFeedWindow";

type RecommendationFeedSectionProps = {
  active: boolean;
  mode: HomeMediaMode;
  modeLabel: string;
  /** 服务端分析状态（App 统一持有）：页面头部要显示暂停/让路原因与升级入口。 */
  analysis: RecommendationAnalysisState | null;
  onClose: () => void;
  onActiveTitleChange: (title: string) => void;
  onAnalysisStateChange: (state: RecommendationAnalysisState) => void;
  onControlAnalysis: (action: RecommendationAnalysisAction) => void;
  onOpenOriginal: (video: RecommendationOpenVideo, startTime: number) => void;
  /** 当前被"不感兴趣：这类标签"屏蔽的标签（全局黑名单），用于就地管理。 */
  blockedTags: string[];
  onRestoreBlockedTags: (tags: string[]) => void;
  /** "这类标签"生效后通知 App：弹一次带"撤销"的提示条。 */
  onTagsDismissed: (tags: string[]) => void;
};

const MAX_RETAINED_ITEMS = 40;
const VIDEO_WINDOW_RADIUS = 2;
const FEED_PAGE_SIZE = 8;

export function trackPendingRequest(pending: Set<number>, requestId: number) {
  pending.add(requestId);
  return pending.size;
}

export function finishPendingRequest(pending: Set<number>, requestId: number) {
  pending.delete(requestId);
  return pending.size;
}

export function RecommendationFeedSection({ active, mode, modeLabel, analysis, onActiveTitleChange, onAnalysisStateChange, onControlAnalysis, onClose, onOpenOriginal, blockedTags, onRestoreBlockedTags, onTagsDismissed }: RecommendationFeedSectionProps) {
  const [isBlockedPanelOpen, setIsBlockedPanelOpen] = useState(false);
  const [items, setItems] = useState<RecommendationFeedItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [isMuted, setIsMuted] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [currentTime, setCurrentTime] = useState(0);
  const [analysisQueued, setAnalysisQueued] = useState(0);
  const [openDismissId, setOpenDismissId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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

  const loadPage = useCallback(async (cursor?: string | null, append = false) => {
    if (pendingLoadRequestIdsRef.current.size) return;
    const requestId = ++requestIdRef.current;
    setIsLoading(trackPendingRequest(pendingLoadRequestIdsRef.current, requestId) > 0);
    setError("");
    try {
      const response = await loadRecommendationFeed(mode, cursor, sessionSeedRef.current);
      if (requestId !== requestIdRef.current) return;
      if (!append) seenItemIdsRef.current.clear();
      const nextItems = response.items.filter((item) => {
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
  }, [mode, onAnalysisStateChange]);

  // 后台分析完成后，把当前页里仍是兜底的条目按 videoId 原位替换为正式片段；
  // 不重置 activeIndex，也不改动列表长度，避免打断用户正在看的位置。
  const refreshCurrentPage = useCallback(async () => {
    const cursor = String(Math.floor(activeIndex / FEED_PAGE_SIZE) * FEED_PAGE_SIZE);
    const requestId = ++requestIdRef.current;
    try {
      const response = await loadRecommendationFeed(mode, cursor, sessionSeedRef.current);
      if (requestId !== requestIdRef.current) return;
      setItems((current) => current.map((existing) => {
        // 只升级仍是兜底的条目：已经拿到正式片段的条目保持不动。
        // 服务端会避开"本会话已经播过的窗口"重新轮换，若不设这道闸，刷新会把看完/略过的条目换成另一段。
        if (existing.duration > 0 && existing.source !== "fallback") return existing;
        const fresh = response.items.find((item) => item.id === existing.id);
        return fresh ?? existing;
      }));
    } catch {
      // 刷新失败保留现有条目，等待下一次轮询。
    }
  }, [activeIndex, mode]);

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
    // mode is the reset boundary; loadPage intentionally stays out to avoid resetting after loading state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, mode]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const intervalId = window.setInterval(() => {
      void loadRecommendationFeedStatus()
        .then((status) => {
          if (cancelled) return;
          setAnalysisQueued(status.queued);
          onAnalysisStateChange(status);
          const last = lastQueuedRef.current;
          lastQueuedRef.current = status.queued;
          // 队列从非空变为清空，说明本轮兜底条目基本都有正式片段了，刷新当前页替换。
          if (last != null && last > 0 && status.queued === 0) void refreshCurrentPage();
        })
        .catch(() => undefined);
    }, 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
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
      video.muted = isMuted;
      video.volume = volume;
      if (shouldPlay) {
        if (video.readyState >= HTMLMediaElement.HAVE_METADATA && activeItem && (video.currentTime < activeItem.startTime || video.currentTime >= activeItem.endTime)) {
          video.currentTime = activeItem.startTime;
        }
        void video.play().catch(() => undefined);
      } else {
        video.pause();
      }
    });
  }, [active, activeItem, isMuted, volume]);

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

  // 切换条目时收起“不感兴趣”菜单，避免它悬在错误的卡片上。
  useEffect(() => {
    setOpenDismissId(null);
  }, [activeIndex]);

  const moveTo = useCallback((index: number) => {
    const nextIndex = Math.max(0, Math.min(items.length - 1, index));
    scrollRef.current?.scrollTo({ top: nextIndex * (scrollRef.current.clientHeight || 1), behavior: "smooth" });
    setActiveIndex(nextIndex);
  }, [items.length]);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    // 从静音恢复时若音量为 0，先给默认音量，避免"开启声音"后仍是 0。
    if (!nextMuted && volume === 0) setVolume(0.8);
    setIsMuted(nextMuted);
  }, [isMuted, volume]);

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
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, activeIndex, moveTo, togglePlayActive, toggleMute]);

  const progress = activeItem
    ? Math.max(0, Math.min(1, (currentTime - activeItem.startTime) / Math.max(1, activeItem.endTime - activeItem.startTime)))
    : 0;
  const positionLabel = useMemo(() => items.length ? `${activeIndex + 1} / ${items.length}${nextCursor ? "+" : ""}` : "", [activeIndex, items.length, nextCursor]);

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
    : analysisYieldReason === "cast-enhancement"
      ? "投屏画质增强进行中，分析让路"
      : analysisYieldReason === "playback"
      ? "正在播放，分析让路"
      : analysisYieldReason === "other-task"
        ? "其他任务进行中，分析让路"
        : analysisQueued
          ? <><LoaderCircle className="spin-icon" size={14} /> {analysisUpgradeLabel || `后台分析 ${analysisQueued} 部`}{analysisUpgradeLabel ? ` · 剩余 ${analysisQueued} 部` : ""}</>
          : canStartUpgrade
            ? `${analysis?.outdated ?? 0} 部还没拿到片段池`
            : "片段已就绪";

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

  return (
    <section className="recommendation-feed" hidden={!active} aria-label={`${modeLabel}刷片推荐流`}>
      <header className="recommendation-feed-header">
        <button className="recommendation-feed-back" type="button" onClick={onClose} aria-label="返回首页"><ArrowLeft size={20} /></button>
        <div>
          <strong title={activeItem?.title}>{activeItem?.title ?? "刷片"}</strong>
          <span>{modeLabel} · {positionLabel || "正在准备"}</span>
        </div>
        <p>
          {analysisState}
          {canStartUpgrade ? (
            <button type="button" className="recommendation-feed-analysis-button" onClick={() => onControlAnalysis("upgrade")}>
              升级全库片段（{analysis?.outdated ?? 0} 部）
            </button>
          ) : null}
          {analysisPaused || analysisHasWork ? (
            <button type="button" className="recommendation-feed-analysis-button" onClick={() => onControlAnalysis(analysisPaused ? "resume" : "pause")}>
              {analysisPaused ? "继续分析" : "暂停分析"}
            </button>
          ) : null}
          {analysisHasWork ? (
            <button type="button" className="recommendation-feed-analysis-button" onClick={() => onControlAnalysis("cancel")}>取消分析</button>
          ) : null}
          {/* "这类标签"写的是全局黑名单：屏蔽了什么必须看得见，也要能恢复。 */}
          {blockedTags.length ? (
            <button
              type="button"
              className="recommendation-feed-analysis-button"
              aria-expanded={isBlockedPanelOpen}
              onClick={() => setIsBlockedPanelOpen((isOpen) => !isOpen)}
            >
              已屏蔽 {blockedTags.length} 个标签
            </button>
          ) : null}
        </p>
      </header>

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
            <button type="button" className="recommendation-feed-analysis-button" onClick={() => onRestoreBlockedTags(blockedTags)}>
              全部恢复
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="recommendation-feed-state">
          <strong>推荐流暂时无法加载</strong><span>{error}</span>
          <button type="button" onClick={() => void loadPage(null, false)}>重新加载</button>
        </div>
      ) : !items.length ? (
        <div className="recommendation-feed-state">
          {isLoading ? <LoaderCircle className="spin-icon" size={30} /> : <Film size={30} />}
          <strong>{isLoading ? "正在挑选片段" : "当前模式还没有可推荐的影片"}</strong>
          <span>{isLoading ? "先返回人工高能和快速候选，深度分析会在后台继续。" : `请先向${modeLabel}媒体库添加影片。`}</span>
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
            <article className="recommendation-feed-card" key={item.id} aria-current={index === activeIndex ? "true" : undefined}>
              <div className="recommendation-feed-stage">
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
                    muted={isMuted}
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget;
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
                <input
                  className="recommendation-feed-progress"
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
                />
              </div>

              <aside className="recommendation-feed-info">
                <div className="recommendation-feed-count"><span>推荐片段</span><strong>{String(index + 1).padStart(2, "0")}</strong></div>
                <div className="recommendation-feed-copy">
                  <h1>{item.title}</h1>
                  <p title={item.relativePath}>{item.relativePath}</p>
                  <div className="recommendation-feed-meta">
                    <span className={`recommendation-feed-meta-chip status-${item.viewState ?? "untouched"}`}>{viewStateLabel(item)}</span>
                    {typeof item.rating === "number" ? (
                      <span className="recommendation-feed-meta-chip rating"><Star size={12} fill="currentColor" />{item.rating}/10</span>
                    ) : null}
                    {typeof item.segmentCount === "number" && item.segmentCount > 1 ? (
                      <span className="recommendation-feed-meta-chip segment" title={`这部影片共有 ${item.segmentCount} 段可用片段，下次刷到会换一段`}>
                        第 {(item.segmentIndex ?? 0) + 1}/{item.segmentCount} 段
                      </span>
                    ) : null}
                  </div>
                  <div className="recommendation-feed-reasons">
                    {item.reasons.map((reason, reasonIndex) => (
                      <span key={reason} className={`recommendation-feed-reason${isPersonalReason(item, reasonIndex) ? " reason-personal" : ""}`}>
                        {isPersonalReason(item, reasonIndex) ? <Heart size={12} fill="currentColor" /> : null}
                        {reason}
                      </span>
                    ))}
                    <span className="recommendation-feed-segment">{formatTime(item.startTime)} – {formatTime(item.endTime)} · {segmentDurationLabel(item.startTime, item.endTime)}</span>
                  </div>
                  {item.tags.length ? <div className="recommendation-feed-tags">{item.tags.slice(0, 6).map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
                </div>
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
                    <button
                      type="button"
                      onClick={toggleMute}
                    >
                      {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}{isMuted ? "开启声音" : "静音"}
                    </button>
                  </div>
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
                        setVolume(nextVolume);
                        setIsMuted(nextVolume === 0);
                      }}
                    />
                    <span>{Math.round(volume * 100)}%</span>
                  </label>
                  <button
                    type="button"
                    className="recommendation-feed-next"
                    onClick={() => moveTo(index + 1)}
                    disabled={index >= items.length - 1 && !nextCursor}
                  >
                    <SkipForward size={18} />下一条
                  </button>
                  <div className="recommendation-feed-actions-row">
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
                      <>
                        <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss" title="不再推荐这部片" onClick={() => dismiss(item)}><X size={16} />这部片</button>
                      </>
                    ) : (
                      <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss" title="不感兴趣" onClick={() => setOpenDismissId(item.id)}><X size={16} />不感兴趣</button>
                    )}
                  </div>
                  {openDismissId === item.id ? (
                    <div className="recommendation-feed-dismiss-menu">
                      <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss" title="不再推荐带这些标签的影片" disabled={!item.tags.length} onClick={() => dismissTags(item)}><X size={16} />这类标签</button>
                      <button type="button" className="recommendation-feed-ghost recommendation-feed-dismiss-cancel" onClick={() => setOpenDismissId(null)}>取消</button>
                    </div>
                  ) : null}
                </div>
                <p className="recommendation-feed-shortcuts">↑/↓ 切换 · 空格 播放/暂停 · M 静音</p>
              </aside>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
