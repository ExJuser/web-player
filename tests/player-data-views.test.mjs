import assert from "node:assert/strict";
import test from "node:test";

import { createPlayerDeferredData, createPlayerStartupData } from "../server/playerDataViews.mjs";

const store = {
  version: 6,
  items: { video: { currentTime: 1 } },
  favorites: ["video"],
  videoComments: { video: "good" },
  videoTags: { video: ["tag"] },
  actorProfiles: {},
  actorTagDefinitions: {},
  videoActorOverrides: {},
  videoStats: {},
  watchActivity: {},
  tagMergeDecisions: {},
  preferences: { playlistSortMode: "size" },
  settings: { theme: "dark" },
  metadata: { id: "global" },
  videoHighlights: { video: [{ id: "highlight" }] },
};

test("player startup view excludes deferred player-only data", () => {
  const startup = createPlayerStartupData(store);
  assert.deepEqual(startup.videoTags, store.videoTags);
  assert.deepEqual(startup.preferences, store.preferences);
  assert.equal("videoHighlights" in startup, false);
  // 评分已改成只读的刮削派生数据，startup 载荷里不再有 videoRatings。
  assert.equal("videoRatings" in startup, false);
  assert.equal(
    "videoRatings" in createPlayerStartupData({ ...store, videoRatings: { video: 8 } }),
    false,
    "老库残留的 videoRatings 也不能混进 startup 载荷",
  );
});

test("player deferred view excludes mutable startup data", () => {
  const deferred = createPlayerDeferredData(store);
  assert.deepEqual(deferred.videoHighlights, store.videoHighlights);
  assert.equal("videoTags" in deferred, false);
  assert.equal("preferences" in deferred, false);
});
