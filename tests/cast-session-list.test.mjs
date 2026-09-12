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
