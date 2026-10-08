import { useCallback, useEffect, useRef, useState } from "react";
import { setNormalizedMediaVolume } from "./audioNormalization";
import { fetchLocalJson } from "./localApiClient";
import { volumeStep } from "./playerConstants";
import { clamp, resolveShortcutAction, shortcutCodeFromEvent } from "./playerInteractionUtils";
import { isDocumentVisible, resolvePollingDelayMs } from "./pollingSchedule";
import type { ShortcutMap } from "./playerTypes";
import {
  stripHiddenFeedTags,
  type RecommendationFeedItem,
  type RecommendationAnalysisState,
  type RecommendationFeedResponse,
} from "./recommendationFeedClient";
import { collectIdleQueue, idleSegmentKey, readIdleHistory, remainingIdleSeconds, saveIdleHistory } from "./idleChannelQueue";
import { idleElapsedSeconds, idlePositionMoved } from "./idleChannelClock";
import { usePlayerFeedbackController } from "./usePlayerFeedbackController";
import { discoverDlnaDevices, readCastSession, readSharedCastEnhancementCapabilities, sendCastCommand, startDlnaCast, stopCastSession } from "./casting/castClient";
import { withDetachedCastHint } from "./casting/castUiState";
import { describeCastEnhancementReason } from "./casting/castEnhancementUi";
import {
  castEnhancementObservationKey,
  readCastDeviceEnhancementProfile,
  readCastEnhancementPreference,
  recordCastEnhancementObservation,
  writeCastEnhancementPreference,
} from "./casting/castEnhancementStorage";
import type { CastDevice, CastEnhancementCapabilities, CastEnhancementMode, CastSession } from "./casting/castTypes";

type Failure = { title: string; reason: string; at: number };
type Phase = "preparing" | "preparePaused" | "ready" | "error";
const errorText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试";
/** 服务端已经没有这条投屏会话（后台任务里被断开、服务重启、异常中断）：这不是"读取失败"。 */
const isMissingCastSession = (error: unknown) => errorText(error).includes("投屏会话不存在");
const castStorageKey = "local-web-player:idle-cast";
/** 挂机的音量入口是"滚轮 + 音量快捷键"，所以这里只认文本输入框，按钮聚焦时仍要能调音量。 */
const isTextEntry = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));
function clearStoredCast() { try { sessionStorage.removeItem(castStorageKey); } catch { /* 可选恢复数据 */ } }

export function useIdleChannelController(
  active: boolean,
  onExit: () => void,
  shortcuts: ShortcutMap,
  /** 已被标签管理软删除的标签 key：挂机卡上的标签同样不显示。 */
  hiddenTagKeys: ReadonlySet<string> = new Set(),
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // 隐藏清单用 ref 读取：挂机队列的准备是一次长流程（可能已经在投屏），
  // 不能因为用户刚删了一个标签就把整条队列重排、把电视上的播放打断。
  const hiddenTagKeysRef = useRef(hiddenTagKeys);
  hiddenTagKeysRef.current = hiddenTagKeys;
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const attachVideo = useCallback((element: HTMLVideoElement | null) => { videoRef.current = element; setVideoElement(element); }, []);
  const [queue, setQueue] = useState<RecommendationFeedItem[]>([]);
  const [phase, setPhase] = useState<Phase>("preparing");
  const [progress, setProgress] = useState({ done: 0, total: 0, collected: 0 });
  const [analysis, setAnalysis] = useState<RecommendationAnalysisState | null>(null);
  const [index, setIndex] = useState(0);
  const [round, setRound] = useState(1);
  const [paused, setPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [volume, setVolume] = useState(0.7);
  const [message, setMessage] = useState("");
  const [failures, setFailures] = useState<Failure[]>([]);
  const [failureCount, setFailureCount] = useState(0);
  const [reload, setReload] = useState(0);
  const [devices, setDevices] = useState<CastDevice[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [castBusy, setCastBusy] = useState(false);
  const [session, setSession] = useState<CastSession | null>(null);
  const [hasRepeats, setHasRepeats] = useState(false);
  const [enhancementCapabilities, setEnhancementCapabilities] = useState<CastEnhancementCapabilities | null>(null);
  const [enhancementPreference, setEnhancementPreference] = useState(() => readCastEnhancementPreference());
  const [isEnhancementChanging, setIsEnhancementChanging] = useState(false);
  const enhancementChangingRef = useRef(false);
  const announcedEnhancementDegradeRef = useRef("");
  /** 已经写进设备画像的那次观测（按签名去重，避免每 1.5s 轮询都重写 localStorage）。 */
  const recordedEnhancementObservationRef = useRef("");
  /** 电视断开只提示一次：快照每 1.5s 就是新对象，不去重会刷屏。 */
  const announcedDisconnectRef = useRef("");
  const prepareAbort = useRef<AbortController | null>(null);
  const sessionRef = useRef<CastSession | null>(null);
  const activeRef = useRef(active);
  const sequence = useRef(0);
  const failuresInRow = useRef(0);
  // observed = 上一次观察到的播放位置；看门狗只认"位置有没有变化"，不认"是否超过片段起点"。
  const clock = useRef<{ observed: number | null; movedAt: number; waitingAt: number; seeking: boolean; startedAt: number }>({ observed: null, movedAt: Date.now(), waitingAt: 0, seeking: false, startedAt: Date.now() });
  const advanceRef = useRef<(reason?: string) => void>(() => {});
  const pausedRef = useRef(paused);
  const castBusyRef = useRef(false);
  const advancing = useRef(false);
  const castOffset = useRef({ elapsed: 0, round: 0 });
  // "已挂"是墙钟：只记一个起点时间戳，显示值永远由当前时间减它得出，不依赖播放有没有推进。
  const elapsedStartedAt = useRef<number | null>(null);
  const feedback = usePlayerFeedbackController();
  const current = queue[index];
  const canSetVolume = !session || session.canSetVolume;

  useEffect(() => { pausedRef.current = paused; }, [paused]);
  const applySession = useCallback((next: CastSession) => {
    sessionRef.current = next;
    setSession(next);
    if (next.idle) {
      setIndex(next.idle.index); setRound(next.idle.round + castOffset.current.round); setPaused(next.idle.paused || next.state === "paused");
      setFailures(next.idle.failures); setFailureCount(next.idle.failureCount);
      saveIdleHistory(next.idle.completedKeys);
      if (next.idle.consecutiveFailures >= 3) setMessage("连续三段播放失败，挂机已暂停。可重试、跳过或退出。");
    }
    setCurrentTime(next.currentTime);
  }, []);

  useEffect(() => {
    activeRef.current = active;
    if (!active) return;
    const controller = new AbortController();
    prepareAbort.current = controller;
    const run = ++sequence.current;
    setQueue([]); setIndex(0); setRound(1); setFailures([]); setFailureCount(0);
    setPhase("preparing"); setPaused(false); setMessage(""); setHasRepeats(false); setProgress({ done: 0, total: 0, collected: 0 });
    failuresInRow.current = 0;
    const seed = String(Date.now());
    void (async () => {
      let stored;
      try { stored = JSON.parse(sessionStorage.getItem(castStorageKey) || "null"); } catch { /* 可选恢复数据 */ }
      if (stored?.id && Array.isArray(stored.queue) && stored.queue.length) {
        try {
          const restored = await readCastSession(stored.id);
          if (controller.signal.aborted || sequence.current !== run) return;
          if (restored.idle && restored.idle.index < stored.queue.length) {
            castOffset.current = stored.offset || { elapsed: 0, round: 0 };
            // 恢复投屏时把"已挂"接到电视已经播的那段上：重新进页面不该让计时从头开始。
            elapsedStartedAt.current = Date.now() - Math.max(0, (Number(stored.offset?.elapsed) || 0) + (Number(restored.idle.elapsed) || 0)) * 1000;
            setQueue(stored.queue); applySession(restored); setPhase("ready");
            setMessage("已恢复挂机投屏连接。");
            void fetchLocalJson<RecommendationAnalysisState>("/api/recommendations/status", { signal: controller.signal })
              .then((status) => { if (!controller.signal.aborted) setAnalysis(status); })
              .catch(() => {});
            return;
          }
          await stopCastSession(stored.id);
        } catch (error) {
          if (controller.signal.aborted || sequence.current !== run) return;
          if (!errorText(error).includes("会话不存在")) {
            setPhase("error"); setMessage(`恢复投屏连接失败：${errorText(error)}。可重试或退出。`); return;
          }
        }
        clearStoredCast();
      }
      const collected = await collectIdleQueue({
        history: readIdleHistory(),
        fetchPage: async (cursor) => {
          const params: URLSearchParams = new URLSearchParams({ purpose: "idle", cursor, limit: "20", seed });
          const response: RecommendationFeedResponse & { totalCandidates: number } = await fetchLocalJson(`/api/recommendations/feed?${params}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) });
          if (controller.signal.aborted || sequence.current !== run) return null;
          return { ...response, items: stripHiddenFeedTags(response.items, hiddenTagKeysRef.current) };
        },
        onPage: (response, pageProgress) => { setAnalysis(response.analysis); setProgress(pageProgress); },
      });
      if (collected.stopped) return;
      setHasRepeats(collected.hasRepeats);
      setQueue(collected.chosen); setCurrentTime(collected.chosen[0]?.startTime ?? 0); setPhase("ready");
    })().catch((error) => {
      if (!controller.signal.aborted && sequence.current === run) { setPhase("error"); setMessage(errorText(error)); }
    });
    return () => {
      controller.abort(); ++sequence.current;
      activeRef.current = false;
      videoRef.current?.pause();
      const remote = sessionRef.current;
      sessionRef.current = null; setSession(null);
      if (remote) { clearStoredCast(); void stopCastSession(remote.id).catch(() => {}); }
    };
  }, [active, reload, applySession]);

  const remoteCommand = useCallback(async (command: string, extra: Record<string, unknown> = {}) => {
    const remote = sessionRef.current;
    if (!remote || castBusyRef.current) return;
    castBusyRef.current = true; setCastBusy(true);
    try {
      const next = await sendCastCommand(remote.id, { command, ...extra });
      if (sessionRef.current?.id === remote.id) applySession(next);
    } catch (error) { setMessage(errorText(error)); }
    finally { castBusyRef.current = false; setCastBusy(false); }
  }, [applySession]);

  /**
   * 挂机画质增强：偏好与播放器投屏共用一份（`local-web-player:cast-enhancement`），
   * 有活动会话时同时切当前会话，没会话时只改偏好。
   *
   * 落盘只在**命令成功之后**做（与播放器同口径）：409（显卡被占/队列不可增强）时
   * 如果先把偏好写成"已开启"，开关会显示开启而服务端其实没增强——那就是状态撒谎。
   */
  const setEnhancementMode = useCallback(async (mode: CastEnhancementMode) => {
    if (enhancementChangingRef.current) return;
    const remote = sessionRef.current;
    const previous = enhancementPreference;
    const next = { ...previous, mode, prompted: true };
    const persist = (preference: typeof next) => {
      try { writeCastEnhancementPreference(preference); } catch { /* localStorage 受限时仍保留当前页面内的偏好 */ }
    };
    // 先乐观地反映点击（否则按钮在等服务端的那几秒里毫无反馈），失败再退回去。
    setEnhancementPreference(next);
    if (!remote) { persist(next); return; }
    enhancementChangingRef.current = true; setIsEnhancementChanging(true);
    setMessage(mode === "off" ? "正在关闭挂机画质增强，电视会从当前位置重新起流…" : "正在切换挂机画质增强，电视会从当前位置重新起流…");
    try {
      const updated = await sendCastCommand(remote.id, { command: "setEnhancement", mode });
      if (sessionRef.current?.id === remote.id) applySession(updated);
      persist(next);
      setMessage(mode === "off" ? "挂机画质增强已关闭。" : "挂机画质增强已开启。");
    } catch (error) {
      setEnhancementPreference(previous);
      setMessage(errorText(error));
    } finally {
      enhancementChangingRef.current = false; setIsEnhancementChanging(false);
    }
  }, [applySession, enhancementPreference]);

  const dismissEnhancementPrompt = useCallback(() => {
    const next = { ...enhancementPreference, prompted: true };
    try { writeCastEnhancementPreference(next); } catch { /* 可选偏好 */ }
    setEnhancementPreference(next);
  }, [enhancementPreference]);

  const advance = useCallback((reason?: string) => {
    if (!current || sessionRef.current || castBusyRef.current || advancing.current) return;
    advancing.current = true;
    if (reason) {
      failuresInRow.current += 1;
      setFailureCount((value) => value + 1);
      setFailures((values) => [...values, { title: current.title, reason, at: Date.now() }].slice(-50));
      if (failuresInRow.current >= 3) { setPaused(true); pausedRef.current = true; videoRef.current?.pause(); setMessage("连续三段播放失败，挂机已暂停。可重试、跳过或退出。"); return; }
    } else { saveIdleHistory([idleSegmentKey(current)]); }
    if (index + 1 >= queue.length) { setIndex(0); setRound((value) => value + 1); }
    else setIndex(index + 1);
    setCurrentTime(queue[(index + 1) % queue.length].startTime);
    clock.current = { observed: null, movedAt: Date.now(), waitingAt: 0, seeking: false, startedAt: Date.now() };
  }, [current, index, queue]);
  useEffect(() => { advanceRef.current = advance; }, [advance]);

  useEffect(() => {
    if (!active || !current || session || castBusy) return;
    const video = videoRef.current;
    if (!video) return;
    advancing.current = false;
    let disposed = false;
    clock.current = { observed: null, movedAt: Date.now(), waitingAt: 0, seeking: true, startedAt: Date.now() };
    const start = () => {
      if (disposed) return;
      if (Number.isFinite(video.duration) && video.duration <= current.startTime) { advanceRef.current("片源时长已改变，片段超出范围"); return; }
      if (Number.isFinite(video.duration) && video.duration < current.endTime) {
        setQueue((items) => items.map((item, i) => i === index ? { ...item, endTime: video.duration, duration: video.duration } : item));
        return;
      }
      clock.current.seeking = true;
      video.currentTime = current.startTime;
      setCurrentTime(current.startTime);
      if (!pausedRef.current) void video.play().catch((error) => {
        if (disposed || error.name === "AbortError") return;
        if (error.name === "NotAllowedError") { setPaused(true); setMessage("浏览器阻止了自动播放，请点击继续挂机。"); }
        else advanceRef.current(errorText(error));
      });
    };
    video.addEventListener("loadedmetadata", start);
    video.src = current.playbackUrl;
    video.load();
    return () => { disposed = true; video.removeEventListener("loadedmetadata", start); video.pause(); };
  }, [active, current, index, round, session?.id, castBusy, videoElement]);

  useEffect(() => {
    if (videoRef.current) setNormalizedMediaVolume(videoRef.current, volume, volume === 0);
  }, [volume, current]);

  // 挂机心跳同时是服务端"正在播放"的信号（刷片全库升级据此让路）：只有队列真的在播才算，
  // 暂停挂机、正在准备、退出挂机都要报 playing=0，否则用户明明停了挂机，后台升级还一直让路。
  const idlePlaybackStateRef = useRef({ paused: false, phase: "preparing" as Phase });
  useEffect(() => {
    idlePlaybackStateRef.current = { paused, phase };
  }, [paused, phase]);

  useEffect(() => {
    if (!active) return;
    const beat = (playing: boolean) => {
      void fetchLocalJson(`/api/idle/heartbeat?playing=${playing ? "1" : "0"}`, { method: "POST" }).catch(() => {});
    };
    const beatCurrentState = () => {
      const state = idlePlaybackStateRef.current;
      beat(!state.paused && state.phase === "ready");
    };
    beatCurrentState();
    const timer = window.setInterval(beatCurrentState, 5000);
    return () => {
      clearInterval(timer);
      // 退出挂机/离开页面时补一次"已停止"：不然服务端要等 20 秒窗口过期才接着跑全库升级。
      // 但还在投屏时不能报停止——电视那边还在播，心跳得留着（逐段路径由服务端自己按电视状态续）。
      if (!sessionRef.current) beat(false);
    };
  }, [active]);

  useEffect(() => {
    if (!active || !session) return;
    const castSessionId = session.id;
    let disposed = false;
    let timerId: number | null = null;
    let pending = false;
    function schedule() {
      // 页面不可见时停下（回到可见立刻补一次）：挂机队列由服务端推进，
      // 后台标签页每秒打一次本机接口只是白耗电与白重渲染。
      const delay = resolvePollingDelayMs({ visible: isDocumentVisible(), visibleMs: 1500 });
      if (delay === null || disposed) return;
      timerId = window.setTimeout(() => { void poll(); }, delay);
    }
    async function poll() {
      timerId = null;
      if (pending) { schedule(); return; }
      pending = true;
      try {
        const next = await readCastSession(castSessionId);
        if (!disposed) applySession(next);
      } catch (error) {
        if (disposed) return;
        // 电视会话在服务端已经不存在（被首页后台任务断开、服务重启、异常中断）：
        // 一直报错刷屏没用，如实回到本机挂机，让用户能继续用这一页。
        if (isMissingCastSession(error)) {
          clearStoredCast();
          sessionRef.current = null; setSession(null);
          setPaused(true); pausedRef.current = true;
          setMessage("电视投屏已结束（电视断开或已在别处停止），已回到本机挂机（已暂停）。可继续或跳过。");
          return;
        }
        setMessage(`无法读取电视状态：${errorText(error)}。可重试连接或停止投屏。`);
      } finally {
        pending = false;
      }
      schedule();
    }
    const onVisibilityChange = () => {
      if (isDocumentVisible() && timerId === null && !disposed) void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, session?.id, applySession]);

  useEffect(() => {
    if (!active) { elapsedStartedAt.current = null; setElapsed(0); return; }
    if (elapsedStartedAt.current === null) elapsedStartedAt.current = Date.now();
    const tick = () => setElapsed(idleElapsedSeconds(elapsedStartedAt.current ?? Date.now(), Date.now()));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);

  // 能力探测与播放器投屏共用一次请求（服务端也是进程内缓存），失败就按不可用处理。
  useEffect(() => {
    let disposed = false;
    void readSharedCastEnhancementCapabilities().then((capabilities) => {
      if (!disposed) setEnhancementCapabilities(capabilities);
    }).catch(() => {
      if (!disposed) setEnhancementCapabilities({
        available: false,
        vulkan: false,
        encoders: { hevc: false, h264: false },
        profiles: { anime: { available: false, shader: false }, general: { available: false, shader: false } },
        reason: "capabilityProbeFailed",
      });
    });
    return () => { disposed = true; };
  }, []);

  // 设备能力记忆：挂机与普通投屏共用同一份写入口径（档位、编码器、失败原因）。
  // 挂机的会话快照每 1.5s 就是新对象，所以必须按"观测签名"去重，否则整晚都在重写 localStorage。
  useEffect(() => {
    if (!session) return;
    const observationKey = castEnhancementObservationKey(session);
    if (!observationKey || observationKey === recordedEnhancementObservationRef.current) return;
    recordedEnhancementObservationRef.current = observationKey;
    recordCastEnhancementObservation(session);
  }, [session]);

  // 降级只提示一次，且必须说清"现在不是增强中"——数字不能继续显示增强。
  useEffect(() => {
    const enhance = session?.enhance;
    const key = session && enhance && !enhance.active && enhance.degradedReason ? `${session.id}:${enhance.degradedReason}` : "";
    if (!key || key === announcedEnhancementDegradeRef.current) return;
    announcedEnhancementDegradeRef.current = key;
    setMessage(`挂机画质增强未生效：${describeCastEnhancementReason(enhance?.degradedReason)}。挂机仍在继续，可在投屏面板查看。`);
  }, [session]);

  // 电视断开（服务端已确认 STOPPED/失联）：画面区会换成"连接已断开"，
  // 这里再给一句就近提示说清出口，别让用户对着一条其实已经不在播的投屏干等。
  useEffect(() => {
    const key = session && session.state === "disconnected" ? session.id : "";
    if (!key || key === announcedDisconnectRef.current) return;
    announcedDisconnectRef.current = key;
    setMessage("电视投屏已断开（电视退出投屏或掉线）。可停止投屏重来，服务端持续失联后也会自动收掉这条投屏。");
  }, [session]);

  useEffect(() => {
    if (!active || !current || session || paused || castBusy) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video) return;
      const state = clock.current;
      if (idlePositionMoved(state.observed, video.currentTime)) {
        state.observed = video.currentTime; state.movedAt = Date.now(); state.waitingAt = 0;
        if (video.currentTime > current.startTime + 2) failuresInRow.current = 0;
      }
      if (state.waitingAt && Date.now() - state.waitingAt > 15000) advanceRef.current("缓冲超过 15 秒");
      else if (Date.now() - state.movedAt > 20000) advanceRef.current("播放位置超过 20 秒未前进");
    }, 1000);
    return () => clearInterval(timer);
  }, [active, current, session, paused, castBusy, round]);

  const togglePause = useCallback(() => {
    if (phase === "preparing") { prepareAbort.current?.abort(); setPhase("preparePaused"); return; }
    if (phase === "preparePaused") { setReload((value) => value + 1); return; }
    if (sessionRef.current) { void remoteCommand(paused ? "play" : "pause"); return; }
    const next = !paused;
    setPaused(next); pausedRef.current = next; setMessage("");
    if (!next) { advancing.current = false; failuresInRow.current = 0; }
    clock.current.movedAt = Date.now(); clock.current.waitingAt = 0;
    if (next) videoRef.current?.pause();
    else void videoRef.current?.play().catch((error) => { setPaused(true); setMessage(errorText(error)); });
  }, [paused, phase, remoteCommand]);

  const retry = useCallback(() => {
    setMessage("");
    if (sessionRef.current) { void remoteCommand("idleRetry"); return; }
    if (phase !== "ready" || !queue.length) { setReload((value) => value + 1); return; }
    failuresInRow.current = 0; setPaused(false); pausedRef.current = false;
    advancing.current = false;
    clock.current.movedAt = Date.now(); clock.current.waitingAt = 0;
    videoRef.current?.load();
  }, [phase, queue.length, remoteCommand]);

  const skip = useCallback(() => {
    if (sessionRef.current) { void remoteCommand("idleSkip"); return; }
    failuresInRow.current = 0; advancing.current = false; setPaused(false); pausedRef.current = false; setMessage(""); advance();
  }, [advance, remoteCommand]);

  const discover = useCallback(async () => {
    setDiscovering(true); setMessage("");
    try { const result = await discoverDlnaDevices(); setDevices(result.devices); if (!result.devices.length) setMessage("未发现电视，请确认电脑与电视在同一局域网，并已启用 DLNA。"); }
    catch (error) { setMessage(errorText(error)); }
    finally { setDiscovering(false); }
  }, []);

  const startCast = useCallback(async (deviceId: string) => {
    if (!current || castBusyRef.current || sessionRef.current || queue.some((item) => !item.mediaRootId)) return;
    castBusyRef.current = true; setCastBusy(true); setMessage(""); videoRef.current?.pause();
    const run = sequence.current;
    castOffset.current = { elapsed, round: round - 1 };
    try {
      const items = queue.map((item) => ({ ...item, rootId: item.mediaRootId!, sourceChoice: (item.playbackUrl.includes("compatible") ? "compatible" : "original") as "compatible" | "original" }));
      const next = await startDlnaCast({
        ...items[index], protocol: "dlna", deviceId, currentTime: Math.max(current.startTime, currentTime), playbackRate: 1, autoplay: !paused,
        idleQueue: items, idleIndex: index,
        mediaMode: "general",
        enhance: { mode: enhancementPreference.mode, deviceProfile: readCastDeviceEnhancementProfile(deviceId) },
      });
      if (!activeRef.current || sequence.current !== run) { await stopCastSession(next.id); return; }
      try { sessionStorage.setItem(castStorageKey, JSON.stringify({ id: next.id, queue, offset: castOffset.current })); } catch { /* 投屏本身不依赖存储 */ }
      applySession(next); setDevices([]);
    } catch (error) { setMessage(withDetachedCastHint(errorText(error))); setPaused(true); pausedRef.current = true; }
    finally { castBusyRef.current = false; setCastBusy(false); }
  }, [current, currentTime, enhancementPreference.mode, index, queue, paused, applySession, elapsed, round]);

  const stopCast = useCallback(async () => {
    const remote = sessionRef.current;
    if (!remote || castBusyRef.current) return;
    castBusyRef.current = true; setCastBusy(true);
    try {
      const result = await stopCastSession(remote.id);
      clearStoredCast();
      sessionRef.current = null; setSession(null); setPaused(true); pausedRef.current = true;
      setMessage(result.remoteStopConfirmed ? "已停止投屏，本机已暂停。" : "电视未确认停止，请检查电视状态；本机已暂停。");
    } catch (error) { setMessage(`停止投屏失败：${errorText(error)}，请重试。`); }
    finally { castBusyRef.current = false; setCastBusy(false); }
  }, []);

  const changeVolume = useCallback((value: number) => {
    const next = clamp(value, 0, 1);
    setVolume(next);
    feedback.showPlayerOverlayFeedback(next > 0 ? `音量 ${Math.round(next * 100)}%` : "音量 静音");
    if (sessionRef.current) void remoteCommand("setVolume", { volume: next });
  }, [feedback.showPlayerOverlayFeedback, remoteCommand]);

  /** 滚轮与音量快捷键共用：投屏时按电视当前音量继续加减，本机按当前值加减。 */
  const adjustVolume = useCallback((delta: number) => {
    if (!canSetVolume || castBusy || !current) return;
    changeVolume((sessionRef.current?.volume ?? volume) + delta);
  }, [canSetVolume, castBusy, changeVolume, current, volume]);

  /** 音量图标已从操作行移除，静音靠快捷键（默认 M）与命令面板，口径与播放器、刷片一致。 */
  const toggleMute = useCallback(() => {
    if (!canSetVolume || castBusy || !current) return;
    changeVolume((sessionRef.current?.volume ?? volume) > 0 ? 0 : 0.7);
  }, [canSetVolume, castBusy, changeVolume, current, volume]);

  const adjustVolumeRef = useRef(adjustVolume);
  const toggleMuteRef = useRef(toggleMute);
  useEffect(() => { adjustVolumeRef.current = adjustVolume; toggleMuteRef.current = toggleMute; }, [adjustVolume, toggleMute]);

  // 挂机不留常驻滑块：音量快捷键（默认 ↑/↓）与静音键（默认 M）在画面里直接生效并回显浮层。
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      // 命令面板等文本框里的按键归它们自己，别抢。
      if (isTextEntry(event.target)) return;
      const action = resolveShortcutAction(shortcuts, shortcutCodeFromEvent(event), "playback");
      if (action !== "volumeUp" && action !== "volumeDown" && action !== "toggleMute") return;
      event.preventDefault();
      if (action === "toggleMute") { toggleMuteRef.current(); return; }
      adjustVolumeRef.current(action === "volumeUp" ? volumeStep : -volumeStep);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, shortcuts]);

  const leave = async (target: () => void) => {
    if (castBusyRef.current) return;
    if (sessionRef.current) { await stopCast(); if (sessionRef.current) return; }
    else {
      let storedId: string | undefined;
      try { storedId = JSON.parse(sessionStorage.getItem(castStorageKey) || "null")?.id; } catch { /* 可选恢复数据 */ }
      if (storedId) {
        try { await stopCastSession(storedId); clearStoredCast(); }
        catch (error) { setMessage(`停止电视失败：${errorText(error)}，请重试退出。`); return; }
      }
    }
    target();
  };
  return {
    videoRef, attachVideo, active, queue, current, index, round, paused, phase, progress, analysis, elapsed, currentTime, message,
    failures, failureCount, session, devices, discovering, castBusy, hasRepeats,
    volume: session?.volume ?? volume, canSetVolume,
    overlayFeedback: feedback.playerOverlayFeedback,
    remaining: remainingIdleSeconds(queue, index, currentTime),
    castDisabledReason: !queue.length ? "没有可用片段" : queue.some((item) => !item.mediaRootId) ? "媒体库缺少服务端路径，无法投屏" : undefined,
    enhancementCapabilities,
    enhancementMode: enhancementPreference.mode,
    enhancementResumeMode: enhancementPreference.resumeMode ?? "auto",
    enhancementPrompted: enhancementPreference.prompted,
    isEnhancementChanging,
    // 入口一律按能力与当前会话状态决定可用性，而不是"点了才报错"。
    enhancementDisabledReason: isEnhancementChanging
      ? "正在切换挂机画质增强"
      : !enhancementCapabilities
        ? "正在检测本机画质增强能力"
        : !enhancementCapabilities.available
          ? `画质增强不可用：${describeCastEnhancementReason(enhancementCapabilities.reason)}`
          : !queue.length
            ? "没有可用片段"
            : queue.some((item) => !item.mediaRootId)
              ? "媒体库缺少服务端路径，无法投屏"
              : session && !session.idle?.continuous
                ? "挂机连续流不可用，无法启用增强"
                : undefined,
    setEnhancementMode, dismissEnhancementPrompt,
    togglePause, retry, skip, discover, startCast, stopCast, changeVolume, adjustVolume, toggleMute, leave, exit: () => leave(onExit),
    onStageWheel(event: { deltaY: number }) {
      if (!event.deltaY) return;
      adjustVolumeRef.current(event.deltaY < 0 ? volumeStep : -volumeStep);
    },
    onTimeUpdate() {
      const video = videoRef.current;
      if (!video || !current || sessionRef.current || castBusyRef.current || clock.current.seeking) return;
      setCurrentTime(video.currentTime);
      if (video.currentTime >= Math.min(current.endTime, Number.isFinite(video.duration) ? video.duration : current.endTime) - 0.08) advanceRef.current();
    },
    onEnded() { if (!sessionRef.current && !castBusyRef.current) advanceRef.current(); },
    onError() { if (!sessionRef.current && !castBusyRef.current) advanceRef.current("影片不可读或浏览器无法解码"); },
    onWaiting() { if (!clock.current.waitingAt) clock.current.waitingAt = Date.now(); },
    onSeeking() { if (!clock.current.seeking && !sessionRef.current && !castBusyRef.current) onExit(); },
    onSeeked() { clock.current.seeking = false; clock.current.movedAt = Date.now(); },
  };
}
export type IdleChannelController = ReturnType<typeof useIdleChannelController>;
