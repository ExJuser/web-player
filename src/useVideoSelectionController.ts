import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { PlayerPreferences, PlaylistFilter, VideoItem } from "./playerTypes";
import type { RatingPlaylistMode } from "./playerUiState";

type SelectVideoOptions = {
  autoPlay?: boolean;
  focus?: boolean;
  preservePlaylistContext?: boolean;
  updateRoute?: boolean;
  keepDuplicatePlaylist?: boolean;
  keepVersionPlaylist?: boolean;
  keepRatingPlaylist?: boolean;
};

type UseVideoSelectionControllerOptions = {
  autoSubtitleSelectionVideoIdRef: MutableRefObject<string | null>;
  cancelAutoNextPrompt: () => void;
  focusPlayer: () => void;
  isMainVideoLoadingRef: MutableRefObject<boolean>;
  pendingAutoPlayVideoIdRef: MutableRefObject<string | null>;
  persistCurrentProgress: () => void;
  playerPreferencesRef: MutableRefObject<PlayerPreferences>;
  replacePlayerPreferences: (nextPreferences: PlayerPreferences) => void;
  resetTimelinePreview: () => void;
  resetHoldSpeedState: () => void;
  onNavigateToPlayer: (videoId: string) => void;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setCurrentVideoId: Dispatch<SetStateAction<string | null>>;
  setDuration: Dispatch<SetStateAction<number>>;
  setIsDuplicatePlaylistActive: Dispatch<SetStateAction<boolean>>;
  setIsVersionPlaylistActive: Dispatch<SetStateAction<boolean>>;
  setIsMainVideoLoading: Dispatch<SetStateAction<boolean>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setPlaylistFilter: Dispatch<SetStateAction<PlaylistFilter>>;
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
  playerPreferencesRef,
  replacePlayerPreferences,
  resetTimelinePreview,
  resetHoldSpeedState,
  onNavigateToPlayer,
  setCurrentTime,
  setCurrentVideoId,
  setDuration,
  setIsDuplicatePlaylistActive,
  setIsVersionPlaylistActive,
  setIsMainVideoLoading,
  setIsPlaying,
  setPlaylistFilter,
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
        if (!options?.keepDuplicatePlaylist) {
          setPlaylistPage(1);
          setIsDuplicatePlaylistActive(false);
        }
        if (!options?.keepVersionPlaylist) {
          setPlaylistPage(1);
          setIsVersionPlaylistActive(false);
        }
        if (!options?.keepRatingPlaylist) {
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
      setCurrentTime,
      setCurrentVideoId,
      setDuration,
      setIsDuplicatePlaylistActive,
      setIsVersionPlaylistActive,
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
