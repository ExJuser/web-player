/**
 * 库外文件清理的任务控制器（服务端持有状态）。
 *
 * 关键约束（设计文档 §6.3 / §7.3）：删除任务由服务端 `taskId` 持有，NDJSON 连接只是订阅者。
 * 请求断开只移除订阅，**不能取消任务**——否则离开清理页或刷新页面就会把"后台任务"意外干掉。
 * 同一时刻只允许一个 cleanup task；暂停 = 停止领取下一个文件（已进入并发槽的最多 4 项会跑完），
 * 取消 = abort 并丢弃未开始项。中断（取消/暂停/连接断开）不记失败。
 */
import { randomUUID } from "node:crypto";

export const cleanupDeleteConcurrency = 4;

function createEmptyResult() {
  return { deleted: 0, missing: 0, failed: 0, deletedBytes: 0, aborted: false, failedItems: [] };
}

export function createCleanupTaskController({
  verifyEntry,
  removeFile,
  onEntryRemoved = async () => {},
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
      status: task.status,
      done: task.done,
      total: task.total,
      deletedBytes: task.deletedBytes,
      failedCount: task.result.failedItems.length,
      missingCount: task.result.missing,
      current: task.current,
    };
  }

  async function runItems(running) {
    // 工作协程只认「自己这一次运行」的 task 对象；取消后用户可能立即开始新任务，
    // 闭包里重新读外面的 task 会把老协程接到新任务上。
    running.draining = true;
    const worker = async () => {
      for (;;) {
        if (running.paused || running.abortController.signal.aborted || running.cancelled) break;
        if (running.cursor >= running.items.length) break;
        const index = running.cursor;
        running.cursor += 1;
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
            await removeFile(verification.absolutePath, item, verification);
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
          try {
            await onEntryRemoved(item, { category: item.category });
          } catch {
            // 文件已经不存在；索引收敛失败不应把磁盘结果反写成删除失败。
          }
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
    running.draining = false;
    if (task !== running || (running.paused && !running.cancelled)) return;
    if (running.cancelled || running.cursor >= running.items.length) finish(running);
  }

  async function resumeItems(running) {
    while (running.draining) await new Promise((resolve) => setImmediate(resolve));
    if (task !== running || running.status !== "running") return;
    if (running.cursor < running.items.length) await runItems(running);
    else finish(running);
  }

  function finish(running = task) {
    // 暂停 = 停止领取下一个文件，不是结束：已经进入并发槽的最多 4 项跑完后队列就停在那里，
    // 状态必须留在 paused 上，否则界面会以为任务已经完成、继续按钮也跟着消失。
    if (!running || task !== running || (running.paused && !running.cancelled)) return;
    running.result.aborted = running.cancelled === true;
    running.finishedAt = now();
    running.status = "completed";
    emit({
      type: "done",
      deleted: running.result.deleted,
      missing: running.result.missing,
      failed: running.result.failedItems.length,
      deletedBytes: running.deletedBytes,
      aborted: running.result.aborted,
      failedItems: [...running.result.failedItems],
    });
    running.resolveCompletion?.();
    running.resolveCompletion = null;
  }

  function start(confirmation) {
    const items = Array.isArray(confirmation?.items) ? confirmation.items : [];
    const abortController = new AbortController();
    let resolveCompletion;
    const completion = new Promise((resolve) => { resolveCompletion = resolve; });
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
      cursor: 0,
      draining: false,
      resolveCompletion,
      confirmationId: confirmation?.confirmationId ?? "",
      inventoryId: confirmation?.inventoryId ?? "",
      abortController,
      result: createEmptyResult(),
    };
    emit({ type: "started", taskId: task.taskId, total: task.total });
    void runItems(task);
    return completion.then(() => publicState(true));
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
    resume() {
      if (task?.status !== "paused") {
        const error = new Error("清理任务没有暂停。");
        error.code = "taskNotPaused";
        throw error;
      }
      task.paused = false;
      task.status = "running";
      emit({ type: "resumed", done: task.done, total: task.total });
      const running = task;
      void resumeItems(running);
      return publicState();
    },
    cancel() {
      if (!task || (task.status !== "running" && task.status !== "paused")) {
        const error = new Error("清理任务没有在运行。");
        error.code = "taskNotRunning";
        throw error;
      }
      task.cancelled = true;
      task.result.aborted = true;
      task.abortController.abort();
      task.status = "cancelled";
      task.paused = false;
      emit({ type: "cancelled" });
      if (!task.draining) finish(task);
      return publicState(true);
    },
    /**
     * 进程重启 / 所有权交接后把未完成的任务收成 interrupted，**并且真的停掉删除协程**。
     *
     * 只改状态字是不够的：工作协程认的是 `paused` / `aborted` / `cancelled`，
     * 少了这三样它会在旧实例里继续删盘，而新实例的 `getState()` 已经是 idle
     * ——用户看到"没有任务"，磁盘却在被删（审计文档 A-3）。
     */
    markInterrupted() {
      if (!task) return;
      if (task.status === "running" || task.status === "paused") {
        task.cancelled = true;
        task.paused = false;
        task.abortController.abort();
        task.result.aborted = true;
        task.status = "completed";
        task.error = "服务重启，任务已中断";
        task.finishedAt = now();
        task.resolveCompletion?.();
        task.resolveCompletion = null;
      }
    },
    reset() {
      if (this.isRunning()) return false;
      task = null;
      return true;
    },
  };
}
