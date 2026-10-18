import assert from "node:assert/strict";
import test from "node:test";

import { createMovedVideoMatchKey, reconcileMovedVideos } from "../src/videoIdentityReconcile.mjs";

const video = (relativePath, size, extra = {}) => ({
  relativePath,
  name: relativePath.split("/").pop(),
  size,
  ...extra,
});

test("pairs a renamed video in the same folder", () => {
  const oldVideo = video("待整理/ABC-123.mp4", 1000);
  const newVideo = video("待整理/ABC-123 标题.mp4", 1000);
  const result = reconcileMovedVideos({ previousVideos: [oldVideo], nextVideos: [newVideo] });
  assert.deepEqual(result.pairs, [{ oldVideo, newVideo }]);
  assert.equal(result.ambiguous.length, 0);
  assert.equal(result.removed.length, 0);
  assert.equal(result.added.length, 0);
});

test("pairs a move into another folder and normalizes path separators", () => {
  const oldVideo = video("待整理/ABC-123.mp4", 1000);
  const newVideo = video("演员/ABC-123/ABC-123.mp4", 1000);
  const result = reconcileMovedVideos({
    previousVideos: [oldVideo],
    nextVideos: [newVideo],
  });
  assert.equal(result.pairs.length, 1);
  assert.equal(result.pairs[0].newVideo.relativePath, "演员/ABC-123/ABC-123.mp4");
});

test("ignores unchanged paths and videos without a recognizable number", () => {
  const unchanged = video("A/ABC-123.mp4", 1000);
  const noNumberOld = video("A/吊带黑丝妈妈.mp4", 1000);
  const noNumberNew = video("B/吊带黑丝妈妈.mp4", 1000);
  const result = reconcileMovedVideos({
    previousVideos: [unchanged, noNumberOld],
    nextVideos: [unchanged, noNumberNew],
  });
  assert.equal(result.pairs.length, 0);
  assert.equal(result.removed.length, 1);
  assert.equal(result.added.length, 1);
  assert.equal(createMovedVideoMatchKey(noNumberOld), null);
});

test("uses duration to disambiguate same number and same size", () => {
  const oldHd = video("A/ABC-123.mp4", 1000, { duration: 3600 });
  const old4k = video("A/ABC-123-4K.mp4", 1000, { duration: 3601 });
  const newHd = video("B/ABC-123.mp4", 1000, { duration: 3600 });
  const new4k = video("B/ABC-123-4K.mp4", 1000, { duration: 3601 });
  const result = reconcileMovedVideos({
    previousVideos: [oldHd, old4k],
    nextVideos: [newHd, new4k],
  });
  assert.equal(result.pairs.length, 2);
  assert.deepEqual(
    result.pairs.map((pair) => [pair.oldVideo.duration, pair.newVideo.duration]).sort(),
    [[3600, 3600], [3601, 3601]],
  );
  assert.equal(result.ambiguous.length, 0);
});

test("reports ambiguity instead of guessing when number, size and duration all match", () => {
  const oldA = video("A/ABC-123.mp4", 1000, { duration: 3600 });
  const oldB = video("A/ABC-123-C.mp4", 1000, { duration: 3600 });
  const newA = video("B/ABC-123.mp4", 1000, { duration: 3600 });
  const newB = video("B/ABC-123-C.mp4", 1000, { duration: 3600 });
  const result = reconcileMovedVideos({
    previousVideos: [oldA, oldB],
    nextVideos: [newA, newB],
  });
  assert.equal(result.pairs.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguous[0].oldVideos.length, 2);
  assert.equal(result.ambiguous[0].newVideos.length, 2);
});

test("does not pair different numbers even when sizes match", () => {
  const result = reconcileMovedVideos({
    previousVideos: [video("A/ABC-123.mp4", 1000)],
    nextVideos: [video("B/XYZ-999.mp4", 1000)],
  });
  assert.equal(result.pairs.length, 0);
  assert.equal(result.removed.length, 1);
  assert.equal(result.added.length, 1);
});
