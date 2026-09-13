import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import {
  createAtempoFilter,
  createCastEnhancementPlan,
  createCastPlaybackTranscodeStream,
  createCastTranscodeArgs,
  createFfmpegProgressParser,
  escapeLibplaceboPath,
} from "../server/casting/castPlaybackTranscoder.mjs";

test("builds a realtime speed-adjusted MPEG-TS transcode", () => {
  assert.equal(createAtempoFilter(0.25), "atempo=0.5,atempo=0.5");
  assert.equal(createAtempoFilter(1.5), "atempo=1.5");
  assert.equal(createAtempoFilter(4), "atempo=2,atempo=2");

  const args = createCastTranscodeArgs({ filePath: "movie.mp4", startTime: 42, playbackRate: 1.5 });
  assert.deepEqual(args.slice(0, 8), ["-hide_banner", "-loglevel", "error", "-progress", "pipe:2", "-stats_period", "1", "-ss"]);
  assert.equal(args[args.indexOf("-vf") + 1], "setpts=(PTS-STARTPTS)/1.5");
  assert.equal(args[args.indexOf("-af") + 1], "atempo=1.5");
  assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
  assert.deepEqual(args.slice(-2), ["mpegts", "pipe:1"]);
});

test("selects a bounded enhancement target and rejects unsafe sources", () => {
  assert.deepEqual(createCastEnhancementPlan({ profile: "general", width: 1920, height: 1080, fps: 60 }), {
    available: true,
    profile: "general",
    targetWidth: 2560,
    targetHeight: 1440,
    encoder: "hevc",
    maxrate: "15M",
    bufsize: "30M",
    shaderPath: null,
    shaderCachePath: null,
  });
  assert.equal(createCastEnhancementPlan({ profile: "anime", width: 3840, height: 1620, fps: 30 }).reason, "alreadyAtTarget");
  assert.equal(createCastEnhancementPlan({ profile: "general", width: 1920, height: 1080, pixelFormat: "yuv420p10le" }).reason, "hdrUnsupported");
  assert.equal(createCastEnhancementPlan({ profile: "general", width: 1920, height: 1080, colorTransfer: "smpte2084" }).reason, "hdrUnsupported");
});

test("a remembered receiver limit can force the 1440p enhancement target", () => {
  const plan = createCastEnhancementPlan({
    profile: "general",
    width: 1920,
    height: 1080,
    fps: 24,
    targetHeight: 1440,
    encoder: "hevc",
  });
  assert.equal(plan.targetWidth, 2560);
  assert.equal(plan.targetHeight, 1440);
  assert.equal(plan.maxrate, "15M");
});

test("builds a bounded Vulkan enhancement transcode without shell interpolation", () => {
  const enhance = createCastEnhancementPlan({
    profile: "anime",
    width: 1920,
    height: 1080,
    fps: 24,
    shaderPath: "D:\\app\\assets\\shaders\\anime-s.hook",
    shaderCachePath: "D:\\app\\data\\casting\\shaders\\cast-anime.cache",
  });
  const args = createCastTranscodeArgs({ filePath: "movie.mp4", startTime: 4, playbackRate: 1, enhance });
  const filter = args[args.indexOf("-vf") + 1];
  assert.match(filter, /w=3840:h=2160:force_original_aspect_ratio=decrease:force_divisible_by=2:normalize_sar=true/);
  assert.match(filter, /custom_shader_path='D\\:\/app\/assets\/shaders\/anime-s\.hook'/);
  assert.match(filter, /shader_cache='D\\:\/app\/data\/casting\/shaders\/cast-anime\.cache'/);
  assert.equal(args[args.indexOf("-c:v") + 1], "hevc_nvenc");
  assert.equal(args[args.indexOf("-maxrate") + 1], "25M");
  assert.equal(args[args.indexOf("-init_hw_device") + 1], "vulkan=vk:0");
  assert.equal(escapeLibplaceboPath("D:\\shader files\\a.hook"), "D\\:/shader files/a.hook");
  assert.throws(() => escapeLibplaceboPath("relative.hook"), /must be absolute/);
});

test("the shader cache is only wired in when a server path was resolved", () => {
  const withoutCache = createCastEnhancementPlan({ profile: "general", width: 1920, height: 1080, fps: 24, shaderPath: "D:\\app\\general.hook" });
  const args = createCastTranscodeArgs({ filePath: "movie.mp4", startTime: 0, playbackRate: 1, enhance: withoutCache });
  assert.equal(withoutCache.shaderCachePath, null);
  assert.ok(!args[args.indexOf("-vf") + 1].includes("shader_cache="));
});

test("parses machine-readable ffmpeg progress separately from diagnostics", () => {
  const updates = [];
  const diagnostics = [];
  const parser = createFfmpegProgressParser({
    onProgress: (progress) => updates.push(progress),
    onDiagnostic: (line) => diagnostics.push(line),
  });
  parser.push("frame=120\nfps=60.0\nbitrate=13520.5kbits/s\nspe");
  parser.push("ed=2.01x\nout_time_us=2000000\nprogress=continue\nVulkan device lost\n");
  parser.end();
  assert.deepEqual(updates, [{
    frame: 120,
    fps: 60,
    bitrate: 13520.5,
    speed: 2.01,
    outTimeSeconds: 2,
    state: "continue",
  }]);
  assert.deepEqual(diagnostics, ["Vulkan device lost"]);
});

test("reports progress and one unexpected exit from the transcode process", () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdout.on("error", () => undefined);
  const updates = [];
  const exits = [];
  const handle = createCastPlaybackTranscodeStream(
    { filePath: "movie.mp4", startTime: 0, playbackRate: 1 },
    { spawnImpl: () => child, onProgress: (value) => updates.push(value), onExit: (value) => exits.push(value) },
  );
  child.stderr.write("frame=1\nspeed=1.25x\nprogress=continue\nencoder failed\n");
  child.emit("close", 1, null);
  child.emit("error", new Error("duplicate process error"));
  assert.equal(handle.stream, child.stdout);
  assert.equal(updates[0].speed, 1.25);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].expected, false);
  assert.deepEqual(exits[0].diagnostics, ["encoder failed"]);
});
