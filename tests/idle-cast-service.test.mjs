import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createCastService } from "../server/casting/castService.mjs";

test("DLNA idle session advances on the server, seeks each source, pauses, retries and stops its timer", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "idle-cast-"));
  await Promise.all(["a.mp4", "b.mp4"].map((name) => writeFile(path.join(directory, name), "media")));
  const calls = [];
  // 起点写进 URL 后，电视把这一段当独立媒体：报的是"本片段已播秒数"。
  // 第一段（10–12）已经播到第 3 秒，超过片长，服务端一发现就该换段。
  let position = 3;
  let state = "PLAYING";
  let beats = 0;
  let tokenId = 0;
  const revoked = [];
  const transport = {
    async setMedia(media) {
      calls.push(["media", media.title, media.url]);
      const url = new URL(media.url);
      if (url.searchParams.has("t")) position = 0;
    },
    async play() { state = "PLAYING"; }, async pause() { state = "PAUSED_PLAYBACK"; }, async stop() { state = "STOPPED"; },
    async seek(time) { position = time; calls.push(["seek", time]); },
    async getStatus() { return state; },
    // 电视从该片段起点继续播：每次心跳往前走一点，队列据此累计"本片段已播秒数"。
    async getPosition() { position += 0.05; return { currentTime: position, duration: 100 }; },
    async setVolume(volume) { calls.push(["volume", volume]); },
  };
  const service = createCastService({
    compatibleMediaRoot: directory, idlePollMs: 10, onPlaybackActivity: () => { beats++; },
    // 逐段模式：本文件测的是"每段一次 SetAVTransportURI"的老路径。
    continuousIdle: false,
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "客厅电视", address: "192.168.1.20", expiresAt: Date.now() + 60000, renderingControl: {} }],
    selectLocalAddress: () => "192.168.1.2", createTransport: () => transport,
    gateway: { async start() {}, register() { return { id: String(++tokenId) }; }, getUrl(token) { return `http://192.168.1.2/${token.id}`; }, revoke(id) { revoked.push(id); }, extend() {}, async close() {} },
  });
  const items = [
    { videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 100, startTime: 10, endTime: 12 },
    { videoId: "root:b", rootId: "root", relativePath: "b.mp4", title: "b", duration: 100, startTime: 30, endTime: 40 },
  ];
  try {
    await service.discover();
    const created = await service.createSession({ deviceId: "tv", idleQueue: items });
    assert.equal(created.idle.index, 0);
    assert.equal(created.currentTime, 10);
    // 不发任何 getSession 请求，模拟手机锁屏：连播完全由服务端推进。
    for (let i = 0; i < 1500 && calls.filter(([name]) => name === "media").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    const mediaCalls = calls.filter(([name]) => name === "media");
    assert.deepEqual(mediaCalls.map(([, title]) => title), ["a", "b"]);
    // 换段起点写在媒体 URL 里，由网关直接从该位置出流；不再补 Seek REL_TIME。
    assert.equal(mediaCalls[0][2], "http://192.168.1.2/1?seg=0&t=10.000");
    assert.equal(mediaCalls[1][2], "http://192.168.1.2/2?seg=1&t=30.000");
    assert.deepEqual(calls.filter(([name]) => name === "seek"), []);
    assert.ok(beats > 0);
    assert.ok(revoked.length > 0);
    const polled = await service.getSession(created.id);
    assert.equal(polled.videoId, "root:b", "换段后会话应指向新片段");
    await service.command(created.id, { command: "pause" });
    assert.equal((await service.getSession(created.id)).idle.paused, true);
    const retried = await service.command(created.id, { command: "idleRetry" });
    assert.equal(retried.idle.paused, false);
    await service.command(created.id, { command: "setVolume", volume: 0.4 });
    assert.deepEqual(calls.at(-1), ["volume", 0.4]);
    await assert.rejects(service.command(created.id, { command: "seek", time: 10 }), /挂机模式/);
    await service.stopSession(created.id);
    const beatCount = beats;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(beats, beatCount);
    assert.equal(state, "STOPPED");
  } finally { await service.close(); await rm(directory, { recursive: true, force: true }); }
});
