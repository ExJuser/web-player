import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { createNextPhotoAlbumProgress, formatPhotoAlbumProgress } = await importTsModule(
  new URL("../src/photoAlbumStorage.ts", import.meta.url),
);

test("opening an album no longer clears the finished flag", () => {
  const finished = { imageIndex: 9, updatedAt: 1, completed: true };
  // openPhotoAlbum 会带着 completed=false 写进度；只是打开图集不能把"已读完"改回未读完。
  const afterOpen = createNextPhotoAlbumProgress(finished, 9, false, 1000);
  assert.equal(afterOpen.completed, true, "只读动作不得抹掉已读完");
  assert.equal(afterOpen.imageIndex, 9);
  assert.equal(afterOpen.updatedAt, 1000);
});

test("going back a page keeps the finished flag", () => {
  const finished = { imageIndex: 9, updatedAt: 1, completed: true };
  const afterBack = createNextPhotoAlbumProgress(finished, 8, false, 2000);
  assert.equal(afterBack.completed, true);
  assert.equal(afterBack.imageIndex, 8);
});

test("reaching the last page or pressing mark-read sets the flag", () => {
  const untouched = undefined;
  assert.equal(createNextPhotoAlbumProgress(untouched, 9, true).completed, true);
  assert.equal(createNextPhotoAlbumProgress({ imageIndex: 3, updatedAt: 1, completed: false }, 3, false).completed, false);
});

test("index is normalised for the progress label", () => {
  const negative = createNextPhotoAlbumProgress(undefined, -4, false);
  assert.equal(negative.imageIndex, 0);
  assert.equal(formatPhotoAlbumProgress({ id: "a", imageCount: 10 }, { a: negative }), "看到 1 / 10");
  assert.equal(
    formatPhotoAlbumProgress({ id: "a", imageCount: 10 }, { a: { imageIndex: 9, updatedAt: 1, completed: true } }),
    "已读完",
  );
  assert.equal(formatPhotoAlbumProgress({ id: "a", imageCount: 10 }, {}), "未开始");
});
