import assert from "node:assert/strict";
import test from "node:test";

import { getPlaylistPageForIndex } from "../src/playlistPageMath.ts";

test("索引换算成页码：0 起索引按每页数量向上取整", () => {
  assert.equal(getPlaylistPageForIndex(0, 15), 1);
  assert.equal(getPlaylistPageForIndex(14, 15), 1);
  assert.equal(getPlaylistPageForIndex(15, 15), 2);
  // 第 27 页第一条（390 号索引）必须算回 27：选中影片时的定位与自动滚动共用这一份口径。
  assert.equal(getPlaylistPageForIndex(390, 15), 27);
  assert.equal(getPlaylistPageForIndex(404, 15), 27);
  assert.equal(getPlaylistPageForIndex(405, 15), 28);
});

test("异常入参不产生 0 或负数页码", () => {
  assert.equal(getPlaylistPageForIndex(-3, 15), 1);
  assert.equal(getPlaylistPageForIndex(5, 0), 6);
  assert.equal(getPlaylistPageForIndex(5, Number.NaN), 6);
  assert.equal(getPlaylistPageForIndex(Number.NaN, 15), 1);
});
