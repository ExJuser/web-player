import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import { clamp } from "./playerInteractionUtils";
import { savePlayerSetting } from "./playerStorage";
import type { PlayerPersistentSettings } from "./playerTypes";
import { setNormalizedMediaVolume } from "./audioNormalization";

type UsePlayerVolumeControllerOptions = {
  currentVideoId: string | null;
  /**
   * 读"画面被定制画中画小窗拿着时的元素"。
   * 小窗打开期间 `videoRef` 是空的，音量与静音必须落到这个元素上，
   * 否则小窗里的音量滑块拖了、主窗口静音键按了，声音都没有变化。
   */
  getDetachedVideo?: () => HTMLVideoElement | null;
  hasLoadedPlayerDataStoreRef: MutableRefObject<boolean>;
  initialVolume: number;
  initialMuted: boolean;
  playerSettingsRef: MutableRefObject<PlayerPersistentSettings>;
  showPlayerOverlayFeedback: (message: string) => void;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
};

export function usePlayerVolumeController({
  currentVideoId,
  getDetachedVideo,
  hasLoadedPlayerDataStoreRef,
  initialVolume,
  initialMuted,
  playerSettingsRef,
  showPlayerOverlayFeedback,
  videoRef,
}: UsePlayerVolumeControllerOptions) {
  const initialVolumeRef = useRef(initialVolume);
  const initialMutedRef = useRef(initialMuted);
  const [volume, setVolume] = useState(initialVolumeRef.current);
  const [isMuted, setIsMuted] = useState(initialMutedRef.current);

  useEffect(() => {
    const element = getDetachedVideo?.() ?? videoRef.current;
    if (!element) return;
    setNormalizedMediaVolume(element, volume, isMuted);
  }, [currentVideoId, getDetachedVideo, isMuted, videoRef, volume]);

  useEffect(() => {
    playerSettingsRef.current = {
      ...playerSettingsRef.current,
      volume,
      muted: isMuted,
    };
    if (!hasLoadedPlayerDataStoreRef.current) return;
    savePlayerSetting("volume", volume).catch(() => undefined);
    // 静音也必须落库：以前只存音量，刷新/重开页面后 isMuted 回到 false，
    // 于是按已保存的音量直接出声。
    savePlayerSetting("muted", isMuted).catch(() => undefined);
  }, [hasLoadedPlayerDataStoreRef, isMuted, playerSettingsRef, volume]);

  const changeVolume = useCallback((nextVolume: number) => {
    const normalizedVolume = clamp(nextVolume, 0, 1);
    setVolume(normalizedVolume);
    if (normalizedVolume > 0) {
      setIsMuted(false);
    }
    showPlayerOverlayFeedback(`音量 ${Math.round(normalizedVolume * 100)}%`);
  }, [showPlayerOverlayFeedback]);

  const adjustVolume = useCallback((delta: number) => {
    changeVolume(volume + delta);
  }, [changeVolume, volume]);

  const toggleMute = useCallback(() => {
    if (!currentVideoId) return;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    showPlayerOverlayFeedback(nextMuted ? "音量 静音" : `音量 ${Math.round(volume * 100)}%`);
  }, [currentVideoId, isMuted, showPlayerOverlayFeedback, volume]);

  /** 供"应用已保存的设置"使用：把持久化的静音状态同步进播放器。 */
  const setMuted = useCallback((nextMuted: boolean) => {
    setIsMuted(Boolean(nextMuted));
  }, []);

  return {
    adjustVolume,
    changeVolume,
    isMuted,
    setMuted,
    setVolume,
    toggleMute,
    volume,
  };
}
