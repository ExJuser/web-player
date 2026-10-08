import type { MediaProcessingTaskRunState, MediaProcessingTaskSnapshot, MediaProcessingWaitReason } from "./appTypes";

/**
 * 后台任务"嗅探"影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的纯口径。
 *
 * 这里的每一条都是踩过的坑：
 * - 只在自己发起过任务时才轮询 → 请求往返里刷新、或另一个标签页发起，界面永远发现不了它；
 * - 页面不可见还在后台刷 → 定时器被浏览器降频，回来时界面停在很旧的进度上；
 * - 轮询失败静默重试 → 服务端已经退出，进度条还挂着旧百分比装作在跑；
 * - 结果/失败提示按"每次轮询"发 → 同一条任务反复弹提示。
 *
 * 任务从"单槽"变成"队列"之后又多了一条：等待中的任务也要有自己的行、自己的取消入口与
 * 排队位置，不能只显示"当前那条"——那样用户看不到队列里还压着什么，也就无从取舍。
 */

/** 有任务在跑时的心跳间隔：进度要跟上。 */
export const activeMediaProcessingPollIntervalMs = 1000;
/** 空闲时的嗅探间隔：任务是别的标签页/别的入口发起的，也要能自己认出来。 */
export const idleMediaProcessingPollIntervalMs = 5000;
/** 连续失败多少次才算"失去联系"（一次网络抖动不该报警）。 */
export const lostMediaProcessingConnectionFailureThreshold = 3;

/** 服务端在响应里同时给 `task`（主要那条）与 `tasks`（整条队列）；只认前者会漏掉排队任务。 */
export function resolveMediaProcessingTaskList(response: {
  task?: MediaProcessingTaskSnapshot | null;
  tasks?: MediaProcessingTaskSnapshot[] | null;
} | null | undefined): MediaProcessingTaskSnapshot[] {
  const tasks = response?.tasks;
  if (Array.isArray(tasks)) return tasks.filter((task) => Boolean(task?.id));
  return response?.task?.id ? [response.task] : [];
}

/** 还没结束的状态：排队中、在跑、正在取消。 */
export function isUnfinishedMediaProcessingTaskState(state: MediaProcessingTaskRunState | undefined): boolean {
  return state === "queued" || state === "running" || state === "cancelling";
}

/** 还没结束的行：排队中、在跑、正在取消。 */
export function isUnfinishedMediaProcessingTask<T extends Pick<MediaProcessingTaskSnapshot, "state">>(task: T): task is T {
  return isUnfinishedMediaProcessingTaskState(task.state);
}

/** 终态里需要留在后台任务列表里给用户看的：完成的行不留（结果在弹窗里）。 */
export function isMediaProcessingTaskRowState(state: MediaProcessingTaskRunState | undefined) {
  return state === "failed" || state === "cancelled" || state === "interrupted";
}

/**
 * 这一行要不要出现在后台任务列表里：
 * 未结束的（排队/在跑/取消中）全都要出现——队列的意义就是能看见还压着什么；
 * 结束的只留失败/取消/中断，且用户关过的不再回来。
 */
export function shouldKeepMediaProcessingTaskRow({ state, taskId, dismissedTaskIds }: {
  state: MediaProcessingTaskRunState;
  taskId: string;
  dismissedTaskIds: ReadonlySet<string>;
}) {
  if (isUnfinishedMediaProcessingTaskState(state)) return true;
  return isMediaProcessingTaskRowState(state) && !dismissedTaskIds.has(taskId);
}

/**
 * 下一次轮询的间隔；返回 null 表示"不要定时轮询"。
 * 页面不可见时不轮询：看不见的进度没必要刷，而且后台定时器会被降频；
 * 重新可见时由调用方立刻补一次请求。
 */
export function resolveMediaProcessingPollIntervalMs({ hasActiveTask, isDocumentHidden }: {
  hasActiveTask: boolean;
  isDocumentHidden: boolean;
}) {
  if (isDocumentHidden) return null;
  return hasActiveTask ? activeMediaProcessingPollIntervalMs : idleMediaProcessingPollIntervalMs;
}

export function isMediaProcessingConnectionLost(failureCount: number) {
  return failureCount >= lostMediaProcessingConnectionFailureThreshold;
}

/**
 * 结果弹窗与提示只交付一次：同一条任务 id 交付过就不再重复。
 * 队列化之后交付记录要按 id 累计（不能只记"上一条"）：并发两个任务时，
 * 只记一条会让另一条的结果在下一轮轮询里再弹一次。
 */
export function shouldDeliverMediaProcessingNotification(taskId: string | null | undefined, handledTaskIds: ReadonlySet<string>): boolean {
  return typeof taskId === "string" && taskId.length > 0 && !handledTaskIds.has(taskId);
}

/** 交付记录最多留多少条：只用于去重，不需要无限增长。 */
export const mediaProcessingHandledTaskHistoryLimit = 60;

/**
 * 嗅探到的任务（刷新页面、另一个标签页发起的）详情弹窗要不要自动打开。
 *
 * 只对"用户这一次主动发起"的任务弹窗（那条走 mergeMediaProcessingTaskState，带 POST 回执）；
 * 嗅探路径一律只进后台任务列表，**本地第一次见到也不弹**。
 *
 * 这里踩过的坑：`toMediaProcessingTaskState` 对新任务默认 `isDialogOpen: true`，
 * 而详情弹窗一次只显示"第一条 isDialogOpen 的任务"——刷新后队列里每条任务都是 true，
 * 用户关掉一个就立刻冒出下一个。后台有三条马赛克修复任务时，看起来就是"刷新后连弹三个弹窗"。
 * 进度与取消入口本来就在后台任务列表里，不需要靠弹窗重复提醒。
 */
export function resolveSniffedMediaProcessingTaskDialogOpen(
  previous: { isDialogOpen?: boolean } | null | undefined,
) {
  return previous?.isDialogOpen ?? false;
}

export function appendHandledMediaProcessingTaskId(handledTaskIds: ReadonlySet<string>, taskId: string) {
  const next = new Set(handledTaskIds);
  next.add(taskId);
  const overflow = next.size - mediaProcessingHandledTaskHistoryLimit;
  if (overflow > 0) {
    for (const id of [...next].slice(0, overflow)) next.delete(id);
  }
  return next;
}

/** 失败是 error，取消/中断是 warning：中断不是"这个影片修不了"。 */
export function mediaProcessingTaskNoticeTone(state: MediaProcessingTaskRunState): "warning" | "error" {
  return state === "cancelled" || state === "interrupted" ? "warning" : "error";
}

/**
 * 列表里这一行是否与远端快照一致。
 * 一致时返回 true 让调用方直接复用旧对象：空闲嗅探每 5 秒一次，
 * 每次都新建对象会让整张后台任务卡片白重渲染。
 * 排队位置也要比：置顶之后位置会变，不比就会出现"点了置顶，界面不动"。
 */
export function isSameMediaProcessingTaskRow(
  current: (Pick<MediaProcessingTaskSnapshot, "id" | "state" | "status" | "updatedAt"> & {
    isConnectionLost?: boolean;
    queuePosition?: number;
  }) | null,
  remote: Pick<MediaProcessingTaskSnapshot, "id" | "state" | "status" | "updatedAt"> & { queuePosition?: number },
) {
  if (!current) return false;
  return current.id === remote.id
    && current.state === remote.state
    && current.status === remote.status
    && current.updatedAt === remote.updatedAt
    && (current.queuePosition ?? -1) === (remote.queuePosition ?? -1)
    && !current.isConnectionLost;
}

/** 后台任务卡片上这一行的状态与文案：等待/在跑/结束要分开说，不能都写成"处理中"。 */
export function describeMediaProcessingTaskRow({
  task,
  isConnectionLost,
  formatRelativeTime,
  formatElapsed,
}: {
  task: Pick<MediaProcessingTaskSnapshot, "state" | "status" | "error" | "progress" | "attempt" | "startedAt" | "updatedAt" | "queuePosition" | "waitReason">;
  isConnectionLost: boolean;
  formatRelativeTime: (value: number) => string;
  formatElapsed: (startedAt: number) => string;
}): {
  kindState: "downloading" | "paused" | "failed" | "queued";
  statusText: string;
  meta: string;
  percent: number | null;
  canCancel: boolean;
  canMoveToFront: boolean;
} {
  const isQueued = task.state === "queued";
  const isRunning = task.state === "running" || task.state === "cancelling";
  const isFinished = task.state === "completed" || task.state === "failed"
    || task.state === "cancelled" || task.state === "interrupted";

  if (isQueued) {
    return {
      kindState: "queued",
      statusText: "排队中",
      // 排队位置来自服务端（它才知道前面还有几条没结束），界面不自己数。
      meta: [task.status, (task.queuePosition ?? 0) > 0 ? `前面还有 ${task.queuePosition} 个任务` : "下一个就轮到它"].join(" · "),
      percent: null,
      canCancel: true,
      canMoveToFront: true,
    };
  }

  const retriedText = !isFinished && (task.attempt ?? 0) > 1 ? `第 ${task.attempt} 次尝试` : "";
  const lostText = isConnectionLost ? `失去联系，最后一次上报 ${formatRelativeTime(task.updatedAt ?? 0)}` : "";
  const elapsedText = isRunning && task.startedAt ? `已运行 ${formatElapsed(task.startedAt)}` : "";
  const statusText = task.state === "failed"
    ? "处理失败"
    : task.state === "cancelled"
      ? "已取消"
      : task.state === "interrupted"
        ? "已中断"
        : task.state === "completed"
          ? "已完成"
          : isConnectionLost
            ? "失去联系"
            : task.state === "cancelling" ? "正在取消" : task.status;

  return {
    kindState: task.state === "failed" || isConnectionLost ? "failed" : isFinished ? "paused" : "downloading",
    statusText,
    // 失败/取消/中断把原因留在列表里：否则行一消失，用户既看不到原因也没有痕迹。
    meta: isFinished
      ? (task.error || task.status)
      : [lostText || task.status, retriedText, elapsedText].filter(Boolean).join(" · "),
    percent: isFinished ? null : Math.min(100, Math.max(0, Math.round(task.progress))),
    canCancel: isRunning,
    canMoveToFront: false,
  };
}

/** 等待原因码翻成用户能读的一句话（服务端已给文案时优先用它，这里只做兜底与测试锚点）。 */
export function describeMediaProcessingWaitReason(reason: MediaProcessingWaitReason | undefined, aheadCount = 0) {
  switch (reason) {
    case "queue-order":
      return aheadCount > 0 ? `排队中，前面还有 ${aheadCount} 个任务` : "排队中，等待开始";
    case "concurrency-limit":
      return "排队中，并发额度已被占用，前一个跑完就自动开始";
    case "gpu-busy":
      return "排队中，等马赛克修复用完 GPU 后自动开始";
    case "gpu-exclusive":
      return "排队中，马赛克修复期间 GPU 独占，它跑完才轮到这一个";
    case "cpu-busy":
      return "排队中，CPU 核心数不够，避免两个任务互相拖慢";
    case "low-memory":
      return "排队中，内存余量不足，先不并发";
    default:
      return aheadCount > 0 ? `排队中，前面还有 ${aheadCount} 个任务` : "排队中，等待开始";
  }
}

/** 队列摘要：任务是并发跑的，"正在运行 N 个 / 排队 N 个"必须分别说。 */
export function summarizeMediaProcessingQueue(tasks: Pick<MediaProcessingTaskSnapshot, "state">[]) {
  return {
    running: tasks.filter((task) => task.state === "running" || task.state === "cancelling").length,
    queued: tasks.filter((task) => task.state === "queued").length,
    unfinished: tasks.filter(isUnfinishedMediaProcessingTask).length,
    finished: tasks.filter((task) => !isUnfinishedMediaProcessingTask(task)).length,
  };
}
