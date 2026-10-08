import assert from "node:assert/strict";
import test from "node:test";

import { createPlayerDeferredData, createPlayerStartupData } from "../server/playerDataViews.mjs";

const store = {
  version: 6,
  items: { video: { currentTime: 1 } },
  favorites: ["video"],
  videoRatings: { video: 8 },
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
  videoEditSegments: {},
  embeddedSubtitles: [{ id: "subtitle" }],
  duplicateDetection: {
    scopeKey: "root-a|a.mp4|1024|1\nroot-b|b.mp4|1024|2",
    updatedAt: 100,
    pairs: [{ key: "video-a\u0000video-b", aId: "video-a", bId: "video-b", score: 120, severity: "duplicate", reasons: ["内容指纹一致"] }],
  },
};

test("player startup view excludes deferred player-only data", () => {
  const startup = createPlayerStartupData(store);
  assert.deepEqual(startup.videoTags, store.videoTags);
  assert.deepEqual(startup.preferences, store.preferences);
  assert.equal("embeddedSubtitles" in startup, false);
  assert.equal("duplicateDetection" in startup, false);
});

test("player deferred view excludes mutable startup data", () => {
  const deferred = createPlayerDeferredData(store);
  assert.deepEqual(deferred.embeddedSubtitles, store.embeddedSubtitles);
  assert.deepEqual(deferred.duplicateDetection, store.duplicateDetection);
  assert.equal("videoTags" in deferred, false);
  assert.equal("preferences" in deferred, false);
});
