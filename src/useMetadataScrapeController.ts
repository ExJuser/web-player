import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelMetadataScrapeTask,
  fetchMetadataProviderStatus,
  fetchMetadataScrapeTasks,
  resumeMetadataScrapeTask,
  retryMetadataScrapeTask,
  startMetadataScrape,
  type MetadataProviderStatus,
  type MetadataScrapeTask,
} from "./metadataScrapeClient";
import type { VideoItem } from "./playerTypes";
import { extractFilenameAvid } from "./videoAvidCore.mjs";

const handledTaskIdsStorageKey = "metadataScrapeHandledTaskIds";
const maxHandledTaskIds = 200;

function readHandledTaskIds() {
  try {
    const raw = localStorage.getItem(handledTaskIdsStorageKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : []);
  } catch {
    return new Set<string>();
  }
}

function writeHandledTaskIds(ids: Set<string>) {
  try {
    localStorage.setItem(handledTaskIdsStorageKey, JSON.stringify([...ids].slice(-maxHandledTaskIds)));
  } catch {
    // localStorage 不可用时只影响去重，不影响任务本身。
  }
}

export function metadataTaskActionLabel(video: Pick<VideoItem, "nfoMetadata">) {
  return video.nfoMetadata?.status === "parsed" ? "重新刮削" : "刮削元数据";
}

export function metadataTaskStatusLabel(video: Pick<VideoItem, "nfoMetadata">) {
  const status = video.nfoMetadata?.status;
  if (status === "parsed") return "已刮削";
  if (status === "invalid") return "NFO 无效";
  if (status === "tooLarge") return "NFO 过大";
  return "未刮削";
}

type MetadataScrapeControllerOptions = {
  currentVideoId: string | null;
  onTaskSettled?: (task: MetadataScrapeTask) => void;
  notify?: (message: string, tone?: "info" | "warning" | "error" | "progress") => void;
};

export function useMetadataScrapeController({
  currentVideoId,
  onTaskSettled,
  notify,
}: MetadataScrapeControllerOptions) {
  const [providerStatus, setProviderStatus] = useState<MetadataProviderStatus>({ configured: false, baseUrl: "" });
  const [tasks, setTasks] = useState<MetadataScrapeTask[]>([]);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState("");
  const currentVideoIdRef = useRef(currentVideoId);
  const onTaskSettledRef = useRef(onTaskSettled);
  const notifyRef = useRef(notify);
  const handledTaskIdsRef = useRef<Set<string> | null>(null);
  const seenActiveTaskIdsRef = useRef(new Set<string>());
  const startedTaskIdsRef = useRef(new Set<string>());
  const initializedRef = useRef(false);

  currentVideoIdRef.current = currentVideoId;
  onTaskSettledRef.current = onTaskSettled;
  notifyRef.current = notify;

  const settleTask = useCallback((task: MetadataScrapeTask) => {
    const handled = handledTaskIdsRef.current;
    if (!handled || handled.has(task.id)) return;
    handled.add(task.id);
    writeHandledTaskIds(handled);
    onTaskSettledRef.current?.(task);
    if (task.state === "done") {
      notifyRef.current?.(
        task.newRelativePath
          ? `《${task.videoName || "影片"}》元数据已更新，文件位置已同步。`
          : `《${task.videoName || "影片"}》元数据已更新。`,
        "info",
      );
    } else if (task.state === "failed") {
      notifyRef.current?.(`《${task.videoName || "影片"}》刮削失败：${task.errorMessage || "未知原因"}`, "error");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    handledTaskIdsRef.current ??= readHandledTaskIds();

    const poll = async () => {
      if (cancelled) return;
      let hasActive = false;
      try {
        const [status, list] = await Promise.all([
          fetchMetadataProviderStatus().catch(() => ({ configured: false, baseUrl: "" })),
          fetchMetadataScrapeTasks().catch(() => ({ tasks: [], task: null })),
        ]);
        if (cancelled) return;
        setProviderStatus(status);
        setTasks(list.tasks);
        hasActive = list.tasks.some((task) => !["done", "failed", "cancelled", "interrupted"].includes(task.state));
        if (!initializedRef.current) {
          // 首次加载时把历史终态任务直接记为已处理：否则刷新页面会把过去几十条
          // “已完成”逐条当成新结果，触发多次整库重扫。
          initializedRef.current = true;
          list.tasks.forEach((task) => {
            if (["done", "failed", "cancelled", "interrupted"].includes(task.state)) {
              handledTaskIdsRef.current?.add(task.id);
            } else {
              seenActiveTaskIdsRef.current.add(task.id);
            }
          });
          writeHandledTaskIds(handledTaskIdsRef.current ?? new Set());
        } else {
          list.tasks.forEach((task) => {
            const isTerminal = ["done", "failed", "cancelled", "interrupted"].includes(task.state);
            if (!isTerminal) {
              seenActiveTaskIdsRef.current.add(task.id);
            } else if (
              seenActiveTaskIdsRef.current.has(task.id)
              || startedTaskIdsRef.current.has(task.id)
            ) {
              settleTask(task);
            }
          });
        }
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, hasActive ? 1000 : 5000);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [settleTask]);

  const startTask = useCallback(async (video: VideoItem, { deferOrganize = false }: { deferOrganize?: boolean } = {}) => {
    if (!providerStatus.configured) {
      throw new Error("尚未配置 Amane 刮削服务。");
    }
    const nfoStatus = video.nfoMetadata?.status ?? "none";
    setIsStarting(true);
    setError("");
    try {
      const result = await startMetadataScrape({
        rootId: video.mediaRootId ?? "",
        relativePath: video.relativePath,
        videoId: video.id,
        videoName: video.name,
        nfoStatus,
        isRescrape: nfoStatus !== "none",
        deferOrganize: deferOrganize || video.id === currentVideoIdRef.current,
        number: extractFilenameAvid(video.name),
      });
      startedTaskIdsRef.current.add(result.task.id);
      seenActiveTaskIdsRef.current.add(result.task.id);
      notifyRef.current?.(
        result.duplicate ? `《${video.name}》已经在刮削队列里。` : `已加入刮削队列：《${video.name}》`,
        "info",
      );
      return result.task;
    } catch (startError) {
      const message = startError instanceof Error ? startError.message : "启动刮削失败。";
      setError(message);
      throw startError;
    } finally {
      setIsStarting(false);
    }
  }, [providerStatus.configured]);

  const cancelTask = useCallback(async (taskId: string) => {
    await cancelMetadataScrapeTask(taskId);
  }, []);

  const retryTask = useCallback(async (taskId: string) => {
    await retryMetadataScrapeTask(taskId);
  }, []);

  const resumeTask = useCallback(async (taskId: string) => {
    await resumeMetadataScrapeTask(taskId);
  }, []);

  return {
    providerStatus,
    tasks,
    primaryTask: tasks.find((task) => !["done", "failed", "cancelled", "interrupted"].includes(task.state)) ?? tasks.at(-1) ?? null,
    isStarting,
    error,
    setError,
    startTask,
    cancelTask,
    retryTask,
    resumeTask,
    actionLabelFor: metadataTaskActionLabel,
    statusLabelFor: metadataTaskStatusLabel,
  };
}
