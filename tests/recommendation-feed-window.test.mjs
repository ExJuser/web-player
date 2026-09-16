import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { originalEntryTime, resolveSegmentWindow, segmentDurationLabel, segmentTimeFromRatio, viewStateLabel } = await importTsModule(
  new URL("../src/recommendationFeedWindow.ts", import.meta.url),
);

const createItem = (overrides = {}) => ({
  id: "v@0",
  videoId: "v",
  title: "t",
  relativePath: "t.mp4",
  playbackUrl: "/media/t.mp4",
  startTime: 100,
  endTime: 190,
  duration: 1200,
  source: "signals",
  reasons: [],
  tags: [],
  ...overrides,
});

test("resolveSegmentWindow only repositions the unknown-duration cold fallback", () => {
  // 服务端在时长未知时给 startTime=0/duration=0：前端拿到真实时长后要挪开片头。
  assert.deepEqual(resolveSegmentWindow(createItem({ source: "fallback", duration: 0, startTime: 0, endTime: 52 }), 1000), { start: 350, end: 402 });
  // 已经有正式片段时不得改动窗口。
  assert.deepEqual(resolveSegmentWindow(createItem(), 1000), { start: 100, end: 190 });
  assert.deepEqual(resolveSegmentWindow(createItem({ source: "fallback", duration: 600, startTime: 0, endTime: 48 }), 1000), { start: 0, end: 48 });
  assert.deepEqual(resolveSegmentWindow(createItem({ source: "fallback", duration: 0, startTime: 0, endTime: 52 }), 0), { start: 0, end: 52 });
});

test("segmentTimeFromRatio maps the progress bar ratio inside the segment window", () => {
  const item = createItem();
  // 进度条 min/max 是片段窗口的绝对秒数：比例 0/0.5/1 必须落在 100–190 之间。
  assert.equal(segmentTimeFromRatio(item, 1200, 0), 100);
  assert.equal(segmentTimeFromRatio(item, 1200, 0.5), 145);
  assert.equal(segmentTimeFromRatio(item, 1200, 1), 190);
  // 越界比例与非法比例夹到窗口内，不能返回片段之外的时间（否则缩略图槽位被夹死在一侧）。
  assert.equal(segmentTimeFromRatio(item, 1200, -1), 100);
  assert.equal(segmentTimeFromRatio(item, 1200, 4), 190);
  assert.equal(segmentTimeFromRatio(item, 1200, Number.NaN), 100);
  // 刚打开时拿不到 video.duration 的兜底条目：用真实时长修好窗口再换算。
  assert.equal(segmentTimeFromRatio(createItem({ source: "fallback", duration: 0, startTime: 0, endTime: 52 }), 1000, 0.5), 376);
});

test("originalEntryTime keeps context early in the clip and continues from progress later on", () => {
  const item = createItem();
  // 还在片段的引导段里：往前 10 秒进入，保留上下文。
  assert.equal(originalEntryTime(item, true, 102), 90);
  assert.equal(originalEntryTime(item, true, 107), 90);
  // 已经看到片段中段：从当前位置往前 3 秒续看，不逼用户重看整段。
  assert.equal(originalEntryTime(item, true, 160), 157);
  // 非当前条目（还没播到）按片段起点给上下文。
  assert.equal(originalEntryTime(item, false, 160), 90);
  assert.equal(originalEntryTime(item, true, Number.NaN), 90);
  // 片段就在片头时不能给出负数定位。
  assert.equal(originalEntryTime(createItem({ startTime: 5 }), false, 0), 0);
  assert.equal(originalEntryTime(createItem({ startTime: 5 }), true, 40), 37);
});

test("viewStateLabel and segmentDurationLabel stay truthful", () => {
  assert.equal(viewStateLabel(createItem()), "未观看");
  assert.equal(viewStateLabel(createItem({ viewState: "completed" })), "已看完");
  assert.equal(viewStateLabel(createItem({ viewState: "partial", progressCurrentTime: 300, progressDuration: 1200 })), "看到 25%");
  assert.equal(viewStateLabel(createItem({ viewState: "partial" })), "看到中途");
  assert.equal(segmentDurationLabel(100, 145), "约 45 秒");
  assert.equal(segmentDurationLabel(100, 220), "约 2 分钟");
  assert.equal(segmentDurationLabel(100, 250), "约 2 分 30 秒");
});
