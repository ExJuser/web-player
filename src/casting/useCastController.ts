import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import type { PlaybackRuntimeApi } from "../playbackRuntime";
import type { VideoItem } from "../playerTypes";
import {
  discoverDlnaDevices,
  readCastSession,
  sendCastCommand,
  startDlnaCast,
  stopCastSession,
} from "./castClient";
import type { CastDevice, CastSession } from "./castTypes";

type UseCastControllerOptions = {
  currentVideo: VideoItem | null;
  currentMediaRootId: string | null;
  sourceChoice: "compatible" | "original";
  playbackRuntime: PlaybackRuntimeApi;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  setMessage: (message: string) => void;
  onRemoteProgress: (session: CastSession) => void;
};

function isRemotePlaying(session: CastSession) {
  return session.state === "casting" || session.state === "connecting";
}

export function useCastController({
  currentVideo,
  currentMediaRootId,
  sourceChoice,
  playbackRuntime,
  videoRef,
  setMessage,
  onRemoteProgress,
}: UseCastControllerOptions) {
  const [devices, setDevices] = useState<CastDevice[]>([]);
  const [session, setSession] = useState<CastSession | null>(null);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState("");
  const sessionRef = useRef<CastSession | null>(null);
  const lastProgressSaveAtRef = useRef(0);

  const applySession = useCallback((nextSession: CastSession) => {
    sessionRef.current = nextSession;
    setSession(nextSession);
    playbackRuntime.setCurrentTime(nextSession.currentTime);
    if (nextSession.duration > 0) playbackRuntime.setDuration(nextSession.duration);
    playbackRuntime.setIsPlaying(isRemotePlaying(nextSession));
    if (Date.now() - lastProgressSaveAtRef.current >= 5000) {
      lastProgressSaveAtRef.current = Date.now();
      onRemoteProgress(nextSession);
    }
  }, [onRemoteProgress, playbackRuntime]);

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

  const startDlna = useCallback(async (deviceId: string) => {
    if (!currentVideo || !currentMediaRootId || isConnecting) return;
    const element = videoRef.current;
    const currentTime = Number.isFinite(element?.currentTime) ? element?.currentTime ?? 0 : playbackRuntime.getCurrentTime();
    const autoplay = element ? !element.paused : playbackRuntime.getIsPlaying();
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
        currentTime,
        autoplay,
      });
      element?.pause();
      applySession(nextSession);
      setMessage(`正在投屏到 ${nextSession.deviceName}`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "投屏连接失败。";
      setError(message);
      setMessage(message);
    } finally {
      setIsConnecting(false);
    }
  }, [applySession, currentMediaRootId, currentVideo, isConnecting, playbackRuntime, setMessage, sourceChoice, videoRef]);

  const command = useCallback(async (payload: Record<string, unknown>) => {
    const active = sessionRef.current;
    if (!active || active.protocol !== "dlna") return;
    try {
      applySession(await sendCastCommand(active.id, payload));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "远端控制失败。";
      setError(message);
      setMessage(message);
    }
  }, [applySession, setMessage]);

  const stop = useCallback(async (options: { restoreLocal?: boolean; announce?: boolean } = {}) => {
    const active = sessionRef.current;
    if (!active) return;
    setSession((current) => current ? { ...current, state: "stopping" } : current);
    onRemoteProgress(active);
    try {
      if (active.protocol === "dlna") await stopCastSession(active.id);
    } catch {
      setMessage("电视未确认停止，已结束本机投屏会话。");
    } finally {
      const element = videoRef.current;
      if (options.restoreLocal !== false && element && Number.isFinite(active.currentTime)) element.currentTime = active.currentTime;
      sessionRef.current = null;
      setSession(null);
      playbackRuntime.setCurrentTime(active.currentTime);
      playbackRuntime.setIsPlaying(false);
      if (options.announce !== false) setMessage("已停止投屏，影片已在本机暂停。");
    }
  }, [onRemoteProgress, playbackRuntime, setMessage, videoRef]);

  useEffect(() => {
    if (!session || session.protocol !== "dlna" || session.state === "stopping") return;
    let disposed = false;
    let timer: number | null = null;
    const poll = async () => {
      try {
        const nextSession = await readCastSession(session.id);
        if (disposed) return;
        applySession(nextSession);
        if (nextSession.state === "disconnected") setError("投屏设备已断开连接。");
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
  }, [applySession, session?.id, session?.protocol, session?.state]);

  useEffect(() => {
    const active = sessionRef.current;
    if (!active || !currentVideo || currentVideo.id === active.videoId) return;
    const deviceId = active.deviceId;
    void stop({ restoreLocal: false, announce: false }).then(() => {
      if (deviceId) return startDlna(deviceId);
    });
  }, [currentVideo, startDlna, stop]);

  useEffect(() => () => {
    const active = sessionRef.current;
    if (active?.protocol === "dlna") void stopCastSession(active.id);
  }, []);

  return {
    devices,
    session,
    isActive: Boolean(session && session.state !== "disconnected" && session.state !== "error"),
    isDiscovering,
    isConnecting,
    error,
    discover,
    startDlna,
    togglePlay: () => command({ command: sessionRef.current?.state === "paused" ? "play" : "pause" }),
    seek: (time: number) => command({ command: "seek", time }),
    setVolume: (volume: number) => command({ command: "setVolume", volume }),
    stop,
  };
}

export type CastController = ReturnType<typeof useCastController>;
