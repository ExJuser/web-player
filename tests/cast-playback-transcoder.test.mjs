import assert from "node:assert/strict";
import test from "node:test";

import { createAtempoFilter, createCastTranscodeArgs } from "../server/casting/castPlaybackTranscoder.mjs";

test("builds a realtime speed-adjusted MPEG-TS transcode", () => {
  assert.equal(createAtempoFilter(0.25), "atempo=0.5,atempo=0.5");
  assert.equal(createAtempoFilter(1.5), "atempo=1.5");
  assert.equal(createAtempoFilter(4), "atempo=2,atempo=2");

  const args = createCastTranscodeArgs({ filePath: "movie.mp4", startTime: 42, playbackRate: 1.5 });
  assert.deepEqual(args.slice(0, 8), ["-hide_banner", "-loglevel", "error", "-ss", "42", "-i", "movie.mp4", "-map"]);
  assert.equal(args[args.indexOf("-vf") + 1], "setpts=(PTS-STARTPTS)/1.5");
  assert.equal(args[args.indexOf("-af") + 1], "atempo=1.5");
  assert.deepEqual(args.slice(-2), ["mpegts", "pipe:1"]);
});
