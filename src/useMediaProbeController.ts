import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { fetchLocalJson as fetchJson } from "./localApiClient";
import { isUsableCachedPlayability } from "./mediaPlayabilityCache";
import type { MediaProbeResponse } from "./appTypes";
import type { VideoItem } from "./playerTypes";

type UseMediaProbeControllerOptions = {
  canUseServerMediaTools: boolean;
  currentMediaRootId: string | null;
  currentVideo: VideoItem | null;
  mediaProbeVideoIdRef: MutableRefObject<string | null>;
  setMediaProbeVideoId: Dispatch<SetStateAction<string | null>>;
  updateVideoMetadata: (videoId: string, metadata: NonNullable<MediaProbeResponse["metadata"]>) => void;
  updateVideoPlayability: (videoId: string, playability: NonNullable<VideoItem["playability"]>) => void;
};

export type MediaProbeRequestEntry = {
  key: string;
  promise: Promise<MediaProbeResponse>;
};

export function reuseOrCreateMediaProbeRequest(
  current: MediaProbeRequestEntry | null,
  key: string,
  load: () => Promise<MediaProbeResponse>,
) {
  if (current?.key === key) return current;
  return { key, promise: load() };
}

export function useMediaProbeController({
  canUseServerMediaTools,
  currentMediaRootId,
  currentVideo,
  mediaProbeVideoIdRef,
  setMediaProbeVideoId,
  updateVideoMetadata,
  updateVideoPlayability,
}: UseMediaProbeControllerOptions) {
  const requestRef = useRef<MediaProbeRequestEntry | null>(null);

  useEffect(() => {
    if (!currentVideo || !currentMediaRootId || !canUseServerMediaTools) return;
    // 旧口径的探测结果（没有 containerUndemuxable）不能当成"已经探过"：
    // 它会让画面区提示永远不出现，而且用户看不到任何解释。
    if (isUsableCachedPlayability(currentVideo.playability)) return;

    let isCancelled = false;
    const videoId = currentVideo.id;
    const requestKey = `${currentMediaRootId}\u0000${videoId}\u0000${currentVideo.relativePath}`;
    const previousRequest = requestRef.current;
    const request = reuseOrCreateMediaProbeRequest(previousRequest, requestKey, () => (
      fetchJson<MediaProbeResponse>("/api/media/probe", {
        method: "POST",
        body: JSON.stringify({
          rootId: currentMediaRootId,
          relativePath: currentVideo.relativePath,
        }),
      })
    ));
    requestRef.current = request;
    if (request !== previousRequest) {
      mediaProbeVideoIdRef.current = videoId;
      setMediaProbeVideoId(videoId);
    }
    request.promise
      .then((payload) => {
        if (isCancelled) return;
        updateVideoPlayability(videoId, payload.playability);
        if (payload.metadata) {
          updateVideoMetadata(videoId, payload.metadata);
        }
      })
      .catch((error) => {
        if (isCancelled) return;
        updateVideoPlayability(videoId, {
          status: "unknown",
          reason: error instanceof Error ? `媒体探测失败：${error.message}` : "媒体探测失败。",
          // 必须带上当前口径的字段：这条失败占位如果缺字段，
          // 会被 isUsableCachedPlayability 判成旧记录而反复重探同一个文件。
          containerUndemuxable: false,
          nonMonotonicPts: false,
          canRemux: false,
          canTranscode: false,
        });
      })
      .then(() => {
        if (requestRef.current === request) {
          requestRef.current = null;
          mediaProbeVideoIdRef.current = null;
          setMediaProbeVideoId((currentId) => (currentId === videoId ? null : currentId));
        }
      }, () => {
        if (requestRef.current === request) {
          requestRef.current = null;
          mediaProbeVideoIdRef.current = null;
          setMediaProbeVideoId((currentId) => (currentId === videoId ? null : currentId));
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [
    canUseServerMediaTools,
    currentMediaRootId,
    currentVideo,
    mediaProbeVideoIdRef,
    setMediaProbeVideoId,
    updateVideoMetadata,
    updateVideoPlayability,
  ]);
}
