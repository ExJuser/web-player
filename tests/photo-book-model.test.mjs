import test from "node:test";
import assert from "node:assert/strict";

import {
  comparePhotoChapterTitles,
  comparePhotoPageNames,
  describePhotoBook,
  groupPhotoBooksIntoSeries,
  isPhotoArchiveName,
  isPhotoPageEntryName,
} from "../shared/photoBookModel.mjs";

test("describePhotoBook：根下一级=系列，第二级=话，第三级及更深压平成一话", () => {
  assert.deepEqual(describePhotoBook({ rootId: "r1", rootLabel: "图库", relativePath: "海边的夏天/第01话" }), {
    kind: "folder",
    relativePath: "海边的夏天/第01话",
    archivePath: null,
    seriesId: "r1|series:海边的夏天",
    seriesTitle: "海边的夏天",
    chapterTitle: "第01话",
  });
  // 更深的目录压到两段：`第01话/第1页` 仍然算作第01话，不会被拆成新的书。
  const deep = describePhotoBook({ rootId: "r1", rootLabel: "图库", relativePath: "海边的夏天/第01话/扫描/高清" });
  assert.equal(deep.seriesTitle, "海边的夏天");
  assert.equal(deep.chapterTitle, "第01话");
});

test("describePhotoBook：压缩包按去掉扩展名的文件名成话", () => {
  const book = describePhotoBook({ rootId: "r2", rootLabel: "漫画", relativePath: "葬送的芙莉莲/第03卷.cbz" });
  assert.equal(book.kind, "archive");
  assert.equal(book.seriesTitle, "葬送的芙莉莲");
  assert.equal(book.chapterTitle, "第03卷");
  assert.equal(book.archivePath, "葬送的芙莉莲/第03卷.cbz");
});

test("describePhotoBook：只在根目录的图集没有系列，自己就是一本", () => {
  const book = describePhotoBook({ rootId: "r3", rootLabel: "下载图", relativePath: "随手拍" });
  assert.equal(book.seriesId, null);
  assert.equal(book.seriesTitle, null);
  assert.equal(book.chapterTitle, "随手拍");
});

test("isPhotoArchiveName / isPhotoPageEntryName：只认图片与两种包，挡掉系统垃圾", () => {
  assert.equal(isPhotoArchiveName("a/b.cbz"), true);
  assert.equal(isPhotoArchiveName("a/b.ZIP"), true);
  assert.equal(isPhotoArchiveName("a/b.rar"), false);
  assert.equal(isPhotoPageEntryName("p/001.jpg"), true);
  assert.equal(isPhotoPageEntryName("p/001.JPEG"), true);
  assert.equal(isPhotoPageEntryName("__MACOSX/._001.jpg"), false);
  assert.equal(isPhotoPageEntryName("p/.DS_Store"), false);
  assert.equal(isPhotoPageEntryName("p/Thumbs.db"), false);
  assert.equal(isPhotoPageEntryName("p/readme.txt"), false);
  assert.equal(isPhotoPageEntryName("p/001"), false);
});

test("页序按自然数比较：第2页排在第10页前，补零与不补零一致", () => {
  const names = ["p10.jpg", "p2.jpg", "p1.jpg"];
  assert.deepEqual([...names].sort(comparePhotoPageNames), ["p1.jpg", "p2.jpg", "p10.jpg"]);
  const padded = ["第010话", "第2话", "第1话"];
  assert.deepEqual([...padded].sort(comparePhotoChapterTitles), ["第1话", "第2话", "第010话"]);
});

test("groupPhotoBooksIntoSeries：同一系列的散话聚成一张卡，单本保持单卡", () => {
  const albums = [
    { id: "a1", title: "第01话", seriesId: "r1|series:夏日", seriesTitle: "夏日", chapterTitle: "第01话", updatedAt: 10, imageCount: 20 },
    { id: "a2", title: "第02话", seriesId: "r1|series:夏日", seriesTitle: "夏日", chapterTitle: "第02话", updatedAt: 30, imageCount: 22 },
    { id: "a3", title: "第10话", seriesId: "r1|series:夏日", seriesTitle: "夏日", chapterTitle: "第10话", updatedAt: 20, imageCount: 18 },
    { id: "b1", title: "单独一本", seriesTitle: "图库", chapterTitle: "单独一本", updatedAt: 40, imageCount: 5 },
  ];
  const cards = groupPhotoBooksIntoSeries(albums);
  assert.equal(cards.length, 2);
  const series = cards.find((card) => card.type === "series");
  assert.equal(series.seriesTitle, "夏日");
  assert.deepEqual(series.chapters.map((album) => album.id), ["a1", "a2", "a3"]);
  assert.equal(series.imageCount, 60);
  assert.equal(series.updatedAt, 30);
  const single = cards.find((card) => card.type === "album");
  assert.equal(single.album.id, "b1");
});

test("groupPhotoBooksIntoSeries：只有一话的系列也出系列卡（后续会补新话）", () => {
  const cards = groupPhotoBooksIntoSeries([
    { id: "a1", title: "第01话", seriesId: "r1|series:新番", seriesTitle: "新番", chapterTitle: "第01话", updatedAt: 1, imageCount: 3 },
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].type, "series");
  assert.equal(cards[0].chapters.length, 1);
});

test("groupPhotoBooksIntoSeries：输入为空时返回空数组", () => {
  assert.deepEqual(groupPhotoBooksIntoSeries([]), []);
});
