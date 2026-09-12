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
  createContinuousCastStream,
  renderConcatList,
} from "../server/casting/castContinuousStream.mjs";

const items = [
  { videoId: "root:a", filePath: "C:\\media\\a.mp4", startTime: 120, endTime: 130 },
  { videoId: "root:b", filePath: "C:\\media\\b.mp4", startTime: 300, endTime: 312 },
];

/** 假的 ffmpeg 进程：切段时真的写文件（可指定大小），concat 时立刻结束。 */
function createFakeSpawn({ failOn = () => false, segmentBytes = null } = {}) {
  const calls = [];
  const spawnImpl = (command, args) => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { setImmediate(() => child.emit("close", 0)); return true; };
    calls.push({ command, args });
    const isConcat = args.includes("concat");
    setImmediate(async () => {
      if (isConcat) { child.stdout.end(); child.emit("close", 0); return; }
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

const waitFor = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

const waitForAsync = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
};

test("builds cut and concat arguments for a continuous idle stream", () => {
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

test("cuts segments on demand, reuses cached files and concats from the requested index", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl, calls } = createFakeSpawn();
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, readyTimeoutMs: 2000 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true, "起点段必须先切好");
    assert.equal(stream.segmentState(0), "ready");
    const concat = await stream.run({ index: 0 });
    assert.ok(concat.stream, "应起一条连续流");
    const concatCall = calls.find((call) => call.args.includes("concat"));
    const listPath = concatCall.args[concatCall.args.indexOf("-i") + 1];
    const list = await readFile(listPath, "utf8");
    assert.match(list, /ffconcat version 1\.0/);
    assert.equal(list.split("\n").filter((line) => line.startsWith("file ")).length, 2, "整条队列都要在列表里");
    await concat.stop();

    // 后台串行切段会把后续段也切好，第二次 plan 直接复用缓存，不再开 ffmpeg。
    assert.ok(await waitFor(() => stream.segmentState(1) === "ready"));
    const cutCount = calls.filter((call) => !call.args.includes("concat")).length;
    assert.equal(cutCount, 2, "两段各切一次");
    const again = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, readyTimeoutMs: 2000 });
    await again.plan(items);
    assert.equal((await again.waitForSegment(1)).ok, true, "缓存里的段直接复用");
    assert.equal(again.segmentState(1), "ready");
    assert.equal(calls.filter((call) => !call.args.includes("concat")).length, cutCount, "复用缓存不应再切");
    await again.close();
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("prunes the segment cache by total bytes so it cannot fill the disk", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  // 每段 2000 字节、上限 1500 字节：两段都切完之后必须只留得下一段。
  const { spawnImpl } = createFakeSpawn({ segmentBytes: 2000 });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, readyTimeoutMs: 2000, maxCacheBytes: 1500 });
  try {
    await stream.plan(items);
    assert.equal((await stream.waitForSegment(0)).ok, true);
    assert.ok(await waitFor(() => stream.segmentState(1) === "ready"));
    assert.ok(await waitForAsync(async () => (await readdir(cacheRoot)).length <= 1));
    assert.ok((await readdir(cacheRoot)).length <= 1, "超出字节上限要清理最旧的段");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("does not start a stream when its first segment cannot be cut", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "cast-seg-"));
  const { spawnImpl } = createFakeSpawn({ failOn: (output) => String(output).endsWith(".ts") });
  const stream = createContinuousCastStream({ segmentCacheRoot: cacheRoot, spawnImpl, readyTimeoutMs: 1500 });
  try {
    await stream.plan(items);
    const result = await stream.run({ index: 0 });
    assert.equal(result.failed, true);
    assert.match(result.reason, /invalid data found|无法切出/);
    assert.equal(stream.segmentState(0), "failed");
  } finally {
    await stream.close();
    await rm(cacheRoot, { recursive: true, force: true });
  }
});
