import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const plan = await importTsModule(new URL("../src/metadataScrapeBatchPlan.ts", import.meta.url));

function makeVideo(id, name, nfoStatus = "none") {
  return {
    id,
    name,
    relativePath: `${name}.mp4`,
    mediaRootId: "root",
    nfoMetadata: { status: nfoStatus },
  };
}

function makeTask(id, videoId, state, extra = {}) {
  return {
    id,
    provider: "amane",
    state,
    phase: "scrape",
    rootId: "root",
    relativePath: "",
    videoId,
    videoName: extra.videoName ?? videoId,
    nfoStatus: "none",
    isRescrape: false,
    done: extra.done ?? 0,
    total: extra.total ?? 0,
    currentLabel: extra.currentLabel ?? "",
    externalMediaId: null,
    newRelativePath: "",
    newVideoId: "",
    errorCode: extra.errorCode ?? "",
    errorMessage: extra.errorMessage ?? "",
    attempt: 0,
    createdAt: 0,
    updatedAt: 0,
    startedAt: 0,
    finishedAt: 0,
    ...extra,
  };
}

test("选区统计区分首次刮削、重刮与正在播放的影片", () => {
  const videos = [
    makeVideo("a", "A", "parsed"),
    makeVideo("b", "B"),
    makeVideo("c", "C", "invalid"),
  ];
  assert.deepEqual(plan.planMetadataScrapeSelection(videos, "b"), {
    total: 3,
    firstTime: 1,
    rescrape: 2,
    playing: 1,
  });
  assert.deepEqual(plan.planMetadataScrapeSelection(videos, null), {
    total: 3,
    firstTime: 1,
    rescrape: 2,
    playing: 0,
  });
});

test("批次行数与选区一致，同一影片只认最后一条任务", () => {
  const videos = [makeVideo("a", "A"), makeVideo("b", "B")];
  const rows = plan.buildMetadataScrapeBatchRows(videos, [
    makeTask("t1", "a", "failed", { errorMessage: "旧失败" }),
    makeTask("t2", "a", "organizing", { done: 1, total: 4, currentLabel: "整理文件" }),
    makeTask("t3", "z", "done"),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].taskId, "t2");
  assert.equal(rows[0].category, "running");
  assert.equal(rows[0].percent, 25);
  assert.equal(rows[1].category, "none");
  assert.equal(rows[1].statusText, "未开始");
});

test("待整理不算已完成：进度只按完成与失败计数", () => {
  const rows = plan.buildMetadataScrapeBatchRows([makeVideo("a", "A"), makeVideo("b", "B"), makeVideo("c", "C")], [
    makeTask("t1", "a", "done", { newRelativePath: "A/A.mp4" }),
    makeTask("t2", "b", "deferred"),
    makeTask("t3", "c", "failed"),
  ]);
  const summary = plan.summarizeMetadataScrapeBatch(rows);
  assert.equal(summary.done, 1);
  assert.equal(summary.deferred, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.processed, 2);
  assert.equal(summary.percent, 67);
  assert.equal(summary.isActive, false);
});

test("队列只列未完成的任务，并按运行/排队/待整理/失败排序", () => {
  const queue = plan.summarizeMetadataScrapeQueue([
    makeTask("t1", "a", "done"),
    makeTask("t2", "b", "queued"),
    makeTask("t3", "c", "failed"),
    makeTask("t4", "d", "deferred"),
    makeTask("t5", "e", "scraping", { currentLabel: "抓取演员" }),
  ]);
  assert.equal(queue.total, 4);
  assert.equal(queue.active, 2);
  assert.equal(queue.failed, 1);
  assert.equal(queue.deferred, 1);
  assert.equal(queue.isActive, true);
  assert.equal(queue.currentLabel, "抓取演员");

  const rows = plan.buildMetadataScrapeQueueRows([
    makeTask("t1", "a", "done"),
    makeTask("t3", "c", "failed"),
    makeTask("t4", "d", "deferred"),
    makeTask("t5", "e", "scraping"),
  ]);
  assert.deepEqual(rows.map((row) => row.category), ["running", "deferred", "failed"]);
});

test("失败/中断可重试，排队与运行可取消，待整理只能立即整理", () => {
  const rows = plan.buildMetadataScrapeBatchRows([makeVideo("a", "A"), makeVideo("b", "B"), makeVideo("c", "C"), makeVideo("d", "D")], [
    makeTask("t1", "a", "queued"),
    makeTask("t2", "b", "interrupted"),
    makeTask("t3", "c", "deferred"),
    makeTask("t4", "d", "organizing"),
  ]);
  assert.deepEqual(plan.collectMetadataScrapeCancelIds(rows), ["t1", "t4"]);
  assert.deepEqual(plan.collectMetadataScrapeRetryIds(rows), ["t2"]);
  assert.equal(rows[2].canResume, true);
  assert.equal(rows[2].canCancel, false);
});
