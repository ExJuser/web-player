import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const plan = await importTsModule(new URL("../src/mediaProcessingTaskSyncPlan.ts", import.meta.url));

test("嗅探节奏：有任务时心跳、空闲时低频，页面不可见就不轮询", () => {
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false }), 1000);
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: false, isDocumentHidden: false }), 5000);
  // 隐藏时交给 visibilitychange 立刻补一次，不用后台定时器（会被浏览器降频，回来看到的还是旧进度）。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: true }), null);
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: false, isDocumentHidden: true }), null);
});

test("连续读不到状态时轮询要退避，成功一次就回到正常节奏", () => {
  // 审计文档 T-9：有任务在跑时 1 秒一次的心跳，在服务端退出后会变成 1 秒一次的有效率为零的重试。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false, failureCount: 2 }), 1000);
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false, failureCount: 3 }), 15_000);
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false, failureCount: 7 }), 30_000);
  // 空闲嗅探同样要退避，不能 5 秒一次一直敲。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: false, isDocumentHidden: false, failureCount: 3 }), 15_000);
  // 成功一次（failureCount 归零）立刻恢复正常节奏。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false, failureCount: 0 }), 1000);
  // 页面不可见仍然优先"不轮询"。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: true, failureCount: 9 }), null);
  // 不传 failureCount 时保持原有调用口径。
  assert.equal(plan.resolveMediaProcessingPollIntervalMs({ hasActiveTask: true, isDocumentHidden: false }), 1000);
});

test("连续失败达到阈值才算失去联系", () => {
  assert.equal(plan.isMediaProcessingConnectionLost(0), false);
  assert.equal(plan.isMediaProcessingConnectionLost(1), false);
  assert.equal(plan.isMediaProcessingConnectionLost(2), false);
  assert.equal(plan.isMediaProcessingConnectionLost(3), true);
  assert.equal(plan.isMediaProcessingConnectionLost(9), true);
});

test("响应里的整条队列优先于单条 task：只认 task 会漏掉排队中的任务", () => {
  const running = { id: "task-running", state: "running" };
  const queued = { id: "task-queued", state: "queued" };
  assert.deepEqual(
    plan.resolveMediaProcessingTaskList({ task: running, tasks: [running, queued] }).map((task) => task.id),
    ["task-running", "task-queued"],
  );
  // 老服务端只给 task 时退回单条，不能因此看不见任务。
  assert.deepEqual(plan.resolveMediaProcessingTaskList({ task: running }).map((task) => task.id), ["task-running"]);
  assert.deepEqual(plan.resolveMediaProcessingTaskList({ task: null, tasks: [] }), []);
  assert.deepEqual(plan.resolveMediaProcessingTaskList(null), []);
});

test("结果与提示按任务 id 只交付一次（并发两条时不能只记一条）", () => {
  const handled = new Set();
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-1", handled), true);
  const afterFirst = plan.appendHandledMediaProcessingTaskId(handled, "task-1");
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-1", afterFirst), false);
  // 第二条任务的结果不能因为"上一条已经交付过"被吞掉。
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-2", afterFirst), true);
  // 没有任务 id（服务端没任务）时不该"交付"任何东西。
  assert.equal(plan.shouldDeliverMediaProcessingNotification(null, handled), false);
  assert.equal(plan.shouldDeliverMediaProcessingNotification("", handled), false);
});

test("交付记录有上限，不会随任务次数无限增长", () => {
  let handled = new Set();
  for (let index = 0; index < plan.mediaProcessingHandledTaskHistoryLimit + 10; index += 1) {
    handled = plan.appendHandledMediaProcessingTaskId(handled, `task-${index}`);
  }
  assert.equal(handled.size, plan.mediaProcessingHandledTaskHistoryLimit);
  // 最新的仍然被记住，最早的被挤出去。
  assert.equal(handled.has(`task-${plan.mediaProcessingHandledTaskHistoryLimit + 9}`), true);
  assert.equal(handled.has("task-0"), false);
});

test("排队中的任务要出行，失败/取消/中断留痕，关过的行不再回来", () => {
  const none = new Set();
  // 排队中与在跑的行永远要出现：队列的意义就是能看见还压着什么。
  for (const state of ["queued", "running", "cancelling"]) {
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t1", dismissedTaskIds: none }), true, state);
  }
  for (const state of ["failed", "cancelled", "interrupted"]) {
    assert.equal(plan.isMediaProcessingTaskRowState(state), true, state);
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t1", dismissedTaskIds: none }), true);
    // 用户关过一次之后，刷新不该把同一行又推回来。
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t1", dismissedTaskIds: new Set(["t1"]) }), false);
    // 但新任务（新的 id）照常出行。
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t2", dismissedTaskIds: new Set(["t1"]) }), true);
  }
  assert.equal(plan.isMediaProcessingTaskRowState("completed"), false);
  assert.equal(plan.isMediaProcessingTaskRowState("queued"), false);
  assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state: "completed", taskId: "t1", dismissedTaskIds: none }), false);
});

test("未结束的判定覆盖排队，且能当类型收窄用在 filter 上", () => {
  assert.equal(plan.isUnfinishedMediaProcessingTaskState("queued"), true);
  assert.equal(plan.isUnfinishedMediaProcessingTaskState("running"), true);
  assert.equal(plan.isUnfinishedMediaProcessingTaskState("cancelling"), true);
  assert.equal(plan.isUnfinishedMediaProcessingTaskState("completed"), false);
  assert.equal(plan.isUnfinishedMediaProcessingTaskState("interrupted"), false);
  assert.equal(
    plan.summarizeMediaProcessingQueue([
      { state: "running" }, { state: "queued" }, { state: "queued" }, { state: "failed" },
    ]).queued,
    2,
  );
});

test("中断/取消是 warning，失败才是 error", () => {
  assert.equal(plan.mediaProcessingTaskNoticeTone("failed"), "error");
  assert.equal(plan.mediaProcessingTaskNoticeTone("cancelled"), "warning");
  assert.equal(plan.mediaProcessingTaskNoticeTone("interrupted"), "warning");
});

test("同一行不重复重建对象，失联与排队位置变化时必须重建", () => {
  const remote = { id: "t1", state: "running", status: "正在修复影片 40%", updatedAt: 100 };
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote }, remote), true);
  assert.equal(plan.isSameMediaProcessingTaskRow(null, remote), false);
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, status: "正在修复影片 41%" }, remote), false);
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, updatedAt: 101 }, remote), false);
  // 已经标成失联的行必须重建，好让"重新连上"这个变化落到界面上。
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, isConnectionLost: true }, remote), false);
  // 置顶之后排队位置会变：不比它就会出现"点了置顶，界面不动"。
  const queued = { id: "t2", state: "queued", status: "排队中", updatedAt: 100, queuePosition: 3 };
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...queued }, queued), true);
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...queued, queuePosition: 1 }, queued), false);
});

test("后台任务行把排队/在跑/结束分开说，排队行不打百分比", () => {
  const formatRelativeTime = (value) => `${value}ms`;
  const formatElapsed = (startedAt) => `${startedAt}ms`;
  const base = { state: "queued", status: "排队中，前面还有 2 个任务", error: null, progress: 0, attempt: 1, startedAt: 1, updatedAt: 2, queuePosition: 2, waitReason: "queue-order" };

  const queued = plan.describeMediaProcessingTaskRow({ task: base, isConnectionLost: false, formatRelativeTime, formatElapsed });
  assert.equal(queued.kindState, "queued");
  assert.equal(queued.statusText, "排队中");
  assert.match(queued.meta, /前面还有 2 个/);
  // 还没开始跑的任务不能给进度条百分比：一个 0% 会被读成"卡住了"。
  assert.equal(queued.percent, null);
  assert.equal(queued.canCancel, true);
  assert.equal(queued.canMoveToFront, true);

  const running = plan.describeMediaProcessingTaskRow({
    task: { ...base, state: "running", status: "正在修复影片 40%", progress: 40, attempt: 2 },
    isConnectionLost: false,
    formatRelativeTime,
    formatElapsed,
  });
  assert.equal(running.kindState, "downloading");
  assert.equal(running.statusText, "正在修复影片 40%");
  assert.equal(running.percent, 40);
  assert.equal(running.canMoveToFront, false);
  assert.match(running.meta, /第 2 次尝试/);

  const lost = plan.describeMediaProcessingTaskRow({
    task: { ...base, state: "running", progress: 40, updatedAt: 999 },
    isConnectionLost: true,
    formatRelativeTime,
    formatElapsed,
  });
  // 读不到服务端状态时必须说出来，不能让进度条继续装作在跑。
  assert.equal(lost.kindState, "failed");
  assert.equal(lost.statusText, "失去联系");
  assert.match(lost.meta, /999ms/);

  const failed = plan.describeMediaProcessingTaskRow({
    task: { ...base, state: "failed", error: "分析失败", progress: 40 },
    isConnectionLost: false,
    formatRelativeTime,
    formatElapsed,
  });
  assert.equal(failed.kindState, "failed");
  assert.equal(failed.statusText, "处理失败");
  assert.equal(failed.meta, "分析失败");
  assert.equal(failed.percent, null);
  assert.equal(failed.canCancel, false);
});

test("等待原因的文案一律用服务端给的那句，客户端不再自己翻一份", () => {
  // 客户端曾经也有一张"原因码 → 文案"的表（服务端 mediaProcessingQueuePolicy 已有一份），
  // 两份必然漂移。现在行文案直接取服务端给的 status；这里锁住这个口径。
  const formatRelativeTime = () => "刚刚";
  const formatElapsed = () => "1 分钟";
  const queued = plan.describeMediaProcessingTaskRow({
    task: {
      id: "task-1",
      kind: "highlight-analysis",
      videoName: "影片.mp4",
      state: "queued",
      status: "排队中，并发额度已被占用，前一个跑完就自动开始",
      error: null,
      progress: 0,
      attempt: 1,
      startedAt: 0,
      updatedAt: 2,
      queuePosition: 1,
      waitReason: "concurrency-limit",
    },
    isConnectionLost: false,
    formatRelativeTime,
    formatElapsed,
  });
  assert.equal(queued.statusText, "排队中");
  assert.match(queued.meta, /并发额度已被占用/);
  assert.equal(typeof plan.describeMediaProcessingWaitReason, "undefined");
});

test("嗅探到的任务不自动弹详情弹窗（刷新后队列有几条就弹几个是回归）", () => {
  // 本地第一次见到（刷新、另一个标签页发起）：只进后台任务列表。
  assert.equal(plan.resolveSniffedMediaProcessingTaskDialogOpen(null), false);
  assert.equal(plan.resolveSniffedMediaProcessingTaskDialogOpen(undefined), false);
  assert.equal(plan.resolveSniffedMediaProcessingTaskDialogOpen({}), false);
  // 用户自己打开过的那条照旧保持打开，嗅探不能把它关掉。
  assert.equal(plan.resolveSniffedMediaProcessingTaskDialogOpen({ isDialogOpen: true }), true);
  assert.equal(plan.resolveSniffedMediaProcessingTaskDialogOpen({ isDialogOpen: false }), false);
});

test("嗅探路径显式使用上一条的弹窗状态，而不是各条任务各自默认打开", async () => {
  const { readFile } = await import("node:fs/promises");
  const syncSource = (await readFile(new URL("../src/useMediaProcessingTaskSync.ts", import.meta.url), "utf8"))
    .replace(/\r\n/g, "\n");
  assert.match(
    syncSource,
    /isDialogOpen: resolveSniffedMediaProcessingTaskDialogOpen\(previous\)/,
    "嗅探落地必须显式接管 isDialogOpen：toMediaProcessingTaskState 对新任务默认 true，会一条接一条弹窗",
  );
});
