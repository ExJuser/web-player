import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createCastService } from "../server/casting/castService.mjs";

/**
 * 挂机投屏由服务端推进：网页异常中断后电视还在播，服务端这条会话依旧存在，
 * 同一台电视再投只会拿到 deviceBusy。这个用例锁住"能列出 → 能断开 → 能重投"这条链路。
 */
test("服务端能列出仍在进行的投屏会话，并在断开后放行同一台电视", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-session-list-"));
  await writeFile(path.join(directory, "movie.mp4"), "media");
  await writeFile(path.join(directory, "idle.mp4"), "media");
  const tokenId = { value: 0 };
  const transportStates = new Map();
  const transportFor = (device) => {
    if (!transportStates.has(device.id)) transportStates.set(device.id, { state: "STOPPED", paused: 0, stopped: 0 });
    const entry = transportStates.get(device.id);
    return {
      async setMedia() { entry.state = "PLAYING"; },
      async play() { entry.state = "PLAYING"; },
      async pause() { entry.state = "PAUSED_PLAYBACK"; entry.paused += 1; },
      async stop() { entry.state = "STOPPED"; entry.stopped += 1; },
      async seek() {},
      async getStatus() { return entry.state; },
      async getPosition() { return { currentTime: 12, duration: 100 }; },
      async getVolume() { return null; },
      async setVolume() {},
    };
  };
  const service = createCastService({
    compatibleMediaRoot: directory,
    // 逐段模式：本用例只关心会话清单，不涉及连续流（那需要真的 ffmpeg）。
    continuousIdle: false,
    loadConfig: async () => ({ media: { roots: [{ id: "root", label: "Root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [
      { id: "tv-a", name: "客厅电视", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} },
      { id: "tv-b", name: "卧室电视", address: "192.168.1.21", expiresAt: Date.now() + 60_000, renderingControl: {} },
    ],
    selectLocalAddress: () => "192.168.1.2",
    createTransport: (device) => transportFor(device),
    gateway: {
      async start() {},
      register() { tokenId.value += 1; return { id: `token-${tokenId.value}` }; },
      registerStream() { tokenId.value += 1; return { id: `stream-${tokenId.value}` }; },
      getUrl(token) { return `http://192.168.1.2/${token.id}`; },
      revoke() {},
      extend() { return Date.now() + 60_000; },
      async close() {},
    },
  });
  const idleQueue = [
    { videoId: "root:idle", rootId: "root", relativePath: "idle.mp4", title: "挂机片段", duration: 100, startTime: 10, endTime: 40 },
  ];
  try {
    await service.discover();
    const movie = await service.createSession({
      deviceId: "tv-a", videoId: "root:movie", title: "电影", rootId: "root", relativePath: "movie.mp4",
      sourceChoice: "original", duration: 120, currentTime: 5, playbackRate: 1, autoplay: true,
    });
    const idle = await service.createSession({ deviceId: "tv-b", idleQueue, idleIndex: 0, autoplay: true });
    assert.equal(idle.idle.index, 0);

    const listed = service.listSessions();
    assert.equal(listed.sessions.length, 2, "两条会话都要能被首页后台任务看到");
    assert.ok(Number.isFinite(listed.updatedAt));
    const idleRow = listed.sessions.find((session) => session.id === idle.id);
    assert.equal(idleRow.deviceName, "卧室电视");
    assert.equal(idleRow.title, "挂机片段");
    assert.equal(idleRow.idle.index, 0, "挂机行要能说清当前片段位置");
    assert.ok(Number.isFinite(idleRow.startedAt));
    assert.equal(listed.sessions.find((session) => session.id === movie.id).idle, undefined);

    // 界面失去掌控后再投同一台电视：只会拿到 deviceBusy，这正是用户看到的那句话。
    await assert.rejects(
      service.createSession({ deviceId: "tv-b", videoId: "root:idle", title: "重新投", rootId: "root", relativePath: "idle.mp4", sourceChoice: "original", duration: 100, currentTime: 0, playbackRate: 1, autoplay: true }),
      /该设备已有投屏会话/,
    );

    // 后台任务里的"停止投屏"走的就是这条 DELETE：远端收到 Stop，本机会话清掉。
    const stopped = await service.stopSession(idle.id);
    assert.equal(stopped.ok, true);
    assert.equal(transportStates.get("tv-b").stopped, 1, "断开要把 Stop 发到电视");
    assert.deepEqual(service.listSessions().sessions.map((session) => session.id), [movie.id]);

    // 断开之后同一台电视必须能重新投：这才是"手动断开"的出口。
    const retried = await service.createSession({ deviceId: "tv-b", idleQueue, idleIndex: 0, autoplay: true });
    assert.equal(retried.deviceId, "tv-b");
    assert.equal(service.listSessions().sessions.length, 2);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * 审计文档 S-7：页面异常中断后没人再轮询，`failures` 永远不涨、会话永远是 casting，
 * 于是它一直占着设备——用户再投只会拿到 deviceBusy，除了手动断开没有任何出路。
 * 这一组用例锁住"服务端自己发现失联并收干净"。
 */
async function createUnreachableSessionFixture({ unreachableSessionTtlMs = 0, sessionWatchdogIntervalMs = 0, idleStatusFailureCount = 1 } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-reaper-"));
  await writeFile(path.join(directory, "movie.mp4"), "media");
  const transportStates = new Map();
  const failing = { value: false };
  const transportFor = (device) => {
    if (!transportStates.has(device.id)) transportStates.set(device.id, { state: "STOPPED" });
    const entry = transportStates.get(device.id);
    return {
      async setMedia() { entry.state = "PLAYING"; },
      async play() { entry.state = "PLAYING"; },
      async pause() { entry.state = "PAUSED_PLAYBACK"; },
      async stop() { entry.state = "STOPPED"; },
      async seek() {},
      async getStatus() {
        if (failing.value) throw new Error("SOAP timeout");
        return entry.state;
      },
      async getPosition() { return { currentTime: 12, duration: 100 }; },
      async getVolume() { return null; },
      async setVolume() {},
    };
  };
  const service = createCastService({
    compatibleMediaRoot: directory,
    continuousIdle: false,
    unreachableSessionTtlMs,
    sessionWatchdogIntervalMs,
    idleStatusFailureCount,
    loadConfig: async () => ({ media: { roots: [{ id: "root", label: "Root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [
      { id: "tv-a", name: "客厅电视", address: "192.168.1.20", expiresAt: Date.now() + 60_000, renderingControl: {} },
    ],
    selectLocalAddress: () => "192.168.1.2",
    createTransport: (device) => transportFor(device),
    gateway: {
      async start() {},
      register() { return { id: `token-${Math.random().toString(36).slice(2)}` }; },
      registerStream() { return { id: `stream-${Math.random().toString(36).slice(2)}` }; },
      getUrl(token) { return `http://192.168.1.2/${token.id}`; },
      revoke() {},
      extend() { return Date.now() + 60_000; },
      async close() {},
    },
  });
  await service.discover();
  return { directory, service, failing };
}

async function createMovieSession(service, deviceId = "tv-a") {
  return service.createSession({
    deviceId,
    videoId: "root:movie",
    title: "电影",
    rootId: "root",
    relativePath: "movie.mp4",
    sourceChoice: "original",
    duration: 120,
    currentTime: 5,
    playbackRate: 1,
    autoplay: true,
  });
}

test("失联的投屏会话不再占着设备：服务端探不通后自动收掉，同一台电视能重新投", async () => {
  const { directory, service, failing } = await createUnreachableSessionFixture();
  try {
    const movie = await createMovieSession(service);
    assert.equal(service.listSessions().sessions.length, 1);

    failing.value = true;
    const idleQueue = [
      { videoId: "root:idle", rootId: "root", relativePath: "movie.mp4", title: "挂机片段", duration: 100, startTime: 10, endTime: 40 },
    ];
    // 以前这里会拿到 deviceBusy 并且永远拿不到出口。
    const idle = await service.createSession({ deviceId: "tv-a", idleQueue, idleIndex: 0, autoplay: true });

    const listed = service.listSessions().sessions;
    assert.deepEqual(listed.map((session) => session.id), [idle.id]);
    assert.equal(listed.some((session) => session.id === movie.id), false);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("电视还联系得上时，长时间没人轮询的会话不会被误收", async () => {
  const { directory, service } = await createUnreachableSessionFixture();
  try {
    const movie = await createMovieSession(service);
    // TTL 为 0 表示"任何一会话都算久未联系"：只要探得通就必须留着，
    // 否则"页面关了但电视还在播"会被服务端误杀（AGENTS 要求它留着手动断开）。
    assert.equal(service.listSessions().sessions.length, 1);
    assert.equal(service.listSessions().sessions.length, 1);
    assert.equal(service.listSessions().sessions[0].id, movie.id);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("看门狗自己发现失联并收尾，不需要任何客户端轮询", async () => {
  const { directory, service, failing } = await createUnreachableSessionFixture({
    sessionWatchdogIntervalMs: 10,
  });
  try {
    const movie = await createMovieSession(service);
    assert.equal(service.listSessions().sessions.length, 1);

    failing.value = true;
    const deadline = Date.now() + 2_000;
    let remaining = service.listSessions().sessions.length;
    while (remaining > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      remaining = service.listSessions().sessions.length;
    }
    assert.equal(remaining, 0, "看电视状态持续失败后，服务端应当自己收掉这条会话");
    assert.equal(service.listSessions().sessions.some((session) => session.id === movie.id), false);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
