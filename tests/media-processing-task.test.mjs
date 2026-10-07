import assert from "node:assert/strict";
import test from "node:test";

import * as mediaTasks from "../server/mediaProcessingTask.mjs";

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

test("runs independently and keeps the completed snapshot", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-1" });
  let finish;
  const resultPromise = new Promise((resolve) => {
    finish = resolve;
  });
  const created = manager.start({
    kind: "lada",
    videoName: "Movie.mp4",
    initialStatus: "正在准备马赛克修复...",
    run: async ({ onProgress }) => {
      onProgress({ percent: 42, message: "正在修复影片 42%" });
      return resultPromise;
    },
  });

  assert.equal(created.id, "task-1");
  assert.equal(created.state, "running");
  await flushPromises();
  assert.equal(manager.get().progress, 42);
  assert.throws(
    () => manager.start({ kind: "montage", videoName: "Other.mp4", initialStatus: "准备", run: async () => ({}) }),
    /已有影片处理任务/,
  );

  finish({ fileName: "Movie.restored.mp4" });
  await flushPromises();
  assert.equal(manager.get().state, "completed");
  assert.deepEqual(manager.get().result, { fileName: "Movie.restored.mp4" });
});

test("only explicit cancellation aborts the active runner", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-2" });
  let receivedSignal;
  manager.start({
    kind: "montage",
    videoName: "Movie.mp4",
    initialStatus: "正在准备剪辑任务...",
    run: ({ signal }) => new Promise((resolve, reject) => {
      receivedSignal = signal;
      signal.addEventListener("abort", () => reject(new Error("已取消生成剪辑版。")), { once: true });
    }),
  });
  await flushPromises();

  assert.equal(receivedSignal.aborted, false);
  assert.throws(() => manager.cancel("wrong-id"), /任务不存在/);
  manager.cancel("task-2");
  assert.equal(receivedSignal.aborted, true);
  await flushPromises();
  assert.equal(manager.get().state, "cancelled");
});

test("wraps task manager operations in api response payloads", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-api" });
  const api = mediaTasks.createMediaProcessingTaskApi(manager);

  assert.deepEqual(api.get(), { task: null });
  const created = api.start({
    kind: "lada",
    videoName: "Movie.mp4",
    initialStatus: "正在准备马赛克修复...",
    run: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("已取消马赛克修复。")), { once: true });
    }),
  });
  assert.equal(created.task.id, "task-api");
  assert.equal(api.get().task.state, "running");

  const cancelling = api.cancel({ id: "task-api" });
  assert.equal(cancelling.task.state, "cancelling");
  await flushPromises();
  assert.equal(api.get().task.state, "cancelled");
});

test("reports highlight analysis progress through the shared task snapshot", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "highlight-task" });
  let finish;
  manager.start({
    kind: "highlight-analysis",
    videoName: "Movie.mp4",
    initialStatus: "正在准备高能片段识别...",
    run: ({ onProgress }) => {
      onProgress({ percent: 37.5, message: "正在分析候选窗口 3/8" });
      return new Promise((resolve) => { finish = resolve; });
    },
  });
  await flushPromises();
  assert.equal(manager.get().kind, "highlight-analysis");
  assert.equal(manager.get().progress, 37.5);
  assert.equal(manager.get().status, "正在分析候选窗口 3/8");
  finish({ generated: 4 });
  await flushPromises();
  assert.equal(manager.get().state, "completed");
});

test("GPU enhancement pauses and safely restarts a media task without recording failure", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "gpu-task" });
  let runs = 0;
  let finish;
  manager.start({
    kind: "lada",
    videoName: "Movie.mp4",
    initialStatus: "正在修复影片 20%",
    run: ({ signal, onProgress }) => {
      runs += 1;
      onProgress({ percent: 20, message: "正在修复影片 20%" });
      return new Promise((resolve, reject) => {
        finish = resolve;
        signal.addEventListener("abort", () => reject(new Error("让路中断")), { once: true });
      });
    },
  });
  await flushPromises();
  manager.pauseForEnhancement();
  assert.equal(manager.get().state, "running");
  // 让路是"中断后从头重跑"，文案不能说成"已暂停、自动继续"。
  assert.match(manager.get().status, /让路/);
  assert.match(manager.get().status, /从头重新执行/);
  await flushPromises();
  assert.equal(manager.get().error, null);

  manager.resumeAfterEnhancement();
  await flushPromises();
  await flushPromises();
  assert.equal(runs, 2);
  // 第二次尝试要有账可查：界面靠 attempt 说明"这是第几次跑"。
  assert.equal(manager.get().attempt, 2);
  finish({ fileName: "Movie.restored.mp4" });
  await flushPromises();
  assert.equal(manager.get().state, "completed");
});

test("快照带时间线、来源路径与尝试次数，并每次都回写持久化", async () => {
  const persisted = [];
  let clock = 5000;
  const manager = mediaTasks.createMediaProcessingTaskManager({
    createId: () => "tracked-task",
    now: () => clock,
    persist: (snapshot) => persisted.push(snapshot),
    persistIntervalMs: 100,
  });
  let finish;
  manager.start({
    kind: "montage",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    initialStatus: "正在准备剪辑任务...",
    run: ({ onProgress }) => {
      onProgress({ percent: 30, message: "正在生成剪辑版 30%" });
      return new Promise((resolve) => { finish = resolve; });
    },
  });

  // 开跑即落库：重启后才知道"有过这条任务、它属于哪个视频"。
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].state, "running");
  assert.equal(persisted[0].sourcePath, "D:\\Media\\Movie.mkv");
  assert.equal(persisted[0].startedAt, 5000);
  assert.equal(persisted[0].attempt, 1);
  assert.equal(persisted[0].finishedAt, null);

  clock = 5200;
  await flushPromises();
  assert.equal(manager.get().updatedAt, 5200);
  assert.equal(manager.get().progress, 30);

  clock = 5300;
  finish({ fileName: "Movie-edit.mp4" });
  await flushPromises();
  const last = persisted.at(-1);
  assert.equal(last.state, "completed");
  assert.equal(last.finishedAt, 5300);
  assert.equal(last.updatedAt, 5300);
});

test("认领重启前的未完成任务：标成 interrupted 而不是 failed，新任务不被牵连", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "fresh-task" });
  const restored = manager.restore({
    id: "from-disk",
    kind: "lada",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    progress: 66,
    status: "正在修复影片 66%",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  });
  assert.equal(restored.id, "from-disk");
  assert.equal(restored.state, "running");

  const interrupted = manager.interrupt({ id: "from-disk", reason: "服务重启，上次任务已中断。" });
  assert.equal(interrupted.state, "interrupted");
  assert.equal(interrupted.error, "服务重启，上次任务已中断。");
  assert.equal(interrupted.finishedAt, interrupted.updatedAt);
  // 中断后必须能立刻开始新任务，且认领逻辑不会再动它。
  const created = manager.start({ kind: "lada", videoName: "Other.mkv", initialStatus: "准备", run: async () => ({}) });
  assert.equal(created.id, "fresh-task");
  assert.equal(manager.get().state, "running");
  assert.equal(manager.interrupt({ id: "from-disk", reason: "迟到的中断" }).state, "running");
  assert.throws(() => manager.cancel("from-disk"), /任务不存在或已结束/);
});

