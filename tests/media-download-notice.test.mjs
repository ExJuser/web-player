import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describeDownloadFailure, describeDownloadNotice } = await importTsModule(new URL("../src/mediaDownloadNotice.ts", import.meta.url));

const formatSize = (bytes) => `${bytes} B`;

test("explains a missing file with the path so the user can go look", () => {
  const text = describeDownloadNotice({ code: "missing", path: "D:/downloads/a.mp4", sizeBytes: null }, formatSize);
  assert.match(text, /未找到下载完成的文件/);
  assert.match(text, /D:\/downloads\/a\.mp4/);
  assert.match(text, /改名|其他目录/);
});

test("explains an ineligible file and reports its real size", () => {
  const text = describeDownloadNotice({ code: "ineligible", path: "D:/downloads/tiny.mp4", sizeBytes: 1024 }, formatSize);
  assert.match(text, /不符合入库规则/);
  assert.match(text, /1024 B/);
  assert.match(text, /tiny\.mp4/);
});

test("explains an unreadable file without claiming it is missing", () => {
  const text = describeDownloadNotice({ code: "unreadable", path: "D:/downloads/locked.mp4", sizeBytes: null }, formatSize);
  assert.match(text, /无法读取下载文件/);
  assert.ok(!/未找到/.test(text));
});

test("a failed download says whether the file is on disk and what to do next", () => {
  const withFile = describeDownloadFailure({
    id: "thunder:1:0",
    provider: "thunder",
    mediaRootId: "root",
    relativePath: "待整理/a.mp4",
    displayName: "a.mp4",
    state: "failed",
    receivedBytes: 100,
    totalBytes: 200,
    progress: 0.5,
    speedBytesPerSecond: null,
    etaSeconds: null,
    failureStatus: 7,
    existingFileSizeBytes: 2048,
    updatedAt: 0,
  }, formatSize);
  assert.match(withFile, /磁盘上已有同名文件/);
  assert.match(withFile, /2048 B/);
  assert.match(withFile, /迅雷状态码 7/);
  assert.match(withFile, /移除该任务/);

  const missing = describeDownloadFailure({
    id: "thunder:1:0",
    provider: "thunder",
    mediaRootId: "root",
    relativePath: "待整理/b.mp4",
    displayName: "b.mp4",
    state: "failed",
    receivedBytes: 0,
    totalBytes: 0,
    progress: null,
    speedBytesPerSecond: null,
    etaSeconds: null,
    failureStatus: 9,
    existingFileSizeBytes: null,
    updatedAt: 0,
  }, formatSize);
  assert.match(missing, /文件未落盘/);
  assert.match(missing, /重试或删除该任务/);
  assert.ok(!/磁盘上已有/.test(missing));
});

test("a failed download without a status code still explains the next step", () => {
  const text = describeDownloadFailure({
    id: "thunder:1:0",
    provider: "thunder",
    mediaRootId: "root",
    relativePath: "c.mp4",
    displayName: "c.mp4",
    state: "failed",
    receivedBytes: 0,
    totalBytes: 0,
    progress: null,
    speedBytesPerSecond: null,
    etaSeconds: null,
    updatedAt: 0,
  }, formatSize);
  assert.match(text, /迅雷未给出状态码/);
  assert.match(text, /文件未落盘/);
});
