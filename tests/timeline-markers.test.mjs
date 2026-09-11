import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  clampMarkerRange,
  createDanmakuHeatGradient,
  createDanmakuHeatStrip,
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

test("danmaku heat is downsampled into a fixed number of buckets", () => {
  const comments = [{ time: 0 }, { time: 0.1 }, { time: 5 }, { time: 9.9 }, { time: -1 }, { time: 100 }];
  const strip = createDanmakuHeatStrip(comments, 10, 10);
  assert.equal(strip.bucketCount, 10);
  assert.equal(strip.total, 4, "负时间与超出时长的弹幕被忽略");
  assert.equal(strip.counts[0], 2);
  assert.equal(strip.counts[5], 1);
  assert.equal(strip.counts[9], 1);
  assert.equal(strip.max, 2);
  assert.equal(strip.weights[0], 1, "峰值桶权重为 1");
  assert.ok(strip.weights[5] > 0 && strip.weights[5] < 1, "较少弹幕的桶权重被开方压缩");
  assert.equal(strip.counts.reduce((sum, count) => sum + count, 0), strip.total);
});

test("danmaku heat degrades safely without comments or a duration", () => {
  const empty = createDanmakuHeatStrip(undefined, 600);
  assert.equal(empty.total, 0);
  assert.equal(empty.max, 0);
  assert.equal(empty.counts.length, 200, "默认 200 桶");
  assert.ok(empty.counts.every((count) => count === 0));
  const noDuration = createDanmakuHeatStrip([{ time: 5 }], 0);
  assert.equal(noDuration.total, 0);
});

test("danmaku heat gradient renders one hard stop per bucket and none when empty", () => {
  const strip = createDanmakuHeatStrip([{ time: 1 }, { time: 1 }, { time: 8 }], 10, 4);
  const gradient = createDanmakuHeatGradient(strip);
  assert.match(gradient, /^linear-gradient\(90deg, rgba\(56, 199, 238, /);
  assert.equal(gradient.match(/rgba\(/g).length, 4);
  assert.match(gradient, /25\.000% 50\.000%/);
  assert.equal(createDanmakuHeatGradient(createDanmakuHeatStrip([], 10, 4)), "none");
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
