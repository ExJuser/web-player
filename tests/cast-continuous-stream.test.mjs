import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import {
  createCastConcatStreamArgs,
  createCastSegmentCacheId,
  createCastSegmentCutArgs,
  createCastSegmentEnhancementArgs,
  createCastSegmentEnhancementKey,
  createCastSegmentTranscodeArgs,
  createContinuousCastStream,
  decideCastSegmentMode,
  renderConcatList,
} from "../server/casting/castContinuousStream.mjs";

const items = [
  { videoId: "root:a", filePath: "C:\\media\\a.mp4", startTime: 120, endTime: 130 },
  { videoId: "root:b", filePath: "C:\\media\\b.mp4", startTime: 300, endTime: 312 },
];

/** 假探测：默认当成"电视能直接解"的 H.264 + AAC。 */
const probeH264 = async (_filePath, { durationOnly = false } = {}) => (durationOnly ? { duration: 10 } : {
  streams: [
    { codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p", width: 1920, height: 1080, avg_frame_rate: "30000/1001" },
    { codec_type: "audio", codec_name: "aac" },
  ],
  format: { duration: 600, format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
});

/** 假的 ffmpeg 进程：切段时真的写文件（可指定大小），concat 时立刻结束。 */
function createFakeSpawn({ failOn = () => false, segmentBytes = null, concatExitCode = 0, concatError = "" } = {}) {
  const calls = [];
  const spawnImpl = (command, args) => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { setImmediate(() => child.emit("close", 0)); return true; };
    calls.push({ command, args });
    const isConcat = args.includes("concat");
    setImmediate(async () => {
      if (isConcat) {
        if (concatError) child.stderr.write(concatError);
        child.stdout.end();
        child.emit("close", concatExitCode);
        return;
      }
      const output = args.at(-1);
      if (failOn(output)) {
        child.stderr.write("invalid data found");
        child.emit("close", 1);
        return;
      }
      await writeFile(output, segmentBytes === null ? `fake-${path.basename(output)}` : Buffer.alloc(segmentBytes, 0x47));
      child.emit("close", 0);
    });
    return child;
  };
  return { spawnImpl, calls };
}

/**
 * 可控的假 ffmpeg：第 `holdFrom` 次切段开始挂起，直到 `release()` 被调用。
 * 用来验证"后面那段还没切好时，一条流只覆盖已切好的前缀"。
 */
function createGatedSpawn({ holdFrom = 1 } = {}) {
  const calls = [];
  let cutIndex = 0;
  let releaseGate = null;
  const gate = new Promise((resolve) => { releaseGate = resolve; });
  const spawnImpl = (command, args) => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { setImmediate(() => child.emit("close", 0)); return true; };
    calls.push({ command, args });
    const isConcat = args.includes("concat");
    setImmediate(async () => {
      if (isConcat) {
        if (args.at(-1) !== "pipe:1") await writeFile(args.at(-1), "fake-mp4");
        child.stdout.end(); child.emit("close", 0); return;
      }
      cutIndex += 1;
      if (cutIndex > holdFrom) await gate;
      await writeFile(args.at(-1), "fake-segment");
      child.emit("close", 0);
    });
    return child;
  };
  return { spawnImpl, calls, release: () => releaseGate() };
}

const waitFor = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

test("indexed batches include a following segment that becomes ready during the bounded wait", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-batch-"));
  const fake = createGatedSpawn();
  const stream = createContinuousCastStream({ segmentCacheRoot: directory, spawnImpl: fake.spawnImpl,
    probeSegment: probeH264, batchWaitMs: 1000 });
  try {
    await stream.plan(items);
    await stream.waitForSegment(0);
    const pending = stream.prepareMedia();
    setTimeout(() => fake.release(), 150);
    const prepared = await pending;
    assert.deepEqual(prepared.indices, [0, 1]);
    assert.equal(prepared.endIndex, 2);
    await prepared.stop();
  } finally {
    fake.release();
    await stream.close();
    await rm(directory, { recursive: true, force: true });
  }
});

const waitForAsync = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};

test("builds cut, transcode and concat arguments for a continuous idle stream", () => {
  const cut = createCastSegmentCutArgs({ filePath: "C:\\media\\a.mkv", startTime: 120, endTime: 130, outputPath: "C:\\cache\\seg.ts" });
  assert.deepEqual(cut, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", "120", "-t", "10.000", "-i", "C:\\media\\a.mkv",
    "-map", "0:v:0", "-map", "0:a:0?",
    "-c", "copy", "-avoid_negative_ts", "make_zero",
    "-muxdelay", "0", "-muxpreload", "0",
    "-f", "mpegts", "C:\\cache\\seg.ts",
  ]);
  assert.ok(cut.includes("-c") && cut.at(-3) === "-f" && cut.at(-2) === "mpegts");
  const concat = createCastConcatStreamArgs({ listPath: "list.txt" });
  assert.deepEqual(concat.slice(0, 6), ["-hide_banner", "-loglevel", "error", "-f", "concat", "-safe"]);
  assert.equal(concat.at(-1), "pipe:1");
  assert.equal(renderConcatList(["C:\\a\\1.ts", "C:\\b\\it's.ts"]), "ffconcat version 1.0\nfile 'C:\\a\\1.ts'\nfile 'C:\\b\\it'\\''s.ts'\n");
  assert.notEqual(createCastSegmentCacheId("root:a", 1, 2), createCastSegmentCacheId("root:a", 1, 3));
});

test("only H.264 8bit with AAC/MP3 audio may be stream-copied into the shared TS", () => {
  const probe = (video, audio = { codec_type: "audio", codec_name: "aac" }) => ({ streams: [video, audio].filter(Boolean) });
  // H.264 + AAC 是电视能直接解的口径，才能和别的段共处一条 TS。
  assert.equal(decideCastSegmentMode(probe({ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" })).mode, "copy");
  assert.equal(decideCastSegmentMode(probe({ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }, { codec_type: "audio", codec_name: "mp3" })).mode, "copy");
  assert.equal(decideCastSegmentMode(probe({ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }, null)).mode, "copy", "没有音轨也能直接 copy");
  // 混进 HEVC 会让 concat 解复用器按第一段的 H.264 解释它，整条流都会坏掉。
  const hevc = decideCastSegmentMode(probe({ codec_type: "video", codec_name: "hevc", pix_fmt: "yuv420p", height: 1080 }));
  assert.equal(hevc.mode, "transcode");
  assert.match(hevc.reason, /hevc/);
  assert.equal(decideCastSegmentMode(probe({ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p10le" })).mode, "transcode");
  assert.equal(decideCastSegmentMode(probe({ codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }, { codec_type: "audio", codec_name: "flac" })).mode, "transcode");
  assert.equal(decideCastSegmentMode(probe(null)).mode, "transcode");

  const transcode = createCastSegmentTranscodeArgs({
    filePath: "C:\\media\\a.mkv", startTime: 120, endTime: 130, outputPath: "C:\\cache\\seg.ts",
    probe: { streams: [{ codec_type: "video", codec_name: "hevc", pix_fmt: "yuv420p", height: 2160, avg_frame_rate: "60000/1001" }] },
  });
  assert.equal(transcode.at(-1), "C:\\cache\\seg.ts");
  assert.ok(transcode.includes("libx264") && transcode.includes("aac"), "不兼容段要转成 H.264 + AAC");
  assert.equal(transcode[transcode.indexOf("-vf") + 1], "scale=-2:1080,fps=30", "4K 高帧率要降到电视更稳的口径");
  assert.equal(createCastSegmentTranscodeArgs({ filePath: "a", startTime: 0, endTime: 5, outputPath: "o", probe: null }).includes("-vf"), false);
});

test("cuts segments on demand, reuses cached files and concats the ready prefix", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl, calls } = createFakeSpawn();
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 2000 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true, "起点段必须先切好");
    assert.equal(stream.segmentState(0), "ready");
    assert.equal(stream.durationOf(0), 10, "切片实际时长用于时间轴换算");
    assert.ok(await waitFor(() => stream.segmentState(1) === "ready"));
    const concat = await stream.run({ index: 0 });
    assert.ok(concat.stream, "应起一条连续流");
    assert.deepEqual(concat.indices, [0, 1]);
    assert.equal(concat.endIndex, 2, "队列里的段全部切好时，一条流覆盖到队尾");
    const concatCall = calls.find((call) => call.args.includes("concat"));
    const listPath = concatCall.args[concatCall.args.indexOf("-i") + 1];
    assert.equal(path.relative(cacheRoot, listPath).startsWith(".."), false,
      "连续投屏的清单和临时媒体也必须放在配置的数据目录内");
    const list = await readFile(listPath, "utf8");
    assert.match(list, /ffconcat version 1\.0/);
    assert.equal(list.split("\n").filter((line) => line.startsWith("file ")).length, 2, "已切好的段都要在列表里");
    await concat.stop();

    const cutCount = calls.filter((call) => !call.args.includes("concat")).length;
    assert.equal(cutCount, 2, "两段各切一次");
    const again = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 2000 });
    await again.plan(items);
    assert.equal((await again.waitForSegment(1)).ok, true, "缓存里的段直接复用");
    assert.equal(again.segmentState(1), "ready");
    assert.equal(calls.filter((call) => !call.args.includes("concat")).length, cutCount, "复用缓存不应再切");
    await again.close();
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("cache pruning does not delete a segment claimed by a starting cast run", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl } = createFakeSpawn({ segmentBytes: 2000 });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl,
    probeSegment: probeH264, maxCacheBytes: 1500 });
  try {
    await stream.plan([items[0]]);
    const run = await stream.run({ index: 0 });
    const currentPath = path.join(cacheRoot, createCastSegmentCacheId(items[0].videoId, items[0].startTime, items[0].endTime));
    assert.equal(await readFile(currentPath).then(() => true, () => false), true,
      "清理不能在 concat 起流期间删除已经声明使用的片段");
    await run.stop();
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("a run stops at the first segment that is not cut yet instead of listing a missing file", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl, release } = createGatedSpawn({ holdFrom: 1 });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 2000 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true);
    // 第二段还在切：列表里绝不能出现读不到的文件（ffmpeg 遇到会直接结束整条流）。
    const run = await stream.run({ index: 0 });
    assert.deepEqual(run.indices, [0]);
    assert.equal(run.endIndex, 1, "流的终点就是第一段没切好的位置");
    await run.stop();
    release();
    assert.ok(await waitFor(() => stream.segmentState(1) === "ready"));
    const resumed = await stream.run({ index: 1 });
    assert.deepEqual(resumed.indices, [1], "就绪后从终点接着开新流");
    await resumed.stop();
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("transcodes a segment whose codec the TV cannot decode", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl, calls } = createFakeSpawn();
  const hevcProbe = async (_filePath, { durationOnly = false } = {}) => (durationOnly ? { duration: 10 } : {
    streams: [
      { codec_type: "video", codec_name: "hevc", pix_fmt: "yuv420p", height: 1080, avg_frame_rate: "30000/1001" },
      { codec_type: "audio", codec_name: "aac" },
    ],
  });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: hevcProbe, readyTimeoutMs: 2000 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true);
    const cutCall = calls.find((call) => !call.args.includes("concat"));
    assert.ok(cutCall.args.includes("libx264"), "HEVC 段切段时就要转码，不能塞进 H.264 的连续流");
    assert.equal(stream.status()[0].mode, "transcode");
    assert.match(stream.status()[0].detail, /已转码/);
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("prunes the segment cache by total bytes so it cannot fill the disk", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  // 每段 2000 字节、上限 1500 字节：上一次投屏留下的缓存必须被清掉，正在用的段不能被清掉。
  const first = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn({ segmentBytes: 2000 }).spawnImpl,
    probeSegment: probeH264, readyTimeoutMs: 2000, maxCacheBytes: 1500,
  });
  try {
    await first.plan(items);
    assert.equal((await first.waitForSegment(0)).ok, true);
    assert.ok(await waitFor(() => first.segmentState(1) === "ready"));
    await first.close();
    assert.ok(await waitForAsync(async () => (await readdir(cacheRoot)).length === 0), "会话结束后超上限的旧缓存要被清掉");

    const second = createContinuousCastStream({
      segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn({ segmentBytes: 2000 }).spawnImpl,
      probeSegment: probeH264, readyTimeoutMs: 2000, maxCacheBytes: 1500,
    });
    try {
      await second.plan([items[0]]);
      assert.equal((await second.waitForSegment(0)).ok, true);
      // 正在投屏的段被清理删掉的话，concat 列表里就会出现读不到的文件，整条流会直接结束。
      const currentPath = path.join(cacheRoot, createCastSegmentCacheId(items[0].videoId, items[0].startTime, items[0].endTime));
      assert.equal(await readFile(currentPath).then(() => true, () => false), true, "正在使用的段不能被清理删掉");
    } finally {
      await second.close();
    }
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("does not start a stream when its first segment cannot be cut, and leaves no half-written file", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl } = createFakeSpawn({ failOn: (output) => String(output).endsWith(".ts.part") });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 1500 });
  try {
    await stream.plan(items);
    const result = await stream.run({ index: 0 });
    assert.equal(result.failed, true);
    assert.match(result.reason, /invalid data found|无法切出/);
    assert.equal(stream.segmentState(0), "failed");
    assert.deepEqual(await readdir(cacheRoot), [], "半截文件不能留在缓存里");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("keeps a failed cut out of the cache so it can never be reused as a segment", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl } = createFakeSpawn({ failOn: (output) => String(output).endsWith(".ts.part") });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 1500 });
  try {
    await stream.plan([items[0]]);
    await stream.waitForSegment(0);
    assert.deepEqual(await readdir(cacheRoot), [], "没有产出就不能被当成缓存段复用");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("a hung cut times out instead of blocking the whole cutting pipeline", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  // 第一个切段进程永远不结束（挂住的转码/卡住的磁盘）：它必须被超时收掉，
  // 后面的段照常切出来，否则整晚的队列都会停在"还没切好"。
  let spawned = 0;
  const spawnImpl = (command, args) => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { setImmediate(() => child.emit("close", 0)); return true; };
    const isConcat = args.includes("concat");
    spawned += 1;
    const hang = !isConcat && spawned === 1;
    setImmediate(async () => {
      if (isConcat) { child.stdout.end(); child.emit("close", 0); return; }
      if (hang) return;
      await writeFile(args.at(-1), "fake-segment");
      child.emit("close", 0);
    });
    return child;
  };
  const stream = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 3000, cutTimeoutMs: 200,
  });
  try {
    await stream.plan(items);
    const hung = await stream.waitForSegment(0);
    assert.equal(hung.ok, false, "挂住的切段不能算就绪");
    assert.match(hung.reason, /切段超时/);
    assert.equal(stream.segmentState(0), "failed");
    // 只认这一段自己的半截文件：流水线此刻正在切后面那一段，它的 `.part` 存在是正常的。
    const hungPart = path.join(cacheRoot, `${createCastSegmentCacheId(items[0].videoId, items[0].startTime, items[0].endTime)}.part`);
    assert.equal(await readFile(hungPart).then(() => true, () => false), false, "超时留下的半截文件要被清掉");
    assert.equal((await stream.waitForSegment(1)).ok, true, "流水线不能被挂住的进程卡死");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("keeps the reason ffmpeg gave when the continuous stream breaks, so it can be reported", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl } = createFakeSpawn({ concatExitCode: 1, concatError: "Impossible to open 'seg.ts'\n" });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, probeSegment: probeH264, readyTimeoutMs: 2000 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true);
    const run = await stream.run({ index: 0 });
    run.stream.on("error", () => undefined);
    let reported = [];
    assert.ok(await waitFor(() => { reported = stream.takeStreamErrors(); return reported.length > 0; }), "中断原因要能被上层取走");
    assert.match(reported[0].detail, /Impossible to open/);
    assert.deepEqual(stream.takeStreamErrors(), [], "取走一次之后不要再重复上报");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 挂机连续流增强：档位签名、统一编码口径、队列定档、不可增强段的排除。
// ---------------------------------------------------------------------------

/** 增强模板（会话级）：档位 + 编码器 + 着色器；目标尺寸留给队列定档。 */
const generalTemplate = {
  available: true,
  profile: "general",
  encoder: "hevc",
  maxrate: "15M",
  bufsize: "30M",
  shaderPath: null,
  shaderCachePath: null,
};

/** 已定档的增强计划（切段参数与缓存键测试用）。 */
const generalPlan = { ...generalTemplate, targetWidth: 2560, targetHeight: 1440 };
/** 2160p 档：缓存键要按"真正会用的计划"算，码率上限也属于签名的一部分。 */
const general4kPlan = { ...generalTemplate, targetWidth: 3840, targetHeight: 2160, maxrate: "25M", bufsize: "50M" };

/** 可指定每部影片参数的假探测：默认 1080p30 H.264 + AAC。 */
function createProbeByFile(overrides = {}) {
  return async (filePath, { durationOnly = false } = {}) => {
    if (durationOnly) return { duration: 10 };
    const video = { codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p", height: 1080, width: 1920, avg_frame_rate: "30/1", ...(overrides[filePath] || {}) };
    return { streams: [video, { codec_type: "audio", codec_name: "aac" }], format: { duration: 600 } };
  };
}

const enhanceArgsOf = (calls, index = 0) => calls.filter((call) => !call.args.includes("concat"))[index].args;

test("an enhancement profile changes the segment cache key so a plain segment can never join an enhanced stream", () => {
  assert.equal(createCastSegmentEnhancementKey(null), "none");
  assert.equal(createCastSegmentCacheId("root:a", 0, 10, "none"), createCastSegmentCacheId("root:a", 0, 10));
  const hevc = createCastSegmentEnhancementKey(generalPlan);
  const h264 = createCastSegmentEnhancementKey({ ...generalPlan, encoder: "h264" });
  const fourK = createCastSegmentEnhancementKey(general4kPlan);
  const shader = createCastSegmentEnhancementKey({ ...generalPlan, shaderPath: "C:\\s\\a.hook" });
  assert.equal(new Set([hevc, h264, fourK, shader]).size, 4, "档位/编码器/尺寸/着色器都要进签名");
  assert.notEqual(createCastSegmentCacheId("root:a", 0, 10, hevc), createCastSegmentCacheId("root:a", 0, 10, "none"));
  assert.notEqual(createCastSegmentCacheId("root:a", 0, 10, hevc), createCastSegmentCacheId("root:a", 0, 10, h264));
  // 签名从真正的切段参数里派生：改码率上限（或滤镜/预设/cq/GOP）就必须换签名，
  // 否则旧口径的片段会被复用进新的增强流——这正是最难查的一类坏流。
  assert.notEqual(createCastSegmentEnhancementKey({ ...generalPlan, maxrate: "25M", bufsize: "50M" }), hevc, "码率上限变了，缓存键也要变");
  assert.equal(createCastSegmentEnhancementKey({ ...generalPlan }), hevc, "同一份计划必须得到同一个签名");
});

test("enhanced cuts share codec, GOP, SAR and audio so one TS stays decodable", () => {
  const base = { filePath: "C:\\media\\a.mp4", startTime: 0, endTime: 10, outputPath: "C:\\tmp\\a.ts", enhance: generalPlan, fps: 30 };
  const args = createCastSegmentEnhancementArgs(base);
  const vf = args[args.indexOf("-vf") + 1];
  assert.match(vf, /libplacebo=w=2560:h=1440/);
  assert.match(vf, /force_original_aspect_ratio=decrease/);
  assert.match(vf, /normalize_sar=true/);
  assert.match(vf, /setsar=1$/);
  assert.ok(!vf.includes("setpts"), "切段不该带倍速的 setpts");
  assert.deepEqual(args.slice(args.indexOf("-c:v"), args.indexOf("-c:v") + 2), ["-c:v", "hevc_nvenc"]);
  assert.equal(args[args.indexOf("-g") + 1], "60", "GOP 按源帧率统一");
  assert.deepEqual(args.slice(args.indexOf("-profile:v"), args.indexOf("-profile:v") + 2), ["-profile:v", "main"]);
  assert.deepEqual(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2), ["-c:a", "aac"]);
  assert.equal(args[args.indexOf("-ac") + 1], "2");
  assert.equal(args[args.indexOf("-ar") + 1], "48000");
  assert.ok(args.includes("-forced-idr") && args.includes("-no-scenecut"));
  assert.ok(args.includes("-progress"), "切段进度要能解析，增强的可见性靠它");

  const sixty = createCastSegmentEnhancementArgs({ ...base, fps: 60 });
  assert.equal(sixty[sixty.indexOf("-g") + 1], "120");
  const h264 = createCastSegmentEnhancementArgs({ ...base, enhance: { ...generalPlan, encoder: "h264" } });
  assert.equal(h264[h264.indexOf("-c:v") + 1], "h264_nvenc");
  assert.equal(h264[h264.indexOf("-profile:v") + 1], "high");
});

test("an enhanced queue is transcoded uniformly instead of stream-copying the H.264 segments", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const fake = createFakeSpawn();
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl: fake.spawnImpl, probeSegment: probeH264, readyTimeoutMs: 3000 });
  try {
    const summary = await stream.plan(items, { enhance: generalTemplate });
    assert.equal(summary.enhanceActive, true);
    assert.equal(summary.planned, 2);
    assert.equal((await stream.waitForSegment(0)).ok, true);
    assert.equal((await stream.waitForSegment(1)).ok, true);
    assert.deepEqual(stream.status().map((entry) => entry.mode), ["enhance", "enhance"], "整条流必须同一种编码，不能 copy 混进来");
    assert.ok(stream.status().every((entry) => entry.enhanced === true));
    const args = enhanceArgsOf(fake.calls);
    assert.ok(args.includes("-init_hw_device"));
    assert.match(args[args.indexOf("-vf") + 1], /hwupload,libplacebo=w=3840:h=2160/, "增强段走 libplacebo 链（1080p30 队列 → 2160p 档）");
    assert.ok(!args.includes("-c") || !args.includes("copy"), "增强段绝不能带 -c copy");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("the session decides one target box from the highest frame rate in the queue", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const items = [
    { videoId: "root:a", filePath: "C:\\media\\a.mp4", startTime: 0, endTime: 10 },
    { videoId: "root:b", filePath: "C:\\media\\b.mp4", startTime: 0, endTime: 10 },
  ];
  const stream = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000,
    // 队列里只要有一段是 60fps 源，整条流都按 1440p 档走（4K 60fps 的码率是硬约束）。
    probeSegment: createProbeByFile({ "C:\\media\\b.mp4": { avg_frame_rate: "60/1" } }),
  });
  const slowOnly = createContinuousCastStream({
    segmentCacheRoot: path.join(cacheRoot, "slow"), spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000,
    probeSegment: createProbeByFile(),
  });
  try {
    const mixed = await stream.plan(items, { enhance: generalTemplate });
    assert.equal(mixed.targetHeight, 1440);
    assert.equal(mixed.targetWidth, 2560);
    assert.equal(mixed.eligible, 2);
    const slow = await slowOnly.plan(items, { enhance: generalTemplate });
    assert.equal(slow.targetHeight, 2160);
    assert.equal(slow.targetWidth, 3840);
    for (const entry of stream.status()) assert.equal(entry.enhanced, true);
  } finally {
    await stream.close();
    await slowOnly.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("HDR and 10-bit segments are excluded from an enhanced stream with a visible reason", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const items = [
    { videoId: "root:hdr", filePath: "C:\\media\\hdr.mp4", startTime: 0, endTime: 10, title: "HDR 片源" },
    { videoId: "root:a", filePath: "C:\\media\\a.mp4", startTime: 0, endTime: 10, title: "普通片源" },
  ];
  const stream = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000,
    probeSegment: createProbeByFile({ "C:\\media\\hdr.mp4": { codec_name: "hevc", pix_fmt: "yuv420p10le" } }),
  });
  try {
    const summary = await stream.plan(items, { enhance: generalTemplate });
    assert.equal(summary.enhanceActive, true, "还有可增强的段就应该继续增强");
    assert.deepEqual(summary.ineligible.map((entry) => entry.reason), ["hdrUnsupported"]);
    assert.equal(stream.segmentState(0), "failed");
    assert.match(stream.status()[0].detail, /HDR\/10-bit/);
    assert.equal(stream.usableIndex(0), 1, "起点落在不可增强段上时要顺延");
    assert.equal(stream.usableIndex(1), 1);
    const started = await stream.run({ index: 0 });
    assert.equal(started.firstIndex, 1, "实际起流位置要如实返回，时间轴按它铺");
    assert.deepEqual(started.indices, [1]);
    await started.stop();

    // 整条队列都不可增强时，摘要必须说明原因，让上层退回无增强连续流。
    const allHdr = createContinuousCastStream({
      segmentCacheRoot: path.join(cacheRoot, "all"), spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000,
      probeSegment: createProbeByFile({ "C:\\media\\hdr.mp4": { codec_name: "hevc", pix_fmt: "yuv420p10le" } }),
    });
    const none = await allHdr.plan([items[0]], { enhance: generalTemplate });
    assert.equal(none.enhanceActive, false);
    assert.equal(none.enhanceReason, "hdrUnsupported");
    await allHdr.close();
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("an override shifts the cut window of one segment without moving the queue index", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const fake = createFakeSpawn();
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl: fake.spawnImpl, probeSegment: probeH264, readyTimeoutMs: 3000 });
  try {
    await stream.plan(items, { enhance: generalTemplate, overrides: { 0: { startTime: 6.5 } } });
    assert.equal((await stream.waitForSegment(0)).ok, true);
    const args = enhanceArgsOf(fake.calls);
    assert.equal(args[args.indexOf("-ss") + 1], "6.5", "换档续播要从观众当前所在位置接着切");
    assert.equal(args[args.indexOf("-t") + 1], "123.500", "片段窗口跟着起点缩短（原窗口 120–130）");
    assert.equal(stream.status().length, 2, "队列下标与队列项仍一一对应");
    assert.equal(enhanceArgsOf(fake.calls, 1)[enhanceArgsOf(fake.calls, 1).indexOf("-ss") + 1], "300", "改起点只作用于被指定的那一段");
    const overriddenFiles = await readdir(cacheRoot);
    const overrideKey = createCastSegmentEnhancementKey(general4kPlan);
    assert.ok(
      overriddenFiles.includes(createCastSegmentCacheId(items[0].videoId, 6.5, items[0].endTime, overrideKey)),
      "改写后的起点要落到自己的缓存产物上",
    );

    // 同一个片段窗口没有 override 时是另一份缓存产物：起点不同就不能复用。
    const plainRoot = path.join(cacheRoot, "plain");
    const plain = createContinuousCastStream({ segmentCacheRoot: plainRoot, spawnImpl: createFakeSpawn().spawnImpl, probeSegment: probeH264, readyTimeoutMs: 3000 });
    await plain.plan(items, { enhance: generalTemplate });
    await plain.waitForSegment(0);
    const plainFiles = await readdir(plainRoot);
    await plain.close();
    assert.ok(!plainFiles.includes(createCastSegmentCacheId(items[0].videoId, 6.5, items[0].endTime, overrideKey)), "起点不同必须落到不同的缓存文件");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("a flaky queue probe is retried once instead of silently dropping the segment", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const probe = createProbeByFile();
  const attempts = new Map();
  const stream = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000,
    probeSegment: async (filePath, options) => {
      const count = (attempts.get(filePath) ?? 0) + 1;
      attempts.set(filePath, count);
      // 单次 ffprobe 抖动：第一次失败、重试成功。被判出局的段在本会话里不会再被切到，
      // 所以这里不重试就等于把一个能播的片段永久丢掉。
      if (filePath === items[0].filePath && count === 1) throw new Error("ffprobe 超时");
      return probe(filePath, options);
    },
  });
  try {
    const summary = await stream.plan(items, { enhance: generalTemplate });
    assert.equal(summary.enhanceActive, true);
    assert.deepEqual(summary.ineligible, [], "一次探测抖动不该让整段被排除");
    assert.equal(stream.status()[0].state, "pending", "重试成功后这一段要照常切");
    assert.equal((await stream.waitForSegment(0)).ok, true);
    assert.equal(attempts.get(items[0].filePath), 2, "同一个文件只重试一次");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("queue probing is bounded and reports progress so the UI can show done/total", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const items = [
    { videoId: "root:a", filePath: "C:\\media\\a.mp4", startTime: 0, endTime: 10 },
    { videoId: "root:a2", filePath: "C:\\media\\a.mp4", startTime: 20, endTime: 30 },
    { videoId: "root:b", filePath: "C:\\media\\b.mp4", startTime: 0, endTime: 10 },
  ];
  let probes = 0;
  const probe = createProbeByFile();
  const progress = [];
  const stream = createContinuousCastStream({
    segmentCacheRoot: cacheRoot, spawnImpl: createFakeSpawn().spawnImpl, readyTimeoutMs: 3000, enhanceProbeConcurrency: 2,
    probeSegment: async (filePath, options) => { probes += 1; return probe(filePath, options); },
    onEnhancePrepare: (entry) => progress.push(entry),
  });
  try {
    await stream.plan(items, { enhance: generalTemplate });
    assert.equal(probes, 2, "同一部影片的多个片段只探测一次");
    assert.deepEqual(progress.map((entry) => entry.done), [1, 2]);
    assert.ok(progress.every((entry) => entry.total === 2 && entry.phase === "probe"));
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});
