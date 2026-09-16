import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describeDownloadFailure, describeDownloadLibraryMatch, describeDownloadNotice } = await importTsModule(new URL("../src/mediaDownloadNotice.ts", import.meta.url));

const formatSize = (bytes) => `${bytes} B`;
const formatTime = (seconds) => `${seconds}s`;

function createLibraryMatch(overrides = {}) {
  return {
    basis: "avid",
    key: "ABP-123",
    downloadBytes: 100 * 1024 * 1024,
    sizeComparison: "same",
    videos: [{
      key: "ABP-123",
      basis: "avid",
      videoId: "library-a|ABP-123.mp4|1|2",
      name: "ABP-123.mp4",
      relativePath: "旧片/ABP-123.mp4",
      mediaRootId: "library-a",
      libraryLabel: "待整理",
      sizeBytes: 100 * 1024 * 1024,
      durationSeconds: 5400,
      lastModified: 1,
    }],
    totalCount: 1,
    ...overrides,
  };
}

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

test("库里已有同名影片的提示说清番号、两边体积、时长与所在媒体库", () => {
  const text = describeDownloadLibraryMatch(createLibraryMatch(), formatSize, formatTime);
  assert.match(text, /媒体库里已有同名影片/);
  assert.match(text, /番号 ABP-123/);
  assert.match(text, /体积一致/);
  assert.match(text, /ABP-123\.mp4/);
  assert.match(text, /5400s/);
  assert.match(text, /待整理/);
});

test("体积不同版本时说清方向和百分比，库内多份时报总数", () => {
  const match = createLibraryMatch({
    downloadBytes: 200 * 1024 * 1024,
    sizeComparison: "different",
    totalCount: 5,
  });
  const text = describeDownloadLibraryMatch(match, formatSize, formatTime);
  assert.match(text, /体积大于库里那份 100%/);
  assert.match(text, /另有 4 份/);
});

test("拿不到体积时只说'待确认'，不冒充一致或不同", () => {
  const unknownDownload = describeDownloadLibraryMatch(
    createLibraryMatch({ downloadBytes: null, sizeComparison: null }),
    formatSize,
    formatTime,
  );
  assert.match(unknownDownload, /体积待确认/);
  assert.ok(!/体积一致/.test(unknownDownload));

  const unknownLibrary = describeDownloadLibraryMatch(
    createLibraryMatch({
      videos: [{ ...createLibraryMatch().videos[0], sizeBytes: null, durationSeconds: null }],
      sizeComparison: null,
    }),
    formatSize,
    formatTime,
  );
  assert.match(unknownLibrary, /体积待确认/);
  assert.match(unknownLibrary, /体积未知/);
});

test("库内多份时标出结论参照的是哪一份，不让结论挂到另一份文件上", () => {
  const base = createLibraryMatch().videos[0];
  const match = createLibraryMatch({
    downloadBytes: 100 * 1024 * 1024,
    sizeComparison: "same",
    totalCount: 2,
    videos: [
      { ...base, videoId: "b", name: "ABP-123-4K.mp4", sizeBytes: 400 * 1024 * 1024 },
      base,
    ],
  });
  const text = describeDownloadLibraryMatch(match, formatSize, formatTime);
  // 结论是"体积一致"，参照的必须是那份 100 MiB 的，不能让人读成 4K 版
  assert.match(text, /体积一致（104857600 B）/);
  assert.match(text, /库里还有：ABP-123-4K\.mp4（419430400 B/);
  assert.match(text, /参照这一份：ABP-123\.mp4（104857600 B/);
});

test("按文件名命中时不说番号", () => {
  const text = describeDownloadLibraryMatch(
    createLibraryMatch({ basis: "name", key: "MY-SHOW-S01E01" }),
    formatSize,
    formatTime,
  );
  assert.match(text, /同名文件/);
  assert.ok(!/番号/.test(text));
});
