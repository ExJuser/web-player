import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import {
  createThumbnailCacheId,
  thumbnailCacheVersions,
} from "../shared/thumbnailCacheContract.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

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
