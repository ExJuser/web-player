import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describeMediaScanProgress } = await importTsModule(new URL("../src/mediaRootScanCache.ts", import.meta.url));

const snapshot = (overrides = {}) => ({
  status: "running",
  rootsTotal: 3,
  rootsCompleted: 1,
  visitedFiles: 12345,
  reusedFiles: 9000,
  changedFiles: 345,
  ...overrides,
});

test("running scan reports which library is being walked and how much is done", () => {
  const progress = describeMediaScanProgress(snapshot({
    roots: [
      { id: "a", label: "待整理", status: "ready", visitedDirectories: 10, reusedDirectories: 2, changedDirectories: 1 },
      { id: "b", label: "Anime", status: "running", visitedDirectories: 3, reusedDirectories: 0, changedDirectories: 3 },
    ],
  }));
  assert.equal(progress.statusText, "扫描中");
  assert.equal(progress.percent, 33);
  assert.match(progress.meta, /正在扫描「Anime」/);
  assert.match(progress.meta, /已完成 1\/3 个媒体库/);
  assert.match(progress.meta, /12,345 个文件/);
  assert.match(progress.meta, /新增或改动 345 个/);
});

test("a single library has no meaningful root percentage", () => {
  // 单个大库扫完前 rootsCompleted 一直是 0，百分比会一直卡在 0%，那种情况下宁可不给百分比。
  const progress = describeMediaScanProgress(snapshot({ rootsTotal: 1, rootsCompleted: 0 }));
  assert.equal(progress.percent, null);
  assert.match(progress.meta, /正在遍历目录/);
  assert.match(progress.meta, /已扫描 12,345 个文件/);
});

test("completed and failed scans explain the outcome", () => {
  const completed = describeMediaScanProgress(snapshot({ status: "completed", rootsCompleted: 3, changedFiles: 0 }));
  assert.equal(completed.statusText, "扫描完成");
  assert.match(completed.meta, /已扫描 3\/3 个媒体库/);
  assert.match(completed.meta, /共 12,345 个文件/);
  assert.ok(!/新增或改动/.test(completed.meta));

  const failed = describeMediaScanProgress(snapshot({ status: "error", error: "2 个媒体库扫描失败。" }));
  assert.equal(failed.statusText, "扫描失败");
  assert.match(failed.meta, /2 个媒体库扫描失败/);

  assert.equal(describeMediaScanProgress(null), null);
  assert.equal(describeMediaScanProgress(snapshot({ status: "idle" })), null);
});
