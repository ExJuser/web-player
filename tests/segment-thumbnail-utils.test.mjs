import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const utils = await importTsModule(new URL("../src/segmentThumbnailUtils.ts", import.meta.url));

test("chooses a frame inside each segment instead of the exact cut point", () => {
  assert.equal(utils.getSegmentThumbnailSeekTime(10, 30), 10.5);
  assert.equal(utils.getSegmentThumbnailSeekTime(10, 10.4), 10.2);
  assert.equal(utils.getSegmentThumbnailSeekTime(-2, 2), 0);
});

test("creates distinct cache and synthetic video identities for segment frames", () => {
  assert.notEqual(
    utils.createSegmentThumbnailKey("global", "segment-a", 10.5),
    utils.createSegmentThumbnailKey("global", "segment-b", 10.5),
  );
  assert.notEqual(
    utils.createSegmentThumbnailVideoId("segment-a", 10.5),
    utils.createSegmentThumbnailVideoId("segment-a", 20.5),
  );
});
