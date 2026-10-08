import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";

import type { MediaProcessingTaskSnapshot } from "./appTypes";
import type { HighlightMontageResultState } from "./HighlightMontageDialogs";
import type { LadaRestorationResultState } from "./LadaRestorationDialogs";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import {
  hasUnfinishedMediaProcessingTasks,
  isActiveMediaProcessingTask,
  resolveMediaProcessingTaskAction,
  toMediaProcessingTaskState,
} from "./mediaProcessingTaskClient";
import {
  appendHandledMediaProcessingTaskId,
  isMediaProcessingConnectionLost,
  isSameMediaProcessingTaskRow,
  mediaProcessingTaskNoticeTone,
  resolveMediaProcessingPollIntervalMs,
  resolveMediaProcessingTaskList,
  resolveSniffedMediaProcessingTaskDialogOpen,
  shouldDeliverMediaProcessingNotification,
  shouldKeepMediaProcessingTaskRow,
} from "./mediaProcessingTaskSyncPlan";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import type { VideoHighlightStore } from "./playerTypes";

type MediaProcessingTaskResponse = { task: MediaProcessingTaskSnapshot | null; tasks?: MediaProcessingTaskSnapshot[] | null };
/** 已经交付过结果/提示的任务 id：同一条任务不重复弹结果与提示。 */
const handledTaskStorageKey = "local-web-player-handled-media-processing-task";
/** 用户主动关掉的任务 id：关过的行刷新后不再回来。 */
const dismissedTaskStorageKey = "local-web-player-dismissed-media-processing-task";

/**
 * 去重清单按 id 存成数组。
 * 以前只存"上一条 id"（单槽时代够用）：队列化之后并发两个任务时，
 * 只记一条会让另一条的结果在下一轮轮询里再弹一次。
 */
function readStoredTaskIds(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : []);
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
    return new Set();
  }
}

function writeStoredTaskIds(key: string, ids: ReadonlySet<string>) {
  try {
    window.localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
}

type UseMediaProcessingTaskSyncOptions = {
  tasks: MediaProcessingTaskState[];
  setTasks: Dispatch<SetStateAction<MediaProcessingTaskState[]>>;
  setHighlightMontageResult: Dispatch<SetStateAction<HighlightMontageResultState | null>>;
  setLadaRestorationResult: Dispatch<SetStateAction<LadaRestorationResultState | null>>;
  setMessage: (message: string, tone?: "info" | "warning" | "error") => void;
  setVideoHighlights: Dispatch<SetStateAction<VideoHighlightStore>>;
  videoHighlightsRef: React.MutableRefObject<VideoHighlightStore>;
};

/**
 * 影片处理任务的嗅探循环。
 *
 * 关键点是"电平触发"：轮询常驻，不受"本地已经有一条任务"约束。以前只在 `task?.id` 变化时问一次
 * 服务端，于是发起请求的响应一旦丢失（刷新、网络抖动）或任务是在另一个标签页发起的，
 * 界面就永远不知道它在跑。现在空闲时低频嗅探、有任务时 1 秒心跳，页面不可见时不轮询、回来立刻补一次。
 *
 * 队列化之后一次拿回整条队列：等待中的时间也在推进（位置会变、会被取消），
 * 只认"当前那条"会看不出队列里还压着什么。
 */
export function useMediaProcessingTaskSync({
  tasks,
  setTasks,
  setHighlightMontageResult,
  setLadaRestorationResult,
  setMessage,
  setVideoHighlights,
  videoHighlightsRef,
}: UseMediaProcessingTaskSyncOptions) {
  const handledTaskIdsRef = useRef<Set<string>>(readStoredTaskIds(handledTaskStorageKey));
  const dismissedTaskIdsRef = useRef<Set<string>>(readStoredTaskIds(dismissedTaskStorageKey));
  /** 最近一次远端队列的落地函数：取消/置顶的响应里也带整条队列，直接用它即时更新。 */
  const applyRemoteTasksRef = useRef<((remoteTasks: MediaProcessingTaskSnapshot[], isConnectionLost: boolean) => void) | null>(null);
  /** 手动补一次嗅探：取消/置顶后的即时反馈靠它，不用等心跳。 */
  const refreshRef = useRef<(() => void) | null>(null);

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
        // 连续读不到状态就退避：服务端退出后不该保持 1 秒一次的有效率为零的重试。
        failureCount,
      });
      if (intervalMs === null) return;
      timerId = setTimeout(() => void poll(), intervalMs);
    };

    const markHandled = (taskId: string) => {
      handledTaskIdsRef.current = appendHandledMediaProcessingTaskId(handledTaskIdsRef.current, taskId);
      writeStoredTaskIds(handledTaskStorageKey, handledTaskIdsRef.current);
    };

    /**
     * 把远端队列落到本地：未结束的（排队/在跑）每一行都留，结束的行按"留痕/关过"过滤。
     * 同一行内容不变时复用旧对象，避免整张后台任务卡片白重渲染。
     *
     * 弹窗只在"用户这次主动发起"时打开：嗅探到的任务（刷新、另一个标签页发起的）只进列表，
     * 否则刷新一次会把队列里每条任务都标成"弹窗打开"，关掉一个又冒出下一个。
     */
    const applyRemoteTasks = (remoteTasks: MediaProcessingTaskSnapshot[], isConnectionLost: boolean) => {
      setTasks((current) => {
        const next: MediaProcessingTaskState[] = [];
        for (const remote of remoteTasks) {
          const keep = shouldKeepMediaProcessingTaskRow({
            state: remote.state,
            taskId: remote.id,
            dismissedTaskIds: dismissedTaskIdsRef.current,
          });
          if (!keep) continue;
          const previous = current.find((candidate) => candidate.id === remote.id) ?? null;
          if (!isConnectionLost && isSameMediaProcessingTaskRow(previous, remote)) {
            next.push(previous as MediaProcessingTaskState);
            continue;
          }
          next.push({
            ...toMediaProcessingTaskState(remote, previous),
            isDialogOpen: resolveSniffedMediaProcessingTaskDialogOpen(previous),
            isConnectionLost,
          });
        }
        // 引用相同就原样返回：React 会跳过这次渲染。
        const isSame = next.length === current.length
          && next.every((task, index) => task === current[index]);
        return isSame ? current : next;
      });
    };

    const poll = async () => {
      try {
        const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task");
        if (disposed) return;
        failureCount = 0;
        const remoteTasks = resolveMediaProcessingTaskList(response);
        hasActiveTask = hasUnfinishedMediaProcessingTasks(remoteTasks);
        applyRemoteTasks(remoteTasks, false);

        // 结果与提示按任务 id 只交付一次；失败/取消/中断的行留在列表里（提示只发一次）。
        for (const remote of remoteTasks) {
          if (!shouldDeliverMediaProcessingNotification(remote.id, handledTaskIdsRef.current)) continue;
          const action = resolveMediaProcessingTaskAction(remote, null);
          if (action.type === "lada-completed") {
            markHandled(remote.id);
            setLadaRestorationResult(action.result);
            setMessage(`已完成马赛克修复 ${action.result.fileName}。`);
          } else if (action.type === "montage-completed") {
            markHandled(remote.id);
            setHighlightMontageResult(action.result);
            setMessage(`已生成剪辑版 ${action.result.fileName}。`);
          } else if (action.type === "highlight-analysis-completed") {
            markHandled(remote.id);
            setMessage(`高能片段识别完成，生成 ${action.result.generated} 个片段。`);
            void fetchJson<{ videoHighlights: VideoHighlightStore }>("/api/player-data/global?view=deferred")
              .then((deferred) => {
                videoHighlightsRef.current = deferred.videoHighlights;
                setVideoHighlights(deferred.videoHighlights);
              })
              .catch(() => undefined);
          } else if (action.type === "message") {
            markHandled(remote.id);
            setMessage(action.message, mediaProcessingTaskNoticeTone(remote.state));
          }
        }
      } catch {
        if (disposed) return;
        failureCount += 1;
        if (isMediaProcessingConnectionLost(failureCount)) {
          // 读不到任务状态时必须说出来：否则进度条会一直挂着旧百分比装作在跑。
          setTasks((current) => {
            if (!current.some((task) => task.state === "queued" || isActiveMediaProcessingTask(task)) || current.every((task) => task.isConnectionLost)) {
              return current;
            }
            return current.map((task) => ({ ...task, isConnectionLost: true }));
          });
        }
      } finally {
        if (!disposed) schedule();
      }
    };

    applyRemoteTasksRef.current = applyRemoteTasks;
    refreshRef.current = () => { void poll(); };

    const handleVisibilityChange = () => {
      clearTimer();
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void poll();
    };

    if (typeof document !== "undefined") document.addEventListener("visibilitychange", handleVisibilityChange);
    void poll();
    return () => {
      disposed = true;
      refreshRef.current = null;
      applyRemoteTasksRef.current = null;
      clearTimer();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [setHighlightMontageResult, setLadaRestorationResult, setMessage, setTasks, setVideoHighlights, videoHighlightsRef]);

  /**
   * 取消任务：排队中的那一行立刻标成"取消中"（服务端会直接把它移出队列），
   * 在跑的那条走 abort。两种都要有入口——排了两小时的任务不给取消，等于队列只能进不能出。
   */
  const cancelTask = useCallback(async (taskId: string) => {
    if (!taskId) return;
    const target = tasks.find((task) => task.id === taskId);
    if (!target || target.state === "cancelling") return;
    setTasks((current) => current.map((task) => task.id === taskId
      ? { ...task, state: target.state === "queued" ? "cancelled" : "cancelling", status: "正在取消任务..." }
      : task));
    try {
      const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task", {
        method: "DELETE",
        body: JSON.stringify({ id: taskId }),
      });
      if (response.tasks) applyRemoteTasksRef.current?.(resolveMediaProcessingTaskList(response), false);
      refreshRef.current?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "取消媒体处理任务失败。");
      refreshRef.current?.();
    }
  }, [setMessage, setTasks, tasks]);

  /** 把排队中的任务置顶：队列按顺序放行，没有这个入口用户只能把前面的任务逐个取消。 */
  const moveTaskToFront = useCallback(async (taskId: string) => {
    if (!taskId) return;
    try {
      const response = await fetchJson<MediaProcessingTaskResponse>("/api/media/processing-task/priority", {
        method: "POST",
        body: JSON.stringify({ id: taskId }),
      });
      if (response.tasks) applyRemoteTasksRef.current?.(resolveMediaProcessingTaskList(response), false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "把任务移到队首失败。");
    } finally {
      refreshRef.current?.();
    }
  }, [setMessage]);

  /** 关闭一条结束态的任务行：关过的行刷新后也不再出现。 */
  const dismissTask = useCallback((taskId: string) => {
    if (taskId) {
      dismissedTaskIdsRef.current = new Set([...dismissedTaskIdsRef.current, taskId]);
      writeStoredTaskIds(dismissedTaskStorageKey, dismissedTaskIdsRef.current);
      // 关闭即"这条任务已经交付过了"：免得关掉之后结果弹窗或提示又冒一次。
      handledTaskIdsRef.current = appendHandledMediaProcessingTaskId(handledTaskIdsRef.current, taskId);
      writeStoredTaskIds(handledTaskStorageKey, handledTaskIdsRef.current);
    }
    setTasks((current) => current.filter((task) => task.id !== taskId));
  }, [setTasks]);

  return { cancelTask, dismissTask, moveTaskToFront };
}
