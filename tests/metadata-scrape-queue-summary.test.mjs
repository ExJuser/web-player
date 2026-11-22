import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const summary = await importTsModule(new URL("../src/metadataScrapeQueueSummary.ts", import.meta.url));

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
    done: 0,
    total: 0,
    currentLabel: extra.currentLabel ?? "",
    externalMediaId: null,
    newRelativePath: "",
    newVideoId: "",
    errorCode: "",
    errorMessage: "",
    attempt: 0,
    createdAt: 0,
    updatedAt: 0,
    startedAt: 0,
    finishedAt: 0,
    ...extra,
  };
}

test("队列摘要只统计还要人管的任务，并给出当前进度文案", () => {
  const queue = summary.summarizeMetadataScrapeQueue([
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
});

test("同一影片只认最后一条任务，重试后不再算上一轮的失败", () => {
  const queue = summary.summarizeMetadataScrapeQueue([
    makeTask("t1", "a", "failed", { errorMessage: "旧失败" }),
    makeTask("t2", "a", "queued"),
  ]);
  assert.equal(queue.total, 1);
  assert.equal(queue.active, 1);
  assert.equal(queue.failed, 0);
});

test("就地整理（scraped）算待整理，不算完成", () => {
  const queue = summary.summarizeMetadataScrapeQueue([
    makeTask("t1", "a", "scraped"),
    makeTask("t2", "b", "done"),
  ]);
  assert.equal(queue.total, 1);
  assert.equal(queue.deferred, 1);
  assert.equal(queue.isActive, false);
});

test("没有待办任务时摘要为空且不活跃", () => {
  const queue = summary.summarizeMetadataScrapeQueue([]);
  assert.deepEqual(queue, {
    active: 0,
    failed: 0,
    deferred: 0,
    total: 0,
    isActive: false,
    currentLabel: "",
  });
});
