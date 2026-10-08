import type { HighlightMontageResult, LadaRestorationResult, MediaProcessingTaskSnapshot } from "./appTypes";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

export type MediaProcessingTaskAction =
  | { type: "idle" }
  | { type: "active"; task: MediaProcessingTaskState }
  | { type: "queued"; task: MediaProcessingTaskState }
  | { type: "montage-completed"; result: Pick<HighlightMontageResult, "fileName" | "mode" | "relativePath" | "durationSeconds" | "videoId" | "sourceVideoId" | "relationGroupId" | "role"> }
  | { type: "lada-completed"; result: Pick<LadaRestorationResult, "fileName" | "relativePath" | "size" | "videoId" | "sourceVideoId" | "relationGroupId" | "role"> }
  | { type: "highlight-analysis-completed"; result: { generated: number } }
  | { type: "message"; message: string };

export function isActiveMediaProcessingTask(task: Pick<MediaProcessingTaskSnapshot, "state"> | null | undefined) {
  return task?.state === "running" || task?.state === "cancelling";
}

/**
 * 任务行会不会占住入口（能不能再发起下一次修复/剪辑）。
 *
 * 只有"还在跑/正在取消"才算占着——失败、取消、中断、完成的记录只是为了留痕与给出口，
 * 它们留在后台任务里的时候服务端其实已经空闲，拿 `Boolean(task)` 去禁用按钮
 * 会变成"上次失败的行没关掉，这次就再也跑不了"。
 *
 * 排队中的任务也不占入口：队列的用法就是"先排上，回头再来看"，挡住第二次发起等于队列白做。
 */
export function isActiveMediaProcessingTaskState(state: MediaProcessingTaskSnapshot["state"] | null | undefined) {
  return state === "running" || state === "cancelling";
}

/** 排队中：占队列名额但不占资源，界面要给它"排队位置 + 取消 + 置顶"这三个出口。 */
export function isQueuedMediaProcessingTask(task: Pick<MediaProcessingTaskSnapshot, "state"> | null | undefined) {
  return task?.state === "queued";
}

/** 队列里的任务还有没有未结束的（投屏增强让路、入口计数都按它判断）。 */
export function hasUnfinishedMediaProcessingTasks(tasks: Pick<MediaProcessingTaskSnapshot, "state">[]) {
  return tasks.some((task) => task.state === "queued" || isActiveMediaProcessingTaskState(task.state));
}

/**
 * 只保留任务真实上报的字段：可选字段缺失时不写入 undefined。
 * 否则内存里的 payload 形状与 JSON 序列化后的形状不一致（JSON 会丢掉 undefined 键），
 * 版本关联结果流经多处拷贝时容易出现"键存在但为空"的噪声。
 * 注意 null 是有效值（表示明确没有同源版本），不能一并剔除。
 */
function omitUndefinedKeys<T extends Record<string, unknown>>(value: T) {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return Object.fromEntries(entries) as T;
}

export function toMediaProcessingTaskState(
  task: MediaProcessingTaskSnapshot,
  current: MediaProcessingTaskState | null,
): MediaProcessingTaskState {
  return {
    ...task,
    isDialogOpen: current?.id === task.id ? current.isDialogOpen : true,
  };
}

/** 把一条远端任务并入本地队列：同 id 覆盖，新 id 追加到末尾（顺序与服务端一致）。 */
export function mergeMediaProcessingTaskState(
  current: MediaProcessingTaskState[],
  task: MediaProcessingTaskSnapshot,
): MediaProcessingTaskState[] {
  const previous = current.find((candidate) => candidate.id === task.id) ?? null;
  const next = {
    ...toMediaProcessingTaskState(task, previous),
    // 服务器刚受理这条任务：它是当前这一次操作的直接回执，弹窗默认打开。
    isDialogOpen: previous ? previous.isDialogOpen : true,
    isConnectionLost: false,
  };
  const index = current.findIndex((candidate) => candidate.id === task.id);
  if (index < 0) return [...current, next];
  return current.map((candidate, candidateIndex) => (candidateIndex === index ? next : candidate));
}

/**
 * 把远端队列映射成本地状态。
 * 同一行不变时复用旧对象：空闲嗅探每 5 秒一次，每次都新建对象会让整张后台任务卡片白重渲染。
 */
export function toMediaProcessingTaskStates(
  tasks: MediaProcessingTaskSnapshot[],
  current: MediaProcessingTaskState[],
): MediaProcessingTaskState[] {
  return tasks.map((task) => {
    const previous = current.find((candidate) => candidate.id === task.id) ?? null;
    return { ...toMediaProcessingTaskState(task, previous), isConnectionLost: false };
  });
}

export function resolveMediaProcessingTaskAction(
  task: MediaProcessingTaskSnapshot | null,
  current: MediaProcessingTaskState | null,
): MediaProcessingTaskAction {
  if (!task) return { type: "idle" };
  if (isQueuedMediaProcessingTask(task)) {
    return { type: "queued", task: toMediaProcessingTaskState(task, current) };
  }
  if (isActiveMediaProcessingTask(task)) {
    return { type: "active", task: toMediaProcessingTaskState(task, current) };
  }
  if (task.state === "completed" && task.kind === "lada" && task.result) {
    return {
      type: "lada-completed",
      result: omitUndefinedKeys({
        fileName: task.result.fileName,
        relativePath: task.result.relativePath,
        size: task.result.size,
        videoId: task.result.videoId,
        sourceVideoId: task.result.sourceVideoId,
        relationGroupId: task.result.relationGroupId,
        role: task.result.role,
      }),
    };
  }
  if (task.state === "completed" && task.kind === "montage" && task.result) {
    return {
      type: "montage-completed",
      result: omitUndefinedKeys({
        fileName: task.result.fileName,
        mode: task.result.mode,
        relativePath: task.result.relativePath,
        durationSeconds: task.result.durationSeconds,
        videoId: task.result.videoId,
        sourceVideoId: task.result.sourceVideoId,
        relationGroupId: task.result.relationGroupId,
        role: task.result.role,
      }),
    };
  }
  if (task.state === "completed" && task.kind === "highlight-analysis" && task.result) {
    return { type: "highlight-analysis-completed", result: task.result };
  }
  return {
    type: "message",
    message: task.error || (task.state === "cancelled" ? "已取消媒体处理任务。" : "媒体处理任务失败。"),
  };
}
