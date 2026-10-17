import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveDownloadCompletionVideos,
  selectRemovedDownloadItems,
} from "../src/mediaDownloadCompletion.mjs";

function item(id, state, overrides = {}) {
  return {
    id,
    provider: "thunder",
    mediaRootId: "root-a",
    relativePath: `${id}.mp4`,
    displayName: `${id}.mp4`,
    state,
    receivedBytes: 1,
    totalBytes: 1,
    progress: 1,
    speedBytesPerSecond: null,
    etaSeconds: null,
    updatedAt: 1,
    ...overrides,
  };
}

function video(id, relativePath, overrides = {}) {
  return {
    id,
    name: relativePath.split("/").pop(),
    relativePath,
    url: `/api/media/${relativePath}`,
    size: 1,
    lastModified: 1,
    mediaRootId: "root-a",
    ...overrides,
  };
}

test("消失的条目全部交给上层，由媒体库刷新结果判断是不是真完成", () => {
  const previous = [
    item("done", "finishing"),
    item("removed", "downloading"),
    item("still", "finishing"),
  ];
  const next = [item("still", "finishing")];
  assert.deepEqual(selectRemovedDownloadItems(previous, next).map((entry) => entry.id), ["done", "removed"]);
});

test("首次采样和空列表不会产生消失项", () => {
  assert.deepEqual(selectRemovedDownloadItems([], []), []);
  assert.deepEqual(selectRemovedDownloadItems([], [item("new", "downloading")]), []);
});

test("完成态条目映射到刷新后的影片，映射不上时不拿别的影片冒充", () => {
  const removed = [
    item("done", "finishing", { relativePath: "待整理/ABP-123.mp4" }),
    item("missing", "finishing", { relativePath: "待整理/不存在.mp4" }),
  ];
  const nextVideos = [
    video("unrelated", "其他/XYZ-999.mp4"),
    video("match", "待整理/ABP-123.mp4"),
  ];
  assert.deepEqual(
    resolveDownloadCompletionVideos({ removedItems: removed, previousVideos: [], nextVideos }).map((entry) => entry.id),
    ["match"],
  );
});

test("切到后台期间完成：条目状态仍是 downloading，但文件是新出现的，也要提示", () => {
  const removed = [item("hidden-done", "downloading", { relativePath: "A/ABP-123.mp4" })];
  const previousVideos = [video("old", "B/OLD-001.mp4")];
  const nextVideos = [...previousVideos, video("new", "A/ABP-123.mp4")];
  assert.deepEqual(
    resolveDownloadCompletionVideos({ removedItems: removed, previousVideos, nextVideos }).map((entry) => entry.id),
    ["new"],
  );
});

test("文件本来就在库里且条目不是完成态：多半是删除了重复任务，不提示", () => {
  const removed = [item("removed-duplicate", "downloading", { relativePath: "A/ABP-123.mp4" })];
  const previousVideos = [video("old", "A/ABP-123.mp4")];
  const nextVideos = previousVideos;
  assert.deepEqual(
    resolveDownloadCompletionVideos({ removedItems: removed, previousVideos, nextVideos }),
    [],
  );
});

test("路径分隔符差异不影响匹配，同一部影片只回一次并保持条目顺序", () => {
  const removed = [
    item("a", "finishing", { relativePath: "待整理\\ABP-123.mp4" }),
    item("b", "finishing", { relativePath: "B/SSIS-456.mp4" }),
    item("c", "unconfirmed", { relativePath: "A/ABP-123.mp4" }),
  ];
  const nextVideos = [
    video("v1", "待整理/ABP-123.mp4"),
    video("v2", "B/SSIS-456.mp4"),
  ];
  assert.deepEqual(
    resolveDownloadCompletionVideos({ removedItems: removed, previousVideos: [], nextVideos }).map((entry) => entry.id),
    ["v1", "v2"],
  );
});
