import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const client = await importTsModule(new URL("../src/mediaProcessingTaskClient.ts", import.meta.url));

test("maps active snapshots and preserves the collapsed state", () => {
  const snapshot = {
    id: "task-1",
    kind: "lada",
    videoName: "Movie.mp4",
    progress: 42,
    status: "处理中",
    state: "running",
    result: null,
    error: null,
  };

  assert.deepEqual(client.toMediaProcessingTaskState(snapshot, null), { ...snapshot, isDialogOpen: true });
  assert.equal(
    client.toMediaProcessingTaskState(snapshot, { ...snapshot, isDialogOpen: false }).isDialogOpen,
    false,
  );
});

test("recognizes running and cancelling tasks as active", () => {
  assert.equal(client.isActiveMediaProcessingTask({ state: "running" }), true);
  assert.equal(client.isActiveMediaProcessingTask({ state: "cancelling" }), true);
  assert.equal(client.isActiveMediaProcessingTask({ state: "completed" }), false);
  assert.equal(client.isActiveMediaProcessingTask({ state: "failed" }), false);
  assert.equal(client.isActiveMediaProcessingTask({ state: "cancelled" }), false);
  // 排队中的任务还没占资源：它不该挡住"再发起一次"，但要有自己的行与取消入口。
  assert.equal(client.isActiveMediaProcessingTask({ state: "queued" }), false);
  assert.equal(client.isQueuedMediaProcessingTask({ state: "queued" }), true);
  assert.equal(client.isQueuedMediaProcessingTask({ state: "running" }), false);
});

test("routes queued snapshots to the queued action instead of the active one", () => {
  const queued = {
    id: "task-queued",
    kind: "lada",
    videoName: "Movie.mp4",
    progress: 0,
    status: "排队中，前面还有 2 个任务",
    state: "queued",
    result: null,
    error: null,
    queuePosition: 2,
    waitReason: "queue-order",
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction(queued, null), {
    type: "queued",
    task: { ...queued, isDialogOpen: true },
  });
});

test("merges a newly submitted task into the local queue without dropping the others", () => {
  const running = { id: "task-running", state: "running", videoName: "A" };
  const queued = { id: "task-queued", state: "queued", videoName: "B" };
  const created = { id: "task-new", state: "queued", videoName: "C", progress: 0, status: "排队中", error: null, result: null };

  const merged = client.mergeMediaProcessingTaskState([running, queued], created);
  assert.deepEqual(merged.map((task) => task.id), ["task-running", "task-queued", "task-new"]);
  assert.equal(merged.at(-1).isDialogOpen, true);

  // 同 id 重复提交（双击/网络重发）只覆盖那一行，不产生重复条目。
  const replaced = client.mergeMediaProcessingTaskState(merged, { ...created, status: "排队中，前面还有 1 个任务" });
  assert.deepEqual(replaced.map((task) => task.id), ["task-running", "task-queued", "task-new"]);
  assert.equal(replaced.at(-1).status, "排队中，前面还有 1 个任务");
});

test("hasUnfinishedMediaProcessingTasks counts queued rows so the entry stays visible", () => {
  assert.equal(client.hasUnfinishedMediaProcessingTasks([{ state: "queued" }]), true);
  assert.equal(client.hasUnfinishedMediaProcessingTasks([{ state: "running" }]), true);
  assert.equal(client.hasUnfinishedMediaProcessingTasks([{ state: "completed" }, { state: "failed" }]), false);
  assert.equal(client.hasUnfinishedMediaProcessingTasks([]), false);
});

test("resolves active and completed snapshots into ui actions", () => {
  const active = {
    id: "task-active",
    kind: "montage",
    videoName: "Movie.mp4",
    progress: 60,
    status: "正在生成剪辑版",
    state: "running",
    result: null,
    error: null,
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction(null, null), { type: "idle" });
  assert.deepEqual(client.resolveMediaProcessingTaskAction(active, null), {
    type: "active",
    task: { ...active, isDialogOpen: true },
  });

  const completed = {
    ...active,
    id: "task-completed",
    kind: "lada",
    progress: 100,
    state: "completed",
    result: { fileName: "Movie.restored.mp4", relativePath: "Movie.restored.mp4", size: 1024, lastModified: 1 },
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction(completed, null), {
    type: "lada-completed",
    result: { fileName: "Movie.restored.mp4", relativePath: "Movie.restored.mp4", size: 1024 },
  });

  const completedMontage = {
    ...active,
    progress: 100,
    state: "completed",
    result: {
      fileName: "Movie-edit.mkv",
      mode: "lossless",
      relativePath: "Movie-edit.mkv",
      durationSeconds: 20.75,
    },
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction(completedMontage, null), {
    type: "montage-completed",
    result: {
      fileName: "Movie-edit.mkv",
      mode: "lossless",
      relativePath: "Movie-edit.mkv",
      durationSeconds: 20.75,
    },
  });

  const completedHighlightAnalysis = {
    ...active,
    kind: "highlight-analysis",
    progress: 100,
    state: "completed",
    result: { generated: 4 },
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction(completedHighlightAnalysis, null), {
    type: "highlight-analysis-completed",
    result: { generated: 4 },
  });
});

test("resolves failed and cancelled snapshots into messages", () => {
  const base = {
    id: "task-terminal",
    kind: "lada",
    videoName: "Movie.mp4",
    progress: 10,
    status: "处理中",
    result: null,
  };
  assert.deepEqual(client.resolveMediaProcessingTaskAction({ ...base, state: "failed", error: "LADA failed" }, null), {
    type: "message",
    message: "LADA failed",
  });
  assert.deepEqual(client.resolveMediaProcessingTaskAction({ ...base, state: "cancelled", error: null }, null), {
    type: "message",
    message: "已取消媒体处理任务。",
  });
});

test("completed tasks forward video version relation fields only when reported", () => {
  const base = {
    id: "task-versioned",
    videoName: "Movie.mp4",
    progress: 100,
    status: "已完成",
    state: "completed",
    error: null,
  };

  // 任务上报了同源版本信息时，四个字段必须原样转发（持久化版本关联依赖它们）
  assert.deepEqual(
    client.resolveMediaProcessingTaskAction({
      ...base,
      kind: "lada",
      result: {
        fileName: "Movie.restored.mp4",
        relativePath: "Movie.restored.mp4",
        size: 2048,
        lastModified: 2,
        videoId: "root|Movie.restored.mp4|1|2",
        sourceVideoId: "root|Movie.mp4|1|2",
        relationGroupId: "vvg-1",
        role: "restored",
      },
    }, null),
    {
      type: "lada-completed",
      result: {
        fileName: "Movie.restored.mp4",
        relativePath: "Movie.restored.mp4",
        size: 2048,
        videoId: "root|Movie.restored.mp4|1|2",
        sourceVideoId: "root|Movie.mp4|1|2",
        relationGroupId: "vvg-1",
        role: "restored",
      },
    },
  );

  // null 表示“明确没有同源版本”，是有效值，不能被当成缺失字段剔除
  assert.deepEqual(
    client.resolveMediaProcessingTaskAction({
      ...base,
      kind: "montage",
      result: {
        fileName: "Movie-edit.mkv",
        mode: "precise",
        relativePath: "Movie-edit.mkv",
        durationSeconds: 12.5,
        sourceVideoId: null,
        relationGroupId: null,
      },
    }, null),
    {
      type: "montage-completed",
      result: {
        fileName: "Movie-edit.mkv",
        mode: "precise",
        relativePath: "Movie-edit.mkv",
        durationSeconds: 12.5,
        sourceVideoId: null,
        relationGroupId: null,
      },
    },
  );
});

test("completed results do not carry undefined relation keys", () => {
  // 缺失的可选字段必须整键省略，否则内存形状与 JSON 序列化后的形状不一致
  const action = client.resolveMediaProcessingTaskAction({
    id: "task-plain",
    kind: "lada",
    videoName: "Movie.mp4",
    progress: 100,
    status: "已完成",
    state: "completed",
    error: null,
    result: { fileName: "Movie.restored.mp4", relativePath: "Movie.restored.mp4", size: 1024, lastModified: 1 },
  }, null);
  assert.equal(action.type, "lada-completed");
  assert.deepEqual(Object.keys(action.result), ["fileName", "relativePath", "size"]);
  assert.equal(JSON.stringify(action.result), JSON.stringify({ fileName: "Movie.restored.mp4", relativePath: "Movie.restored.mp4", size: 1024 }));
});
