import test from "node:test";
import assert from "node:assert/strict";

import { importTsModule } from "./importTsModule.mjs";

const {
  createPhotoShelfStatusCounts,
  countPhotoShelfFacet,
  describePhotoReadState,
  describePhotoSeriesReadState,
  formatPhotoBookLine,
  formatPhotoBookStateBadge,
  getPhotoReadPercent,
  matchesPhotoShelfStatus,
  parsePhotoShelfStatus,
  photoShelfStatusOptions,
} = await importTsModule(new URL("../src/photoShelfState.ts", import.meta.url));

function progress(imageIndex, completed = false, updatedAt = 100) {
  return { imageIndex, completed, updatedAt };
}

test("describePhotoReadState：completed 优先，其次看有没有真翻过页", () => {
  assert.equal(describePhotoReadState(progress(9, true), 10), "done");
  assert.equal(describePhotoReadState(progress(0, false), 10), "unread");
  assert.equal(describePhotoReadState(progress(3, false), 10), "reading");
  assert.equal(describePhotoReadState(undefined, 10), "unread");
  // 空目录 / 坏包：有进度记录也不算读过。
  assert.equal(describePhotoReadState(progress(3, false), 0), "unread");
});

test("describePhotoReadState：与 buildPhotoResumeItems 的入选条件互为补集", () => {
  // 「停在第一页」既不算在读，也不进继续读带。
  const parked = progress(0, false);
  assert.equal(describePhotoReadState(parked, 12), "unread");
  assert.equal(parked.completed || parked.imageIndex > 0, false);
});

test("describePhotoSeriesReadState：全读完才是 done，有一章翻过就是 reading", () => {
  const chapters = [{ id: "c1", imageCount: 10 }, { id: "c2", imageCount: 10 }, { id: "c3", imageCount: 10 }];

  assert.deepEqual(describePhotoSeriesReadState(chapters, {}), {
    state: "unread",
    readChapters: 0,
    totalChapters: 3,
  });

  const partial = describePhotoSeriesReadState(chapters, {
    c1: progress(9, true),
    c2: progress(4, false),
  });
  assert.equal(partial.state, "reading");
  assert.equal(partial.readChapters, 1);
  assert.equal(partial.totalChapters, 3);

  const all = describePhotoSeriesReadState(chapters, {
    c1: progress(9, true),
    c2: progress(9, true),
    c3: progress(9, true),
  });
  assert.equal(all.state, "done");
  assert.equal(all.readChapters, 3);

  // 只有一章「停在第一页」时，系列仍是未读 —— 否则整排系列卡都会亮成在读。
  const parked = describePhotoSeriesReadState(chapters, { c2: progress(0, false) });
  assert.equal(parked.state, "unread");

  assert.equal(describePhotoSeriesReadState([], {}).state, "unread");
});

test("matchesPhotoShelfStatus：收藏是正交维度，不影响读状态分面", () => {
  assert.equal(matchesPhotoShelfStatus("done", true, "favorite"), true);
  assert.equal(matchesPhotoShelfStatus("done", true, "done"), true);
  assert.equal(matchesPhotoShelfStatus("done", false, "favorite"), false);
  assert.equal(matchesPhotoShelfStatus("unread", true, "reading"), false);
  assert.equal(matchesPhotoShelfStatus("reading", false, "all"), true);
});

test("parsePhotoShelfStatus：未知值与空值回落到 all", () => {
  assert.equal(parsePhotoShelfStatus("reading"), "reading");
  assert.equal(parsePhotoShelfStatus(" favorite "), "favorite");
  assert.equal(parsePhotoShelfStatus("favorites"), "all");
  assert.equal(parsePhotoShelfStatus(""), "all");
  assert.equal(parsePhotoShelfStatus(null), "all");
  assert.equal(parsePhotoShelfStatus(undefined), "all");
  // 原来的二值筛选名不该被当成合法分面。
  assert.equal(parsePhotoShelfStatus("unread"), "unread");
  assert.deepEqual(
    photoShelfStatusOptions.map((option) => option.value),
    ["all", "unread", "reading", "done", "favorite"],
  );
});

test("formatPhotoBookLine：系列带话名，单本只说自己", () => {
  assert.equal(
    formatPhotoBookLine({ state: "reading", imageCount: 180, chapterLabel: "第06话", progress: progress(36) }),
    "第06话 · 看到 37 / 180 页",
  );
  assert.equal(
    formatPhotoBookLine({ state: "reading", imageCount: 180, progress: progress(36) }),
    "看到 37 / 180 页",
  );
  assert.equal(formatPhotoBookLine({ state: "unread", imageCount: 348 }), "未读 · 348 张");
  assert.equal(formatPhotoBookLine({ state: "done", imageCount: 348 }), "已读 · 348 张");
  assert.equal(formatPhotoBookLine({ state: "done", imageCount: 348, chapterLabel: "第24话" }), "第24话 · 已读");
  // 进度越界（图片被删掉了）不吹成 999 / 180。
  assert.equal(
    formatPhotoBookLine({ state: "reading", imageCount: 12, progress: progress(40) }),
    "看到 12 / 12 页",
  );
});

test("formatPhotoBookStateBadge：未读不显示标记，在读给百分数", () => {
  assert.equal(formatPhotoBookStateBadge("unread", progress(2), 10), "");
  assert.equal(formatPhotoBookStateBadge("reading", progress(2), 10), "30%");
  assert.equal(formatPhotoBookStateBadge("done", progress(9, true), 10), "✓ 已读");
});

test("getPhotoReadPercent：1 基计数，封顶 100", () => {
  assert.equal(getPhotoReadPercent(undefined, 10), 0);
  assert.equal(getPhotoReadPercent(progress(0), 10), 10);
  assert.equal(getPhotoReadPercent(progress(9), 10), 100);
  assert.equal(getPhotoReadPercent(progress(4), 20), 25);
  assert.equal(getPhotoReadPercent(progress(99), 10), 100);
  assert.equal(getPhotoReadPercent(progress(3, true), 10), 100);
});

test("createPhotoShelfStatusCounts：all 与各分面合计自洽，收藏不吞掉读状态", () => {
  const counts = createPhotoShelfStatusCounts([
    { state: "unread", isFavorite: false },
    { state: "reading", isFavorite: true },
    { state: "done", isFavorite: true },
    { state: "done", isFavorite: false },
  ]);
  assert.deepEqual(counts, { all: 4, unread: 1, reading: 1, done: 2, favorite: 2 });
  assert.equal(counts.unread + counts.reading + counts.done, counts.all);
});

test("countPhotoShelfFacet：按真实可选数量计数，同一本书的重复 key 只算一次", () => {
  const counts = countPhotoShelfFacet(
    [
      { roots: ["r1"], tags: ["夏日", "短篇"] },
      { roots: ["r1"], tags: [] },
      { roots: ["r2"], tags: ["夏日"] },
    ],
    (entry) => [...entry.roots, ...entry.tags],
  );
  assert.equal(counts.get("r1"), 2);
  assert.equal(counts.get("r2"), 1);
  assert.equal(counts.get("夏日"), 2);
  assert.equal(counts.get("短篇"), 1);
  assert.equal(counts.get("不存在"), undefined);
});
