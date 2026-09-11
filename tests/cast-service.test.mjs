import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createCastService } from "../server/casting/castService.mjs";

test("creates, controls, polls, and stops a DLNA session", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-service-"));
  const filePath = path.join(directory, "movie.mp4");
  await writeFile(filePath, "media");
  const calls = [];
  const revoked = [];
  const extended = [];
  let remoteState = "STOPPED";
  let reportedPlaybackRate = null;
  let reportedPosition = { currentTime: 42, duration: 120 };
  let now = 1_000;
  const playbackRateErrors = [];
  let tokenIndex = 0;
  const gateway = {
    async start() { return 3002; },
    register(source) {
      calls.push(["register", source.filePath]);
      tokenIndex += 1;
      return { id: `token-${tokenIndex}`, path: `/cast/media/secret-${tokenIndex}`, expiresAt: Date.now() + 1000 };
    },
    registerTranscoded(source) {
      calls.push(["registerTranscoded", source]);
      tokenIndex += 1;
      return { id: `token-${tokenIndex}`, path: `/cast/media/secret-${tokenIndex}.ts`, expiresAt: Date.now() + 1000 };
    },
    getUrl(token, address) { return `http://${address}:3002${token.path}`; },
    revoke(id) { revoked.push(id); },
    extend(id) { extended.push(id); return Date.now() + 1000; },
    async close() {},
  };
  const transport = {
    async setMedia(media) { calls.push(["setMedia", media]); },
    async play(rate) {
      calls.push(["play", rate]);
      const error = playbackRateErrors.shift();
      if (error) throw error;
    },
    async pause() { calls.push(["pause"]); },
    async stop() { calls.push(["stop"]); },
    async seek(time) { calls.push(["seek", time]); },
    async getStatus() { return remoteState; },
    async getPlaybackRate() { return reportedPlaybackRate; },
    async getPosition() { return reportedPosition; },
    async getVolume() { return null; },
    async setVolume() {},
  };
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    loadConfig: async () => ({ media: { roots: [{ id: "root", label: "Root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{
      id: "uuid:tv",
      name: "TV",
      modelName: "Fake",
      address: "192.168.1.20",
      expiresAt: Date.now() + 60_000,
      avTransport: {},
      renderingControl: null,
    }],
    createTransport: () => transport,
    hasFfmpeg: async () => true,
    now: () => now,
    selectLocalAddress: () => "192.168.1.2",
    selectDefaultLocalAddress: () => "192.168.1.2",
  });

  try {
    const discovery = await service.discover();
    assert.equal(discovery.devices[0].name, "TV");
    const session = await service.createSession({
      deviceId: "uuid:tv",
      videoId: "video-id",
      rootId: "root",
      relativePath: "movie.mp4",
      sourceChoice: "original",
      duration: 120,
      currentTime: 12,
      playbackRate: 1.5,
      autoplay: true,
    });
    assert.equal(session.state, "casting");
    assert.equal(session.playbackRate, 1.5);
    assert.deepEqual(calls.slice(0, 4).map((entry) => entry[0]), ["register", "setMedia", "play", "seek"]);
    assert.equal(calls[1][1].url, "http://192.168.1.2:3002/cast/media/secret-1");
    assert.equal(calls[2][1], 1.5);

    const starting = await service.getSession(session.id);
    assert.equal(starting.state, "connecting");
    assert.deepEqual(revoked, []);
    remoteState = "PLAYING";

    const paused = await service.command(session.id, { command: "pause" });
    assert.equal(paused.state, "paused");
    await service.command(session.id, { command: "play" });
    assert.equal(calls.at(-1)[1], 1.5);
    const faster = await service.command(session.id, { command: "setPlaybackRate", playbackRate: 1.5 });
    assert.equal(faster.playbackRate, 1.5);
    assert.equal(calls.at(-1)[1], 1.5);
    playbackRateErrors.push(Object.assign(new Error("Transition not available (701)"), { code: "701" }));
    const retryRate = await service.command(session.id, { command: "setPlaybackRate", playbackRate: 2 });
    assert.equal(retryRate.canSetPlaybackRate, true);
    assert.equal(retryRate.playbackRate, 2);
    assert.equal(retryRate.playbackRateMode, "server");
    assert.equal(calls.findLast((entry) => entry[0] === "registerTranscoded")[1].startTime, 42);
    reportedPosition = { currentTime: 120, duration: 120 };
    remoteState = "TRANSITIONING";
    now += 2_000;
    const transcodedProgress = await service.getSession(session.id);
    assert.equal(transcodedProgress.state, "casting");
    assert.equal(transcodedProgress.currentTime, 46);
    const normalRate = await service.command(session.id, { command: "setPlaybackRate", playbackRate: 1 });
    assert.equal(normalRate.playbackRateMode, "device");
    reportedPlaybackRate = 1;
    const ignoredRate = await service.command(session.id, { command: "setPlaybackRate", playbackRate: 1.5 });
    assert.equal(ignoredRate.playbackRateMode, "server");
    reportedPlaybackRate = null;
    await service.command(session.id, { command: "setPlaybackRate", playbackRate: 1 });
    await service.command(session.id, { command: "seek", time: 30 });
    reportedPosition = { currentTime: 42, duration: 120 };
    const polled = await service.getSession(session.id);
    assert.equal(polled.currentTime, 42);
    assert.equal(polled.duration, 120);
    assert.deepEqual(extended, ["token-1", "token-2", "token-5"]);

    const stopped = await service.stopSession(session.id);
    assert.equal(stopped.remoteStopConfirmed, true);
    assert.deepEqual(revoked.slice(0, 5), ["token-1", "token-2", "token-3", "token-4", "token-5"]);

    const pausedSession = await service.createSession({
      deviceId: "uuid:tv",
      videoId: "video-id",
      rootId: "root",
      relativePath: "movie.mp4",
      sourceChoice: "original",
      currentTime: 18,
      autoplay: false,
    });
    assert.equal(pausedSession.state, "paused");
    assert.deepEqual(calls.slice(-4).map((entry) => entry[0]), ["setMedia", "play", "seek", "pause"]);
    await service.stopSession(pausedSession.id);

    const mediaToken = await service.createMediaToken({
      videoId: "video-id",
      rootId: "root",
      relativePath: "movie.mp4",
      sourceChoice: "original",
    });
    assert.equal(mediaToken.url, "http://192.168.1.2:3002/cast/media/secret-7");
    assert.equal(service.refreshMediaToken(mediaToken.id).id, "token-7");
    service.revokeMediaToken(mediaToken.id);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
