import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import {
  photoAlbumScanCacheVersion,
  photoAlbumStoreVersion,
  playerStoreVersion,
  schemaVersion,
} from "../server/sqliteStorage.mjs";
import {
  photoExtensions,
  subtitleExtensions,
  videoExtensions,
} from "../server/mediaRoots.mjs";

const clientConstants = await importTsModule(new URL("../src/playerConstants.ts", import.meta.url));
const clientPhotoAlbumStorage = await importTsModule(new URL("../src/photoAlbumStorage.ts", import.meta.url));

function sortedValues(values) {
  return [...values].sort();
}

// 这一组断言守的是"跨端口径不许各写一份"（审计文档 C-4 / D-B15）：
// 这些数字与集合同时写在 src/ 与 server/，任一侧单独改动都不会有编译错误，
// 只会在运行时静默不匹配（最典型的是客户端把自己的版本号与服务端返回的 version 一比，
// 不相等就把整份缓存判废，界面上表现为"缓存永远是空的"且不给任何提示）。

test("player data store version stays in sync with the sqlite store", () => {
  assert.equal(clientConstants.playerDataStoreVersion, playerStoreVersion);
});

test("photo album store version stays in sync on both sides", () => {
  assert.equal(clientConstants.photoAlbumStoreVersion, photoAlbumStoreVersion);
  // 默认存档与 PUT 负载都必须用同一个常量，不能再出现硬编码的 version: 1。
  assert.equal(clientPhotoAlbumStorage.createDefaultPhotoAlbumStore().version, photoAlbumStoreVersion);
});

test("photo album scan cache version stays in sync with the client validator", () => {
  assert.equal(clientPhotoAlbumStorage.photoAlbumScanCacheVersion, photoAlbumScanCacheVersion);
});

test("schema version is pinned to the current migration target", () => {
  // 改这里必须同时给出迁移步骤（审计文档 B-1），所以刻意写死期望值。
  assert.equal(schemaVersion, 10);
});

test("media extension sets stay in sync between src and server", () => {
  assert.deepEqual(sortedValues(clientConstants.VIDEO_EXTENSIONS), sortedValues(videoExtensions));
  assert.deepEqual(sortedValues(clientConstants.SUBTITLE_EXTENSIONS), sortedValues(subtitleExtensions));
  assert.deepEqual(sortedValues(clientConstants.PHOTO_EXTENSIONS), sortedValues(photoExtensions));
});
