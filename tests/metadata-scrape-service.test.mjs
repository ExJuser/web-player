import assert from "node:assert/strict";
import test from "node:test";

import { createMetadataScrapeTaskQueue } from "../server/metadataScrapeTaskQueue.mjs";
import { createMetadataScrapeService } from "../server/metadataScrapeService.mjs";

function createHarness({ scrapeStatus = "done", organizeStatus = "done", mediaPath = "E:/学习资料/演员/ABC-123/ABC-123.mp4" } = {}) {
  const queue = createMetadataScrapeTaskQueue({
    now: (() => {
      let tick = 1000;
      return () => ++tick;
    })(),
    createId: (() => {
      let id = 0;
      return () => `task-${++id}`;
    })(),
  });

  const calls = [];
  const client = {
    async findLibraryForRoot(rootPath) {
      calls.push(["findLibraryForRoot", rootPath]);
      return { id: 3, path: "E:/学习资料" };
    },
    async findMediaByPath({ libraryId, absolutePath }) {
      calls.push(["findMediaByPath", libraryId, absolutePath]);
      return { id: 12, path: absolutePath };
    },
    async scrape(payload) {
      calls.push(["scrape", payload]);
      return { id: "scrape-task-1" };
    },
    async organize(payload) {
      calls.push(["organize", payload]);
      return { id: "organize-task-1" };
    },
    async waitForTask(taskId, { onProgress } = {}) {
      const status = taskId === "scrape-task-1" ? scrapeStatus : organizeStatus;
      if (typeof onProgress === "function") onProgress({ id: taskId, status: "running" });
      return { id: taskId, status, error: status === "done" ? null : "mock failure" };
    },
    async getMedia() {
      calls.push(["getMedia", 12]);
      return { id: 12, path: mediaPath };
    },
    async cancelTask() {},
  };

  const service = createMetadataScrapeService({
    queue,
    client,
    getRoot: (rootId) => (rootId === "root-1"
      ? { id: "root-1", source: "local", path: "E:\\学习资料", localPath: "E:\\学习资料" }
      : null),
  });

  return { queue, service, calls };
}

const startInput = {
  rootId: "root-1",
  relativePath: "待整理/ABC-123.mp4",
  videoId: "root-1|待整理/ABC-123.mp4|100|1",
  videoName: "ABC-123.mp4",
  isRescrape: true,
};

test("runs scrape then organize and reports the new relative path", async () => {
  const { service } = createHarness();
  const result = await service.start(startInput);
  await service.waitForIdle();

  const task = service.get(result.task.id);
  assert.equal(task.state, "done");
  assert.equal(task.done, 2);
  assert.equal(task.total, 2);
  assert.equal(task.newRelativePath, "演员/ABC-123/ABC-123.mp4");
  assert.equal(task.externalMediaId, 12);
});

test("stops at deferred when organize must wait for playback to finish", async () => {
  const { service } = createHarness();
  const result = await service.start({ ...startInput, deferOrganize: true });
  await service.waitForIdle();

  assert.equal(service.get(result.task.id).state, "deferred");
  assert.equal(service.get(result.task.id).newRelativePath, "");

  await service.resume(result.task.id);
  await service.waitForIdle();
  assert.equal(service.get(result.task.id).state, "done");
  assert.equal(service.get(result.task.id).newRelativePath, "演员/ABC-123/ABC-123.mp4");
});

test("marks scrape failure with a readable code and stops before organize", async () => {
  const { service, calls } = createHarness({ scrapeStatus: "failed" });
  const result = await service.start(startInput);
  await service.waitForIdle();

  const task = service.get(result.task.id);
  assert.equal(task.state, "failed");
  assert.equal(task.errorCode, "scrape_failed");
  assert.equal(calls.some(([name]) => name === "organize"), false);
});

test("rejects a root without a matching Amane library before enqueueing", async () => {
  const queue = createMetadataScrapeTaskQueue();
  const failing = createMetadataScrapeService({
    queue,
    client: { findLibraryForRoot: async () => null },
    getRoot: () => ({ id: "root-1", source: "local", path: "E:\\学习资料" }),
  });
  await assert.rejects(() => failing.start(startInput), /同路径的库/u);
  assert.equal(queue.list().length, 0);
});

test("marks organize that leaves the media root as failed instead of migrating", async () => {
  const { service } = createHarness({ mediaPath: "F:/另一个库/ABC-123.mp4" });
  const result = await service.start(startInput);
  await service.waitForIdle();

  const task = service.get(result.task.id);
  assert.equal(task.state, "failed");
  assert.equal(task.errorCode, "organize_outside_library");
});
