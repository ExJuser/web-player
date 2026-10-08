import { useEffect, useRef, type MutableRefObject } from "react";

import { revokeObjectUrl } from "./appResourceCleanup";
import { thumbnailCommitBatchSize, thumbnailGenerationConcurrency, thumbnailLookupConcurrency } from "./playerConstants";
import type { ThumbnailQueueFailure, ThumbnailQueueProgress } from "./thumbnailQueuePlan";
import { mergeThumbnailQueueFailures } from "./thumbnailQueuePlan";
import type { VideoItem, VideoMetadata } from "./playerTypes";
import type { ThumbnailVariant } from "./playerStorage";
import { generateVideoThumbnail, loadAvailableVideoThumbnail } from "./videoThumbnail";

export type ThumbnailQueueUpdate = {
  videoId: string;
  status: NonNullable<VideoItem["thumbnailStatus"]>;
  url?: string;
  metadata?: VideoMetadata;
};

type UseThumbnailQueueControllerOptions = {
  applyVideoThumbnailUpdates: (updates: ThumbnailQueueUpdate[]) => void;
  getThumbnailStatus?: (video: VideoItem) => VideoItem["thumbnailStatus"];
  isMainVideoLoading: boolean;
  isPlaylistScrolling: boolean;
  isScanning: boolean;
  libraryIdRef: MutableRefObject<string | null>;
  thumbnailQueueVideoIdsKey: string;
  thumbnailVariant?: ThumbnailVariant;
  videosRef: MutableRefObject<VideoItem[]>;
  /**
   * 本轮队列的进度（分子/分母）与失败清单。失败项要留痕并给出重试入口：
   * 以前失败只回一个 `status: "failed"`，用户只能看到一张空占位。
   */
  onProgress?: (progress: ThumbnailQueueProgress) => void;
  /**
   * 外部重试计数：值变化就重跑一轮队列。
   * 未就绪的项本来就等于"上次没成功的项"，所以重试不需要单独维护一份待办清单。
   */
  retryToken?: number;
};

export function useThumbnailQueueController({
  applyVideoThumbnailUpdates,
  getThumbnailStatus = (video) => video.thumbnailStatus,
  isMainVideoLoading,
  isPlaylistScrolling,
  isScanning,
  libraryIdRef,
  thumbnailQueueVideoIdsKey,
  thumbnailVariant = "standard",
  videosRef,
  onProgress,
  retryToken = 0,
}: UseThumbnailQueueControllerOptions) {
  const thumbnailLoadRunIdRef = useRef(0);
  const failuresRef = useRef<ThumbnailQueueFailure[]>([]);
  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);
  // 滚动状态通过 ref 感知：滚动中挂起加载而不是 abort 重来，
  // 避免每次滚动开始/停止都重新 fetch/解码全部未就绪缩略图。
  const isPlaylistScrollingRef = useRef(isPlaylistScrolling);
  useEffect(() => {
    isPlaylistScrollingRef.current = isPlaylistScrolling;
  }, [isPlaylistScrolling]);

  useEffect(() => {
    const runId = thumbnailLoadRunIdRef.current + 1;
    thumbnailLoadRunIdRef.current = runId;
    let isCancelled = false;
    const abortController = new AbortController();
    const orderedVideoIds = thumbnailQueueVideoIdsKey ? thumbnailQueueVideoIdsKey.split("\n") : [];
    const videoById = new Map(videosRef.current.map((video) => [video.id, video]));
    // 分母只算"本轮确实要产的"：已经 ready 的不计入，否则进度会虚高（自检③数字不撒谎）。
    const pendingVideoIds = orderedVideoIds.filter((videoId) => {
      const video = videoById.get(videoId);
      return Boolean(video) && getThumbnailStatus(video as VideoItem) !== "ready";
    });
    let doneCount = 0;
    let failures = failuresRef.current;
    const report = (isRunning: boolean) => {
      onProgressRef.current?.({
        isRunning,
        total: pendingVideoIds.length,
        done: doneCount,
        failed: failures,
      });
    };

    if (isScanning || isMainVideoLoading || !orderedVideoIds.length) {
      // 让路不属于失败，也不该把失败清单擦掉：界面要继续显示"有 N 张失败、可以重试"。
      report(false);
      return () => {
        isCancelled = true;
        abortController.abort();
      };
    }
    if (!pendingVideoIds.length) {
      report(false);
      return () => {
        isCancelled = true;
        abortController.abort();
      };
    }

    const isCurrentRun = () => !isCancelled && thumbnailLoadRunIdRef.current === runId;
    const waitIfSuspended = async () => {
      while (!isCancelled && isPlaylistScrollingRef.current) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 60));
      }
    };
    const commitUpdates = (updates: ThumbnailQueueUpdate[]) => {
      if (!updates.length) return;
      if (!isCurrentRun()) {
        updates.forEach((update) => revokeObjectUrl(update.url));
        return;
      }
      doneCount += updates.length;
      // 这次成功的项要从失败清单里划掉：否则重试成功后行上还挂着"失败 N 张"。
      const resolvedIds = new Set(updates.filter((update) => update.status === "ready").map((update) => update.videoId));
      if (resolvedIds.size) {
        failures = failures.filter((item) => !resolvedIds.has(item.videoId));
        failuresRef.current = failures;
      }
      applyVideoThumbnailUpdates(updates);
      report(true);
    };
    const createFailureUpdate = (video: VideoItem, error: unknown): ThumbnailQueueUpdate | null => {
      if (error instanceof Error && error.name === "AbortError") return null;
      failures = mergeThumbnailQueueFailures(failures, [{
        videoId: video.id,
        name: video.name,
        message: error instanceof Error ? error.message : String(error ?? ""),
      }]);
      failuresRef.current = failures;
      return { videoId: video.id, status: "failed" };
    };
    const pendingGeneration: Array<VideoItem | undefined> = new Array(orderedVideoIds.length);
    const lookupUpdates: Array<ThumbnailQueueUpdate | undefined> = new Array(orderedVideoIds.length);

    const lookupWorker = async (workerIndex: number) => {
      for (let index = workerIndex; index < orderedVideoIds.length; index += thumbnailLookupConcurrency) {
        await waitIfSuspended();
        if (!isCurrentRun()) return;
        const video = videoById.get(orderedVideoIds[index]);
        if (!video || getThumbnailStatus(video) === "ready") continue;
        try {
          const loaded = await loadAvailableVideoThumbnail(libraryIdRef.current, video, abortController.signal, thumbnailVariant);
          if (loaded) lookupUpdates[index] = { videoId: video.id, status: "ready", url: loaded.thumbnailUrl, metadata: loaded.metadata };
          else pendingGeneration[index] = video;
        } catch (error) {
          lookupUpdates[index] = createFailureUpdate(video, error) ?? undefined;
        }
      }
    };

    const generateBatch = async (videos: VideoItem[]) => {
      const updates = await Promise.all(videos.map(async (video): Promise<ThumbnailQueueUpdate | null> => {
        try {
          const loaded = await generateVideoThumbnail(libraryIdRef.current, video, abortController.signal, thumbnailVariant);
          return { videoId: video.id, status: "ready", url: loaded.thumbnailUrl, metadata: loaded.metadata };
        } catch (error) {
          return createFailureUpdate(video, error);
        }
      }));
      commitUpdates(updates.filter((update): update is ThumbnailQueueUpdate => Boolean(update)));
    };

    const commitUpdatesAcrossFrames = async (updates: ThumbnailQueueUpdate[]) => {
      for (let index = 0; index < updates.length; index += thumbnailCommitBatchSize) {
        if (!isCurrentRun()) {
          updates.slice(index).forEach((update) => revokeObjectUrl(update.url));
          return;
        }
        commitUpdates(updates.slice(index, index + thumbnailCommitBatchSize));
        if (index + thumbnailCommitBatchSize < updates.length) {
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
        }
      }
    };

    const loadQueuedThumbnails = async () => {
      report(true);
      await waitIfSuspended();
      if (!isCurrentRun()) return;
      await Promise.all(Array.from({ length: Math.min(thumbnailLookupConcurrency, orderedVideoIds.length) }, (_, index) => lookupWorker(index)));
      await commitUpdatesAcrossFrames(lookupUpdates.filter((update): update is ThumbnailQueueUpdate => Boolean(update)));
      if (!isCurrentRun()) return;
      const videos = pendingGeneration.filter((video): video is VideoItem => Boolean(video));
      for (let index = 0; index < videos.length && isCurrentRun(); index += thumbnailGenerationConcurrency) {
        await waitIfSuspended();
        if (!isCurrentRun()) break;
        await generateBatch(videos.slice(index, index + thumbnailGenerationConcurrency));
      }
      if (isCurrentRun()) report(false);
    };

    void loadQueuedThumbnails();

    return () => {
      isCancelled = true;
      abortController.abort();
    };
  }, [applyVideoThumbnailUpdates, getThumbnailStatus, isMainVideoLoading, isScanning, libraryIdRef, retryToken, thumbnailQueueVideoIdsKey, thumbnailVariant, videosRef]);
}
