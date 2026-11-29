import test from "node:test";
import assert from "node:assert/strict";

import { importTsModule } from "./importTsModule.mjs";

const { buildPhotoResumeItems, buildPhotoShelfItems, shelfItemCoverAlbums } = await importTsModule(new URL("../src/photoShelf.ts", import.meta.url));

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
