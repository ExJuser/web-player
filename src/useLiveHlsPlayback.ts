import Hls from "hls.js";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  closeLiveHlsSessionBeacon,
  createLiveHlsSession,
  deleteLiveHlsSession,
  type LiveHlsSessionResponse,
} from "./liveHlsClient";

export type LiveHlsStatus = "idle" | "starting" | "playing" | "error";

export type LiveHlsPlaybackState = {
  status: LiveHlsStatus;
  videoId: string | null;
  session: LiveHlsSessionResponse | null;
  error: string;
  retry: () => void;
};

type UseLiveHlsPlaybackOptions = {
  enabled: boolean;
  videoId: string | null;
  rootId: string | null;
  relativePath: string | null;
  startSeconds: number;
  getVideoElement: () => HTMLVideoElement | null;
  onSessionStarted?: (session: LiveHlsSessionResponse) => void;
};

export function useLiveHlsPlayback({
  enabled,
  videoId,
  rootId,
  relativePath,
  startSeconds,
  getVideoElement,
  onSessionStarted,
}: UseLiveHlsPlaybackOptions): LiveHlsPlaybackState {
  const [status, setStatus] = useState<LiveHlsStatus>("idle");
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [session, setSession] = useState<LiveHlsSessionResponse | null>(null);
  const [error, setError] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);

  const sessionIdRef = useRef<string | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const startSecondsRef = useRef(startSeconds);
  const getVideoElementRef = useRef(getVideoElement);
  const onSessionStartedRef = useRef(onSessionStarted);

  startSecondsRef.current = startSeconds;
  getVideoElementRef.current = getVideoElement;
  onSessionStartedRef.current = onSessionStarted;

  const retry = useCallback(() => {
    setRetryNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    const handlePageHide = () => {
      if (sessionIdRef.current) {
        closeLiveHlsSessionBeacon(sessionIdRef.current);
      }
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  useEffect(() => {
    if (!enabled || !videoId || !rootId || !relativePath) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (sessionIdRef.current) {
        const previousId = sessionIdRef.current;
        sessionIdRef.current = null;
        void deleteLiveHlsSession(previousId);
      }
      setStatus("idle");
      setActiveVideoId(null);
      setSession(null);
      setError("");
      return;
    }

    let cancelled = false;
    const abortController = new AbortController();
    let mediaRecoveryAttempts = 0;

    setStatus("starting");
    setActiveVideoId(videoId);
    setSession(null);
    setError("");

    const cleanupLocal = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (sessionIdRef.current) {
        const previousId = sessionIdRef.current;
        sessionIdRef.current = null;
        void deleteLiveHlsSession(previousId);
      }
    };

    void (async () => {
      try {
        const initialStart = Math.max(0, startSecondsRef.current || 0);
        const created = await createLiveHlsSession(
          { rootId, relativePath, startSeconds: initialStart },
          abortController.signal,
        );
        if (cancelled) {
          void deleteLiveHlsSession(created.sessionId);
          return;
        }
        sessionIdRef.current = created.sessionId;
        setSession(created);
        onSessionStartedRef.current?.(created);

        const videoElement = getVideoElementRef.current();
        if (!videoElement) {
          throw new Error("未找到播放器画面元素，无法挂载实时流。");
        }

        if (Hls.isSupported()) {
          // 切到实时流前先停掉可能已在后台加载的直连流，避免起播等待期间出现旧流声音或状态竞争。
          videoElement.pause();
          let hasBufferedFirstFrag = false;
          const hls = new Hls({
            startPosition: initialStart > 0 ? initialStart : -1,
            maxBufferLength: 24,
            maxMaxBufferLength: 48,
            backBufferLength: 24,
            fragLoadingTimeOut: 30_000,
            manifestLoadingTimeOut: 15_000,
            fragLoadingMaxRetry: 2,
          });
          hlsRef.current = hls;

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (cancelled) return;
            // index.m3u8 是静态列表，解析完成时首个分片仍在转码；保留 starting 提示直到首个分片真正缓冲到位。
            videoElement.play().catch(() => undefined);
          });

          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (cancelled) return;
            setStatus("playing");
            if (!hasBufferedFirstFrag) {
              hasBufferedFirstFrag = true;
              if (videoElement.paused) {
                videoElement.play().catch(() => undefined);
              }
            }
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (cancelled || !data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts < 1) {
              mediaRecoveryAttempts += 1;
              hls.recoverMediaError();
              return;
            }
            const detail = data.response?.code
              ? `实时转码流加载失败（HTTP ${data.response.code}）。`
              : `实时转码播放中断（${data.details || data.type}）。`;
            setStatus("error");
            setError(detail);
            hls.destroy();
            if (hlsRef.current === hls) hlsRef.current = null;
          });

          hls.attachMedia(videoElement);
          hls.loadSource(created.playlistUrl);
        } else if (videoElement.canPlayType("application/vnd.apple.mpegurl")) {
          videoElement.src = created.playlistUrl;
          if (initialStart > 0) {
            videoElement.currentTime = initialStart;
          }
          setStatus("playing");
          videoElement.play().catch(() => undefined);
        } else {
          throw new Error("当前浏览器不支持 HLS 实时播放（缺少 MediaSource 能力）。");
        }
      } catch (err) {
        if (cancelled || abortController.signal.aborted) return;
        cleanupLocal();
        setStatus("error");
        setError(err instanceof Error ? err.message : "启动实时转码播放失败。");
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
      cleanupLocal();
    };
  }, [enabled, relativePath, retryNonce, rootId, videoId]);

  return {
    status,
    videoId: activeVideoId,
    session,
    error,
    retry,
  };
}
