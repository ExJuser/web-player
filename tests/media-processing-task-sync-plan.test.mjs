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

test("连续失败达到阈值才算失去联系", () => {
  assert.equal(plan.isMediaProcessingConnectionLost(0), false);
  assert.equal(plan.isMediaProcessingConnectionLost(1), false);
  assert.equal(plan.isMediaProcessingConnectionLost(2), false);
  assert.equal(plan.isMediaProcessingConnectionLost(3), true);
  assert.equal(plan.isMediaProcessingConnectionLost(9), true);
});

test("结果与提示按任务 id 只交付一次", () => {
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-1", null), true);
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-1", "task-0"), true);
  assert.equal(plan.shouldDeliverMediaProcessingNotification("task-1", "task-1"), false);
  // 没有任务 id（服务端没任务）时不该"交付"任何东西。
  assert.equal(plan.shouldDeliverMediaProcessingNotification(null, null), false);
  assert.equal(plan.shouldDeliverMediaProcessingNotification("", "task-1"), false);
});

test("失败/取消/中断的行留痕，关过的行不再回来，完成的行不进列表", () => {
  for (const state of ["failed", "cancelled", "interrupted"]) {
    assert.equal(plan.isMediaProcessingTaskRowState(state), true, state);
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t1", dismissedTaskId: null }), true);
    // 用户关过一次之后，刷新不该把同一行又推回来。
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t1", dismissedTaskId: "t1" }), false);
    // 但新任务（新的 id）照常出行。
    assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state, taskId: "t2", dismissedTaskId: "t1" }), true);
  }
  assert.equal(plan.isMediaProcessingTaskRowState("completed"), false);
  assert.equal(plan.isMediaProcessingTaskRowState("running"), false);
  assert.equal(plan.shouldKeepMediaProcessingTaskRow({ state: "completed", taskId: "t1", dismissedTaskId: null }), false);
});

test("中断/取消是 warning，失败才是 error", () => {
  assert.equal(plan.mediaProcessingTaskNoticeTone("failed"), "error");
  assert.equal(plan.mediaProcessingTaskNoticeTone("cancelled"), "warning");
  assert.equal(plan.mediaProcessingTaskNoticeTone("interrupted"), "warning");
});

test("同一行不重复重建对象，失联状态变化时必须重建", () => {
  const remote = { id: "t1", state: "running", status: "正在修复影片 40%", updatedAt: 100 };
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote }, remote), true);
  assert.equal(plan.isSameMediaProcessingTaskRow(null, remote), false);
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, status: "正在修复影片 41%" }, remote), false);
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, updatedAt: 101 }, remote), false);
  // 已经标成失联的行必须重建，好让"重新连上"这个变化落到界面上。
  assert.equal(plan.isSameMediaProcessingTaskRow({ ...remote, isConnectionLost: true }, remote), false);
});
