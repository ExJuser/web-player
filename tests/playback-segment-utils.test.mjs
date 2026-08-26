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
    { id: "highlight:first", startTime: 5, endTime: 10, tags: [] },
    { id: "highlight:later", startTime: 20, endTime: 25, tags: ["反转"] },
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
    id: "merged:highlight+edit-overlap",
    videoId: "video-1",
    sourceIds: ["highlight", "edit-overlap"],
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
    { id: "highlight:clipped", startTime: 90, endTime: 100 },
  ]);
});
