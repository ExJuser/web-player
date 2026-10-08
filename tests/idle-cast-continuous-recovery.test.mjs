import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastService } from "../server/casting/castService.mjs";
import { waitForCastSession } from "./helpers/waitForCastSession.mjs";

const mediaNames = ["a.mp4", "b.mp4", "c.mp4"];
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 假连续流：`run` 只把 `indicesFor` 给出的那些下标交出去，
 * 用来模拟"后面那段还没切好/还在转码"时一条流只能覆盖已切好的前缀。
 */
function createFakeStream(record, { indicesFor, segmentSeconds = 10, status = () => [], takeStreamErrors = () => [], segmentState = () => "ready", isReady = () => true } = {}) {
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
    segmentState,
    isReady,
    /** 与真实连续流同一口径：failed 段顺延（终点段被永久排除时，闸门也要按这个口径判断）。 */
    usableIndex(index) {
      const total = record.items.length;
      if (!total) return 0;
      const start = ((Math.floor(index) || 0) % total + total) % total;
      for (let offset = 0; offset < total; offset += 1) {
        const cursor = (start + offset) % total;
        if (segmentState(cursor) !== "failed") return cursor;
      }
      return start;
    },
    durationOf() { return segmentSeconds; },
    status,
    takeStreamErrors,
  });
}

/** 电视端最小替身：只记命令，播放位置由用例直接摆；`statusError/positionError` 用来模拟电视不再应答。 */
function createTransport(calls, position) {
  return {
    async setMedia(media) { calls.media.push(media.url); calls.duration = media.durationSeconds; calls.contentType = media.contentType; },
    async play() { calls.play += 1; },
    async pause() { calls.pause += 1; },
    async stop() { calls.stop += 1; },
    async seek() {},
    async getStatus() {
      if (position.statusError) throw new Error("SOAP 超时：电视不再应答");
      return position.status ?? "PLAYING";
    },
    async getPosition() {
      if (position.positionError) throw new Error("SOAP 超时：电视不再应答");
      return { currentTime: position.current, duration: 0 };
    },
    async getVolume() { return null; },
    async setVolume(volume) { (calls.volumes ??= []).push(volume); },
  };
}

async function createHarness({ items, indicesFor, segmentSeconds = 10, status, takeStreamErrors, indexed = false,
  previousReleaseDelayMs = null, segmentState, isReady, serviceOptions = {} }) {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-recov-"));
  await Promise.all(mediaNames.map((name) => writeFile(path.join(directory, name), "media")));
  const record = { runs: [], prepares: [], runIndices: [], stops: 0, items: [] };
  const calls = { media: [], play: 0, pause: 0, stop: 0 };
  const position = { current: 0 };
  let clock = 1_000_000;
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 20,
    now: () => clock,
    // 这些用例用 `now: () => clock` 自己控制失联与宽限期，而服务端的"会话看门狗"是真实
    // `setInterval`（默认 20 秒）：整个文件在有负载时可能跑过 20 秒，看门狗就会在断言中间
    // 把会话收掉（并行跑全量时偶发"电视回来后没恢复"）。看门狗本身的行为由
    // tests/cast-session-list.test.mjs 的用例确定性覆盖，这里关掉真实定时器。
    sessionWatchdogIntervalMs: 0,
    ...(previousReleaseDelayMs === null ? {} : { previousReleaseDelayMs }),
    ...serviceOptions,
    createContinuousStream: () => {
      const stream = createFakeStream(record, { indicesFor, segmentSeconds, status, takeStreamErrors, segmentState, isReady })();
      if (indexed) stream.prepareMedia = async ({ index }) => {
        record.prepares.push(index);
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
  let session;
  try {
    session = await waitForCastSession(service, await service.createSession({ deviceId: "tv", idleQueue: items }));
  } catch (error) {
    await service.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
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
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index], segmentSeconds: 20, indexed: true, previousReleaseDelayMs: 400 });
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
    // 意图是"探测与 Range 请求不能重开或重置正在播的媒体"：直接看媒体 URL 有没有被换掉，
    // 别用 prepareMedia 的调用次数（预取会合法地多封一批，与"重开当前媒体"是两件事）。
    assert.equal(harness.calls.media.length, 1, "探测与 Range 请求不能重开或重置媒体");
    await harness.report(19.5);
    assert.equal(harness.record.runs.at(-1), 1, "下一批在电视看到文件结束前就换上了");
    assert.equal(harness.calls.stop, 0, "正常换批次不主动停止电视");
    // 提前换棒时电视还在读旧批次：旧批次必须等宽限期过后再收（立刻收会掐断电视正在读的尾巴）。
    assert.equal(harness.record.stops, 0, "旧批次先留着，等电视真的切过去");
    await settle(600);
    assert.equal(harness.record.stops, 1, "宽限期过后释放旧批次");
    const session = await harness.getSession();
    assert.equal(session.idle.index, 1);
    assert.equal(session.idle.failureCount, 0);
  } finally { await harness.cleanup(); }
});

test("prepares the next batch before the TV reaches the end of the current file", async () => {
  // 换批黑屏的根因：等电视播到片尾才现切现封，电视早就看到文件结束（STOPPED）并退出投屏。
  const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60, indexed: true,
    serviceOptions: { prefetchLeadSeconds: 45, boundarySwitchLeadSeconds: 3 } });
  try {
    // 播到第 20 秒（离片尾还有 40 秒）：不该换 URI，但下一批应该已经在封装了。
    await harness.report(20);
    assert.ok(harness.record.prepares.includes(1), "离片尾还早，下一批就该开始预封装");
    assert.equal(harness.calls.media.length, 1, "还没到换棒时机，电视的媒体不能被换掉");
    // 播到第 58 秒（离片尾 2 秒）：按提前量换棒，电视不用看到文件结束。
    await harness.report(58);
    assert.equal(harness.calls.media.length, 2, "预取就绪后在片尾前换棒");
    assert.equal(harness.calls.media.at(-1) === harness.calls.media[0], false, "换的是新的媒体 URL");
    assert.equal((await harness.getSession()).idle.index, 1);
  } finally { await harness.cleanup(); }
});

test("a stale end-of-batch position after an early switch does not chain more switches", async () => {
  // 提前换棒时电视还在播上一批，切换后它可能继续报上一条流的片尾位置；
  // 那个读数不能被当成"新批次也播完了"，否则会一个接一个地把队列烧过去。
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index], segmentSeconds: 20, indexed: true,
    serviceOptions: { boundarySwitchLeadSeconds: 3, streamRestartGraceMs: 60_000, previousReleaseDelayMs: 400 } });
  try {
    await harness.report(19);
    assert.equal((await harness.getSession()).idle.index, 1, "离片尾 1 秒就换棒");
    assert.equal(harness.calls.media.length, 2);
    // 电视还没报新媒体的位置：位置停在旧读数的片尾附近，并越过 5 秒换流冷却窗口。
    await harness.advance(8000);
    const session = await harness.getSession();
    assert.equal(session.idle.index, 1, "旧读数不能触发再换一批");
    assert.equal(harness.calls.media.length, 2, "媒体 URL 只能换一次");
  } finally { await harness.cleanup(); }
});

test("a TV that stops answering is marked disconnected and the unreachable session is closed", async () => {
  // 大屏端已经断开、服务端却一直显示"正在投屏"：心跳以前把 SOAP 异常整段吞掉。
  const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60,
    serviceOptions: { idleUnreachableStopMs: 60_000, idleStatusFailureCount: 3 } });
  try {
    await harness.pump();
    harness.position.statusError = true;
    harness.position.positionError = true;
    await harness.advance(1000);
    let session = await harness.getSession();
    assert.equal(session.state, "disconnected", "读不到电视状态不能再报 casting");
    assert.ok(session.idle.failureCount >= 1, "失联要留痕");
    assert.match(session.idle.failures[0].reason, /失联/);
    assert.equal(harness.service.listSessions().sessions.length, 1, "宽限期内会话还在，等电视回来");

    // 失联超过宽限期：会话必须自己收干净，否则同一台电视会被 deviceBusy 一直挡住。
    await harness.advance(70_000);
    await assert.rejects(harness.getSession(), /投屏会话不存在/);
    assert.equal(harness.service.listSessions().sessions.length, 0);
    assert.equal(harness.position.statusError, true, "失联期间不向电视发无谓的命令");
    assert.equal(harness.calls.stop, 0, "电视已经联系不上，不该再发 Stop");
  } finally { await harness.cleanup(); }
});

test("a TV that comes back after a transient silence is not treated as disconnected", async () => {
  const harness = await createHarness({ items: queue(2), indicesFor: (index) => [index], segmentSeconds: 60,
    serviceOptions: { idleStatusFailureCount: 3 } });
  try {
    await harness.pump();
    harness.position.statusError = true;
    harness.position.positionError = true;
    await harness.advance(1000);
    assert.equal((await harness.getSession()).state, "disconnected");
    harness.position.statusError = false;
    harness.position.positionError = false;
    await harness.pump();
    const recovered = await harness.getSession();
    assert.equal(recovered.state, "casting", "电视回来后照常继续，不能因为一次抖动就断开");
    assert.equal(harness.service.listSessions().sessions.length, 1);
  } finally { await harness.cleanup(); }
});

test("a permanently failed segment at the run end is skipped instead of stalling the cast", async () => {
  // 终点段切不出来（增强排除的 HDR/10-bit、切段失败）时，闸门用裸 isReady 会永远打不开：
  // 电视播完这一批停在片尾，服务端一直显示"正在投屏"，既不换流也不记失败。
  const harness = await createHarness({
    items: queue(3),
    indicesFor: (index) => [index],
    segmentSeconds: 20,
    segmentState: (index) => (index === 1 ? "failed" : "ready"),
    isReady: (index) => index !== 1,
  });
  try {
    await harness.report(19.5);
    assert.equal(harness.record.runs.at(-1), 2, "跳过切不出来的那一段，接着往下播");
    const session = await harness.getSession();
    assert.equal(session.idle.index, 2);
    assert.equal(session.idle.failureCount, 0, "换流不是播放失败");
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
  // 用例的电视位置一直停在片尾（不推进）：换流后要先越过"忽略上一条流旧读数"的宽限期，
  // 才会把它当成新流也播到了尽头，所以这里的时钟推进要大于 streamRestartGraceMs。
  const harness = await createHarness({ items: queue(3), indicesFor: (index) => [index], segmentSeconds: 20 });
  try {
    assert.deepEqual(harness.record.runs, [0], "起流从第一段开始");
    await harness.report(19.5);
    assert.deepEqual(harness.record.runs, [0, 1], "一条流播到尽头就从下一段接着开新流");
    await harness.advance(20000);
    assert.deepEqual(harness.record.runs, [0, 1, 2]);
    let session = await harness.getSession();
    assert.equal(session.idle.round, 1, "队列没走完不算新一轮");
    assert.equal(session.idle.failureCount, 0, "换流不是播放失败");
    assert.deepEqual(session.idle.failures, []);
    assert.equal(session.idle.index, 2, "界面上的「正在播哪一段」跟着新流走");

    await harness.advance(20000);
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
