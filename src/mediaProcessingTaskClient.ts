import type { HighlightMontageResult, LadaRestorationResult, MediaProcessingTaskSnapshot } from "./appTypes";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

export type MediaProcessingTaskAction =
  | { type: "idle" }
  | { type: "active"; task: MediaProcessingTaskState }
  | { type: "montage-completed"; result: Pick<HighlightMontageResult, "fileName" | "mode" | "relativePath" | "durationSeconds" | "videoId" | "sourceVideoId" | "relationGroupId" | "role"> }
  | { type: "lada-completed"; result: Pick<LadaRestorationResult, "fileName" | "relativePath" | "size" | "videoId" | "sourceVideoId" | "relationGroupId" | "role"> }
  | { type: "highlight-analysis-completed"; result: { generated: number } }
  | { type: "message"; message: string };

export function isActiveMediaProcessingTask(task: Pick<MediaProcessingTaskSnapshot, "state">) {
  return task.state === "running" || task.state === "cancelling";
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

export function resolveMediaProcessingTaskAction(
  task: MediaProcessingTaskSnapshot | null,
  current: MediaProcessingTaskState | null,
): MediaProcessingTaskAction {
  if (!task) return { type: "idle" };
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
