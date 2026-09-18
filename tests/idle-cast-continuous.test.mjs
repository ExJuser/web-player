import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastService } from "../server/casting/castService.mjs";

/** 假连续流：不跑 ffmpeg，只回放固定字节，用来验证服务端编排与位置换算。 */
function createFakeContinuousStream(record) {
  return () => ({
    async plan(items) { record.items = items; },
    async waitForSegment() { return { ok: true }; },
    async run({ index }) {
      record.runs.push(index);
      const stream = new PassThrough();
      stream.end(Buffer.alloc(4096, 0x47));
      return { stream, stop: async () => { record.stops += 1; } };
    },
  });
}

test("continuous idle cast serves the whole queue through one media URL", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-cont-"));
  await Promise.all(["a.mp4", "b.mp4"].map((name) => writeFile(path.join(directory, name), "media")));
  const record = { runs: [], stops: 0, items: [] };
  const calls = [];
  const position = { current: 0 };
  const transport = {
    async setMedia(media) { calls.push(["media", media.url]); },
    async play() { calls.push(["play"]); },
    async pause() { calls.push(["pause"]); },
    async stop() { calls.push(["stop"]); },
    async seek(time) { calls.push(["seek", time]); },
    async getStatus() { return "PLAYING"; },
    async getPosition() { return { currentTime: position.current, duration: 0 }; },
    async getVolume() { return null; },
    async setVolume() {},
  };
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 20,
    createContinuousStream: createFakeContinuousStream(record),
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => transport,
  });
  const items = [
    { videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 100, startTime: 10, endTime: 20 },
    { videoId: "root:b", rootId: "root", relativePath: "b.mp4", title: "b", duration: 100, startTime: 30, endTime: 45 },
  ];
  try {
    await service.discover();
    const created = await service.createSession({ deviceId: "tv", idleQueue: items });
    assert.equal(created.idle.continuous, true, "挂机投屏应走连续流");
    assert.equal(created.duration, 25, "总时长应是队列各段之和（10 + 15）");
    const mediaCalls = calls.filter(([name]) => name === "media");
    assert.equal(mediaCalls.length, 1, "整条队列只 SetAVTransportURI 一次");
    assert.match(mediaCalls[0][1], /\.ts$/);
    assert.equal(calls.some(([name]) => name === "seek"), false, "连续流不需要补 Seek");
    assert.deepEqual(record.runs, [], "电视没来拉流前不起 ffmpeg");
    assert.equal(path.extname(record.items[0].filePath), ".mp4", "队列项应带上本机真实路径");

    // 电视来拉流：网关懒起流，直接拿到码流。
    const response = await fetch(mediaCalls[0][1]);
    assert.equal(response.status, 200);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, 4096);
    assert.equal(body[0], 0x47);
    assert.deepEqual(record.runs, [0], "起流从队列第一段开始");

    // 位置映射：25 秒的流，第 12 秒落在第二段的第 2 秒。
    position.current = 12;
    await new Promise((resolve) => setTimeout(resolve, 80));
    const polled = await service.getSession(created.id);
    assert.equal(polled.idle.index, 1, "位置落在第二段");
    assert.equal(polled.idle.elapsed, 2);
    assert.equal(polled.videoId, "root:b");
    assert.equal(polled.title, "b");

    // 跳过：重开一条流。当前在最后一段，跳过等于回到第一段。
    const skipped = await service.command(created.id, { command: "idleSkip" });
    assert.equal(skipped.idle.index, 0);
    assert.equal(record.runs.at(-1), 0, "跳过时重开流，起点是队列里的下一段（此处回绕到第一段）");
    assert.equal(record.stops, 1, "重开前要停掉旧流");
    assert.equal(calls.filter(([name]) => name === "stop").length, 0, "换媒体不能主动让电视退回停止状态");

    // 队列播完接着从头挂：电视端换了一条流，界面位置跟着新流归零，不会停在末尾。
    position.current = 24;
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(record.runs.at(-1), 0, "播到队列末尾要重新从头起流");
    const wrapped = await service.getSession(created.id);
    assert.equal(wrapped.idle.round, 2, "回绕后轮次加一");
    assert.equal(wrapped.idle.index, 0, "回绕后重新从第一段算起");
    assert.equal(wrapped.currentTime, 0, "新流的已播位置从 0 重新计（回绕窗口内忽略旧读数）");

    // 停止投屏：收掉会话与连续流（第二次没被电视拉起来，所以停止次数仍是上一轮那次）。
    await service.stopSession(created.id);
    assert.equal(record.stops, 1, "停止投屏要把还在跑的连续流收掉，且不重复停");
    await assert.rejects(service.getSession(created.id), /投屏会话不存在/);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("indexed continuous cast returns a stoppable connecting session while the first batch is prepared", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-connecting-"));
  await writeFile(path.join(directory, "a.mp4"), "media");
  let releasePreparation;
  const preparation = new Promise((resolve) => { releasePreparation = resolve; });
  let closed = false;
  const stream = {
    async plan() {},
    status() { return [{ index: 0, state: "pending" }]; },
    async waitForSegment() {
      await preparation;
      return closed ? { ok: false, reason: "投屏已停止" } : { ok: true };
    },
    async prepareMedia() { throw new Error("停止准备后不应继续封装"); },
    async close() { closed = true; releasePreparation(); },
  };
  const gateway = {
    async start() {},
    registerStream() { return { id: "placeholder" }; },
    register() { return { id: "prepared" }; },
    getUrl(token) { return `http://127.0.0.1/${token.id}`; },
    revoke() {},
    extend() {},
    async close() {},
  };
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    createContinuousStream: () => stream,
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000 }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => ({ async stop() {} }),
  });
  try {
    await service.discover();
    const created = await Promise.race([
      service.createSession({ deviceId: "tv", idleQueue: [{ videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 100, startTime: 10, endTime: 20 }] }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("创建接口不应等待首批封装")), 100)),
    ]);
    assert.equal(created.state, "connecting");
    assert.equal(created.idle.preparedSegments, 0);
    assert.equal(created.idle.plannedSegments, 1);
    const snapshot = await service.getSession(created.id);
    assert.equal(snapshot.state, "connecting", "读取准备状态也不能等待首批封装");
    const stopped = await service.stopSession(created.id);
    assert.equal(stopped.ok, true);
    assert.equal(closed, true, "停止连接中的会话要立即中断切段器");
  } finally {
    releasePreparation();
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("falls back to per-segment casting without ffmpeg", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-fallback-"));
  await writeFile(path.join(directory, "a.mp4"), "media");
  let continuousCalls = 0;
  const service = createCastService({
    compatibleMediaRoot: directory,
    hasFfmpeg: async () => false,
    createContinuousStream: () => { continuousCalls += 1; return null; },
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000 }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => ({ async setMedia() {}, async play() {}, async pause() {}, async stop() {}, async seek() {}, async getStatus() { return "PLAYING"; }, async getPosition() { return { currentTime: 10, duration: 100 }; } }),
    gateway: { async start() {}, register() { return { id: "token" }; }, getUrl() { return "http://127.0.0.1/token"; }, revoke() {}, extend() {}, async close() {} },
  });
  try {
    await service.discover();
    const created = await service.createSession({ deviceId: "tv", idleQueue: [{ videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 100, startTime: 10, endTime: 20 }] });
    assert.equal(created.idle.continuous, undefined, "没有 ffmpeg 时回退逐段投屏");
    assert.equal(continuousCalls, 0, "回退时不应创建连续流");
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
