import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const utils = await importTsModule(new URL("../src/playbackSegmentUtils.ts", import.meta.url));

test("creates sorted playback segments from highlights", () => {
  const segments = utils.createPlaybackSegments({
    videoId: "video-1",
    highlights: [
      { id: "later", startTime: 20, endTime: 25, tag: "反转", updatedAt: 1 },
      { id: "first", startTime: 5, endTime: 10, updatedAt: 1 },
    ],
    duration: 100,
  });

  assert.deepEqual(segments.map(({ id, startTime, endTime, tags }) => ({ id, startTime, endTime, tags })), [
    { id: "video-1:highlight:first", startTime: 5, endTime: 10, tags: [] },
    { id: "video-1:highlight:later", startTime: 20, endTime: 25, tags: ["反转"] },
  ]);
  assert.equal(utils.getPlaybackSegmentLabel(segments[0], 0), "高能片段 1");
  assert.equal(utils.getPlaybackSegmentLabel(segments[1], 1), "反转");
});

test("merges overlapping highlight segments and preserves their metadata", () => {
  const segments = utils.createPlaybackSegments({
    videoId: "video-1",
    highlights: [
      { id: "first", startTime: 10, endTime: 20, tag: "高潮", updatedAt: 1 },
      { id: "overlap", startTime: 18, endTime: 30, updatedAt: 1 },
      { id: "next", startTime: 40, endTime: 45, updatedAt: 1 },
    ],
    duration: 100,
  });

  assert.deepEqual(segments[0], {
    id: "video-1:merged:first+overlap",
    videoId: "video-1",
    highlightIds: ["first", "overlap"],
    startTime: 10,
    endTime: 30,
    tags: ["高潮"],
  });
  assert.equal(utils.getPlaybackSegmentLabel(segments[0], 0), "高潮");
  assert.equal(segments.length, 2);
});

test("drops invalid ranges and clips segment ends to the video duration", () => {
  const segments = utils.createPlaybackSegments({
    videoId: "video-1",
    highlights: [
      { id: "invalid", startTime: -1, endTime: 10, updatedAt: 1 },
      { id: "past-end", startTime: 120, endTime: 130, updatedAt: 1 },
      { id: "clipped", startTime: 90, endTime: 110, updatedAt: 1 },
    ],
    duration: 100,
  });

  assert.deepEqual(segments.map(({ id, startTime, endTime }) => ({ id, startTime, endTime })), [
    { id: "video-1:highlight:clipped", startTime: 90, endTime: 100 },
  ]);
});

test("creates a library queue in video order without merging across videos", () => {
  const segments = utils.createLibraryPlaybackSegments([
    {
      id: "video-a",
      duration: 60,
      highlights: [{ id: "same-id", startTime: 50, endTime: 60, tag: "片尾", updatedAt: 1 }],
    },
    {
      id: "video-b",
      duration: 120,
      highlights: [{ id: "same-id", startTime: 0, endTime: 10, tag: "开场", updatedAt: 1 }],
    },
  ]);

  assert.deepEqual(segments.map(({ id, videoId, startTime, endTime }) => ({ id, videoId, startTime, endTime })), [
    { id: "video-a:highlight:same-id", videoId: "video-a", startTime: 50, endTime: 60 },
    { id: "video-b:highlight:same-id", videoId: "video-b", startTime: 0, endTime: 10 },
  ]);
});
