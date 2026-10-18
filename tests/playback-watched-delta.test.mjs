import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const deltaModule = await importTsModule(new URL("../src/playbackWatchedDelta.ts", import.meta.url));

function resolve(overrides = {}) {
  return deltaModule.resolvePlaybackWatchedDelta({
    previousTime: 100,
    nextTime: 105,
    previousWallTime: 1_000,
    wallTime: 6_000,
    playbackRate: 1,
    ...overrides,
  });
}

test("accepts normal forward playback", () => {
  assert.equal(resolve(), 5);
  assert.equal(resolve({ nextTime: 101.5, wallTime: 2_500 }), 1.5);
});

test("accepts fast playback by scaling the expected content delta", () => {
  assert.equal(resolve({ nextTime: 120, playbackRate: 4 }), 20);
  assert.equal(resolve({ nextTime: 115, playbackRate: 3 }), 15);
});

test("accepts a throttled background tab instead of dropping the whole gap", () => {
  assert.equal(resolve({ nextTime: 160, wallTime: 61_000 }), 60);
});

test("rejects forward and backward seeks", () => {
  assert.equal(resolve({ nextTime: 130 }), null);
  assert.equal(resolve({ nextTime: 90 }), null);
});

test("falls back to the old ten-second rule without a wall clock", () => {
  assert.equal(resolve({ previousWallTime: null, nextTime: 110 }), 10);
  assert.equal(resolve({ previousWallTime: null, nextTime: 120 }), null);
});

test("treats an invalid rate or negative wall delta as the conservative fallback", () => {
  assert.equal(resolve({ playbackRate: 0, nextTime: 105 }), 5);
  assert.equal(resolve({ wallTime: 500, nextTime: 105 }), 5);
  assert.equal(resolve({ wallTime: 500, nextTime: 120 }), null);
});
