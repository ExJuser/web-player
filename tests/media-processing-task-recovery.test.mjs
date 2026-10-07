import assert from "node:assert/strict";
import test from "node:test";

import { createMediaProcessingTaskManager } from "../server/mediaProcessingTask.mjs";
import {
  interruptedMediaProcessingTaskReason,
  recoverMediaProcessingTask,
  terminalMediaProcessingTaskRestoreWindowMs,
} from "../server/mediaProcessingTaskRecovery.mjs";

function createStore(snapshot) {
  const saved = [];
  return {
    saved,
    // 假 store 的方法名必须与 LocalDataSqliteStore 一致：口径不一致时不该靠假实现蒙过去。
    loadMediaProcessingTaskSnapshot: () => snapshot,
    saveMediaProcessingTask: (next) => saved.push(next),
  };
}

test("重启后认领未完成任务：标成 interrupted，并把残留产物的清扫结果写进原因", async () => {
  const snapshot = {
    id: "task-1",
    kind: "montage",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    progress: 42,
    status: "正在生成剪辑版 42%",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  };
  const store = createStore(snapshot);
  const manager = createMediaProcessingTaskManager({ persist: (next) => store.saveMediaProcessingTask(next) });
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
  assert.equal(store.saved.at(-1).state, "interrupted");
});

test("清扫失败不抛错，也不把中断说成失败", async () => {
  const store = createStore({
    id: "task-2",
    kind: "lada",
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

test("刚刚结束的任务仍然恢复进内存，陈年结果不再翻出来", async () => {
  const finishedAt = 1_000_000;
  const store = createStore({
    id: "task-3",
    kind: "montage",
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
    kind: "lada",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  });
  const manager = createMediaProcessingTaskManager({ createId: () => "new-task", persist: () => {} });
  manager.start({ kind: "montage", videoName: "Other.mkv", initialStatus: "准备", run: async () => ({}) });
  const result = await recoverMediaProcessingTask({ store, manager, sweep: async () => ({ removed: [], failed: [], kept: [] }) });
  assert.equal(result.id, "new-task");
  assert.equal(manager.get().state, "running");
  assert.equal(manager.get().id, "new-task");
});
