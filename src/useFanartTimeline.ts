import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import {
  queryFanartTimeline,
  type FanartTimelineEntry,
  type FanartTimelineJob,
  type FanartTimelineResult,
} from "./fanartTimelineClient";
import { formatFanartTimelineProgress, resolveFanartJumpTargetSeconds } from "./fanartGalleryCore";
import {
  cancelFanartTimelineBackgroundTask,
  getFanartTimelineTaskSnapshot,
  startFanartTimelineBackgroundTask,
  subscribeFanartTimelineTasks,
  trackFanartTimelineTask,
} from "./fanartTimelineTaskManager";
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
  const managedTasks = useSyncExternalStore(
    subscribeFanartTimelineTasks,
    getFanartTimelineTaskSnapshot,
    getFanartTimelineTaskSnapshot,
  );
  const managedTask = managedTasks.find((task) => task.job.rootId === rootId && task.job.relativePath === relativePath);

  const [status, setStatus] = useState<FanartTimelineViewStatus>("idle");
  const [result, setResult] = useState<FanartTimelineResult | null>(null);
  const [job, setJob] = useState<FanartTimelineJob | null>(null);
  const [error, setError] = useState("");
  const runIdRef = useRef(0);

  useEffect(() => {
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setResult(null);
    setJob(null);
    setError("");

    if (!videoId || !hasFanarts) {
      setStatus("idle");
      return () => { runIdRef.current += 1; };
    }
    if (!canLocateTimeline || !rootId || !relativePath) {
      setStatus("disabled");
      return () => { runIdRef.current += 1; };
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
          trackFanartTimelineTask(response.job, video?.name ?? relativePath);
          setJob(response.job);
          setStatus("running");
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

    return () => { runIdRef.current += 1; };
  }, [canLocateTimeline, hasFanarts, relativePath, rootId, video?.name, videoId]);

  const start = useCallback((force = false) => {
    if (!canLocateTimeline || !rootId || !relativePath || !hasFanarts) return;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setStatus("running");
    setError("");
    setJob(null);
    void startFanartTimelineBackgroundTask({ rootId, relativePath, videoName: video?.name ?? relativePath, force })
      .then((response) => {
        if (runIdRef.current !== runId) return;
        if (response.status === "cached") {
          setResult(response.cache);
          setStatus("ready");
          return;
        }
        setJob(response.job);
        setStatus("running");
      })
      .catch((startError) => {
        if (runIdRef.current !== runId) return;
        setStatus("error");
        setError(startError instanceof Error ? startError.message : "启动定位失败。");
      });
  }, [canLocateTimeline, hasFanarts, relativePath, rootId, video?.name]);

  const cancel = useCallback(() => {
    const activeJobId = managedTask?.job.jobId ?? job?.jobId;
    if (activeJobId) void cancelFanartTimelineBackgroundTask(activeJobId);
  }, [job?.jobId, managedTask?.job.jobId]);

  useEffect(() => {
    if (!managedTask) return;
    setJob(managedTask.job);
    if (managedTask.job.state === "done" && managedTask.job.result) {
      setResult(managedTask.job.result);
      setStatus("ready");
      setError("");
    } else if (managedTask.job.state === "cancelled") {
      setStatus("cancelled");
      setError("");
    } else if (managedTask.job.state === "failed") {
      setStatus("error");
      setError(managedTask.pollError || managedTask.job.error || "剧照时间轴定位失败。");
    } else {
      setStatus("running");
      setError(managedTask.pollError);
    }
  }, [managedTask]);

  const entriesByFileName = useMemo(() => {
    const map = new Map<string, FanartTimelineEntry>();
    for (const item of result?.items ?? []) map.set(item.name.toLowerCase(), item);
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
