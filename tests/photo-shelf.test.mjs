import test from "node:test";
import assert from "node:assert/strict";

import { importTsModule } from "./importTsModule.mjs";

const { buildPhotoResumeItems, buildPhotoShelfItems, buildPhotoShelfView, isPhotoShelfItemFavorite, shelfItemCoverAlbums, sortPhotoShelfItems } = await importTsModule(new URL("../src/photoShelf.ts", import.meta.url));

function album(overrides) {
  return {
    id: "a",
    title: "第01话",
    relativePath: "夏日/第01话",
    mediaRootId: "r1",
    mediaRootLabel: "图库",
    coverImageUrl: "http://x/1.jpg",
    imageCount: 10,
    totalSize: 100,
    updatedAt: 100,
    images: [{ id: "a#1", relativePath: "夏日/第01话/001.jpg", url: "http://x/1.jpg" }],
    ...overrides,
  };
}

test("buildPhotoShelfItems：同系列多话聚成一张系列卡，章节按话号自然序", () => {
  const items = buildPhotoShelfItems([
    album({ id: "c1", title: "第02话", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 300 }),
    album({ id: "c2", title: "第10话", chapterTitle: "第10话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 200 }),
    album({ id: "c3", title: "第01话", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 100 }),
  ], {});
  assert.equal(items.length, 1);
  assert.equal(items[0].type, "series");
  assert.deepEqual(items[0].chapters.map((entry) => entry.id), ["c3", "c1", "c2"]);
  assert.equal(items[0].readChapterCount, 0);
  assert.equal(items[0].lastReadChapter, null);
  assert.equal(items[0].imageCount, 30);
});

test("buildPhotoShelfItems：续读指向最近一次读过的那一话，并给出进度文案", () => {
  const items = buildPhotoShelfItems([
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 100, imageCount: 10 }),
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 200, imageCount: 20 }),
  ], {
    c1: { albumId: "c1", imageIndex: 9, completed: true, updatedAt: 500 },
    c2: { albumId: "c2", imageIndex: 4, completed: false, updatedAt: 900 },
  });
  const series = items[0];
  assert.equal(series.type, "series");
  assert.equal(series.lastReadChapter.id, "c2");
  assert.equal(series.readChapterCount, 1);
  assert.match(series.lastReadLabel, /第02话/);
  assert.match(series.lastReadLabel, /25%/);
});

test("buildPhotoShelfItems：没有系列的散本保持单本卡，并按更新时间倒序混排", () => {
  const items = buildPhotoShelfItems([
    album({ id: "single", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", updatedAt: 900 }),
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 100 }),
  ], {});
  assert.deepEqual(items.map((item) => item.type), ["album", "series"]);
  assert.equal(items[0].album.id, "single");
});

test("shelfItemCoverAlbums：系列卡取第一话封面，单本卡取自己", () => {
  const items = buildPhotoShelfItems([
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 200 }),
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 100 }),
    album({ id: "single", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", updatedAt: 50 }),
  ], {});
  const coverIds = shelfItemCoverAlbums(items).map((entry) => entry.id);
  assert.deepEqual(coverIds.sort(), ["c1", "single"]);
});

test("buildPhotoResumeItems：只收真翻过页的书，按最后阅读时间倒序，默认最多三条", () => {
  const albums = [
    album({ id: "a1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 100, imageCount: 20 }),
    album({ id: "a2", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", updatedAt: 200, imageCount: 10 }),
    album({ id: "a3", chapterTitle: "第03话", seriesId: "s2", seriesTitle: "冬日", updatedAt: 300, imageCount: 8 }),
    album({ id: "a4", chapterTitle: "第04话", seriesId: "s2", seriesTitle: "冬日", updatedAt: 400, imageCount: 8 }),
  ];
  const items = buildPhotoResumeItems(albums, {
    // 只是打开过、停在第一页：不该占「最近在读」的位置。
    a1: { albumId: "a1", imageIndex: 0, completed: false, updatedAt: 999 },
    a2: { albumId: "a2", imageIndex: 4, completed: false, updatedAt: 100 },
    a3: { albumId: "a3", imageIndex: 7, completed: true, updatedAt: 200 },
    a4: { albumId: "a4", imageIndex: 2, completed: false, updatedAt: 300 },
  });
  assert.deepEqual(items.map((item) => item.album.id), ["a4", "a3", "a2"]);
  assert.equal(items[0].title, "冬日");
  assert.equal(items[0].chapterLabel, "第04话");
  assert.equal(items[0].progressLabel, "看到 3 / 8 页");
  assert.equal(items[1].progressLabel, "已读完");
  // 没有系列的书不该把同一个名字显示两遍。
  assert.equal(items[2].title, "随手拍");
  assert.equal(items[2].chapterLabel, "");
});

test("buildPhotoResumeItems：limit 生效，没有任何进度时返回空数组", () => {
  const albums = [
    album({ id: "b1", updatedAt: 100 }),
    album({ id: "b2", updatedAt: 200 }),
  ];
  assert.deepEqual(buildPhotoResumeItems(albums, {}, 3), []);
  const items = buildPhotoResumeItems(albums, {
    b1: { albumId: "b1", imageIndex: 2, completed: false, updatedAt: 50 },
    b2: { albumId: "b2", imageIndex: 3, completed: false, updatedAt: 60 },
  }, 1);
  assert.equal(items.length, 1);
  assert.equal(items[0].album.id, "b2");
});

function facets(overrides) {
  return {
    status: "all",
    rootId: null,
    tagKey: null,
    query: "",
    albumTags: {},
    favoriteAlbumIds: new Set(),
    ...overrides,
  };
}

function view(albums, progress, facetOverrides, sortMode = "updated", sortDirection = "desc") {
  return buildPhotoShelfView({ albums, progress, facets: facets(facetOverrides), sortMode, sortDirection });
}

test("buildPhotoShelfView：状态分面在聚合之后过滤，系列不会被拆成剩下的几话", () => {
  const albums = [
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 300 }),
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夏日", updatedAt: 200 }),
    album({ id: "solo", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", updatedAt: 100 }),
  ];
  const progress = { c1: { imageIndex: 9, completed: true, updatedAt: 10 } };

  const reading = view(albums, progress, { status: "reading" });
  assert.equal(reading.items.length, 1);
  assert.equal(reading.items[0].type, "series");
  // 关键：系列仍是完整的两话，而不是被过滤成「只剩第 2 话」。
  assert.equal(reading.items[0].chapters.length, 2);
  assert.equal(reading.items[0].imageCount, 20);

  const unread = view(albums, progress, { status: "unread" });
  assert.deepEqual(unread.items.map((item) => item.id), ["solo"]);

  const done = view(albums, progress, { status: "done" });
  assert.deepEqual(done.items, []);
});

test("buildPhotoShelfView：状态计数跑在全量上，不随来源/标签/搜索缩水", () => {
  const albums = [
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", mediaRootId: "r1", updatedAt: 300 }),
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夏日", mediaRootId: "r1", updatedAt: 200 }),
    album({ id: "solo", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", mediaRootId: "r2", updatedAt: 100 }),
  ];
  const progress = { c1: { imageIndex: 9, completed: true, updatedAt: 10 } };

  const filtered = view(albums, progress, { rootId: "r2" });
  assert.equal(filtered.items.length, 1);
  // 页头与状态 chip 说的是「库里」的存量，不是「当前筛选下」的。
  assert.deepEqual(filtered.statusCounts, { all: 2, unread: 1, reading: 1, done: 0, favorite: 0 });
});

test("buildPhotoShelfView：来源分面计数按其余分面生效后的真实可选数量算", () => {
  const albums = [
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夏日", mediaRootId: "r1", updatedAt: 300 }),
    album({ id: "solo", title: "随手拍", seriesId: null, seriesTitle: null, chapterTitle: "随手拍", mediaRootId: "r2", updatedAt: 100 }),
  ];
  const progress = { solo: { imageIndex: 3, completed: false, updatedAt: 10 } };

  const all = view(albums, progress, {});
  assert.equal(all.rootCounts.get("r1"), 1);
  assert.equal(all.rootCounts.get("r2"), 1);

  // 只剩「在读」那一本时，来源 r1（全是未读）不该再出现在下拉里显示 1。
  const reading = view(albums, progress, { status: "reading" });
  assert.equal(reading.rootCounts.get("r2"), 1);
  assert.equal(reading.rootCounts.get("r1"), undefined);
});

test("buildPhotoShelfView：标签分面与搜索词都能命中系列名，收藏按任一章算", () => {
  const albums = [
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "夜行列车", updatedAt: 300, imageCount: 5 }),
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "夜行列车", updatedAt: 200, imageCount: 5 }),
  ];
  const albumTags = { c2: ["悬疑"] };
  const favoriteAlbumIds = new Set(["c2"]);

  const bySeriesName = view(albums, {}, { query: "列车", albumTags, favoriteAlbumIds });
  assert.equal(bySeriesName.items.length, 1);
  assert.equal(bySeriesName.items[0].type, "series");

  const byTag = view(albums, {}, { tagKey: "悬疑", albumTags, favoriteAlbumIds });
  assert.equal(byTag.items.length, 1);
  assert.equal(byTag.tagCounts.get("悬疑"), 1);

  const byFavorite = view(albums, {}, { status: "favorite", albumTags, favoriteAlbumIds });
  assert.equal(byFavorite.items.length, 1);
  assert.equal(isPhotoShelfItemFavorite(byFavorite.items[0], favoriteAlbumIds), true);
});

test("sortPhotoShelfItems：四种排序都能改到系列卡，不再永远按更新时间倒序", () => {
  const albums = [
    album({ id: "c1", chapterTitle: "第01话", seriesId: "s1", seriesTitle: "乙", updatedAt: 100, imageCount: 3 }),
    album({ id: "c2", chapterTitle: "第02话", seriesId: "s1", seriesTitle: "乙", updatedAt: 100, imageCount: 3 }),
    album({ id: "solo", title: "甲", seriesId: null, seriesTitle: null, chapterTitle: "甲", updatedAt: 900, imageCount: 40 }),
  ];
  const items = buildPhotoShelfItems(albums, {});
  assert.equal(items.length, 2);

  assert.deepEqual(sortPhotoShelfItems(items, "count", "desc").map((item) => item.id), ["solo", "s1"]);
  assert.deepEqual(sortPhotoShelfItems(items, "count", "asc").map((item) => item.id), ["s1", "solo"]);
  assert.deepEqual(sortPhotoShelfItems(items, "name", "asc").map((item) => item.id), ["solo", "s1"]);
  assert.deepEqual(sortPhotoShelfItems(items, "updated", "desc").map((item) => item.id), ["solo", "s1"]);
});