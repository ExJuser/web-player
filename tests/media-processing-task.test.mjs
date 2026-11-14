import assert from "node:assert/strict";
import test from "node:test";

import * as mediaTasks from "../server/mediaProcessingTask.mjs";
import {
  describeMediaProcessingWaitReason,
  mediaProcessingWaitReasons,
  resolveMediaProcessingQueuePlan,
} from "../server/mediaProcessingQueuePolicy.mjs";

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
/** 资源充足、并发 2 的默认环境：不注入的话结果会随跑测试的机器核数变化。 */
const generousResources = () => ({ cpuCount: 16, freeMemoryBytes: 16 * 1024 ** 3, hasMemoryHeadroom: true });

function createManager(overrides = {}) {
  let counter = 0;
  return mediaTasks.createMediaProcessingTaskManager({
    createId: () => `task-${++counter}`,
    persistIntervalMs: 0,
    concurrency: 2,
    probeResources: generousResources,
    ...overrides,
  });
}

/** 手动控制结束时刻的运行体：返回的完成表就是"哪些任务真的跑起来了"。 */
function createManualRunner() {
  const started = [];
  /** 跑过的任务名（不随完成清空）：断言"谁被拉起过"时用它。 */
  const startedLog = [];
  const run = (name) => ({ onProgress }) => {
    onProgress({ percent: 20, message: `${name} 正在处理` });
    startedLog.push(name);
    return new Promise((resolve) => {
      started.push({ name, resolve });
    });
  };
  return {
    run,
    started,
    startedLog,
    finishFirst(result = {}) {
      const entry = started.shift();
      entry?.resolve(result);
      return entry?.name ?? "";
    },
  };
}

test("runs independently and keeps the completed snapshot", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-1", persistIntervalMs: 0 });
  let finish;
  const resultPromise = new Promise((resolve) => {
    finish = resolve;
  });
  const created = manager.start({
    kind: "test-heavy",
    videoName: "Movie.mp4",
    initialStatus: "正在准备马赛克修复...",
    run: async ({ onProgress }) => {
      onProgress({ percent: 42, message: "正在修复影片 42%" });
      return resultPromise;
    },
  });

  // 发起时统一先落回队列，由队列泵立刻放行：返回值不会撒谎说"已经在跑"。
  assert.equal(created.id, "task-1");
  assert.equal(created.state, "queued");
  await flushPromises();
  assert.equal(manager.get().state, "running");
  assert.equal(manager.get().progress, 42);

  finish({ fileName: "Movie.restored.mp4" });
  await flushPromises();
  assert.equal(manager.get().state, "completed");
  assert.deepEqual(manager.get().result, { fileName: "Movie.restored.mp4" });
});

test("第二个任务不再被顶回去，而是排队等前一个跑完自动开始", async () => {
  const manager = createManager({ concurrency: 1 });
  const runner = createManualRunner();
  const first = manager.start({ kind: "test-heavy", videoName: "A.mkv", initialStatus: "准备 A", run: runner.run("A") });
  const second = manager.start({ kind: "test-heavy", videoName: "B.mkv", initialStatus: "准备 B", run: runner.run("B") });
  await flushPromises();

  assert.equal(manager.get(first.id).state, "running");
  assert.equal(manager.get(second.id).state, "queued");
  // 排队位置与原因必须能解释"为什么还没轮到它"。
  assert.equal(manager.get(second.id).queuePosition, 1);
  assert.equal(manager.get(second.id).waitReason, mediaProcessingWaitReasons.concurrencyLimit);
  assert.match(manager.get(second.id).status, /并发额度/);
  assert.deepEqual(runner.started.map((entry) => entry.name), ["A"]);

  runner.finishFirst({ fileName: "A-edit.mp4" });
  await flushPromises();
  assert.equal(manager.list().length, 2);
  assert.equal(manager.get(first.id).state, "completed");
  // 前一个结束的同一个 tick 里就要接上：等一个定时器间隔再开始是不可接受的。
  assert.deepEqual(runner.started.map((entry) => entry.name), ["B"]);
  assert.equal(manager.get(second.id).state, "running");

  runner.finishFirst({ fileName: "B.mp4" });
  await flushPromises();
  assert.deepEqual(manager.list().map((task) => task.state), ["completed", "completed"]);
});

test("资源够时按并发上限并行，超过上限的继续排队", async () => {
  const manager = createManager();
  const runner = createManualRunner();
  manager.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: runner.run("A") });
  manager.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: runner.run("B") });
  const third = manager.start({ kind: "test-heavy", videoName: "C", initialStatus: "c", run: runner.run("C") });
  await flushPromises();

  assert.deepEqual(runner.started.map((entry) => entry.name), ["A", "B"]);
  assert.equal(manager.get(third.id).state, "queued");
  assert.equal(manager.get(third.id).waitReason, mediaProcessingWaitReasons.concurrencyLimit);

  runner.finishFirst({});
  await flushPromises();
  assert.deepEqual(runner.started.map((entry) => entry.name), ["B", "C"]);
  // B、C 都结束之后整条队列才安静下来。
  runner.finishFirst({});
  runner.finishFirst({});
  await flushPromises();
  assert.deepEqual(manager.list().map((task) => task.state), ["completed", "completed", "completed"]);
});

test("核数不足或内存吃紧时退回串行，并把真实原因写给用户", async () => {
  const lowCore = createManager({ probeResources: () => ({ cpuCount: 2, freeMemoryBytes: 8 * 1024 ** 3, hasMemoryHeadroom: true }) });
  const lowCoreRunner = createManualRunner();
  lowCore.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: lowCoreRunner.run("A") });
  const lowCoreSecond = lowCore.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: lowCoreRunner.run("B") });
  await flushPromises();
  assert.deepEqual(lowCoreRunner.startedLog, ["A"]);
  assert.equal(lowCore.get(lowCoreSecond.id).waitReason, mediaProcessingWaitReasons.cpuBusy);
  assert.match(lowCore.get(lowCoreSecond.id).status, /CPU 核心数/);

  const lowMemory = createManager({ probeResources: () => ({ cpuCount: 16, freeMemoryBytes: 64 * 1024 ** 2, hasMemoryHeadroom: false }) });
  const lowMemoryRunner = createManualRunner();
  lowMemory.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: lowMemoryRunner.run("A") });
  const lowMemorySecond = lowMemory.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: lowMemoryRunner.run("B") });
  await flushPromises();
  assert.deepEqual(lowMemoryRunner.startedLog, ["A"]);
  assert.equal(lowMemory.get(lowMemorySecond.id).waitReason, mediaProcessingWaitReasons.lowMemory);
  assert.match(lowMemory.get(lowMemorySecond.id).status, /内存/);
});

test("高能识别不占重任务的并发额度", async () => {
  const manager = createManager();
  const runner = createManualRunner();
  manager.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: runner.run("A") });
  manager.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: runner.run("B") });
  manager.start({ kind: "highlight-analysis", videoName: "C", initialStatus: "c", run: runner.run("C") });
  await flushPromises();
  assert.deepEqual(runner.started.map((entry) => entry.name), ["A", "B", "C"]);
});

test("only explicit cancellation aborts the active runner", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-2" });
  let receivedSignal;
  manager.start({
    kind: "test-heavy",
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

test("排队中的任务也能取消，取消后不再被放行", async () => {
  const manager = createManager({ concurrency: 1 });
  const runner = createManualRunner();
  manager.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: runner.run("A") });
  const queued = manager.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: runner.run("B") });
  await flushPromises();

  const cancelled = manager.cancel(queued.id);
  assert.equal(cancelled.state, "cancelled");
  assert.match(cancelled.error, /排队/);
  runner.finishFirst({});
  await flushPromises();
  // 被取消的排队任务不能又被拉起来跑。
  assert.deepEqual(runner.startedLog, ["A"]);
  assert.deepEqual(manager.list().map((task) => task.state), ["completed", "cancelled"]);
});

test("置顶把排队任务插到等待队列最前，在跑的任务不受影响", async () => {
  const manager = createManager({ concurrency: 1 });
  const runner = createManualRunner();
  manager.start({ kind: "test-heavy", videoName: "A", initialStatus: "a", run: runner.run("A") });
  const second = manager.start({ kind: "test-heavy", videoName: "B", initialStatus: "b", run: runner.run("B") });
  const third = manager.start({ kind: "test-heavy", videoName: "C", initialStatus: "c", run: runner.run("C") });
  await flushPromises();

  manager.moveToFront(third.id);
  assert.deepEqual(manager.list().map((task) => task.id), ["task-1", "task-3", "task-2"]);
  assert.equal(manager.get(third.id).queuePosition, 1);
  assert.equal(manager.get(second.id).queuePosition, 2);

  runner.finishFirst({});
  await flushPromises();
  assert.deepEqual(runner.startedLog, ["A", "C"]);
});

test("wraps task manager operations in api response payloads", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "task-api" });
  const api = mediaTasks.createMediaProcessingTaskApi(manager);

  assert.deepEqual(api.get(), { task: null, tasks: [] });
  const created = api.start({
    kind: "test-heavy",
    videoName: "Movie.mp4",
    initialStatus: "正在准备马赛克修复...",
    run: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("已取消马赛克修复。")), { once: true });
    }),
  });
  assert.equal(created.task.id, "task-api");
  assert.equal(created.tasks.length, 1);
  await flushPromises();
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
    kind: "test-heavy",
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

test("快照带时间线、来源路径与尝试次数，并把整条队列回写持久化", async () => {
  const persisted = [];
  let clock = 5000;
  const manager = mediaTasks.createMediaProcessingTaskManager({
    createId: () => "tracked-task",
    now: () => clock,
    persist: (queue) => persisted.push(queue),
    persistIntervalMs: 100,
  });
  let finish;
  manager.start({
    kind: "test-heavy",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    initialStatus: "正在准备剪辑任务...",
    run: ({ onProgress }) => {
      onProgress({ percent: 30, message: "正在生成剪辑版 30%" });
      return new Promise((resolve) => { finish = resolve; });
    },
  });

  // 开跑即落库：重启后才知道"有过这条任务、它属于哪个视频"。落库的是整条队列，不是单条快照。
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].length, 1);
  assert.equal(persisted[0][0].state, "queued");
  assert.equal(persisted[0][0].sourcePath, "D:\\Media\\Movie.mkv");
  assert.equal(persisted[0][0].startedAt, 5000);
  assert.equal(persisted[0][0].finishedAt, null);

  clock = 5200;
  await flushPromises();
  assert.equal(manager.get().updatedAt, 5200);
  assert.equal(manager.get().progress, 30);
  assert.equal(manager.get().attempt, 1);

  clock = 5300;
  finish({ fileName: "Movie-edit.mp4" });
  await flushPromises();
  const last = persisted.at(-1).at(-1);
  assert.equal(last.state, "completed");
  assert.equal(last.finishedAt, 5300);
  assert.equal(last.updatedAt, 5300);
});

test("并发任务的进度上报互不挡：节流按每条任务各自计时", async () => {
  const persisted = [];
  let clock = 10_000;
  let progressA = null;
  let progressB = null;
  const manager = mediaTasks.createMediaProcessingTaskManager({
    createId: (() => { let n = 0; return () => `task-${++n}`; })(),
    now: () => clock,
    persist: (queue) => persisted.push(queue),
    persistIntervalMs: 1000,
    concurrency: 2,
    probeResources: generousResources,
  });
  manager.start({
    kind: "test-heavy", videoName: "A", initialStatus: "a",
    run: ({ onProgress }) => { progressA = onProgress; return new Promise(() => {}); },
  });
  manager.start({
    kind: "test-heavy", videoName: "B", initialStatus: "b",
    run: ({ onProgress }) => { progressB = onProgress; return new Promise(() => {}); },
  });
  await flushPromises();

  clock = 10_100;
  progressA?.({ percent: 30, message: "A 30%" });
  clock = 10_150;
  progressB?.({ percent: 60, message: "B 60%" });
  clock = 10_200;
  const latest = persisted.at(-1);
  // 共用一份节流时间戳时，A 的写入会把 B 的进度挡掉，重启后 B 只剩旧百分比。
  assert.equal(latest.find((task) => task.videoName === "A").progress, 30);
  assert.equal(latest.find((task) => task.videoName === "B").progress, 60);
});

test("认领重启前的未完成任务：标成 interrupted 而不是 failed，新任务不被牵连", async () => {
  const manager = mediaTasks.createMediaProcessingTaskManager({ createId: () => "fresh-task" });
  const restored = manager.restore({
    id: "from-disk",
    kind: "test-heavy",
    videoName: "Movie.mkv",
    sourcePath: "D:\\Media\\Movie.mkv",
    progress: 66,
    status: "正在修复影片 66%",
    state: "running",
    startedAt: 100,
    updatedAt: 200,
  });
  // 认领回来的任务没有运行体：只能落回队列等 `interrupt` 收尾，不能假装还在跑。
  assert.equal(restored.id, "from-disk");
  assert.equal(restored.state, "queued");
  await flushPromises();
  assert.equal(manager.get("from-disk").state, "queued");

  const interrupted = manager.interrupt({ id: "from-disk", reason: "服务重启，上次任务已中断。" });
  assert.equal(interrupted.state, "interrupted");
  assert.equal(interrupted.error, "服务重启，上次任务已中断。");
  assert.equal(interrupted.finishedAt, interrupted.updatedAt);
  // 中断后必须能立刻开始新任务，且认领逻辑不会再动它。
  const created = manager.start({ kind: "test-heavy", videoName: "Other.mkv", initialStatus: "准备", run: async () => ({}) });
  await flushPromises();
  assert.equal(created.id, "fresh-task");
  assert.equal(manager.get("fresh-task").state, "completed");
  assert.equal(manager.get("from-disk").state, "interrupted");
  assert.throws(() => manager.cancel("from-disk"), /任务不存在或已结束/);
});

test("整条队列一起认领：排队中的任务重启后仍然在队列里", async () => {
  const manager = createManager();
  const restored = manager.restoreQueue([
    { id: "q1", kind: "test-heavy", videoName: "A", state: "running", sourcePath: "D:\\A.mkv", startedAt: 1, updatedAt: 2 },
    { id: "q2", kind: "test-heavy", videoName: "B", state: "queued", sourcePath: "D:\\B.mkv", startedAt: 3, updatedAt: 4 },
  ]);
  assert.deepEqual(restored.map((task) => task.id), ["q1", "q2"]);
  assert.deepEqual(restored.map((task) => task.state), ["queued", "queued"]);
  assert.equal(manager.hasUnfinishedTasks(), true);

  manager.interrupt({ reason: "服务重启，上次任务已中断。" });
  assert.deepEqual(manager.list().map((task) => task.state), ["interrupted", "interrupted"]);
  assert.equal(manager.hasUnfinishedTasks(), false);
});

test("关停时不写终态、不再放行新任务，把数据库留在'上次没跑完'", async () => {
  const persisted = [];
  const manager = createManager({ persist: (queue) => persisted.push(queue), concurrency: 1 });
  const abortedSignals = [];
  manager.start({
    kind: "test-heavy",
    videoName: "Running.mkv",
    initialStatus: "准备",
    // 真实 run 实现收到 abort 会杀掉自己的子进程并以失败收场；这里复现同一形状。
    run: ({ signal }) => new Promise((_, reject) => {
      abortedSignals.push(signal);
      signal.addEventListener("abort", () => reject(new Error("媒体处理任务已取消。")), { once: true });
    }),
  });
  const queued = manager.start({ kind: "test-heavy", videoName: "Queued.mkv", initialStatus: "准备", run: () => new Promise(() => {}) });
  await flushPromises();
  const launched = manager.get().state;
  assert.equal(launched, "running");

  const before = persisted.length;
  manager.shutdown();
  await flushPromises();

  // 在跑的任务被 abort（run 实现据此杀掉自己的 ffmpeg 子进程），排队的不再放行。
  assert.equal(abortedSignals[0].aborted, true);
  // 关停后一个字都不再写：数据库必须停在 running/queued，恢复逻辑才认得出"上次没跑完"，
  // 写 failed/cancelled 会让残留产物再也没人认领。
  assert.equal(persisted.length, before);
  assert.equal(persisted.at(-1).find((task) => task.videoName === "Running.mkv").state, "running");
  assert.equal(manager.get(queued.id).state, "queued");
  assert.equal(manager.hasUnfinishedTasks(), true);
});

test("还在跑的任务不能被 interrupt 标成'上次中断'", async () => {
  const manager = createManager({ concurrency: 1 });
  const runner = createManualRunner();
  const created = manager.start({ kind: "test-heavy", videoName: "Running.mkv", initialStatus: "准备", run: runner.run("Running") });
  const queued = manager.start({ kind: "test-heavy", videoName: "Queued.mkv", initialStatus: "准备", run: runner.run("Queued") });
  await flushPromises();

  manager.interrupt({ reason: "服务重启，上次任务已中断。" });
  // 有活运行体的任务照旧 running：标成已中断只会让界面显示失败，子进程却还在写盘。
  assert.equal(manager.get(created.id).state, "running");
  // 排队中的确实是"上次没跑完"，照旧收尾。
  assert.equal(manager.get(queued.id).state, "interrupted");
});

test("外部任务只按数据库刷新进度，跑完就退化成普通记录，且不能被本进程取消", async () => {
  const manager = createManager();
  manager.restoreQueue(
    [
      { id: "ext", kind: "test-heavy", videoName: "Ext.mkv", sourcePath: "D:\\Ext.mkv", progress: 61, status: "正在并行修复影片 61%", state: "running", startedAt: 1, updatedAt: 10 },
    ],
    { externallyOwnedIds: new Set(["ext"]) },
  );
  assert.equal(manager.hasExternallyOwnedTasks(), true);
  assert.equal(manager.get("ext").state, "running");
  // 不归本进程管：取消要说清去哪里取消，不能标成已取消而那边照旧写盘。
  assert.throws(() => manager.cancel("ext"), /另一个服务进程/);

  // 迟到的旧快照不能把进度倒回去。
  assert.equal(manager.refreshExternallyOwnedTasks([{ id: "ext", progress: 20, state: "running", updatedAt: 5 }]), 0);
  assert.equal(manager.get("ext").progress, 61);

  assert.equal(manager.refreshExternallyOwnedTasks([{ id: "ext", progress: 72, status: "正在并行修复影片 72%", state: "running", updatedAt: 20 }]), 1);
  assert.equal(manager.get("ext").progress, 72);
  assert.match(manager.get("ext").status, /72%/);

  // 对方收尾后它就是一条普通记录：不再需要为本进程之外的任务读库。
  manager.refreshExternallyOwnedTasks([{ id: "ext", progress: 100, status: "已生成 Ext.restored.mp4", state: "completed", updatedAt: 30, finishedAt: 30 }]);
  assert.equal(manager.get("ext").state, "completed");
  assert.equal(manager.hasExternallyOwnedTasks(), false);
  assert.throws(() => manager.cancel("ext"), /任务不存在或已结束/);
});

test("等待原因的文案说清原因与接下来会怎样", () => {
  assert.match(describeMediaProcessingWaitReason(mediaProcessingWaitReasons.queueOrder, { aheadCount: 3 }), /前面还有 3 个/);
  assert.match(describeMediaProcessingWaitReason(mediaProcessingWaitReasons.concurrencyLimit), /自动开始/);
  assert.match(describeMediaProcessingWaitReason(""), /排队中/);
});

test("调度计划是纯函数：不传任务时也可用，且不接受非法并发值", () => {
  const idle = resolveMediaProcessingQueuePlan({ tasks: [], concurrency: 2, resources: generousResources() });
  assert.deepEqual(idle.startableTaskIds, []);
  assert.equal(idle.limit, 2);

  const single = resolveMediaProcessingQueuePlan({
    tasks: [{ id: "a", kind: "test-heavy", state: "queued" }, { id: "b", kind: "test-heavy", state: "queued" }],
    concurrency: 0,
    resources: generousResources(),
  });
  // 并发值非法时退回 1，绝不能变成"无限并发"。
  assert.equal(single.limit, 1);
  assert.deepEqual(single.startableTaskIds, ["a"]);
  assert.equal(single.waitReasonById.b, mediaProcessingWaitReasons.concurrencyLimit);
});
