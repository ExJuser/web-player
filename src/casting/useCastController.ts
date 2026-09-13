import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import type { PlaybackRuntimeApi } from "../playbackRuntime";
import type { VideoItem } from "../playerTypes";
import { lockLocalPlayback } from "./castLocalPlayback";
import { withDetachedCastHint } from "./castUiState";
import {
  createCastMediaToken,
  discoverDlnaDevices,
  readCastEnhancementCapabilities,
  readCastSession,
  refreshCastMediaToken,
  revokeCastMediaToken,
  sendCastCommand,
  startDlnaCast,
  stopCastSession,
} from "./castClient";
import {
  readCastDeviceEnhancementProfile,
  readCastEnhancementPreference,
  updateCastDeviceEnhancementProfile,
  writeCastEnhancementPreference,
  type CastEnhancementPreference,
} from "./castEnhancementStorage";
import type { CastDevice, CastEnhancementCapabilities, CastEnhancementMode, CastMediaToken, CastSession } from "./castTypes";
import { describeCastEnhancementReason } from "./castEnhancementUi";
import {
  getNativeRemotePlaybackSupport,
  promptNativeRemotePlayback,
  subscribeNativeRemotePlayback,
  type NativeRemotePlaybackSupport,
  type NativeRemoteVideoElement,
} from "./nativeRemotePlayback";

type UseCastControllerOptions = {
  currentVideo: VideoItem | null;
  currentMediaRootId: string | null;
  sourceChoice: "compatible" | "original";
  mediaMode: "anime" | "general";
  playbackRuntime: PlaybackRuntimeApi;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  setMessage: (message: string) => void;
  onRemoteProgress: (session: CastSession) => void;
};

const dlnaSessionStorageKey = "local-web-player:dlna-cast-session";

function getStoredDlnaSessionId() {
  try {
    return window.sessionStorage.getItem(dlnaSessionStorageKey);
  } catch {
    return null;
  }
}

function storeDlnaSessionId(sessionId: string) {
  try {
    window.sessionStorage.setItem(dlnaSessionStorageKey, sessionId);
  } catch {
    // 会话恢复只是增强能力，存储不可用时不影响正在进行的投屏。
  }
}

function clearStoredDlnaSessionId() {
  try {
    window.sessionStorage.removeItem(dlnaSessionStorageKey);
  } catch {
    // 忽略受限浏览器环境中的存储清理失败。
  }
}

function isRemotePlaying(session: CastSession) {
  return session.state === "casting" || session.state === "connecting";
}

function resolveCastDuration(video: VideoItem, element: HTMLVideoElement | null, playbackRuntime: PlaybackRuntimeApi) {
  return [element?.duration, video.duration, playbackRuntime.getDuration()]
    .find((value) => Number.isFinite(value) && Number(value) > 0) ?? 0;
}

export function useCastController({
  currentVideo,
  currentMediaRootId,
  sourceChoice,
  mediaMode,
  playbackRuntime,
  videoRef,
  setMessage,
  onRemoteProgress,
}: UseCastControllerOptions) {
  const [devices, setDevices] = useState<CastDevice[]>([]);
  const [session, setSession] = useState<CastSession | null>(null);
  const [nativeSupport, setNativeSupport] = useState<NativeRemotePlaybackSupport>("none");
  const [isNativePrepared, setIsNativePrepared] = useState(false);
  const [isPreparingNative, setIsPreparingNative] = useState(false);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState("");
  const [enhancementCapabilities, setEnhancementCapabilities] = useState<CastEnhancementCapabilities | null>(null);
  const [enhancementPreference, setEnhancementPreference] = useState<CastEnhancementPreference>(() => readCastEnhancementPreference());
  const [isEnhancementChanging, setIsEnhancementChanging] = useState(false);
  const sessionRef = useRef<CastSession | null>(null);
  const lastProgressSaveAtRef = useRef(0);
  const nativeElementRef = useRef<NativeRemoteVideoElement | null>(null);
  const nativeTokenRef = useRef<CastMediaToken | null>(null);
  const nativePreparedKeyRef = useRef<string | null>(null);
  const nativeSubscriptionCleanupRef = useRef<(() => void) | null>(null);
  const nativeConnectTimeoutRef = useRef<number | null>(null);
  const localPlaybackLockCleanupRef = useRef<(() => void) | null>(null);
  const announcedEnhancementStateRef = useRef("");
  const recordedEnhancementObservationRef = useRef("");

  const persistEnhancementPreference = useCallback((nextPreference: CastEnhancementPreference) => {
    setEnhancementPreference(nextPreference);
    try {
      writeCastEnhancementPreference(nextPreference);
    } catch {
      // localStorage 受限时仍保留当前页面内的偏好。
    }
  }, []);

  const releaseLocalPlaybackLock = useCallback(() => {
    localPlaybackLockCleanupRef.current?.();
    localPlaybackLockCleanupRef.current = null;
  }, []);

  const lockCurrentLocalPlayback = useCallback((element: HTMLVideoElement | null) => {
    releaseLocalPlaybackLock();
    if (element) localPlaybackLockCleanupRef.current = lockLocalPlayback(element);
  }, [releaseLocalPlaybackLock]);

  const applySession = useCallback((nextSession: CastSession) => {
    sessionRef.current = nextSession;
    setSession(nextSession);
    if (nextSession.protocol === "dlna") storeDlnaSessionId(nextSession.id);
    playbackRuntime.setCurrentTime(nextSession.currentTime);
    if (nextSession.duration > 0) playbackRuntime.setDuration(nextSession.duration);
    playbackRuntime.setIsPlaying(isRemotePlaying(nextSession));
    if (Date.now() - lastProgressSaveAtRef.current >= 5000) {
      lastProgressSaveAtRef.current = Date.now();
      onRemoteProgress(nextSession);
    }
  }, [onRemoteProgress, playbackRuntime]);

  const clearNativeElement = useCallback((revokeToken = true, updateState = true) => {
    if (nativeConnectTimeoutRef.current !== null) {
      window.clearTimeout(nativeConnectTimeoutRef.current);
      nativeConnectTimeoutRef.current = null;
    }
    nativeSubscriptionCleanupRef.current?.();
    nativeSubscriptionCleanupRef.current = null;
    const element = nativeElementRef.current;
    nativeElementRef.current = null;
    if (element) {
      element.pause();
      element.removeAttribute("src");
      element.load();
      element.remove();
    }
    const token = nativeTokenRef.current;
    nativeTokenRef.current = null;
    nativePreparedKeyRef.current = null;
    if (updateState) setIsNativePrepared(false);
    if (revokeToken && token) void revokeCastMediaToken(token.id).catch(() => undefined);
  }, []);

  const discover = useCallback(async () => {
    if (isDiscovering) return;
    setIsDiscovering(true);
    setError("");
    try {
      const response = await discoverDlnaDevices();
      setDevices(response.devices);
      if (!response.devices.length) setError("未发现 DLNA 电视或盒子，请确认设备与电脑处于同一局域网。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "搜索投屏设备失败。");
    } finally {
      setIsDiscovering(false);
    }
  }, [isDiscovering]);

  const prepareNative = useCallback(async () => {
    const support = getNativeRemotePlaybackSupport(videoRef.current);
    setNativeSupport(support);
    if (support === "none" || !currentVideo || !currentMediaRootId || isPreparingNative || sessionRef.current) return;
    clearNativeElement();
    setIsPreparingNative(true);
    setError("");
    try {
      const token = await createCastMediaToken({
        videoId: currentVideo.id,
        rootId: currentMediaRootId,
        relativePath: currentVideo.relativePath,
        sourceChoice,
        duration: resolveCastDuration(currentVideo, videoRef.current, playbackRuntime),
      });
      const element = document.createElement("video") as NativeRemoteVideoElement;
      element.preload = "metadata";
      element.playsInline = true;
      element.setAttribute("x-webkit-airplay", "allow");
      element.setAttribute("aria-hidden", "true");
      element.className = "native-cast-media";
      element.src = token.url;
      const syncInitialTime = () => {
        const localTime = videoRef.current?.currentTime;
        if (Number.isFinite(localTime) && localTime !== undefined) element.currentTime = localTime;
      };
      element.addEventListener("loadedmetadata", syncInitialTime, { once: true });
      document.body.append(element);
      nativeElementRef.current = element;
      nativeTokenRef.current = token;
      nativePreparedKeyRef.current = `${currentMediaRootId}\n${currentVideo.id}\n${sourceChoice}`;
      setIsNativePrepared(true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "无法准备系统投屏媒体。";
      setError(message);
      clearNativeElement();
    } finally {
      setIsPreparingNative(false);
    }
  }, [clearNativeElement, currentMediaRootId, currentVideo, isPreparingNative, playbackRuntime, sourceChoice, videoRef]);

  const startDlna = useCallback(async (deviceId: string) => {
    if (!currentVideo || !currentMediaRootId || isConnecting) return;
    const element = videoRef.current;
    const currentTime = Number.isFinite(element?.currentTime) ? element?.currentTime ?? 0 : playbackRuntime.getCurrentTime();
    const playbackRate = Number.isFinite(element?.playbackRate) ? element?.playbackRate ?? 1 : 1;
    const autoplay = element ? !element.paused : playbackRuntime.getIsPlaying();
    lockCurrentLocalPlayback(element);
    playbackRuntime.setIsPlaying(false);
    setIsConnecting(true);
    setError("");
    try {
      const nextSession = await startDlnaCast({
        protocol: "dlna",
        deviceId,
        videoId: currentVideo.id,
        title: currentVideo.name.replace(/\.[^.]+$/, ""),
        rootId: currentMediaRootId,
        relativePath: currentVideo.relativePath,
        sourceChoice,
        duration: resolveCastDuration(currentVideo, element, playbackRuntime),
        currentTime,
        playbackRate,
        autoplay,
        mediaMode,
        enhance: {
          mode: enhancementPreference.mode,
          deviceProfile: readCastDeviceEnhancementProfile(deviceId),
        },
      });
      element?.pause();
      clearNativeElement();
      applySession(nextSession);
      setMessage(`正在投屏到 ${nextSession.deviceName}`);
    } catch (reason) {
      releaseLocalPlaybackLock();
      if (autoplay && videoRef.current === element) void element?.play().catch(() => undefined);
      const message = withDetachedCastHint(reason instanceof Error ? reason.message : "投屏连接失败。");
      setError(message);
      setMessage(message);
    } finally {
      setIsConnecting(false);
    }
  }, [applySession, clearNativeElement, currentMediaRootId, currentVideo, enhancementPreference.mode, isConnecting, lockCurrentLocalPlayback, mediaMode, playbackRuntime, releaseLocalPlaybackLock, setMessage, sourceChoice, videoRef]);

  const finishNativeDisconnect = useCallback(() => {
    const active = sessionRef.current;
    if (!active || active.protocol !== "native") return;
    const remoteElement = nativeElementRef.current;
    const finalTime = Number.isFinite(remoteElement?.currentTime) ? remoteElement?.currentTime ?? active.currentTime : active.currentTime;
    const finalSession = { ...active, state: "disconnected" as const, currentTime: finalTime, lastUpdatedAt: Date.now() };
    onRemoteProgress(finalSession);
    const localElement = videoRef.current;
    if (localElement && Number.isFinite(finalTime)) localElement.currentTime = finalTime;
    sessionRef.current = null;
    setSession(null);
    playbackRuntime.setCurrentTime(finalTime);
    playbackRuntime.setIsPlaying(false);
    setIsConnecting(false);
    releaseLocalPlaybackLock();
    clearNativeElement();
    setMessage("系统投屏已断开，影片已在本机暂停。");
  }, [clearNativeElement, onRemoteProgress, playbackRuntime, releaseLocalPlaybackLock, setMessage, videoRef]);

  const startNative = useCallback(() => {
    const remoteElement = nativeElementRef.current;
    const token = nativeTokenRef.current;
    const support = getNativeRemotePlaybackSupport(remoteElement);
    const video = currentVideo;
    if (!remoteElement || !token || !video || support === "none" || isConnecting) return;
    const localElement = videoRef.current;
    const startTime = Number.isFinite(localElement?.currentTime) ? localElement?.currentTime ?? 0 : playbackRuntime.getCurrentTime();
    const autoplay = localElement ? !localElement.paused : playbackRuntime.getIsPlaying();
    remoteElement.playbackRate = Number.isFinite(localElement?.playbackRate) ? localElement?.playbackRate ?? 1 : 1;
    if (remoteElement.readyState >= HTMLMediaElement.HAVE_METADATA) remoteElement.currentTime = startTime;
    else remoteElement.addEventListener("loadedmetadata", () => { remoteElement.currentTime = startTime; }, { once: true });
    setIsConnecting(true);
    setError("");

    const connect = () => {
      if (sessionRef.current?.protocol === "native") return;
      if (nativeConnectTimeoutRef.current !== null) window.clearTimeout(nativeConnectTimeoutRef.current);
      nativeConnectTimeoutRef.current = null;
      lockCurrentLocalPlayback(localElement);
      const nextSession: CastSession = {
        id: `native:${token.id}`,
        protocol: "native",
        state: autoplay ? "casting" : "paused",
        deviceId: null,
        deviceName: "系统投屏设备",
        videoId: video.id,
        currentTime: startTime,
        duration: Number.isFinite(remoteElement.duration) ? remoteElement.duration : video.duration ?? 0,
        volume: remoteElement.volume,
        playbackRate: remoteElement.playbackRate,
        canSeek: true,
        canPause: true,
        canSetVolume: true,
        canSetPlaybackRate: true,
        lastUpdatedAt: Date.now(),
      };
      applySession(nextSession);
      setIsConnecting(false);
      setMessage("已连接系统投屏设备。");
      if (autoplay) void remoteElement.play().catch(() => undefined);
    };
    const sync = () => {
      const active = sessionRef.current;
      if (!active || active.protocol !== "native") return;
      applySession({
        ...active,
        state: remoteElement.paused ? "paused" : "casting",
        currentTime: Number.isFinite(remoteElement.currentTime) ? remoteElement.currentTime : active.currentTime,
        duration: Number.isFinite(remoteElement.duration) ? remoteElement.duration : active.duration,
        volume: remoteElement.volume,
        playbackRate: remoteElement.playbackRate,
        lastUpdatedAt: Date.now(),
      });
    };
    remoteElement.addEventListener("play", sync);
    remoteElement.addEventListener("pause", sync);
    remoteElement.addEventListener("timeupdate", sync);
    remoteElement.addEventListener("durationchange", sync);
    remoteElement.addEventListener("ratechange", sync);
    const removeMediaListeners = () => {
      remoteElement.removeEventListener("play", sync);
      remoteElement.removeEventListener("pause", sync);
      remoteElement.removeEventListener("timeupdate", sync);
      remoteElement.removeEventListener("durationchange", sync);
      remoteElement.removeEventListener("ratechange", sync);
    };
    const removeRemoteListeners = subscribeNativeRemotePlayback(remoteElement, support, {
      onConnecting: () => setIsConnecting(true),
      onConnect: connect,
      onDisconnect: () => {
        if (sessionRef.current?.protocol === "native") {
          finishNativeDisconnect();
          return;
        }
        setIsConnecting(false);
        setError("已取消系统投屏。");
        clearNativeElement();
      },
    });
    nativeSubscriptionCleanupRef.current = () => {
      removeMediaListeners();
      removeRemoteListeners();
    };
    nativeConnectTimeoutRef.current = window.setTimeout(() => {
      if (!sessionRef.current) {
        setIsConnecting(false);
        setError("系统投屏连接超时。");
        clearNativeElement();
      }
    }, 12_000);

    const prompt = promptNativeRemotePlayback(remoteElement, support);
    void prompt.then(() => {
      if (support === "standard" && remoteElement.remote?.state === "connected") connect();
    }).catch((reason) => {
      setIsConnecting(false);
      setError(reason instanceof Error ? reason.message : "已取消系统投屏。");
      clearNativeElement();
    });
  }, [applySession, clearNativeElement, currentVideo, finishNativeDisconnect, isConnecting, lockCurrentLocalPlayback, playbackRuntime, setMessage, videoRef]);

  const command = useCallback(async (payload: Record<string, unknown>) => {
    const active = sessionRef.current;
    if (!active) return;
    if (active.protocol === "native") {
      const element = nativeElementRef.current;
      if (!element) return;
      const commandName = payload.command;
      if (commandName === "play") await element.play().catch(() => undefined);
      else if (commandName === "pause") element.pause();
      else if (commandName === "seek" && Number.isFinite(Number(payload.time))) element.currentTime = Number(payload.time);
      else if (commandName === "setVolume" && Number.isFinite(Number(payload.volume))) element.volume = Number(payload.volume);
      else if (commandName === "setPlaybackRate" && Number.isFinite(Number(payload.playbackRate))) element.playbackRate = Number(payload.playbackRate);
      return active;
    }
    try {
      const nextSession = await sendCastCommand(active.id, payload);
      applySession(nextSession);
      if (nextSession.errorCode === "playbackRateUnsupported") setMessage("当前投屏设备不支持倍速播放，已保留正常速度。");
      else if (payload.command === "setPlaybackRate" && nextSession.playbackRateMode === "server") {
        setMessage("电视不支持原生倍速，已切换 Windows 实时变速。");
      }
      return nextSession;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "远端控制失败。";
      setError(message);
      setMessage(message);
    }
  }, [applySession, setMessage]);

  const setEnhancementMode = useCallback(async (mode: CastEnhancementMode) => {
    if (isEnhancementChanging) return;
    const active = sessionRef.current;
    if (active?.protocol === "native") return;
    if (!active) {
      persistEnhancementPreference({ mode, prompted: true });
      return;
    }
    setIsEnhancementChanging(true);
    try {
      const nextSession = await command({ command: "setEnhancement", mode });
      if (!nextSession) return;
      persistEnhancementPreference({ mode, prompted: true });
      setMessage(mode === "off" ? "投屏画质增强已关闭。" : "正在切换投屏画质增强，电视会从当前位置继续播放。");
    } finally {
      setIsEnhancementChanging(false);
    }
  }, [command, isEnhancementChanging, persistEnhancementPreference, setMessage]);

  const dismissEnhancementPrompt = useCallback(() => {
    persistEnhancementPreference({ ...enhancementPreference, prompted: true });
  }, [enhancementPreference, persistEnhancementPreference]);

  const stop = useCallback(async (options: { restoreLocal?: boolean; announce?: boolean } = {}) => {
    const active = sessionRef.current;
    if (!active) return;
    const remoteElement = nativeElementRef.current;
    const finalTime = active.protocol === "native" && Number.isFinite(remoteElement?.currentTime)
      ? remoteElement?.currentTime ?? active.currentTime
      : active.currentTime;
    setSession((current) => current ? { ...current, state: "stopping" } : current);
    onRemoteProgress({ ...active, currentTime: finalTime });
    try {
      if (active.protocol === "dlna") await stopCastSession(active.id);
    } catch {
      setMessage("电视未确认停止，已结束本机投屏会话。");
    } finally {
      const element = videoRef.current;
      if (options.restoreLocal !== false && element && Number.isFinite(finalTime)) element.currentTime = finalTime;
      sessionRef.current = null;
      setSession(null);
      if (active.protocol === "dlna") clearStoredDlnaSessionId();
      playbackRuntime.setCurrentTime(finalTime);
      playbackRuntime.setIsPlaying(false);
      releaseLocalPlaybackLock();
      if (active.protocol === "native") clearNativeElement();
      if (options.announce !== false) setMessage("已停止投屏，影片已在本机暂停。");
    }
  }, [clearNativeElement, onRemoteProgress, playbackRuntime, releaseLocalPlaybackLock, setMessage, videoRef]);

  useEffect(() => {
    setNativeSupport(getNativeRemotePlaybackSupport(videoRef.current));
  }, [currentVideo?.id, videoRef]);

  useEffect(() => {
    let disposed = false;
    void readCastEnhancementCapabilities().then((capabilities) => {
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
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    const degradedReason = session?.enhance?.degradedReason;
    const announcementKey = session && degradedReason && !session.enhance?.active ? `${session.id}:${degradedReason}` : "";
    if (!announcementKey || announcementKey === announcedEnhancementStateRef.current) return;
    announcedEnhancementStateRef.current = announcementKey;
    setMessage("投屏画质增强已自动降级为原画，可在投屏面板查看原因。");
  }, [session, setMessage]);

  useEffect(() => {
    const enhance = session?.enhance;
    const sessionId = session?.id;
    const deviceId = session?.protocol === "dlna" ? session.deviceId : null;
    if (!sessionId || !deviceId || !enhance?.encoder || !enhance.targetHeight) return;
    const capabilityKey = `${enhance.encoder}${enhance.targetHeight >= 2160 ? 2160 : 1440}` as "hevc2160" | "h2642160" | "hevc1440" | "h2641440";
    const verified = enhance.active && Number.isFinite(enhance.speed) && Number(enhance.speed) > 0;
    const failedAttempts = (enhance.attempts ?? []).filter((attempt) => ["deviceRejected", "receiverStalled", "transcodeTooSlow"].includes(attempt.reason));
    if (!verified && !failedAttempts.length) return;
    const observationKey = `${sessionId}:${capabilityKey}:${verified ? "ok" : "pending"}:${JSON.stringify(failedAttempts)}`;
    if (observationKey === recordedEnhancementObservationRef.current) return;
    recordedEnhancementObservationRef.current = observationKey;
    try {
      const failureReasons: Record<string, string> = {};
      const failedCapabilities: Record<string, false> = {};
      failedAttempts.forEach((attempt) => {
        const key = `${attempt.encoder}${attempt.targetHeight >= 2160 ? 2160 : 1440}`;
        failedCapabilities[key] = false;
        failureReasons[key] = attempt.reason;
      });
      updateCastDeviceEnhancementProfile(deviceId, {
        ...failedCapabilities,
        ...(verified ? { [capabilityKey]: true } : {}),
        ...(verified ? { transcodedMpegTs: true } : {}),
        ...(failedAttempts.length ? { failureReasons } : {}),
      });
    } catch {
      // 设备画像只是下一次投屏的优化提示，写入失败不影响当前会话。
    }
  }, [session]);

  useEffect(() => {
    const sessionId = getStoredDlnaSessionId();
    if (!sessionId) return;
    let disposed = false;
    void readCastSession(sessionId).then((restoredSession) => {
      if (disposed) return;
      lockCurrentLocalPlayback(videoRef.current);
      applySession(restoredSession);
      setMessage(`已恢复与 ${restoredSession.deviceName} 的投屏连接。`);
    }).catch(() => {
      clearStoredDlnaSessionId();
    });
    return () => {
      disposed = true;
    };
  }, [applySession, lockCurrentLocalPlayback, setMessage, videoRef]);

  useEffect(() => {
    if (!session || session.protocol !== "dlna" || session.state === "stopping") return;
    let disposed = false;
    let timer: number | null = null;
    const poll = async () => {
      try {
        const nextSession = await readCastSession(session.id);
        if (disposed) return;
        applySession(nextSession);
        if (nextSession.state === "disconnected") {
          setError("远端播放已停止或投屏设备已断开连接。");
          void stop({ announce: false });
          return;
        }
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : "无法读取投屏状态。");
      }
      if (!disposed) timer = window.setTimeout(poll, document.hidden ? 5000 : session.state === "paused" ? 2000 : 1000);
    };
    timer = window.setTimeout(poll, 1000);
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [applySession, session?.id, session?.protocol, session?.state, stop]);

  useEffect(() => {
    if (session?.protocol !== "native") return;
    const timer = window.setInterval(() => {
      const token = nativeTokenRef.current;
      if (token) void refreshCastMediaToken(token.id).catch(() => setError("系统投屏媒体凭证续期失败。"));
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [session?.protocol]);

  useEffect(() => {
    const active = sessionRef.current;
    if (!active || !currentVideo || currentVideo.id === active.videoId) return;
    if (active.protocol === "native") {
      void stop({ restoreLocal: false, announce: false }).then(() => {
        setMessage("影片已切换，请重新选择系统投屏设备。");
      });
      return;
    }
    const deviceId = active.deviceId;
    void stop({ restoreLocal: false, announce: false }).then(() => {
      if (deviceId) return startDlna(deviceId);
    });
  }, [currentVideo, setMessage, startDlna, stop]);

  useEffect(() => {
    const preparedKey = nativePreparedKeyRef.current;
    const currentKey = currentVideo && currentMediaRootId
      ? `${currentMediaRootId}\n${currentVideo.id}\n${sourceChoice}`
      : null;
    if (!preparedKey || preparedKey === currentKey || sessionRef.current) return;
    clearNativeElement();
  }, [clearNativeElement, currentMediaRootId, currentVideo, sourceChoice]);

  useEffect(() => () => {
    releaseLocalPlaybackLock();
    clearNativeElement(true, false);
  }, [clearNativeElement, releaseLocalPlaybackLock]);

  const enhancementDisabledReason = session?.protocol === "native"
    ? "系统投屏暂不支持本机画质增强"
    : isEnhancementChanging
      ? "正在切换投屏画质增强"
      : !enhancementCapabilities
        ? "正在检测本机画质增强能力"
        : !enhancementCapabilities.available
          ? `画质增强不可用：${describeCastEnhancementReason(enhancementCapabilities.reason)}`
          : undefined;

  return {
    devices,
    session,
    nativeSupport,
    isNativePrepared,
    isPreparingNative,
    isActive: Boolean(session && session.state !== "disconnected" && session.state !== "error"),
    isDiscovering,
    isConnecting,
    error,
    enhancementCapabilities,
    enhancementPreference,
    isEnhancementChanging,
    enhancementDisabledReason,
    discover,
    prepareNative,
    startNative,
    startDlna,
    togglePlay: () => command({ command: sessionRef.current?.state === "paused" ? "play" : "pause" }),
    seek: (time: number) => command({ command: "seek", time }),
    setVolume: (volume: number) => command({ command: "setVolume", volume }),
    setPlaybackRate: (playbackRate: number) => command({ command: "setPlaybackRate", playbackRate }),
    setEnhancementMode,
    dismissEnhancementPrompt,
    stop,
  };
}

export type CastController = ReturnType<typeof useCastController>;
