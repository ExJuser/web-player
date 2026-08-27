import type { HighlightMontageResult, LadaRestorationResult, MediaProcessingTaskSnapshot } from "./appTypes";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

export type MediaProcessingTaskAction =
  | { type: "idle" }
  | { type: "active"; task: MediaProcessingTaskState }
  | { type: "montage-completed"; result: Pick<HighlightMontageResult, "fileName" | "mode" | "relativePath" | "durationSeconds"> }
  | { type: "lada-completed"; result: Pick<LadaRestorationResult, "fileName" | "relativePath" | "size"> }
  | { type: "highlight-analysis-completed"; result: { videoCount: number; completed: number; failed: number; generated: number } }
  | { type: "message"; message: string };

export function isActiveMediaProcessingTask(task: Pick<MediaProcessingTaskSnapshot, "state">) {
  return task.state === "running" || task.state === "cancelling";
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
      result: {
        fileName: task.result.fileName,
        relativePath: task.result.relativePath,
        size: task.result.size,
      },
    };
  }
  if (task.state === "completed" && task.kind === "montage" && task.result) {
    return {
      type: "montage-completed",
      result: {
        fileName: task.result.fileName,
        mode: task.result.mode,
        relativePath: task.result.relativePath,
        durationSeconds: task.result.durationSeconds,
      },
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
