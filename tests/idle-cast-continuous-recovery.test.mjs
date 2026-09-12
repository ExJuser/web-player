import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastService } from "../server/casting/castService.mjs";

const mediaNames = ["a.mp4", "b.mp4", "c.mp4"];
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 假连续流：`run` 只把 `indicesFor` 给出的那些下标交出去，
 * 用来模拟"后面那段还没切好/还在转码"时一条流只能覆盖已切好的前缀。
 */
function createFakeStream(record, { indicesFor, segmentSeconds = 10, status = () => [], takeStreamErrors = () => [] } = {}) {
  return () => ({
    async plan(items) { record.items = items; },
    async waitForSegment() { return { ok: true }; },
    async run({ index }) {
      const indices = indicesFor(index);
      record.runs.push(index);
      record.runIndices.push(indices);
      const stream = new PassThrough();
      stream.end(Buffer.alloc(1024, 0x47));
      return {
        stream,
        stop: async () => { record.stops += 1; },
        firstIndex: index,
        endIndex: Math.min(Math.max(...indices) + 1, record.items.length),
        indices,
      };
    },
    segmentState() { return "ready"; },
    isReady() { return true; },
    durationOf() { return segmentSeconds; },
    status,
    takeStreamErrors,
  });
}

/** 电视端最小替身：只记命令，播放位置由用例直接摆。 */
function createTransport(calls, position) {
  return {
    async setMedia(media) { calls.media.push(media.url); calls.duration = media.durationSeconds; calls.contentType = media.contentType; },
    async play() { calls.play += 1; },
    async pause() { calls.pause += 1; },
    async stop() { calls.stop += 1; },
    async seek() {},
    async getStatus() { return position.status ?? "PLAYING"; },
    async getPosition() { return { currentTime: position.current, duration: 0 }; },
    async getVolume() { return null; },
    async setVolume(volume) { (calls.volumes ??= []).push(volume); },
  };
}

async function createHarness({ items, indicesFor, segmentSeconds = 10, status, takeStreamErrors, indexed = false }) {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-recov-"));
  await Promise.all(mediaNames.map((name) => writeFile(path.join(directory, name), "media")));
  const record = { runs: [], runIndices: [], stops: 0, items: [] };
  const calls = { media: [], play: 0, pause: 0, stop: 0 };
  const position = { current: 0 };
  let clock = 1_000_000;
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 20,
    now: () => clock,
    createContinuousStream: () => {
      const stream = createFakeStream(record, { indicesFor, segmentSeconds, status, takeStreamErrors })();
      if (indexed) stream.prepareMedia = async ({ index }) => {
        record.runs.push(index);
        return { filePath: path.join(directory, mediaNames[index]), contentType: "video/mp4", durationSeconds: segmentSeconds,
          indices: [index], endIndex: index + 1, stop: async () => { record.stops += 1; } };
      };
      return stream;
    },
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => createTransport(calls, position),
  });
  await service.discover();
  const session = await service.createSession({ deviceId: "tv", idleQueue: items });
  /**
   * 电视来拉流：网关懒起流，这里把**新的**媒体 URL 拉干，触发真正的 run()。
   * 同一个 URL 再拉一次会被当成"电视重连"（网关会重新起流），所以只拉新出现的 URL。
   */
  let drainedUrl = null;
  const drainMedia = async () => {
    const url = calls.media.at(-1);
    if (!url || url === drainedUrl) return;
    drainedUrl = url;
    const response = await fetch(url);
    await response.arrayBuffer();
  };
  /** 同一 URL 再拉一次 = 电视重连，用来验证重连语义。 */
  const reconnectMedia = async () => {
    const url = calls.media.at(-1);
    if (!url) return;
    const response = await fetch(url);
    await response.arrayBuffer();
  };
  await drainMedia();
  /** 每次换流都会换一条媒体 URL；电视要真的来拉流才有 run()，所以每一步都得把新 URL 拉干。 */
  const pump = async () => { await settle(40); await drainMedia(); await settle(40); await drainMedia(); };
  return {
    directory, record, calls, service, session, position, pump, reconnectMedia,
    /** 摆一个播放位置并让心跳跑几轮（用于产生"位置动了"）。 */
    report: async (nextPosition) => { position.current = nextPosition; await pump(); },
    /** 只推进时钟：位置不动，用来触发看门狗 / 越过换流冷却窗口。 */
    advance: async (ms) => { clock += ms; await pump(); },
    getSession: () => service.getSession(session.id),
    cleanup: async () => { await service.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

const queue = (count) => Array.from({ length: count }, (_unused, index) => ({
  videoId: `root:${mediaNames[index]}`, rootId: "root", relativePath: mediaNames[index], title: `第${index + 1}部`,
  duration: 1000, startTime: index * 10, endTime: index * 10 + 10,
}));

test("continuous idle volume, pause and play commands do not call the per-segment queue controller", async () => {
  for (const indexed of [false, true]) {
    const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60, indexed });
    try {
      const command = (payload) => harness.service.command(harness.session.id, payload);
      for (const volume of [0.6, 0.55, 0]) {
        const session = await command({ command: "setVolume", volume });
        assert.equal(session.volume, volume);
        assert.equal(session.state, "casting");
        assert.equal(session.idle.paused, false);
      }
      assert.equal((await command({ command: "pause" })).idle.paused, true);
      const paused = await command({ command: "setVolume", volume: 0.4 });
      assert.equal(paused.state, "paused", "调音量不能恢复播放");
      assert.equal(paused.idle.paused, true);
      assert.equal((await command({ command: "play" })).idle.paused, false);
      await harness.pump();
      const session = await harness.getSession();
      assert.equal(session.state, "casting");
      assert.equal(session.idle.failureCount, 0);
      assert.deepEqual(harness.calls.volumes, [0.6, 0.55, 0, 0.4]);
      assert.deepEqual(harness.record.runs, [0], "调音量及暂停/继续不能重开媒体");
    } finally { await harness.cleanup(); }
  }
});

test("casts the prepared indexed file and advances using the actual prepared prefix", async () => {
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index], segmentSeconds: 20, indexed: true });
  try {
    assert.equal(harness.calls.contentType, "video/mp4");
    assert.equal(harness.calls.duration, 20);
    const url = harness.calls.media.at(-1);
    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.headers.get("content-length"), "5");
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    const range = await fetch(url, { headers: { Range: "bytes=1-3" } });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), "edi");
    assert.deepEqual(harness.record.runs, [0], "探测与 Range 请求不能重开或重置媒体");
    await harness.report(19.5);
    assert.deepEqual(harness.record.runs, [0, 1]);
    assert.equal(harness.calls.stop, 0, "正常换批次不主动停止电视");
    assert.equal(harness.record.stops, 1, "新媒体切换成功后释放旧批次");
    const session = await harness.getSession();
    assert.equal(session.idle.index, 1);
    assert.equal(session.idle.failureCount, 0);
  } finally { await harness.cleanup(); }
});

test("a playing TV that always reports zero uses an estimated server clock without format failures", async () => {
  const harness = await createHarness({ items: queue(3), indicesFor: () => [0, 1, 2], segmentSeconds: 60 });
  try {
    assert.equal(harness.calls.duration, 180, "时长传到电视");
    await harness.pump();
    await harness.advance(30000);
    let session = await harness.getSession();
    assert.equal(session.currentTime, 30);
    assert.equal(session.idle.failureCount, 0);
    assert.match(session.continuousReason, /估算/);
    assert.deepEqual(harness.record.runs, [0]);
    harness.position.status = "PAUSED_PLAYBACK";
    await harness.pump();
    await harness.advance(30000);
    assert.equal((await harness.getSession()).currentTime, 30, "暂停不累计");
    harness.position.status = "PLAYING";
    await harness.pump();
    await harness.advance(35000);
    session = await harness.getSession();
    assert.equal(session.idle.index, 1, "按服务端进度跨片段");
    assert.equal(session.idle.failureCount, 0);
    await harness.report(15);
    session = await harness.getSession();
    assert.equal(session.currentTime, 15, "恢复回报后以设备进度为准，不把估算差值计入累计");
    await harness.advance(30000);
    assert.equal((await harness.getSession()).idle.failureCount, 1, "有效位置停滞仍能发现");
  } finally { await harness.cleanup(); }
});

test("zero progress while stopped or transitioning is not treated as confirmed playback", async () => {
  for (const status of ["STOPPED", "TRANSITIONING"]) {
    const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60 });
    try {
      harness.position.status = status;
      await harness.pump();
      await harness.advance(30000);
      const session = await harness.getSession();
      assert.equal(session.idle.failureCount, 1);
      assert.doesNotMatch(session.idle.failures[0].reason, /格式/);
    } finally { await harness.cleanup(); }
  }
});

test("a continuous stream error is recorded and disables the estimated clock", async () => {
  let errors = [];
  const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60,
    takeStreamErrors: () => { const result = errors; errors = []; return result; } });
  try {
    await harness.pump();
    errors.push({ index: 0, detail: "invalid input" });
    await harness.pump();
    assert.match((await harness.getSession()).idle.failures[0].reason, /连续流中断：invalid input/);
    await harness.advance(30000);
    assert.equal((await harness.getSession()).idle.failureCount, 2, "真实出流错误仍会触发恢复");
  } finally { await harness.cleanup(); }
});

test("a run that ends before the queue does continues from the next segment without counting a failure", async () => {
  // 每条流只覆盖一段：模拟"后面那段还在转码"，服务端要换流接上，而不是判定播放失败。
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index], segmentSeconds: 20 });
  try {
    assert.deepEqual(harness.record.runs, [0], "起流从第一段开始");
    await harness.report(19.5);
    assert.deepEqual(harness.record.runs, [0, 1], "一条流播到尽头就从下一段接着开新流");
    await harness.advance(6000);
    assert.deepEqual(harness.record.runs, [0, 1, 2]);
    let session = await harness.getSession();
    assert.equal(session.idle.round, 1, "队列没走完不算新一轮");
    assert.equal(session.idle.failureCount, 0, "换流不是播放失败");
    assert.deepEqual(session.idle.failures, []);
    assert.equal(session.idle.index, 2, "界面上的「正在播哪一段」跟着新流走");

    await harness.advance(6000);
    assert.deepEqual(harness.record.runs, [0, 1, 2, 0], "走到队尾才回绕到开头");
    session = await harness.getSession();
    assert.equal(session.idle.round, 2);
    assert.equal(session.idle.failureCount, 0);
  } finally {
    await harness.cleanup();
  }
});

test("keeps a run on the already-cut prefix when the next segment is not ready yet", async () => {
  const harness = await createHarness({
    items: queue(3),
    // 第一条流只交出前两段：终点段还没切好，服务端不该把它算失败，也不该提前回绕。
    indicesFor: (index) => (index === 0 ? [0, 1] : [index]),
  });
  try {
    assert.deepEqual(harness.record.runIndices[0], [0, 1], "一条流只覆盖已切好的前缀");
    await harness.report(19.5);
    assert.deepEqual(harness.record.runs, [0, 2], "从终点段接着开新流，而不是回绕到第一段");
    const session = await harness.getSession();
    assert.equal(session.idle.failureCount, 0);
    assert.equal(session.idle.round, 1);
  } finally {
    await harness.cleanup();
  }
});

test("a stall is attributed to the segment the TV is actually on, not to the cross-stream cumulative position", async () => {
  const harness = await createHarness({
    items: queue(2),
    indicesFor: (index) => Array.from({ length: 2 - index }, (_unused, offset) => index + offset),
  });
  try {
    // 电视先报 15 秒（第二段），再掉回 1.5 秒：跨流累计位置会被推高，但归因必须看本条流的位置。
    await harness.report(15);
    await harness.report(1.5);
    await harness.advance(30000);
    let session = await harness.getSession();
    assert.equal(session.idle.failureCount, 1);
    assert.equal(session.idle.failures[0].title, "第1部", "停在 1.5 秒就是第一段卡住，不能记到第二段头上");

    await harness.advance(30000);
    session = await harness.getSession();
    assert.equal(session.idle.failures[1].title, "第2部", "重开流之后从下一段接着算");
  } finally {
    await harness.cleanup();
  }
});

test("a device reconnect resumes the stream at the segment it was on and is reported, not hidden", async () => {
  const harness = await createHarness({
    items: queue(3),
    // 一条流覆盖整条队列：重连时"从当前片段接着播"和"从头再播"才能区分开。
    indicesFor: () => [0, 1, 2],
  });
  try {
    assert.deepEqual(harness.record.runs, [0]);
    // 播到第二段中间，然后电视重连同一条 URL。
    await harness.report(15);
    await harness.reconnectMedia();
    await harness.pump();
    assert.deepEqual(harness.record.runs, [0, 1], "重连要从当前所在的第二段接着起流，而不是回到第一段");
    const session = await harness.getSession();
    assert.equal(session.idle.consecutiveFailures, 0, "重连不是播放失败");
    assert.equal(session.idle.failureCount, 1, "重连要有记录，别让电视端只剩一句猜出来的原因");
    assert.match(session.idle.failures[0].reason, /重新连接/);
    assert.equal(session.idle.failures[0].title, "第2部");
  } finally {
    await harness.cleanup();
  }
});

test("three consecutive failures really pause the cast instead of restarting it silently", async () => {
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index] });
  try {
    await harness.report(1.5);
    for (const expected of [1, 2, 3]) {
      await harness.advance(30000);
      const session = await harness.getSession();
      assert.equal(session.idle.consecutiveFailures, expected);
    }
    const paused = await harness.getSession();
    assert.equal(paused.idle.paused, true, "界面上的「已暂停」必须是真的暂停");
    assert.equal(harness.calls.pause, 1, "连续三次失败要真的 pause 电视");
    const runsWhenPaused = harness.record.runs.length;
    await harness.advance(60000);
    assert.equal(harness.record.runs.length, runsWhenPaused, "暂停后不能再偷偷重开流继续播");
    assert.equal((await harness.getSession()).idle.paused, true);

    // 用户点重试：清掉连续失败计数并重开流。
    const retried = await harness.service.command(harness.session.id, { command: "idleRetry" });
    await harness.pump();
    assert.equal(retried.idle.paused, false, "重试后恢复播放状态");
    assert.equal(retried.idle.consecutiveFailures, 0);
    assert.equal(harness.record.runs.length, runsWhenPaused + 1, "重试要重开一条流");
  } finally {
    await harness.cleanup();
  }
});
