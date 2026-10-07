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
import {
  isMediaProcessingConnectionLost,
  isSameMediaProcessingTaskRow,
  mediaProcessingTaskNoticeTone,
  resolveMediaProcessingPollIntervalMs,
  shouldDeliverMediaProcessingNotification,
  shouldKeepMediaProcessingTaskRow,
} from "./mediaProcessingTaskSyncPlan";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import type { VideoHighlightStore } from "./playerTypes";

type MediaProcessingTaskResponse = { task: MediaProcessingTaskSnapshot | null };
/** 已经交付过结果/提示的任务 id：同一条任务不重复弹结果与提示。 */
const handledTaskStorageKey = "local-web-player-handled-media-processing-task";
/** 用户主动关掉的任务 id：关过的行刷新后不再回来。 */
const dismissedTaskStorageKey = "local-web-player-dismissed-media-processing-task";

function readStoredTaskId(key: string) {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
    return null;
  }
}

function writeStoredTaskId(key: string, taskId: string) {
  try {
    window.localStorage.setItem(key, taskId);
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

/**
 * 影片处理任务的嗅探循环。
 *
 * 关键点是"电平触发"：轮询常驻，不受"本地已经有一条任务"约束。以前只在 `task?.id` 变化时问一次
 * 服务端，于是发起请求的响应一旦丢失（刷新、网络抖动）或任务是在另一个标签页发起的，
 * 界面就永远不知道它在跑。现在空闲时低频嗅探、有任务时 1 秒心跳，页面不可见时不轮询、回来立刻补一次。
 */
export function useMediaProcessingTaskSync({
  task,
  setTask,
  setHighlightMontageResult,
  setLadaRestorationResult,
  setMessage,
  setVideoHighlights,
  videoHighlightsRef,
}: UseMediaProcessingTaskSyncOptions) {
  const handledTaskIdRef = useRef<string | null>(readStoredTaskId(handledTaskStorageKey));
  const dismissedTaskIdRef = useRef<string | null>(readStoredTaskId(dismissedTaskStorageKey));

  useEffect(() => {
    let disposed = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let failureCount = 0;
    let hasActiveTask = false;

    const clearTimer = () => {
      if (timerId) clearTimeout(timerId);
      timerId = null;
    };

    const schedule = () => {
      clearTimer();
      const intervalMs = resolveMediaProcessingPollIntervalMs({
        hasActiveTask,
        isDocumentHidden: typeof document !== "undefined" && document.visibilityState === "hidden",
      });
      if (intervalMs === null) return;
      timerId = setTimeout(() => void poll(), intervalMs);
    };

    const markHandled = (taskId: string) => {
      handledTaskIdRef.current = taskId;
      writeStoredTaskId(handledTaskStorageKey, taskId);
    };

    const poll = async () => {
      try {
        const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task");
        if (disposed) return;
        failureCount = 0;
        const remoteTask = response.task;
        hasActiveTask = Boolean(remoteTask && isActiveMediaProcessingTask(remoteTask));

        if (remoteTask && hasActiveTask) {
          setTask((current) => ({ ...toMediaProcessingTaskState(remoteTask, current), isConnectionLost: false }));
          return;
        }
        if (!remoteTask) {
          setTask((current) => (current ? null : current));
          return;
        }

        const action = resolveMediaProcessingTaskAction(remoteTask, null);
        const shouldNotify = shouldDeliverMediaProcessingNotification(remoteTask.id, handledTaskIdRef.current);
        if (action.type === "lada-completed" || action.type === "montage-completed" || action.type === "highlight-analysis-completed") {
          setTask((current) => (current ? null : current));
          if (!shouldNotify) return;
          markHandled(remoteTask.id);
          if (action.type === "lada-completed") {
            setLadaRestorationResult(action.result);
            setMessage(`已完成马赛克修复 ${action.result.fileName}。`);
          } else if (action.type === "montage-completed") {
            setHighlightMontageResult(action.result);
            setMessage(`已生成剪辑版 ${action.result.fileName}。`);
          } else {
            setMessage(`高能片段识别完成，生成 ${action.result.generated} 个片段。`);
            void fetchJson<{ videoHighlights: VideoHighlightStore }>("/api/player-data/global?view=deferred")
              .then((deferred) => {
                videoHighlightsRef.current = deferred.videoHighlights;
                setVideoHighlights(deferred.videoHighlights);
              })
              .catch(() => undefined);
          }
          return;
        }
        if (action.type === "message") {
          // 失败/取消/中断不能把任务行直接清掉：那样用户既看不到原因也没有痕迹，
          // 一次性的提示条一消失就什么都不剩。行留到用户关闭，提示只给一次。
          const keepRow = shouldKeepMediaProcessingTaskRow({
            state: remoteTask.state,
            taskId: remoteTask.id,
            dismissedTaskId: dismissedTaskIdRef.current,
          });
          setTask((current) => {
            if (!keepRow) return current ? null : current;
            if (isSameMediaProcessingTaskRow(current, remoteTask)) return current;
            return { ...toMediaProcessingTaskState(remoteTask, current), isDialogOpen: false, isConnectionLost: false };
          });
          if (!shouldNotify) return;
          markHandled(remoteTask.id);
          setMessage(action.message, mediaProcessingTaskNoticeTone(remoteTask.state));
          return;
        }
        setTask((current) => (current ? null : current));
      } catch {
        if (disposed) return;
        failureCount += 1;
        if (isMediaProcessingConnectionLost(failureCount)) {
          // 读不到任务状态时必须说出来：否则进度条会一直挂着旧百分比装作在跑。
          setTask((current) => (current && !current.isConnectionLost ? { ...current, isConnectionLost: true } : current));
        }
      } finally {
        if (!disposed) schedule();
      }
    };

    const handleVisibilityChange = () => {
      clearTimer();
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void poll();
    };

    if (typeof document !== "undefined") document.addEventListener("visibilitychange", handleVisibilityChange);
    void poll();
    return () => {
      disposed = true;
      clearTimer();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [setHighlightMontageResult, setLadaRestorationResult, setMessage, setTask, setVideoHighlights, videoHighlightsRef]);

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

  /** 关闭结束态的任务行：关过的行刷新后也不再出现。 */
  const dismissTask = useCallback(() => {
    const taskId = task?.id;
    if (taskId) {
      dismissedTaskIdRef.current = taskId;
      writeStoredTaskId(dismissedTaskStorageKey, taskId);
      // 关闭即"这条任务已经交付过了"：免得关掉之后结果弹窗或提示又冒一次。
      handledTaskIdRef.current = taskId;
      writeStoredTaskId(handledTaskStorageKey, taskId);
    }
    setTask(null);
  }, [setTask, task?.id]);

  return { cancelTask, dismissTask };
}
