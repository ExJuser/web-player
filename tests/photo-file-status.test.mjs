import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  cachePhotoDecodeFailure,
  clearAllPhotoDecodeFailures,
  clearPhotoDecodeFailure,
  hasCachedPhotoDecodeFailure,
} = await importTsModule(new URL("../src/photoFileStatus.ts", import.meta.url));

const image = (id, lastModified = 1) => ({ id, name: `${id}.jpg`, relativePath: `${id}.jpg`, size: 1024, lastModified });

test("a decode failure can be cleared so the image gets another chance", () => {
  const photo = image("a");
  cachePhotoDecodeFailure(photo);
  assert.equal(hasCachedPhotoDecodeFailure(photo), true);

  // 之前这里没有任何清理函数：一次瞬时失败会在整个会话里把这张图钉成"已损坏"，
  // 重新进入图集、刷新扫描都无效，只能整页 F5。
  clearPhotoDecodeFailure(photo);
  assert.equal(hasCachedPhotoDecodeFailure(photo), false);
});

test("clearing all failures drops every cached entry", () => {
  cachePhotoDecodeFailure(image("b"));
  cachePhotoDecodeFailure(image("c"));
  clearAllPhotoDecodeFailures();
  assert.equal(hasCachedPhotoDecodeFailure(image("b")), false);
  assert.equal(hasCachedPhotoDecodeFailure(image("c")), false);
});

test("the failure key follows the file version", () => {
  cachePhotoDecodeFailure(image("d", 10));
  assert.equal(hasCachedPhotoDecodeFailure(image("d", 10)), true);
  // 文件被替换过（lastModified 变化）就不该继续沿用旧结论。
  assert.equal(hasCachedPhotoDecodeFailure(image("d", 11)), false);
});
