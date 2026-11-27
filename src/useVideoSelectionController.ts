import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { VideoItem } from "./playerTypes";
import type { RatingPlaylistMode } from "./playerUiState";

type SelectVideoOptions = {
  autoPlay?: boolean;
  focus?: boolean;
  preservePlaylistContext?: boolean;
  updateRoute?: boolean;
  keepRatingPlaylist?: boolean;
};

type UseVideoSelectionControllerOptions = {
  autoSubtitleSelectionVideoIdRef: MutableRefObject<string | null>;
  cancelAutoNextPrompt: () => void;
  focusPlayer: () => void;
  isMainVideoLoadingRef: MutableRefObject<boolean>;
  pendingAutoPlayVideoIdRef: MutableRefObject<string | null>;
  persistCurrentProgress: () => void;
  /**
   * 目标影片在当前播放列表里所在的页；不在列表里（或范围即将变化）时返回 null。
   *
   * 选中影片时直接落到这一页，而不是先回第 1 页再让自动滚动改回来：那一次中间状态
   * 会让底部“第 X / Y 页”和列表内容闪一帧；用户刚滚过列表时自动滚动还会被
   * 800ms 节流跳过，页码就真的停在第 1 页了。
   */
  resolvePlaylistPage?: (videoId: string) => number | null;
  resetTimelinePreview: () => void;
  resetHoldSpeedState: () => void;
  onNavigateToPlayer: (videoId: string) => void;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setCurrentVideoId: Dispatch<SetStateAction<string | null>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setIsMainVideoLoading: Dispatch<SetStateAction<boolean>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setPlaylistPage: Dispatch<SetStateAction<number>>;
  setRatingPlaylistMode: Dispatch<SetStateAction<RatingPlaylistMode | null>>;
  setVideoAspectRatio: Dispatch<SetStateAction<number>>;
  updateSelectedSubtitleId: (nextSubtitleId: string) => void;
  videosRef: MutableRefObject<VideoItem[]>;
};

export function useVideoSelectionController({
  autoSubtitleSelectionVideoIdRef,
  cancelAutoNextPrompt,
  focusPlayer,
  isMainVideoLoadingRef,
  pendingAutoPlayVideoIdRef,
  persistCurrentProgress,
  resetTimelinePreview,
  resetHoldSpeedState,
  onNavigateToPlayer,
  resolvePlaylistPage,
  setCurrentTime,
  setCurrentVideoId,
  setDuration,
  setIsMainVideoLoading,
  setIsPlaying,
  setPlaylistPage,
  setRatingPlaylistMode,
  setVideoAspectRatio,
  updateSelectedSubtitleId,
  videosRef,
}: UseVideoSelectionControllerOptions) {
  const selectVideo = useCallback(
    (videoId: string, options?: SelectVideoOptions) => {
      if (!videosRef.current.some((video) => video.id === videoId)) return;
      cancelAutoNextPrompt();
      persistCurrentProgress();
      resetHoldSpeedState();
      if (!options?.preservePlaylistContext) {
        if (!options?.keepRatingPlaylist) {
          setPlaylistPage(resolvePlaylistPage?.(videoId) ?? 1);
          setRatingPlaylistMode(null);
        }
      }
      if (options?.updateRoute !== false) onNavigateToPlayer(videoId);
      pendingAutoPlayVideoIdRef.current = options?.autoPlay === false ? null : videoId;
      autoSubtitleSelectionVideoIdRef.current = videoId;
      isMainVideoLoadingRef.current = true;
      setIsMainVideoLoading(true);
      setCurrentVideoId(videoId);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      resetTimelinePreview();
      updateSelectedSubtitleId("off");
      setVideoAspectRatio(16 / 9);
      if (options?.focus !== false) focusPlayer();
    },
    [
      autoSubtitleSelectionVideoIdRef,
      cancelAutoNextPrompt,
      focusPlayer,
      isMainVideoLoadingRef,
      pendingAutoPlayVideoIdRef,
      persistCurrentProgress,
      resetTimelinePreview,
      resetHoldSpeedState,
      onNavigateToPlayer,
      resolvePlaylistPage,
      setCurrentTime,
      setCurrentVideoId,
      setDuration,
      setIsMainVideoLoading,
      setIsPlaying,
      setPlaylistPage,
      setRatingPlaylistMode,
      setVideoAspectRatio,
      updateSelectedSubtitleId,
    ],
  );

  return { selectVideo };
}
