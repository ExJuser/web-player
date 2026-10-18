import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import {
  createThumbnailCacheId,
  thumbnailCacheVersions,
} from "../shared/thumbnailCacheContract.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));
const constants = await importTsModule(new URL("../src/playerConstants.ts", import.meta.url));

test("客户端槽位 id 与服务端诊断共用同一份缓存键", () => {
  for (const variant of ["standard", "playlist", "resume"]) {
    assert.equal(
      storage.createThumbnailSlotId("global", "root|video.mp4|100|200", variant),
      createThumbnailCacheId("global", "root|video.mp4|100|200", variant),
    );
  }
  assert.match(
    createThumbnailCacheId("global", "video", "standard"),
    new RegExp(`^global\\.${thumbnailCacheVersions.standard}\\.`, "u"),
  );
});

test("playerConstants 的版本号来自 shared 契约，不能再各写一份", () => {
  assert.equal(constants.thumbnailCacheVersion, thumbnailCacheVersions.standard);
  assert.equal(constants.playlistThumbnailCacheVersion, thumbnailCacheVersions.playlist);
  assert.equal(constants.resumeThumbnailCacheVersion, thumbnailCacheVersions.resume);
});
