import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  getHomeActorColumns,
  getHomeStripVideoColumns,
  paginateHomeShelfItems,
} = await importTsModule(new URL("../src/homeShelfPagination.ts", import.meta.url));

test("首页影片陈列带按主栏容器宽度计算每页列数", () => {
  assert.equal(getHomeStripVideoColumns(0), 4);
  assert.equal(getHomeStripVideoColumns(1280), 4);
  assert.equal(getHomeStripVideoColumns(1120), 3);
  assert.equal(getHomeStripVideoColumns(900), 3);
  assert.equal(getHomeStripVideoColumns(819), 2);
  assert.equal(getHomeStripVideoColumns(620), 2);
  assert.equal(getHomeStripVideoColumns(619), 1);
});

test("首页常看演员发现带按主栏容器宽度计算每页列数", () => {
  assert.equal(getHomeActorColumns(0), 6);
  assert.equal(getHomeActorColumns(1200), 6);
  assert.equal(getHomeActorColumns(1059), 5);
  assert.equal(getHomeActorColumns(820), 5);
  assert.equal(getHomeActorColumns(819), 4);
  assert.equal(getHomeActorColumns(620), 4);
  assert.equal(getHomeActorColumns(619), 3);
});

test("分页切片正确计算页数、起止切片与越界夹逼", () => {
  const items = Array.from({ length: 10 }, (_, index) => `v${index + 1}`);

  const page0 = paginateHomeShelfItems(items, 4, 0);
  assert.equal(page0.page, 0);
  assert.equal(page0.totalPages, 3);
  assert.equal(page0.startIndex, 0);
  assert.deepEqual(page0.visibleItems, ["v1", "v2", "v3", "v4"]);
  assert.equal(page0.hasPrev, false);
  assert.equal(page0.hasNext, true);

  const page1 = paginateHomeShelfItems(items, 4, 1);
  assert.equal(page1.page, 1);
  assert.equal(page1.startIndex, 4);
  assert.deepEqual(page1.visibleItems, ["v5", "v6", "v7", "v8"]);
  assert.equal(page1.hasPrev, true);
  assert.equal(page1.hasNext, true);

  const pageLast = paginateHomeShelfItems(items, 4, 99);
  assert.equal(pageLast.page, 2);
  assert.equal(pageLast.startIndex, 8);
  assert.deepEqual(pageLast.visibleItems, ["v9", "v10"]);
  assert.equal(pageLast.hasPrev, true);
  assert.equal(pageLast.hasNext, false);

  const pageNegative = paginateHomeShelfItems(items, 4, -3);
  assert.equal(pageNegative.page, 0);
  assert.deepEqual(pageNegative.visibleItems, ["v1", "v2", "v3", "v4"]);
});

test("空列表或不足一页时保持单页且不露出翻页边界错误", () => {
  const empty = paginateHomeShelfItems([], 4, 2);
  assert.equal(empty.page, 0);
  assert.equal(empty.totalPages, 1);
  assert.deepEqual(empty.visibleItems, []);
  assert.equal(empty.hasPrev, false);
  assert.equal(empty.hasNext, false);

  const few = paginateHomeShelfItems(["a", "b", "c"], 6, 1);
  assert.equal(few.page, 0);
  assert.equal(few.totalPages, 1);
  assert.deepEqual(few.visibleItems, ["a", "b", "c"]);
  assert.equal(few.hasPrev, false);
  assert.equal(few.hasNext, false);
});
