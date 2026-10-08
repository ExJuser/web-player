import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  clampMarkerRange,
  createEditSegmentMarkers,
  createHighlightMarkers,
  getMarkerLabelParts,
  moveMarkerRange,
  percentOfDuration,
  resizeMarkerRange,
  sortTimelineMarkers,
  timelineMinMarkerSpan,
} = await importTsModule(new URL("../src/timelineMarkers.ts", import.meta.url));

test("percentOfDuration clamps and tolerates invalid durations", () => {
  assert.equal(percentOfDuration(30, 120), 25);
  assert.equal(percentOfDuration(-5, 120), 0);
  assert.equal(percentOfDuration(500, 120), 100);
  assert.equal(percentOfDuration(10, 0), 0);
  assert.equal(percentOfDuration(Number.NaN, 120), 0);
});

test("range helpers clamp to the video duration and keep a minimum span", () => {
  assert.deepEqual(clampMarkerRange({ start: -10, end: 5, duration: 100 }), { start: 0, end: 5 });
  assert.deepEqual(clampMarkerRange({ start: 99.99, end: 100, duration: 100 }), { start: 99.8, end: 100 });
  assert.deepEqual(clampMarkerRange({ start: 40, end: 30, duration: 100 }), { start: 30, end: 40 }, "端点反了就交换");
  assert.deepEqual(clampMarkerRange({ start: 10, end: 10, duration: 100 }), { start: 10, end: 10.2 });
  assert.equal(clampMarkerRange({ start: 5, end: 20, duration: 100 }).end - clampMarkerRange({ start: 5, end: 20, duration: 100 }).start >= timelineMinMarkerSpan, true);

  assert.deepEqual(moveMarkerRange({ start: 10, end: 20, duration: 100, deltaTime: 5 }), { start: 15, end: 25 });
  assert.deepEqual(moveMarkerRange({ start: 90, end: 95, duration: 100, deltaTime: 30 }), { start: 95, end: 100 });
  assert.deepEqual(moveMarkerRange({ start: 2, end: 5, duration: 100, deltaTime: -30 }), { start: 0, end: 3 });

  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "start", deltaTime: -4 }), { start: 6, end: 20 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "start", deltaTime: 50 }), { start: 19.8, end: 20 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: 50 }), { start: 10, end: 70 });
  assert.deepEqual(resizeMarkerRange({ start: 10, end: 20, duration: 100, edge: "end", deltaTime: -50 }), { start: 10, end: 10.2 });
});

test("highlight and edit markers are normalized and sorted by start time", () => {
  const highlights = createHighlightMarkers([
    { id: "h2", startTime: 80, endTime: 90, tag: "  打斗  ", updatedAt: 1 },
    { id: "h1", startTime: 10, endTime: 20, updatedAt: 1 },
    { id: "bad", startTime: Number.NaN, endTime: 5, updatedAt: 1 },
  ]);
  assert.deepEqual(highlights.map((marker) => marker.id), ["h1", "h2"]);
  assert.equal(highlights[0].label, "高能片段 1");
  assert.equal(highlights[1].label, "打斗");
  assert.equal(highlights[1].tag, "打斗");
  assert.equal(highlights[1].kind, "highlight");

  const edits = createEditSegmentMarkers([
    { id: "e1", startTime: 40, endTime: 30, updatedAt: 2 },
  ]);
  assert.deepEqual(edits, [{ id: "e1", kind: "edit", start: 30, end: 40, label: "剪辑片段 1" }]);
  assert.deepEqual(createHighlightMarkers(undefined), []);
  assert.deepEqual(createEditSegmentMarkers(undefined), []);
});

test("markers sort by start time and describe their source", () => {
  const markers = sortTimelineMarkers([
    { id: "b", kind: "edit", start: 50, end: 60, label: "剪辑片段 1" },
    { id: "a", kind: "ai", start: 10, end: 20, label: "主角走进教室", inferred: true },
    { id: "c", kind: "highlight", start: 10, end: 12, label: "高能片段 1" },
  ]);
  assert.deepEqual(markers.map((marker) => marker.id), ["c", "a", "b"]);
  assert.deepEqual(getMarkerLabelParts({ id: "a", kind: "ai", start: 1, label: "文本", inferred: true }), { primary: "文本", secondary: "AI 推断" });
  assert.deepEqual(getMarkerLabelParts({ id: "b", kind: "highlight", start: 1, label: "高能片段 1" }), { primary: "高能片段 1", secondary: "高能" });
  assert.deepEqual(getMarkerLabelParts({ id: "c", kind: "edit", start: 1, label: "剪辑片段 1" }), { primary: "剪辑片段 1", secondary: "剪辑" });
});
