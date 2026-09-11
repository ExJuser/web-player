import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  computeMarkerDragRange,
  markerDragThresholdPx,
  markerEdgeHitRatio,
  pixelDeltaToTime,
  resolveMarkerDragMode,
} = await importTsModule(new URL("../src/timelineMarkerDrag.ts", import.meta.url));

const baseSession = {
  kind: "highlight",
  id: "h1",
  pointerId: 1,
  startClientX: 100,
  trackWidth: 1000,
  duration: 200,
  initialStart: 40,
  initialEnd: 60,
};

test("drag mode is decided by where the marker was grabbed", () => {
  assert.equal(resolveMarkerDragMode(0, 100), "start");
  assert.equal(resolveMarkerDragMode(28, 100), "start");
  assert.equal(resolveMarkerDragMode(29, 100), "move");
  assert.equal(resolveMarkerDragMode(50, 100), "move");
  assert.equal(resolveMarkerDragMode(71, 100), "move");
  assert.equal(resolveMarkerDragMode(72, 100), "end");
  assert.equal(resolveMarkerDragMode(100, 100), "end");
  assert.equal(resolveMarkerDragMode(-20, 100), "start");
  assert.equal(resolveMarkerDragMode(200, 100), "end");
  assert.equal(resolveMarkerDragMode(10, 0), "move", "非法宽度时退回整体移动");
  assert.equal(markerEdgeHitRatio, 0.28);
  assert.equal(markerDragThresholdPx, 3);
});

test("pixel deltas convert to time through the track width", () => {
  assert.equal(pixelDeltaToTime(100, 1000, 200), 20);
  assert.equal(pixelDeltaToTime(-50, 1000, 200), -10);
  assert.equal(pixelDeltaToTime(100, 0, 200), 0);
  assert.equal(pixelDeltaToTime(Number.NaN, 1000, 200), 0);
});

test("move mode shifts the whole range without changing its span", () => {
  const moved = computeMarkerDragRange({ ...baseSession, mode: "move" }, 20);
  assert.deepEqual(moved, { start: 60, end: 80 });
  const clamped = computeMarkerDragRange({ ...baseSession, mode: "move" }, 1000);
  assert.deepEqual(clamped, { start: 180, end: 200 }, "整段移到片尾时保持跨度");
});

test("edge modes resize one side and keep the minimum span", () => {
  assert.deepEqual(computeMarkerDragRange({ ...baseSession, mode: "start" }, -20), { start: 20, end: 60 });
  assert.deepEqual(computeMarkerDragRange({ ...baseSession, mode: "start" }, 100), { start: 59.8, end: 60 });
  assert.deepEqual(computeMarkerDragRange({ ...baseSession, mode: "end" }, 40), { start: 40, end: 100 });
  assert.deepEqual(computeMarkerDragRange({ ...baseSession, mode: "end" }, -100), { start: 40, end: 40.2 });
  assert.deepEqual(computeMarkerDragRange({ ...baseSession, mode: "end" }, 10000), { start: 40, end: 200 });
});
