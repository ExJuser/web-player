import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  moveMarkerRange,
  percentOfDuration,
  resizeMarkerRange,
  timelineMinMarkerSpan,
} = await importTsModule(new URL("../src/timelineMarkers.ts", import.meta.url));

test("percentOfDuration clamps and tolerates invalid durations", () => {
  assert.equal(percentOfDuration(30, 120), 25);
  assert.equal(percentOfDuration(-5, 120), 0);
  assert.equal(percentOfDuration(500, 120), 100);
  assert.equal(percentOfDuration(10, 0), 0);
  assert.equal(percentOfDuration(Number.NaN, 120), 0);
});

test("range helpers move and resize within the video duration", () => {
  assert.deepEqual(moveMarkerRange({ start: 10, end: 20, duration: 100, deltaTime: 5 }), { start: 15, end: 25 });
  assert.deepEqual(moveMarkerRange({ start: 90, end: 95, duration: 100, deltaTime: 30 }), { start: 95, end: 100 });
  assert.deepEqual(moveMarkerRange({ start: 2, end: 5, duration: 100, deltaTime: -30 }), { start: 0, end: 3 });

  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "start", deltaTime: -4 }), { start: 6, end: 20 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "start", deltaTime: 50 }), { start: 19.8, end: 20 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: 50 }), { start: 10, end: 70 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: -50 }), { start: 10, end: 10.2 });
  assert.ok(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: -500 }).end - resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: -500 }).start >= timelineMinMarkerSpan - 1e-9);
});

