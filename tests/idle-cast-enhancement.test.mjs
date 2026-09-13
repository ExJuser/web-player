import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastService } from "../server/casting/castService.mjs";

const mediaNames = ["a.mp4", "b.mp4", "c.mp4"];
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 增强挂机用的假连续流：`plan()` 记录每次登记的增强模板与 override，
 * `enhanceInfo()` 按 `summaryFor` 给出"队列探测+定档"的结果，
 * 并把切段回调（进度/结果）暴露出来给用例直接驱动。
 *
 * 关键：真实实现会把"不可增强"的段标成 failed（HDR/10-bit、探测读不到），
 * 假流也必须让这些段在 `waitForSegment` / `run` 上失败——只让 `segmentState` 变 failed
 * 是测不出"降级为无增强连续流"这条路的（那正是漏掉线上 502 的原因）。
 */
function createFakeEnhancedStream(record, { summaryFor, runResult = () => null, segmentSeconds = 10, planDelayMs = 0 } = {}) {
  return (streamOptions) => {
    record.streamOptions = streamOptions;
    const stream = {
      async plan(items, planOptions = {}) {
        // 队列探测/定档是真实实现里最耗时的一步：延迟它就能把"两条会话都过了租约前置检查、
        // 然后同时来认领"的窗口摆出来（并发建会话的单路增强就是在这个窗口里被破坏的）。
        if (planDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, planDelayMs));
        record.items = items;
        record.plans.push({ enhance: planOptions.enhance ?? null, overrides: planOptions.overrides ?? null });
        record.summary = summaryFor(planOptions.enhance ?? null, planOptions);
        record.excluded = planOptions.enhance
          ? new Set((record.summary.ineligible ?? []).map((entry) => entry.index))
          : new Set();
        return record.summary;
      },
      enhanceInfo() { return record.summary; },
      usableIndex(index = 0) {
        if (record.excluded?.size) {
          for (let offset = 0; offset < record.items.length; offset += 1) {
            const cursor = (index + offset) % record.items.length;
            if (!record.excluded.has(cursor)) return cursor;
          }
        }
        return index;
      },
      async waitForSegment(index) {
        if (record.segmentFailure) return { ok: false, reason: record.segmentFailure };
        if (record.excluded?.has(index)) return { ok: false, reason: "片源是 HDR/10-bit，无法进入增强流" };
        return { ok: true };
      },
      isReady(index) { return !record.excluded?.has(index); },
      durationOf() { return segmentSeconds; },
      segmentState(index) { return record.excluded?.has(index) ? "failed" : "ready"; },
      status() { return record.status; },
      takeStreamErrors() { return []; },
      async run({ index }) {
        record.runs.push(index);
        if (record.excluded?.has(index)) return { failed: true, reason: "片源是 HDR/10-bit，无法进入增强流", failedIndex: index };
        const failure = runResult(record.runs.length, index);
        if (failure) return failure;
        const body = new PassThrough();
        body.end(Buffer.alloc(1024, 0x47));
        return {
          stream: body,
          stop: async () => { record.stops += 1; },
          firstIndex: index,
          endIndex: record.items.length,
          indices: record.items.map((_item, cursor) => cursor),
        };
      },
      async close() { record.closed += 1; },
    };
    return stream;
  };
}

/** 默认探测结果：按会话模板给出定档结果（真实实现由队列最高帧率/设备记忆决定）。 */
const generalSummary = (overrides = {}) => ({
  enhanceActive: true,
  enhanceReason: null,
  profile: "general",
  encoder: "hevc",
  targetWidth: 3840,
  targetHeight: 2160,
  planned: 2,
  eligible: 2,
  plan: {
    available: true, profile: "general", encoder: "hevc", targetWidth: 3840, targetHeight: 2160,
    maxrate: "25M", bufsize: "50M", shaderPath: "D:\\app\\general.hook", shaderCachePath: null,
  },
  ineligible: [],
  ...overrides,
});

/** 模板 → 定档结果：显式档位（设备记忆/降级阶梯给的）优先，否则 2160p。 */
function summaryFromTemplate(enhance) {
  const targetHeight = Number(enhance?.targetHeight) === 1440 ? 1440 : 2160;
  const targetWidth = targetHeight === 1440 ? 2560 : 3840;
  const encoder = enhance?.encoder === "h264" ? "h264" : "hevc";
  return generalSummary({
    encoder,
    targetWidth,
    targetHeight,
    plan: {
      ...(enhance ?? {}),
      available: true,
      profile: enhance?.profile ?? "general",
      encoder,
      targetWidth,
      targetHeight,
      maxrate: targetHeight === 1440 ? "15M" : "25M",
      bufsize: targetHeight === 1440 ? "30M" : "50M",
    },
  });
}

function createTransport(calls, position, { rejectStreams = 0 } = {}) {
  return {
    async setMedia(media) {
      calls.media.push(media.url);
      // DLNA 电视不接受这条媒体时就是从 SetAVTransportURI 抛 701/717 开始的。
      if (rejectStreams > 0 && /\.ts$/.test(media.url)) {
        rejectStreams -= 1;
        throw Object.assign(new Error("Transition not available"), { code: "701" });
      }
    },
    async play() { calls.play += 1; },
    async pause() { calls.pause += 1; },
    async stop() { calls.stop += 1; },
    async seek() {},
    async getStatus() { return position.current > 0 ? "PLAYING" : "STOPPED"; },
    async getPosition() { return { currentTime: position.current, duration: 0 }; },
    async getVolume() { return null; },
    async setVolume() {},
  };
}

async function createHarness({ items, summaryFor = summaryFromTemplate, runResult, hasFfmpeg = true, deviceProfile = null, mode = "auto", mediaMode = "general", capabilities, rejectStreams = 0, devices = null, planDelayMs = 0, autoCreate = true } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-enh-"));
  await Promise.all(mediaNames.map((name) => writeFile(path.join(directory, name), "media")));
  const record = { plans: [], runs: [], stops: 0, closed: 0, items: [], summary: null, status: [] };
  const calls = { media: [], play: 0, pause: 0, stop: 0 };
  const position = { current: 0 };
  const enhancementActivity = [];
  let clock = 1_000_000;
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 20,
    now: () => clock,
    hasFfmpeg: async () => hasFfmpeg,
    createContinuousStream: createFakeEnhancedStream(record, { summaryFor, runResult, planDelayMs }),
    loadEnhancementCapabilities: async () => capabilities ?? ({
      available: true,
      encoders: { hevc: true, h264: true },
      profiles: { general: { available: true }, anime: { available: true } },
    }),
    prepareEnhancementShaderPaths: async () => ({ general: "D:\\app\\general.hook", anime: "D:\\app\\anime.hook" }),
    onEnhancementActivityChange: (active) => enhancementActivity.push(active),
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => devices ?? [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => createTransport(calls, position, { rejectStreams }),
  });
  await service.discover();
  const session = autoCreate ? await service.createSession({
    deviceId: "tv",
    idleQueue: items,
    mediaMode,
    enhance: { mode, deviceProfile },
  }) : null;
  let drainedUrl = null;
  const drainMedia = async () => {
    const url = calls.media.at(-1);
    if (!url || url === drainedUrl) return;
    drainedUrl = url;
    const response = await fetch(url);
    await response.arrayBuffer();
  };
  await drainMedia();
  const pump = async () => { await settle(40); await drainMedia(); await settle(40); await drainMedia(); };
  return {
    directory, record, calls, service, session, position, enhancementActivity, pump,
    report: async (next) => { position.current = next; await pump(); },
    advance: async (ms) => { clock += ms; await pump(); },
    getSession: () => service.getSession(session.id),
    cleanup: async () => { await service.close(); await rm(directory, { recursive: true, force: true }); },
  };
}

const twoItems = [
  { videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "第1部", duration: 1000, startTime: 10, endTime: 20 },
  { videoId: "root:b", rootId: "root", relativePath: "b.mp4", title: "第2部", duration: 1000, startTime: 30, endTime: 40 },
];
const threeItems = [
  ...twoItems,
  { videoId: "root:c", rootId: "root", relativePath: "c.mp4", title: "第3部", duration: 1000, startTime: 50, endTime: 60 },
];

test("挂机投屏按同一档登记整条队列，并把真实档位与已就绪段数交给界面", async () => {
  const harness = await createHarness({ items: twoItems });
  try {
    const created = await harness.getSession();
    assert.equal(created.idle.continuous, true, "挂机应走连续流");
    assert.equal(created.enhance.active, true);
    assert.equal(created.enhance.profile, "general");
    assert.equal(created.enhance.targetHeight, 2160);
    assert.equal(created.enhance.encoder, "hevc");
    assert.equal(created.enhance.plannedSegments, 2, "分母是本会话登记的队列段数");
    assert.equal(created.enhance.requestedMode, "auto");
    assert.equal(created.errorCode, undefined, "增强成功时不该带降级错误码");
    // 登记的模板必须带着服务端解析出来的着色器路径，且不接受客户端参数。
    const [firstPlan] = harness.record.plans;
    assert.equal(firstPlan.enhance.profile, "general");
    assert.equal(firstPlan.enhance.shaderPath, "D:\\app\\general.hook");
    assert.deepEqual(harness.enhancementActivity, [true], "增强挂机会话要占住租约（后台任务让路）");

    // 切段进度与结果直接来自切段进程：速度/码率/耗时都进会话。
    harness.record.streamOptions.onSegmentProgress({ index: 0, speed: 2.4, bitrate: 18_400, seconds: 4 });
    const progressing = await harness.getSession();
    assert.equal(progressing.enhance.speed, 2.4);
    assert.equal(progressing.enhance.bitrate, 18.4);
    assert.equal(progressing.enhance.segmentSeconds, 4);
  } finally {
    await harness.cleanup();
  }
});

test("逐段回退的挂机投屏明确说清不能增强，而不是假装支持", async () => {
  const harness = await createHarness({ items: twoItems, hasFfmpeg: false });
  try {
    const created = await harness.getSession();
    assert.equal(created.idle.continuous, undefined, "没有 ffmpeg 时回退逐段投屏");
    assert.equal(created.enhance.active, false);
    assert.equal(created.enhance.degradedReason, "idleContinuousRequired");
    assert.equal(created.errorCode, "enhanceDegraded");
    assert.deepEqual(harness.enhancementActivity, [], "没有增强就不能占租约");
    await assert.rejects(
      harness.service.command(created.id, { command: "setEnhancement", mode: "auto" }),
      /挂机连续流不可用/,
    );
  } finally {
    await harness.cleanup();
  }
});

test("队列里没有可增强的片段时降级为无增强连续流，挂机照常播", async () => {
  const harness = await createHarness({
    items: twoItems,
    // 真实实现在"全队列都不可增强"时会把每一段都标成 failed：不重新登记就一段都起不来。
    summaryFor: (enhance) => (enhance
      ? generalSummary({
        enhanceActive: false, enhanceReason: "hdrUnsupported", plan: null, eligible: 0,
        ineligible: twoItems.map((_item, index) => ({ index, title: `第${index + 1}部`, reason: "hdrUnsupported" })),
      })
      : generalSummary({ enhanceActive: false, enhanceReason: null, plan: null, eligible: 0, ineligible: [] })),
  });
  try {
    const created = await harness.getSession();
    assert.equal(created.idle.continuous, true, "增强不可用不影响挂机本身");
    assert.equal(created.enhance.active, false);
    assert.equal(created.enhance.degradedReason, "hdrUnsupported");
    assert.equal(created.errorCode, "enhanceDegraded");
    assert.deepEqual(harness.enhancementActivity, [], "没有真正增强就不能占租约");
    assert.equal(harness.record.plans.at(-1).enhance, null, "增强没生效必须按无增强口径重新登记整条队列");
    assert.ok(harness.record.runs.length >= 1, "连续流仍然要起来");
  } finally {
    await harness.cleanup();
  }
});

test("运行中切换档位：从当前位置重开流、余量不足则顺延下一段、关闭时释放租约", async () => {
  const harness = await createHarness({ items: threeItems });
  try {
    // 电视播到第一段的第 4 秒（片段窗口 10–20）。
    await harness.report(4);
    const before = await harness.getSession();
    assert.equal(before.idle.index, 0);
    assert.ok(before.idle.elapsed >= 3.5 && before.idle.elapsed <= 4.5, `已播秒数应约为 4，实际 ${before.idle.elapsed}`);

    const off = await harness.service.command(harness.session.id, { command: "setEnhancement", mode: "off" });
    assert.equal(off.enhance.active, false);
    assert.equal(off.enhance.requestedMode, "off");
    assert.equal(harness.record.plans.at(-1).enhance, null, "关闭增强要按无增强口径重新登记队列");
    assert.deepEqual(harness.record.plans.at(-1).overrides, { 0: { startTime: 14 } }, "从当前片段已播位置续播");
    assert.equal(harness.enhancementActivity.at(-1), false, "关闭增强必须释放租约");
    assert.equal(off.errorCode, undefined);
    // 换媒体后电视来拉流才会真正起流：起流位置仍是当前这一段。
    await harness.pump();
    assert.equal(harness.record.runs.at(-1), 0, "仍然从当前这一段起流");

    // 换过流之后要给电视一个"忽略旧位置"的稳定窗口，否则读数会被当成上一条流的位置。
    await harness.advance(6000);
    // 播到第二段第 6 秒（窗口 10–20，只剩 4 秒）：这一段不值得再切，从第三段起。
    await harness.report(16);
    const on = await harness.service.command(harness.session.id, { command: "setEnhancement", mode: "auto" });
    assert.equal(on.enhance.active, true);
    assert.equal(harness.record.plans.at(-1).enhance.profile, "general");
    assert.equal(harness.record.plans.at(-1).overrides[2].startTime, 50, "顺延到下一段的开头");
    assert.equal(harness.enhancementActivity.at(-1), true, "重新开启要重新占租约");
    await harness.pump();
    assert.equal(harness.record.runs.at(-1), 2, "余量不足 5 秒就换下一段，不切碎段");
  } finally {
    await harness.cleanup();
  }
});

test("增强切段跟不上播放时自动降档，并从当前位置重开流", async () => {
  const harness = await createHarness({ items: twoItems });
  try {
    await harness.report(4);
    const runsBefore = harness.record.runs.length;
    // 最近三段增强切段的"耗时/播放窗口"都 ≥1：说明显卡跟不上，按阶梯降到 1440p。
    for (let index = 0; index < 3; index += 1) {
      harness.record.streamOptions.onSegmentState({ index, state: "ready", mode: "enhance", encodeSeconds: 12, windowSeconds: 10 });
    }
    await harness.pump();
    const degraded = await harness.getSession();
    assert.equal(degraded.enhance.active, true, "第一档降级仍然增强中");
    assert.equal(degraded.enhance.degradedReason, "transcodeTooSlow");
    assert.equal(degraded.enhance.targetHeight, 1440, "2160p 降 1440p");
    assert.equal(degraded.enhance.targetWidth, 2560);
    assert.deepEqual(degraded.enhance.attempts, [{ encoder: "hevc", targetHeight: 2160, reason: "transcodeTooSlow" }]);
    assert.equal(degraded.errorCode, "enhanceDegraded");
    assert.ok(harness.record.runs.length > runsBefore, "降档要重开一条流");
    assert.equal(harness.record.plans.at(-1).enhance.targetHeight, 1440, "重新登记时把档位写死成 1440p");
  } finally {
    await harness.cleanup();
  }
});

test("增强切段连续失败三次时退回无增强连续流，挂机不中断", async () => {
  const harness = await createHarness({ items: twoItems });
  try {
    for (let index = 0; index < 3; index += 1) {
      harness.record.streamOptions.onSegmentState({ index, state: "failed", mode: "enhance", detail: "增强转码失败", encodeSeconds: 1, windowSeconds: 10 });
    }
    await harness.pump();
    const degraded = await harness.getSession();
    assert.equal(degraded.enhance.active, false, "增强连续失败后退回无增强");
    assert.equal(degraded.enhance.degradedReason, "transcodeFailed");
    assert.equal(degraded.errorCode, "enhanceDegraded");
    assert.equal(harness.record.plans.at(-1).enhance, null);
    assert.equal(harness.enhancementActivity.at(-1), false, "退回无增强必须释放租约");
    assert.equal(degraded.idle.continuous, true, "挂机仍然是连续流，只是没有增强");
  } finally {
    await harness.cleanup();
  }
});

test("电视拒绝增强流时自动降级重试，而不是把增强不可用报成投屏失败", async () => {
  // 两次 701：`replaceMediaToken` 内部会对"播放中直接换 URI 失败"重试一次，
  // 两次都被拒才算真的不接受这条流。
  const harness = await createHarness({ items: twoItems, rejectStreams: 2 });
  try {
    const created = await harness.getSession();
    assert.equal(created.enhance.active, true, "降级后仍应处于增强中");
    assert.equal(created.enhance.encoder, "h264", "HEVC 被拒 → 同分辨率换 H.264");
    assert.equal(created.enhance.targetHeight, 2160);
    assert.equal(created.enhance.degradedReason, "deviceRejected");
    assert.equal(created.errorCode, "enhanceDegraded");
    assert.deepEqual(created.enhance.attempts, [{ encoder: "hevc", targetHeight: 2160, reason: "deviceRejected" }]);
    assert.equal(harness.record.plans.length, 2, "被拒后重新登记一条 H.264 流");
    assert.equal(harness.record.plans.at(-1).enhance.encoder, "h264");
    assert.equal(harness.calls.media.length, 3, "两次 HEVC 尝试被拒，第三次 H.264 才交出去");
    assert.equal(harness.enhancementActivity.at(-1), true, "降级不等于放弃增强，租约仍在");
  } finally {
    await harness.cleanup();
  }
});

test("设备记忆里这一档已经失败过时不再让电视失败一次，直接换档", async () => {
  const harness = await createHarness({
    items: twoItems,
    deviceProfile: { hevc2160: false, failureReasons: { hevc2160: "deviceRejected" }, checkedAt: Date.now() },
  });
  try {
    const created = await harness.getSession();
    assert.equal(created.enhance.active, true);
    assert.equal(created.enhance.encoder, "h264");
    assert.equal(harness.record.plans.length, 1, "按记忆直接换编码器，不需要先失败一次");
    assert.equal(harness.record.plans[0].enhance.encoder, "h264");
    assert.equal(harness.record.plans[0].enhance.targetHeight, null, "同分辨率换编码器，档位仍由队列定");
  } finally {
    await harness.cleanup();
  }
});

test("增强租约是单路的：另一条投屏会话拿不到显卡增强", async () => {
  const harness = await createHarness({ items: twoItems });
  try {
    assert.equal((await harness.getSession()).enhance.active, true);
    assert.equal(harness.enhancementActivity.at(-1), true);
    // 同一台设备不能再开一条挂机会话，所以这里直接验证租约状态与释放路径。
    await harness.service.stopSession(harness.session.id);
    assert.equal(harness.enhancementActivity.at(-1), false, "停止投屏必须释放增强租约");
  } finally {
    await harness.cleanup();
  }
});

test("两条会话并发创建时只有一条真的增强，另一条降级为无增强连续流", async () => {
  const harness = await createHarness({
    items: twoItems,
    autoCreate: false,
    // 队列探测慢一点：两条会话都会先通过"租约前置检查"，再一起走到真正认领的那一步。
    planDelayMs: 80,
    devices: [
      { id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} },
      { id: "tv2", name: "TV2", address: "192.168.1.21", expiresAt: Date.now() + 60_000, renderingControl: {} },
    ],
  });
  try {
    const results = await Promise.allSettled([
      harness.service.createSession({ deviceId: "tv", idleQueue: twoItems, mediaMode: "general", enhance: { mode: "auto" } }),
      harness.service.createSession({ deviceId: "tv2", idleQueue: twoItems, mediaMode: "general", enhance: { mode: "auto" } }),
    ]);
    const sessions = results.map((result) => (result.status === "fulfilled" ? result.value : null));
    assert.ok(sessions.every(Boolean), `两条会话都该建起来：${results.map((result) => result.reason?.message ?? "").join(" / ")}`);
    assert.equal(sessions.filter((session) => session.enhance.active).length, 1, "单路增强：只能有一条会话真的占住显卡");
    const busy = sessions.find((session) => !session.enhance.active);
    assert.equal(busy.enhance.degradedReason, "enhanceBusy");
    assert.equal(busy.idle.continuous, true, "拿不到租约也要按无增强连续流继续挂机");
    assert.equal(harness.enhancementActivity.filter(Boolean).length, 1, "让路只该被占一次");
    for (const session of sessions) await harness.service.stopSession(session.id);
    assert.equal(harness.enhancementActivity.at(-1), false, "两条都停掉后租约必须释放");
  } finally {
    await harness.cleanup();
  }
});

test("从关闭状态打开增强失败时，队列要按无增强口径回滚登记，而不是留在被拒档位上", async () => {
  const harness = await createHarness({
    items: twoItems,
    mode: "off",
    summaryFor: (enhance) => (enhance
      ? generalSummary({
        enhanceActive: false, enhanceReason: "hdrUnsupported", plan: null, eligible: 0,
        ineligible: twoItems.map((_item, index) => ({ index, title: `第${index + 1}部`, reason: "hdrUnsupported" })),
      })
      : generalSummary({ enhanceActive: false, enhanceReason: null, plan: null, eligible: 0, ineligible: [] })),
  });
  try {
    assert.equal(harness.record.plans.length, 1);
    assert.equal(harness.record.plans[0].enhance, null, "关闭增强时按无增强登记");
    await assert.rejects(
      harness.service.command(harness.session.id, { command: "setEnhancement", mode: "auto" }),
      (error) => error?.code === "enhanceUnsupported" && /HDR/.test(error.message),
    );
    // plan() 是整份覆盖的：失败后不重新按旧口径登记，队列就会停在被拒模板上——
    // 后面每个批次要么全被判 failed（挂机停摆），要么界面说"没增强"却按增强出流。
    assert.equal(harness.record.plans.at(-1).enhance, null, "失败必须回滚成无增强登记");
    assert.equal(harness.record.plans.at(-1).overrides, null, "回滚要按当前这条流的口径，不能带上失败尝试的起点");
    const after = await harness.getSession();
    assert.equal(after.enhance.active, false);
    assert.equal(after.enhance.requestedMode, "auto");
    assert.equal(after.idle.continuous, true);
    assert.deepEqual(harness.enhancementActivity, [true, false], "切换期间占住租约，失败后必须释放");
  } finally {
    await harness.cleanup();
  }
});
