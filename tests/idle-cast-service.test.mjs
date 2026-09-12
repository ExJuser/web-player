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
  let position = 10;
  let state = "PLAYING";
  let beats = 0;
  let tokenId = 0;
  const revoked = [];
  const transport = {
    async setMedia(media) { calls.push(["media", media.title]); },
    async play() { state = "PLAYING"; }, async pause() { state = "PAUSED_PLAYBACK"; }, async stop() { state = "STOPPED"; },
    async seek(time) { position = time; calls.push(["seek", time]); },
    async getStatus() { return state; }, async getPosition() { return { currentTime: position, duration: 100 }; },
    async setVolume(volume) { calls.push(["volume", volume]); },
  };
  const service = createCastService({
    compatibleMediaRoot: directory, idlePollMs: 10, onPlaybackActivity: () => { beats++; },
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "客厅电视", address: "192.168.1.20", expiresAt: Date.now() + 60000, renderingControl: {} }],
    selectLocalAddress: () => "192.168.1.2", createTransport: () => transport,
    gateway: { async start() {}, register() { return { id: String(++tokenId) }; }, getUrl(token) { return `http://192.168.1.2/${token.id}`; }, revoke(id) { revoked.push(id); }, extend() {}, async close() {} },
  });
  const items = [
    { videoId: "root:a", rootId: "root", relativePath: "a.mp4", title: "a", duration: 100, startTime: 10, endTime: 20 },
    { videoId: "root:b", rootId: "root", relativePath: "b.mp4", title: "b", duration: 100, startTime: 30, endTime: 40 },
  ];
  try {
    await service.discover();
    const created = await service.createSession({ deviceId: "tv", idleQueue: items });
    assert.equal(created.idle.index, 0);
    assert.equal(created.currentTime, 10);
    position = 20;
    // 不发任何 getSession 请求，模拟手机锁屏。
    for (let i = 0; i < 100 && calls.filter(([name]) => name === "media").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(calls.slice(0, 4), [["media", "a"], ["seek", 10], ["media", "b"], ["seek", 30]]);
    assert.ok(beats > 0);
    assert.ok(revoked.length > 0);
    const polled = await service.getSession(created.id);
    assert.equal(polled.videoId, "root:b");
    assert.equal(polled.idle.index, 1);
    await service.command(created.id, { command: "pause" });
    assert.equal((await service.getSession(created.id)).idle.paused, true);
    const retried = await service.command(created.id, { command: "idleRetry" });
    assert.equal(retried.idle.paused, false);
    assert.equal(retried.currentTime, 30);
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
