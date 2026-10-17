import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { createProgress, deletePlayerProgress, resolveProgressCompleted, savePlayerFavorite, savePlayerProgress } from "./playerStorage";
import { addPlaybackHistoryInterval } from "./playbackHistory";
import type { ProgressStore, VideoItem } from "./playerTypes";

type UseProgressFavoritesControllerOptions = {
  clearedProgressVideoIdsRef: MutableRefObject<Set<string>>;
  currentVideo: VideoItem | null;
  currentVideoId: string | null;
  favoriteVideoIdsRef: MutableRefObject<Set<string>>;
  isPrivacyMode: boolean;
  progressStoreRef: MutableRefObject<ProgressStore>;
  setFavoriteVideoIds: Dispatch<SetStateAction<Set<string>>>;
  setCurrentTime: Dispatch<SetStateAction<number>>;
  setMessage: (message: string) => void;
  setProgressStore: Dispatch<SetStateAction<ProgressStore>>;
  updateWatchActivity: (video: VideoItem, delta: { completedCount?: number }, updatedAt?: number) => void;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
};

type UpdateProgressOptions = {
  /** 这是"看完了"的收尾写入。 */
  completed?: boolean;
  /**
   * 这次写入时是否真的在播放（服务端就用它当播放心跳，见 `savePlayerProgress`）。
   * 暂停、播完、离开播放器时补写的进度必须显式报 `false`，否则刷片全库升级会一直以为用户在播放。
   * 不传表示与播放无关，不改动心跳。
   */
  playing?: boolean;
};

export function useProgressFavoritesController({
  clearedProgressVideoIdsRef,
  currentVideo,
  currentVideoId,
  favoriteVideoIdsRef,
  isPrivacyMode,
  progressStoreRef,
  setCurrentTime,
  setFavoriteVideoIds,
  setMessage,
  setProgressStore,
  updateWatchActivity,
  videoRef,
}: UseProgressFavoritesControllerOptions) {
  const updateProgress = useCallback(
    (video: VideoItem, currentTime: number, duration: number, options: UpdateProgressOptions = {}) => {
      // 先取上一次的进度：普通保存（暂停/seek/切下一集）不传 completed，
      // 必须沿用旧值，不能把播完写入的 true 覆盖回 false。
      const previous = progressStoreRef.current[video.id];
      const completed = resolveProgressCompleted(options.completed, previous?.completed);
      if (!completed && clearedProgressVideoIdsRef.current.has(video.id)) {
        if (currentTime < 0.5) return;
        clearedProgressVideoIdsRef.current.delete(video.id);
      }

      const nextDuration =
        Number.isFinite(duration) && duration > 0
          ? duration
          : previous?.duration && previous.duration > 0
            ? previous.duration
            : video.duration && video.duration > 0
              ? video.duration
              : 0;
      const progress = createProgress(currentTime, nextDuration, completed);
      if (!progress) return;
      const history = isPrivacyMode
        ? previous?.history
        : addPlaybackHistoryInterval(previous?.history, previous?.currentTime ?? 0, currentTime, nextDuration, progress.updatedAt);
      if (history) progress.history = history;

      const nextStore = {
        ...progressStoreRef.current,
        [video.id]: progress,
      };
      progressStoreRef.current = nextStore;
      setProgressStore(nextStore);

      if (progress.completed && !previous?.completed) {
        updateWatchActivity(video, { completedCount: 1 }, progress.updatedAt);
      }

      savePlayerProgress(video.id, progress, { playing: options.playing }).catch(() => {
        setMessage("无法写入项目数据目录，请确认通过 npm run dev 或 npm run preview 启动。");
      });
    },
    [clearedProgressVideoIdsRef, isPrivacyMode, progressStoreRef, setMessage, setProgressStore, updateWatchActivity],
  );

  const replaceProgressStore = useCallback((nextStore: ProgressStore, successMessage?: string) => {
    const previousStore = progressStoreRef.current;
    progressStoreRef.current = nextStore;
    setProgressStore(nextStore);

    const changedVideoIds = Array.from(new Set([...Object.keys(previousStore), ...Object.keys(nextStore)])).filter((videoId) => {
      const previous = previousStore[videoId];
      const next = nextStore[videoId];
      if (previous === next) return false;
      return JSON.stringify(previous ?? null) !== JSON.stringify(next ?? null);
    });
    Promise.all(
      changedVideoIds.map((videoId) =>
        nextStore[videoId] ? savePlayerProgress(videoId, nextStore[videoId]) : deletePlayerProgress(videoId),
      ),
    )
      .then(() => {
        if (successMessage) setMessage(successMessage);
      })
      .catch(() => {
        setMessage("无法写入项目数据目录，请确认通过 npm run dev 或 npm run preview 启动。");
      });
  }, [progressStoreRef, setMessage, setProgressStore]);

  const replaceFavorites = useCallback((nextFavorites: Set<string>, successMessage?: string) => {
    const previousFavorites = favoriteVideoIdsRef.current;
    favoriteVideoIdsRef.current = nextFavorites;
    setFavoriteVideoIds(new Set(nextFavorites));

    const changedVideoIds = Array.from(new Set([...previousFavorites, ...nextFavorites])).filter(
      (videoId) => previousFavorites.has(videoId) !== nextFavorites.has(videoId),
    );
    Promise.all(
      changedVideoIds.map((videoId) =>
        savePlayerFavorite(videoId, nextFavorites.has(videoId)),
      ),
    )
      .then(() => {
        if (successMessage) setMessage(successMessage);
      })
      .catch(() => {
        setMessage("无法写入项目数据目录，请确认通过 npm run dev 或 npm run preview 启动。");
      });
  }, [favoriteVideoIdsRef, setFavoriteVideoIds, setMessage]);

  const toggleFavorite = useCallback(
    (video: VideoItem) => {
      const nextFavorites = new Set(favoriteVideoIdsRef.current);
      if (nextFavorites.has(video.id)) {
        nextFavorites.delete(video.id);
        replaceFavorites(nextFavorites, `已取消收藏《${video.name}》`);
      } else {
        nextFavorites.add(video.id);
        replaceFavorites(nextFavorites, `已收藏《${video.name}》`);
      }
    },
    [favoriteVideoIdsRef, replaceFavorites],
  );

  const toggleCurrentFavorite = useCallback(() => {
    if (!currentVideo) return;
    toggleFavorite(currentVideo);
  }, [currentVideo, toggleFavorite]);

  const resetVideoProgress = useCallback(
    (video: VideoItem) => {
      clearedProgressVideoIdsRef.current.add(video.id);
      const nextStore = { ...progressStoreRef.current };
      delete nextStore[video.id];

      if (currentVideoId === video.id) {
        const element = videoRef.current;
        if (element && Number.isFinite(element.duration)) {
          element.currentTime = 0;
        }
        setCurrentTime(0);
      }
      replaceProgressStore(nextStore, `已清除《${video.name}》的播放进度`);
    },
    [clearedProgressVideoIdsRef, currentVideoId, progressStoreRef, replaceProgressStore, setCurrentTime, videoRef],
  );

  /**
   * 手动标记看完 / 未看完。
   *
   * 「看完」写成片尾进度并显式 completed=true，后续暂停/seek 会沿用这个状态；
   * 「未看完」直接清掉进度（沿用「清除进度」的语义），而不是把 completed 改回 false
   * 却把 currentTime 留在片尾——那会让首页既不算已看完、也不显示继续观看。
   */
  const setVideoCompleted = useCallback(
    (video: VideoItem, completed: boolean) => {
      const previous = progressStoreRef.current[video.id];
      if (!completed) {
        if (previous) resetVideoProgress(video);
        return;
      }
      if (previous?.completed) return;
      const duration = previous?.duration && previous.duration > 0
        ? previous.duration
        : video.duration && video.duration > 0
          ? video.duration
          : 0;
      updateProgress(video, duration, duration, { completed: true, playing: false });
    },
    [progressStoreRef, resetVideoProgress, updateProgress],
  );

  return {
    resetVideoProgress,
    setVideoCompleted,
    toggleCurrentFavorite,
    toggleFavorite,
    updateProgress,
  };
}
