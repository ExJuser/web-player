import assert from "node:assert/strict";
import test from "node:test";

import {
  createMetadataScrapeTaskQueue,
  isActiveMetadataScrapeTask,
  isTerminalMetadataScrapeTask,
} from "../server/metadataScrapeTaskQueue.mjs";

function createQueue(options = {}) {
  let tick = 1000;
  let id = 0;
  const persisted = [];
  const queue = createMetadataScrapeTaskQueue({
    now: () => ++tick,
    createId: () => `task-${++id}`,
    persist: (snapshots) => persisted.push(snapshots.map((snapshot) => ({ ...snapshot }))),
    ...options,
  });
  return { queue, persisted };
}

test("enqueues one active task per video and provider", () => {
  const { queue } = createQueue();
  const first = queue.enqueue({
    provider: "amane",
    rootId: "root-1",
    relativePath: "待整理/ABC-123.mp4",
    videoId: "root-1|待整理/ABC-123.mp4|100|1",
    videoName: "ABC-123.mp4",
    isRescrape: false,
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.task.state, "queued");
  assert.equal(first.task.phase, "scrape");
  assert.equal(isActiveMetadataScrapeTask(first.task), true);

  const second = queue.enqueue({
    provider: "amane",
    rootId: "root-1",
    relativePath: "待整理/ABC-123.mp4",
    videoId: first.task.videoId,
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.task.id, first.task.id);
  assert.equal(queue.list().length, 1);
});

test("transitions to terminal state and records timestamps", () => {
  const { queue } = createQueue();
  const { task } = queue.enqueue({
    provider: "amane",
    rootId: "root-1",
    relativePath: "A/ABC-123.mp4",
    videoId: "video-1",
  });

  const scraping = queue.update(task.id, { state: "scraping", done: 1, total: 3 });
  assert.equal(scraping.state, "scraping");
  assert.ok(scraping.startedAt > 0);

  const done = queue.update(task.id, { state: "done", done: 3, total: 3 });
  assert.equal(done.state, "done");
  assert.ok(done.finishedAt > 0);
  assert.equal(isTerminalMetadataScrapeTask(done), true);
});

test("cancels queued immediately and asks the runner to stop active work", () => {
  const { queue } = createQueue();
  const queued = queue.enqueue({ provider: "amane", rootId: "r", relativePath: "A.mp4", videoId: "v1" }).task;
  assert.equal(queue.cancel(queued.id).state, "cancelled");

  const running = queue.enqueue({ provider: "amane", rootId: "r", relativePath: "B.mp4", videoId: "v2" }).task;
  queue.update(running.id, { state: "scraping" });
  assert.equal(queue.cancel(running.id).state, "cancelling");
});

test("retry creates a new task with the moved path and an incremented attempt", () => {
  const { queue } = createQueue();
  const first = queue.enqueue({
    provider: "amane",
    rootId: "r",
    relativePath: "待整理/ABC-123.mp4",
    videoId: "old-id",
  }).task;
  queue.update(first.id, {
    state: "failed",
    newRelativePath: "演员/ABC-123/ABC-123.mp4",
    newVideoId: "new-id",
    errorCode: "organize_conflict",
  });

  const retried = queue.retry(first.id);
  assert.equal(retried.duplicate, false);
  assert.equal(retried.task.attempt, 2);
  assert.equal(retried.task.relativePath, "演员/ABC-123/ABC-123.mp4");
  assert.equal(retried.task.videoId, "new-id");
  assert.equal(retried.task.state, "queued");
});

test("restores unfinished rows and keeps their states", () => {
  const { queue } = createQueue();
  queue.restore([
    {
      id: "b",
      provider: "amane",
      state: "deferred",
      phase: "organize",
      rootId: "r",
      relativePath: "B.mp4",
      videoId: "v2",
      createdAt: 2000,
    },
    {
      id: "a",
      provider: "amane",
      state: "scraping",
      phase: "scrape",
      rootId: "r",
      relativePath: "A.mp4",
      videoId: "v1",
      createdAt: 1000,
    },
    {
      id: "c",
      provider: "amane",
      state: "unknown",
      phase: "scrape",
      rootId: "r",
      relativePath: "C.mp4",
      videoId: "v3",
      createdAt: 3000,
    },
  ]);

  assert.deepEqual(queue.list().map((task) => task.id), ["a", "b", "c"]);
  assert.equal(queue.get("b").state, "deferred");
  assert.equal(queue.get("c").state, "interrupted");
});

test("restored running tasks are marked interrupted but queued and deferred survive", () => {
  const { queue } = createQueue();
  queue.restore([
    { id: "running", provider: "amane", state: "scraping", phase: "scrape", rootId: "r", relativePath: "A.mp4", videoId: "v1" },
    { id: "organizing", provider: "amane", state: "organizing", phase: "organize", rootId: "r", relativePath: "B.mp4", videoId: "v2" },
    { id: "queued", provider: "amane", state: "queued", phase: "scrape", rootId: "r", relativePath: "C.mp4", videoId: "v3" },
    { id: "deferred", provider: "amane", state: "deferred", phase: "organize", rootId: "r", relativePath: "D.mp4", videoId: "v4" },
  ]);

  queue.recoverInterrupted();
  assert.equal(queue.get("running").state, "interrupted");
  assert.equal(queue.get("running").errorCode, "service_restarted");
  assert.equal(queue.get("organizing").state, "interrupted");
  assert.equal(queue.get("queued").state, "queued");
  assert.equal(queue.get("deferred").state, "deferred");
});

test("deduplicates by provider so two engines can track the same video", () => {
  const { queue } = createQueue();
  queue.enqueue({ provider: "amane", rootId: "r", relativePath: "A.mp4", videoId: "v1" });
  const other = queue.enqueue({ provider: "mdcx", rootId: "r", relativePath: "A.mp4", videoId: "v1" });
  assert.equal(other.duplicate, false);
  assert.equal(queue.list().length, 2);
});
