import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { finishPendingRequest, trackPendingRequest } = await importTsModule(new URL("../src/RecommendationFeedSection.tsx", import.meta.url));

test("finishing a stale recommendation request keeps newer requests pending", () => {
  const pending = new Set();
  assert.equal(trackPendingRequest(pending, 1), 1);
  assert.equal(trackPendingRequest(pending, 2), 2);
  assert.equal(finishPendingRequest(pending, 1), 1);
  assert.deepEqual([...pending], [2]);
  assert.equal(finishPendingRequest(pending, 2), 0);
});
