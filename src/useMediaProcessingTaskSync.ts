import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { MediaProcessingTaskSnapshot } from "./appTypes";
import type { HighlightMontageResultState } from "./HighlightMontageDialogs";
import type { LadaRestorationResultState } from "./LadaRestorationDialogs";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import {
  isActiveMediaProcessingTask,
  resolveMediaProcessingTaskAction,
  toMediaProcessingTaskState,
} from "./mediaProcessingTaskClient";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import type { VideoHighlightStore } from "./playerTypes";

type MediaProcessingTaskResponse = { task: MediaProcessingTaskSnapshot | null };
const handledTaskStorageKey = "local-web-player-handled-media-processing-task";

function readHandledTaskId() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(handledTaskStorageKey);
  } catch {
    return null;
  }
}

function writeHandledTaskId(taskId: string) {
  try {
    window.localStorage.setItem(handledTaskStorageKey, taskId);
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
}

type UseMediaProcessingTaskSyncOptions = {
  task: MediaProcessingTaskState | null;
  setTask: Dispatch<SetStateAction<MediaProcessingTaskState | null>>;
  setHighlightMontageResult: Dispatch<SetStateAction<HighlightMontageResultState | null>>;
  setLadaRestorationResult: Dispatch<SetStateAction<LadaRestorationResultState | null>>;
  setMessage: (message: string, tone?: "info" | "warning" | "error") => void;
  setVideoHighlights: Dispatch<SetStateAction<VideoHighlightStore>>;
  videoHighlightsRef: MutableRefObject<VideoHighlightStore>;
};

export function useMediaProcessingTaskSync({
  task,
  setTask,
  setHighlightMontageResult,
  setLadaRestorationResult,
  setMessage,
  setVideoHighlights,
  videoHighlightsRef,
}: UseMediaProcessingTaskSyncOptions) {
  const handledTaskIdRef = useRef<string | null>(readHandledTaskId());

  useEffect(() => {
    let disposed = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task");
        if (disposed) return;
        const remoteTask = response.task;
        if (remoteTask && isActiveMediaProcessingTask(remoteTask)) {
          setTask((current) => toMediaProcessingTaskState(remoteTask, current));
          timerId = setTimeout(() => void poll(), 1000);
          return;
        }

        if (!remoteTask || handledTaskIdRef.current === remoteTask.id) {
          setTask(null);
          return;
        }
        handledTaskIdRef.current = remoteTask.id;
        writeHandledTaskId(remoteTask.id);
        const action = resolveMediaProcessingTaskAction(remoteTask, null);
        if (action.type === "lada-completed") {
          setTask(null);
          setLadaRestorationResult(action.result);
          setMessage(`已完成马赛克修复 ${action.result.fileName}。`);
        } else if (action.type === "montage-completed") {
          setTask(null);
          setHighlightMontageResult(action.result);
          setMessage(`已生成剪辑版 ${action.result.fileName}。`);
        } else if (action.type === "highlight-analysis-completed") {
          setTask(null);
          setMessage(`高能片段识别完成，生成 ${action.result.generated} 个片段。`);
          void fetchJson<{ videoHighlights: VideoHighlightStore }>("/api/player-data/global?view=deferred")
            .then((deferred) => {
              videoHighlightsRef.current = deferred.videoHighlights;
              setVideoHighlights(deferred.videoHighlights);
            })
            .catch(() => undefined);
        } else if (action.type === "message") {
          // 失败/取消/中断不能把任务行直接清掉：那样用户既看不到原因也没有痕迹，
          // 一次性的提示条一消失就什么都不剩。这里保留成"已结束"的任务交给卡片显示，直到用户关闭。
          setTask((current) => ({
            ...toMediaProcessingTaskState(remoteTask, current),
            isDialogOpen: false,
          }));
          setMessage(
            action.message,
            remoteTask.state === "cancelled" || remoteTask.state === "interrupted" ? "warning" : "error",
          );
        } else {
          setTask(null);
        }
      } catch {
        if (!disposed) timerId = setTimeout(() => void poll(), 1000);
      }
    };

    void poll();
    return () => {
      disposed = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [setHighlightMontageResult, setLadaRestorationResult, setMessage, setTask, setVideoHighlights, task?.id, videoHighlightsRef]);

  const cancelTask = useCallback(async () => {
    const taskId = task?.id;
    if (!taskId || task.state === "cancelling") return;
    setTask((current) => current?.id === taskId
      ? { ...current, state: "cancelling", status: "正在取消任务..." }
      : current);
    try {
      const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task", {
        method: "DELETE",
        body: JSON.stringify({ id: taskId }),
      });
      if (response.task && isActiveMediaProcessingTask(response.task)) {
        setTask((current) => toMediaProcessingTaskState(response.task as MediaProcessingTaskSnapshot, current));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "取消媒体处理任务失败。");
    }
  }, [setMessage, setTask, task?.id, task?.state]);

  return { cancelTask };
}
