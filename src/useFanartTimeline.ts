import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  cancelFanartTimelineJob,
  fetchFanartTimelineJob,
  queryFanartTimeline,
  startFanartTimeline,
  type FanartTimelineEntry,
  type FanartTimelineJob,
  type FanartTimelineResult,
} from "./fanartTimelineClient";
import { formatFanartTimelineProgress, resolveFanartJumpTargetSeconds } from "./fanartGalleryCore";
import type { VideoItem } from "./playerTypes";

export { formatFanartTimelineProgress, resolveFanartJumpTargetSeconds };

export type FanartTimelineViewStatus =
  | "disabled"
  | "loading"
  | "idle"
  | "running"
  | "ready"
  | "cancelled"
  | "error";

export type UseFanartTimelineOptions = {
  video: VideoItem | null | undefined;
  canLocateTimeline: boolean;
  locateDisabledReason?: string;
};

export function useFanartTimeline({
  video,
  canLocateTimeline,
  locateDisabledReason = "",
}: UseFanartTimelineOptions) {
  const rootId = video?.mediaRootId ?? "";
  const relativePath = video?.relativePath ?? "";
  const hasFanarts = Boolean(video?.fanarts?.length);
  const videoId = video?.id ?? "";

  const [status, setStatus] = useState<FanartTimelineViewStatus>("idle");
  const [result, setResult] = useState<FanartTimelineResult | null>(null);
  const [job, setJob] = useState<FanartTimelineJob | null>(null);
  const [error, setError] = useState("");
  const runIdRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const pollJob = useCallback(
    (jobId: string, runId: number) => {
      clearPollTimer();
      const step = async () => {
        if (runIdRef.current !== runId) return;
        try {
          const response = await fetchFanartTimelineJob(jobId);
          if (runIdRef.current !== runId) return;
          const nextJob = response.job;
          setJob(nextJob);
          if (nextJob.state === "done" && nextJob.result) {
            setResult(nextJob.result);
            setStatus("ready");
            setError("");
            return;
          }
          if (nextJob.state === "cancelled") {
            setStatus("cancelled");
            setError("");
            return;
          }
          if (nextJob.state === "failed") {
            setStatus("error");
            setError(nextJob.error || "剧照时间轴定位失败。");
            return;
          }
          pollTimerRef.current = window.setTimeout(() => {
            void step();
          }, 600);
        } catch (pollError) {
          if (runIdRef.current !== runId) return;
          setStatus("error");
          setError(pollError instanceof Error ? pollError.message : "查询定位进度失败。");
        }
      };
      pollTimerRef.current = window.setTimeout(() => {
        void step();
      }, 450);
    },
    [clearPollTimer],
  );

  useEffect(() => {
    clearPollTimer();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setResult(null);
    setJob(null);
    setError("");

    if (!videoId || !hasFanarts) {
      setStatus("idle");
      return clearPollTimer;
    }
    if (!canLocateTimeline || !rootId || !relativePath) {
      setStatus("disabled");
      return clearPollTimer;
    }

    setStatus("loading");
    void queryFanartTimeline({ rootId, relativePath })
      .then((response) => {
        if (runIdRef.current !== runId) return;
        if (response.status === "cached") {
          setResult(response.cache);
          setStatus("ready");
          return;
        }
        if (response.status === "running") {
          setJob(response.job);
          setStatus("running");
          pollJob(response.job.jobId, runId);
          return;
        }
        if (response.status === "unavailable") {
          setStatus("disabled");
          setError(response.reason);
          return;
        }
        setStatus("idle");
      })
      .catch((queryError) => {
        if (runIdRef.current !== runId) return;
        setStatus("error");
        setError(queryError instanceof Error ? queryError.message : "读取剧照定位状态失败。");
      });

    return () => {
      runIdRef.current += 1;
      clearPollTimer();
    };
  }, [canLocateTimeline, clearPollTimer, hasFanarts, pollJob, relativePath, rootId, videoId]);

  const start = useCallback(
    (force = false) => {
      if (!canLocateTimeline || !rootId || !relativePath || !hasFanarts) return;
      clearPollTimer();
      const runId = runIdRef.current + 1;
      runIdRef.current = runId;
      setStatus("running");
      setError("");
      setJob(null);

      void startFanartTimeline({ rootId, relativePath, force })
        .then((response) => {
          if (runIdRef.current !== runId) return;
          if (response.status === "cached") {
            setResult(response.cache);
            setStatus("ready");
            return;
          }
          setJob(response.job);
          setStatus("running");
          pollJob(response.job.jobId, runId);
        })
        .catch((startError) => {
          if (runIdRef.current !== runId) return;
          setStatus("error");
          setError(startError instanceof Error ? startError.message : "启动剧照定位失败。");
        });
    },
    [canLocateTimeline, clearPollTimer, hasFanarts, pollJob, relativePath, rootId],
  );

  const cancel = useCallback(() => {
    const activeJobId = job?.jobId;
    if (!activeJobId) return;
    clearPollTimer();
    const runId = runIdRef.current;
    void cancelFanartTimelineJob(activeJobId)
      .then((response) => {
        if (runIdRef.current !== runId) return;
        setJob(response.job);
        setStatus("cancelled");
        setError("");
      })
      .catch((cancelError) => {
        if (runIdRef.current !== runId) return;
        setError(cancelError instanceof Error ? cancelError.message : "取消定位失败。");
      });
  }, [clearPollTimer, job?.jobId]);

  const entriesByFileName = useMemo(() => {
    const map = new Map<string, FanartTimelineEntry>();
    for (const item of result?.items ?? []) {
      map.set(item.name.toLowerCase(), item);
    }
    return map;
  }, [result]);

  return {
    status,
    disabledReason: error || locateDisabledReason,
    result,
    job,
    error,
    entriesByFileName,
    start,
    cancel,
  };
}
