import assert from "node:assert/strict";
import test from "node:test";

import { createMediaProcessingTaskManager } from "../server/mediaProcessingTask.mjs";
import {
  interruptedMediaProcessingTaskReason,
  recoverMediaProcessingTask,
  terminalMediaProcessingTaskRestoreWindowMs,
} from "../server/mediaProcessingTaskRecovery.mjs";

/**
 * 假 store：方法名必须与 LocalDataSqliteStore 一致（口径不一致时不该靠假实现蒙过去）。
 * `loadMediaProcessingTaskQueue` 是队列口径；只给单条方法时用于验证老 store 的退回路径。
 */
function createStore(snapshots, { legacy = false } = {}) {
  const rows = Array.isArray(snapshots) ? snapshots : (snapshots ? [snapshots] : []);
  const saved = [];
  return {
    saved,
    loadMediaProcessingTaskQueue: legacy ? undefined : () => rows,
    loadMediaProcessingTaskSnapshot: () => rows.at(-1) ?? null,
    saveMediaProcessingTask: (next) => saved.push(next),
    saveMediaProcessingTaskQueue: (next) => saved.push(next),
    /** 最后落库的那一份队列快照（单条落库时是快照本身）。 */
    lastSavedQueue: () => {
      const last = saved.at(-1);
      if (!last) return [];
      return Array.isArray(last) ? last : [last];
    },
  };
}

test("重启后认领未完成任务：标成 interrupted，并把残留产物的清扫结果写进原因", async () => {
  const snapshot = {
    id: "task-1",
    kind: "highlight-analysis",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    progress: 42,
    status: "正在生成剪辑版 42%",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  };
  const store = createStore(snapshot);
  const manager = createMediaProcessingTaskManager({ persist: (queue) => store.saveMediaProcessingTaskQueue(queue) });
  const swept = [];
  const task = await recoverMediaProcessingTask({
    store,
    manager,
    sweep: async (sourcePath) => {
      swept.push(sourcePath);
      return { removed: ["a", "b"], failed: [], kept: [] };
    },
  });

  assert.deepEqual(swept, ["D:\\Media\\Movie.mkv"]);
  assert.equal(task.state, "interrupted");
  assert.equal(task.progress, 42);
  assert.match(task.error, new RegExp(interruptedMediaProcessingTaskReason.slice(0, 6)));
  assert.match(task.error, /已清理 2 个残留临时产物/);
  assert.equal(store.lastSavedQueue().find((entry) => entry.id === "task-1").state, "interrupted");
});

test("整条队列一起认领：排队中的任务也要标中断，不能一直挂在排队状态", async () => {
  const store = createStore([
    { id: "q1", kind: "highlight-analysis", videoName: "A.mkv", sourcePath: "D:\\MediaOne\\A.mkv", state: "running", startedAt: 1, updatedAt: 2 },
    { id: "q2", kind: "highlight-analysis", videoName: "B.mkv", sourcePath: "D:\\MediaTwo\\B.mkv", state: "queued", startedAt: 3, updatedAt: 4 },
    // 同目录的第二条任务也要各自扫一次：产物名带片名，按目录去重会把它的残留整条跳过。
    { id: "q3", kind: "highlight-analysis", videoName: "C.mkv", sourcePath: "D:\\MediaTwo\\C.mkv", state: "queued", startedAt: 5, updatedAt: 6 },
  ]);
  const manager = createMediaProcessingTaskManager({ persist: (queue) => store.saveMediaProcessingTaskQueue(queue) });
  const swept = [];
  const primary = await recoverMediaProcessingTask({
    store,
    manager,
    sweep: async (sourcePath) => {
      swept.push(sourcePath);
      return { removed: [], failed: [], kept: [] };
    },
  });

  assert.deepEqual(swept, ["D:\\MediaOne\\A.mkv", "D:\\MediaTwo\\B.mkv", "D:\\MediaTwo\\C.mkv"]);
  assert.equal(primary.id, "q1");
  assert.deepEqual(manager.list().map((task) => task.state), ["interrupted", "interrupted", "interrupted"]);
  assert.equal(manager.hasUnfinishedTasks(), false);
});

test("残留产物还被活着的进程占着：那条任务按外部任务恢复，不标成'上次中断'", async () => {
  const store = createStore([
    { id: "live-task", kind: "highlight-analysis", videoName: "Live.mkv", sourcePath: "D:\\Media\\Live.mkv", progress: 61, status: "正在并行修复影片 61%", state: "running", startedAt: 1, updatedAt: 2 },
    { id: "dead-task", kind: "highlight-analysis", videoName: "Dead.mkv", sourcePath: "D:\\Media\\Dead.mkv", state: "running", startedAt: 3, updatedAt: 4 },
  ]);
  const manager = createMediaProcessingTaskManager({ persist: (queue) => store.saveMediaProcessingTaskQueue(queue) });
  const primary = await recoverMediaProcessingTask({
    store,
    manager,
    sweep: async (sourcePath) => (sourcePath.endsWith("Live.mkv")
      ? { removed: [], failed: [], kept: ["D:\\Media\\.Live-lada-1234-abcd\\work\\output.tmp.mp4"] }
      : { removed: ["D:\\Media\\.Dead-lada-9999-abcd"], failed: [], kept: [] }),
  });

  // 还在写的任务归正在跑它的进程收尾：标成已中断就是用户看到的假失败。
  const live = manager.get("live-task");
  assert.equal(live.state, "running");
  assert.equal(live.externalOwner, true);
  assert.equal(live.progress, 61);
  assert.equal(store.lastSavedQueue().some((entry) => entry.id === "live-task" && entry.state === "interrupted"), false);
  assert.equal(primary.id, "dead-task");
  assert.equal(primary.state, "interrupted");
  assert.match(primary.error, /已清理 1 个残留临时产物/);
  assert.match(primary.error, /1 个任务仍在被其他进程执行/);
});

test("清扫失败不抛错，也不把中断说成失败", async () => {
  const store = createStore({
    id: "task-2",
    kind: "highlight-analysis",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    state: "cancelling",
    startedAt: 100,
    updatedAt: 200,
  });
  const manager = createMediaProcessingTaskManager({ persist: () => {} });
  const task = await recoverMediaProcessingTask({
    store,
    manager,
    sweep: async () => { throw new Error("目录读不到"); },
  });

  assert.equal(task.state, "interrupted");
  assert.match(task.error, /清理失败/);
  assert.match(task.error, /目录读不到/);
});

test("只要单条快照的老 store 也能认领", async () => {
  const store = createStore({
    id: "legacy-task",
    kind: "highlight-analysis",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  }, { legacy: true });
  const manager = createMediaProcessingTaskManager({ persist: () => {} });
  const task = await recoverMediaProcessingTask({ store, manager, sweep: async () => ({ removed: [], failed: [], kept: [] }) });

  assert.equal(task.id, "legacy-task");
  assert.equal(task.state, "interrupted");
});

test("刚刚结束的任务仍然恢复进内存，陈年结果不再翻出来", async () => {
  const finishedAt = 1_000_000;
  const store = createStore({
    id: "task-3",
    kind: "highlight-analysis",
    videoName: "Movie.mkv",
    state: "completed",
    result: { fileName: "Movie-edit.mp4" },
    finishedAt,
    updatedAt: finishedAt,
  });
  const manager = createMediaProcessingTaskManager({ persist: () => {} });

  assert.equal(await recoverMediaProcessingTask({ store, manager, now: () => finishedAt + 60_000 }), null);
  assert.equal(manager.get().state, "completed");
  assert.deepEqual(manager.get().result, { fileName: "Movie-edit.mp4" });

  const staleManager = createMediaProcessingTaskManager({ persist: () => {} });
  assert.equal(
    await recoverMediaProcessingTask({
      store,
      manager: staleManager,
      now: () => finishedAt + terminalMediaProcessingTaskRestoreWindowMs + 1,
    }),
    null,
  );
  assert.equal(staleManager.get(), null);
});

test("没有历史任务、或恢复时已经被新任务抢占，都不能乱标中断", async () => {
  const emptyManager = createMediaProcessingTaskManager({ persist: () => {} });
  assert.equal(await recoverMediaProcessingTask({ store: createStore(null), manager: emptyManager }), null);
  assert.equal(emptyManager.get(), null);

  const store = createStore({
    id: "old-task",
    kind: "highlight-analysis",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  });
  const manager = createMediaProcessingTaskManager({ createId: () => "new-task", persist: () => {} });
  manager.start({ kind: "highlight-analysis", videoName: "Other.mkv", initialStatus: "准备", run: async () => ({}) });
  await recoverMediaProcessingTask({ store, manager, sweep: async () => ({ removed: [], failed: [], kept: [] }) });
  // 认领逻辑按 id 只动"上次那条"：新发起的任务不能被标成"上次中断"，也不能丢。
  assert.equal(manager.list().some((task) => task.id === "new-task" && task.state === "interrupted"), false);
  // 新任务可能已经跑起来、也可能还在排队，但绝不能被标成"上次中断"。
  assert.equal(["queued", "running"].includes(manager.get("new-task")?.state), true);
  assert.equal(manager.get("old-task"), null);
});
