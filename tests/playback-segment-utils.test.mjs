import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const utils = await importTsModule(new URL("../src/playbackSegmentUtils.ts", import.meta.url));

test("creates sorted playback segments for one source", () => {
  const segments = utils.createPlaybackSegments({
    videoId: "video-1",
    highlights: [
      { id: "later", startTime: 20, endTime: 25, tag: "反转", updatedAt: 1 },
      { id: "first", startTime: 5, endTime: 10, updatedAt: 1 },
    ],
    editSegments: [{ id: "edit", startTime: 1, endTime: 2, updatedAt: 1 }],
    filter: "highlight",
    duration: 100,
  });

  assert.deepEqual(segments.map(({ id, startTime, endTime, tags }) => ({ id, startTime, endTime, tags })), [
    { id: "video-1:highlight:first", startTime: 5, endTime: 10, tags: [] },
    { id: "video-1:highlight:later", startTime: 20, endTime: 25, tags: ["反转"] },
  ]);
  assert.equal(utils.getPlaybackSegmentLabel(segments[0], 0), "高能片段 1");
  assert.equal(utils.getPlaybackSegmentLabel(segments[1], 1), "反转");
});

test("merges overlapping mixed segments and preserves their metadata", () => {
  const segments = utils.createPlaybackSegments({
    videoId: "video-1",
    highlights: [{ id: "highlight", startTime: 10, endTime: 20, tag: "高潮", updatedAt: 1 }],
    editSegments: [
      { id: "edit-overlap", startTime: 18, endTime: 30, updatedAt: 1 },
      { id: "edit-next", startTime: 40, endTime: 45, updatedAt: 1 },
    ],
    filter: "all",
    duration: 100,
  });

  assert.deepEqual(segments[0], {
    id: "video-1:merged:highlight+edit-overlap",
    videoId: "video-1",
    sourceIds: ["highlight", "edit-overlap"],
    highlightIds: ["highlight"],
    sources: ["highlight", "edit"],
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
    editSegments: [],
    filter: "all",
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
      editSegments: [],
    },
    {
      id: "video-b",
      duration: 120,
      highlights: [{ id: "same-id", startTime: 0, endTime: 10, tag: "开场", updatedAt: 1 }],
      editSegments: [{ id: "edit", startTime: 8, endTime: 20, updatedAt: 1 }],
    },
  ], "all");

  assert.deepEqual(segments.map(({ id, videoId, startTime, endTime }) => ({ id, videoId, startTime, endTime })), [
    { id: "video-a:highlight:same-id", videoId: "video-a", startTime: 50, endTime: 60 },
    { id: "video-b:merged:same-id+edit", videoId: "video-b", startTime: 0, endTime: 20 },
  ]);
});
