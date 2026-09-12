import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { fetchLocalJson as fetchJson } from "./localApiClient";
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
    if (currentVideo.playability) return;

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
