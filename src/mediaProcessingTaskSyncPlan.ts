import type { MediaProcessingTaskRunState, MediaProcessingTaskSnapshot } from "./appTypes";

/**
 * 后台任务"嗅探"影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的纯口径。
 *
 * 这里的每一条都是踩过的坑：
 * - 只在自己发起过任务时才轮询 → 请求往返里刷新、或另一个标签页发起，界面永远发现不了它；
 * - 页面不可见还在后台刷 → 定时器被浏览器降频，回来时界面停在很旧的进度上；
 * - 轮询失败静默重试 → 服务端已经退出，进度条还挂着旧百分比装作在跑；
 * - 结果/失败提示按"每次轮询"发 → 同一条任务反复弹提示。
 */

/** 有任务在跑时的心跳间隔：进度要跟上。 */
export const activeMediaProcessingPollIntervalMs = 1000;
/** 空闲时的嗅探间隔：任务是别的标签页/别的入口发起的，也要能自己认出来。 */
export const idleMediaProcessingPollIntervalMs = 5000;
/** 连续失败多少次才算"失去联系"（一次网络抖动不该报警）。 */
export const lostMediaProcessingConnectionFailureThreshold = 3;

/** 终态里需要留在后台任务列表里给用户看的：完成的行不留（结果在弹窗里）。 */
export function isMediaProcessingTaskRowState(state: MediaProcessingTaskRunState | undefined) {
  return state === "failed" || state === "cancelled" || state === "interrupted";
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

/** 结果弹窗与提示只交付一次：同一条任务 id 交付过就不再重复。 */
export function shouldDeliverMediaProcessingNotification(taskId: string | null | undefined, handledTaskId: string | null) {
  return Boolean(taskId) && taskId !== handledTaskId;
}

/**
 * 结束的记录要不要在列表里留痕：失败/取消/中断留到用户手动关闭。
 * 关闭过的（dismissed）不再出现，否则用户关一次、刷新一次就回来一次。
 */
export function shouldKeepMediaProcessingTaskRow({ state, taskId, dismissedTaskId }: {
  state: MediaProcessingTaskRunState;
  taskId: string;
  dismissedTaskId: string | null;
}) {
  return isMediaProcessingTaskRowState(state) && taskId !== dismissedTaskId;
}

/** 失败是 error，取消/中断是 warning：中断不是"这个影片修不了"。 */
export function mediaProcessingTaskNoticeTone(state: MediaProcessingTaskRunState): "warning" | "error" {
  return state === "cancelled" || state === "interrupted" ? "warning" : "error";
}

/**
 * 列表里这一行是否与远端快照一致。
 * 一致时返回 true 让调用方直接复用旧对象：空闲嗅探每 5 秒一次，
 * 每次都新建对象会让整张后台任务卡片白重渲染。
 */
export function isSameMediaProcessingTaskRow(
  current: (Pick<MediaProcessingTaskSnapshot, "id" | "state" | "status" | "updatedAt"> & { isConnectionLost?: boolean }) | null,
  remote: Pick<MediaProcessingTaskSnapshot, "id" | "state" | "status" | "updatedAt">,
) {
  if (!current) return false;
  return current.id === remote.id
    && current.state === remote.state
    && current.status === remote.status
    && current.updatedAt === remote.updatedAt
    && !current.isConnectionLost;
}
