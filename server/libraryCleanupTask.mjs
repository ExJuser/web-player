/**
 * 库外文件清理的任务控制器（服务端持有状态）。
 *
 * 关键约束（设计文档 §6.3 / §7.3）：删除任务由服务端 `taskId` 持有，NDJSON 连接只是订阅者。
 * 请求断开只移除订阅，**不能取消任务**——否则离开清理页或刷新页面就会把"后台任务"意外干掉。
 * 同一时刻只允许一个 cleanup task；暂停 = 停止领取下一批（已进入并发槽的最多 4 项会跑完），
 * 取消 = abort 并丢弃未开始项。中断（取消/暂停/连接断开）不记失败。
 */
import { randomUUID } from "node:crypto";

export const cleanupDeleteConcurrency = 4;
export const cleanupBatchSize = 500;

function createEmptyResult() {
  return { deleted: 0, missing: 0, failed: 0, deletedBytes: 0, aborted: false, failedItems: [] };
}

export function createCleanupTaskController({
  verifyEntry,
  removeFile,
  onEntryRemoved = async () => {},
  batchSize = cleanupBatchSize,
  concurrency = cleanupDeleteConcurrency,
  now = () => Date.now(),
} = {}) {
  let task = null;
  const subscribers = new Set();

  function emit(event) {
    for (const subscriber of subscribers) {
      try {
        subscriber(event);
      } catch {
        // 单个订阅者写失败（页面关掉了）不能影响任务本身。
      }
    }
  }

  function publicState(includeFailedItems = false) {
    if (!task) return { status: "idle" };
    return {
      taskId: task.taskId,
      status: task.status,
      total: task.total,
      done: task.done,
      deletedBytes: task.deletedBytes,
      failedCount: task.result.failedItems.length,
      missingCount: task.result.missing,
      current: task.current,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      error: task.error,
      result: includeFailedItems || task.status !== "running"
        ? { ...task.result, failedItems: [...task.result.failedItems] }
        : { ...task.result, failedItems: [] },
    };
  }

  function progressEvent() {
    return {
      type: "progress",
      done: task.done,
      total: task.total,
      deletedBytes: task.deletedBytes,
      failedCount: task.result.failedItems.length,
      missingCount: task.result.missing,
      current: task.current,
    };
  }

  async function runItems() {
    // 工作协程只认「自己这一次运行」的 task 对象：pause → cancel 之间 task 会被替换，
    // 闭包里重新读外面的 task 会把老协程接到新任务上。
    const running = task;
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        if (running.paused || running.abortController.signal.aborted || running.cancelled) break;
        if (cursor >= running.items.length) break;
        const index = cursor;
        cursor += 1;
        const item = running.items[index];
        running.current = item.relativePath;
        let status = "deleted";
        let reason = "";
        let message = "";
        try {
          const verification = await verifyEntry(item);
          if (!verification.ok) {
            status = verification.status === "missing" ? "missing" : "failed";
            reason = verification.reason;
            message = verification.message;
          } else if (running.abortController.signal.aborted) {
            // 取消：未完成的项直接丢弃，不记失败。
            running.done += 1;
            continue;
          } else {
            await removeFile(verification.absolutePath);
            await onEntryRemoved(item, verification);
          }
        } catch (error) {
          status = "failed";
          reason = error?.code || "EUNKNOWN";
          message = error instanceof Error ? error.message : "删除失败。";
        }
        running.done += 1;
        if (status === "deleted") {
          running.result.deleted += 1;
          running.deletedBytes += Number(item.size) || 0;
        } else if (status === "missing") {
          // 「已消失」算已清理，不算失败：用户手动删掉的文件不该在结果里变成红色错误。
          running.result.missing += 1;
          await onEntryRemoved(item, { category: item.category }).catch(() => undefined);
        } else {
          running.result.failedItems.push({
            rootId: item.rootId,
            relativePath: item.relativePath,
            name: item.name,
            reason,
            message,
          });
        }
        emit({ type: "item", rootId: item.rootId, relativePath: item.relativePath, status, ...(reason ? { reason, message } : {}) });
        if (task === running) emit(progressEvent());
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, running.items.length)) }, () => worker()));
    finish();
  }

  function finish() {
    // 暂停 = 停止领取下一批，不是结束：已经进入并发槽的最多 4 项跑完后队列就停在那里，
    // 状态必须留在 paused 上，否则界面会以为任务已经完成、继续按钮也跟着消失。
    if (task.paused && !task.cancelled) return;
    task.result.aborted = task.cancelled === true;
    task.finishedAt = now();
    task.status = "completed";
    emit({
      type: "done",
      deleted: task.result.deleted,
      missing: task.result.missing,
      failed: task.result.failedItems.length,
      deletedBytes: task.deletedBytes,
      aborted: task.result.aborted,
      failedItems: [...task.result.failedItems],
    });
  }

  async function start(confirmation) {
    const items = Array.isArray(confirmation?.items) ? confirmation.items : [];
    const abortController = new AbortController();
    task = {
      taskId: `cleanup-task-${randomUUID()}`,
      status: "running",
      items,
      total: items.length,
      done: 0,
      deletedBytes: 0,
      current: "",
      startedAt: now(),
      finishedAt: null,
      error: null,
      paused: false,
      cancelled: false,
      confirmationId: confirmation?.confirmationId ?? "",
      inventoryId: confirmation?.inventoryId ?? "",
      abortController,
      result: createEmptyResult(),
    };
    emit({ type: "started", taskId: task.taskId, total: task.total });
    await runItems();
    return publicState(true);
  }

  return {
    isRunning() {
      return task?.status === "running" || task?.status === "paused";
    },
    getState(includeFailedItems = false) {
      return publicState(includeFailedItems);
    },
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    async start(confirmation) {
      if (this.isRunning()) {
        const error = new Error("已经有一个清理任务在进行中。");
        error.code = "taskBusy";
        throw error;
      }
      // 失败项重试走同一条路径：只有真正失败的条目重新入队。
      return start(confirmation);
    },
    pause() {
      if (task?.status !== "running") {
        const error = new Error("清理任务没有在运行。");
        error.code = "taskNotRunning";
        throw error;
      }
      task.paused = true;
      task.status = "paused";
      emit({ type: "paused", done: task.done, total: task.total });
      return publicState();
    },
    async resume() {
      if (task?.status !== "paused") {
        const error = new Error("清理任务没有暂停。");
        error.code = "taskNotPaused";
        throw error;
      }
      task.paused = false;
      task.status = "running";
      emit({ type: "resumed", done: task.done, total: task.total });
      await runItems();
      return publicState(true);
    },
    cancel() {
      if (!task || (task.status !== "running" && task.status !== "paused")) {
        const error = new Error("清理任务没有在运行。");
        error.code = "taskNotRunning";
        throw error;
      }
      task.cancelled = true;
      task.abortController.abort();
      task.status = "cancelled";
      task.paused = false;
      emit({ type: "cancelled" });
      return publicState(true);
    },
    /** 进程重启后未完成的任务标记为 interrupted，而不是失败。 */
    markInterrupted() {
      if (!task) return;
      if (task.status === "running" || task.status === "paused") {
        task.status = "completed";
        task.result.aborted = true;
        task.error = "服务重启，任务已中断";
      }
    },
    reset() {
      if (this.isRunning()) return false;
      task = null;
      return true;
    },
  };
}
