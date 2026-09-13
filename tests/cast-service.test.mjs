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

test("starts enhanced playback, preserves it across restarts, and keeps server speed when disabled", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-enhanced-service-"));
  await writeFile(path.join(directory, "movie.mp4"), "media");
  const registrations = [];
  const revoked = [];
  let tokenIndex = 0;
  let now = 1_000;
  let mediaRejections = 0;
  let genericMediaFailures = 0;
  const enhancementActivity = [];
  const gateway = {
    async start() { return 3002; },
    register() { tokenIndex += 1; return { id: `token-${tokenIndex}`, path: `/cast/media/${tokenIndex}` }; },
    registerTranscoded(input) {
      registrations.push(input);
      tokenIndex += 1;
      return { id: `token-${tokenIndex}`, path: `/cast/media/${tokenIndex}.ts` };
    },
    getUrl(token, address) { return `http://${address}:3002${token.path}`; },
    revoke(id) { revoked.push(id); },
    extend() {},
    async close() {},
  };
  const transport = {
    async setMedia() {
      if (genericMediaFailures > 0) {
        genericMediaFailures -= 1;
        throw new Error("temporary setMedia failure");
      }
      if (mediaRejections > 0) {
        mediaRejections -= 1;
        throw Object.assign(new Error("Transition not available"), { code: "701" });
      }
    },
    async play() {}, async pause() {}, async stop() {}, async seek() {},
    async getStatus() { return "PLAYING"; },
    async getPosition() { return { currentTime: 0, duration: 120 }; },
    async getVolume() { return null; },
  };
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 60_000, avTransport: {} }],
    createTransport: () => transport,
    hasFfmpeg: async () => true,
    loadEnhancementCapabilities: async () => ({
      available: true,
      encoders: { hevc: true, h264: true },
      profiles: { general: { available: true }, anime: { available: true } },
    }),
    prepareEnhancementShaderPaths: async () => ({ general: "D:\\app\\general.hook", anime: "D:\\app\\anime.hook" }),
    probeMedia: async () => ({ streams: [{ codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "60/1", pix_fmt: "yuv420p" }] }),
    now: () => now,
    onEnhancementActivityChange: (active) => enhancementActivity.push(active),
    selectLocalAddress: () => "192.168.1.2",
  });

  try {
    await service.discover();
    const session = await service.createSession({
      deviceId: "tv", rootId: "root", relativePath: "movie.mp4", videoId: "video", duration: 120,
      currentTime: 12, playbackRate: 1, autoplay: true, mediaMode: "general", enhance: { mode: "auto" },
    });
    assert.equal(session.enhance.active, true);
    assert.equal(session.enhance.profile, "general");
    assert.equal(session.enhance.targetHeight, 1440);
    assert.deepEqual(enhancementActivity, [true]);
    assert.equal(registrations[0].enhance.encoder, "hevc");
    assert.equal(registrations[0].startTime, 12);
    registrations[0].onProgress({ speed: 2.1, bitrate: 13_500 });
    assert.equal(service.listSessions().sessions[0].enhance.bitrate, 13.5);

    now += 2_000;
    await service.command(session.id, { command: "seek", time: 30 });
    assert.equal(registrations.at(-1).enhance.profile, "general");
    await service.command(session.id, { command: "setPlaybackRate", playbackRate: 2 });
    assert.equal(registrations.at(-1).playbackRate, 2);
    assert.equal(registrations.at(-1).enhance.profile, "general");

    const disabled = await service.command(session.id, { command: "setEnhancement", mode: "off" });
    assert.equal(disabled.enhance.active, false);
    assert.equal(enhancementActivity.at(-1), false);
    assert.equal(disabled.playbackRateMode, "server");
    assert.equal(registrations.at(-1).playbackRate, 2);
    assert.equal(registrations.at(-1).enhance, undefined);

    genericMediaFailures = 2;
    await assert.rejects(
      service.command(session.id, { command: "setEnhancement", mode: "general" }),
      /temporary setMedia failure/,
    );
    const preserved = await service.getSession(session.id);
    assert.equal(preserved.enhance.active, false);
    assert.equal(preserved.playbackRateMode, "server");

    const enabled = await service.command(session.id, { command: "setEnhancement", mode: "general" });
    assert.equal(enabled.enhance.active, true);
    assert.equal(enhancementActivity.at(-1), true);
    assert.equal(registrations.at(-1).enhance.profile, "general");
    assert.ok(revoked.length >= 4);

    registrations.at(-1).onExit({ expected: false, code: 1, diagnostics: ["encoder failed"] });
    await new Promise((resolve) => setImmediate(resolve));
    const degraded = await service.getSession(session.id);
    assert.equal(degraded.enhance.active, false);
    assert.equal(degraded.enhance.degradedReason, "transcodeFailed");
    assert.equal(degraded.errorCode, "enhanceDegraded");
    assert.equal(enhancementActivity.at(-1), false);

    await service.stopSession(session.id);
    mediaRejections = 2;
    const retried = await service.createSession({
      deviceId: "tv", rootId: "root", relativePath: "movie.mp4", videoId: "video-retried", duration: 120,
      currentTime: 0, playbackRate: 1, autoplay: true, mediaMode: "general", enhance: { mode: "auto" },
    });
    assert.equal(retried.enhance.active, true);
    assert.equal(retried.enhance.encoder, "h264");
    assert.equal(retried.enhance.degradedReason, "deviceRejected");
    assert.deepEqual(retried.enhance.attempts, [{ encoder: "hevc", targetHeight: 1440, reason: "deviceRejected" }]);
    await service.stopSession(retried.id);

    const remembered = await service.createSession({
      deviceId: "tv", rootId: "root", relativePath: "movie.mp4", videoId: "video-remembered", duration: 120,
      currentTime: 0, playbackRate: 1, autoplay: true, mediaMode: "general",
      enhance: {
        mode: "auto",
        deviceProfile: {
          hevc1440: false,
          failureReasons: { hevc1440: "deviceRejected" },
          checkedAt: Date.now(),
        },
      },
    });
    assert.equal(remembered.enhance.encoder, "h264");
    assert.equal(remembered.enhance.targetHeight, 1440);
    assert.equal(registrations.at(-1).enhance.encoder, "h264");

    const slowRegistration = registrations.at(-1);
    slowRegistration.onProgress({ speed: 0.9, bitrate: 15_000 });
    slowRegistration.onProgress({ speed: 0.8, bitrate: 15_000 });
    slowRegistration.onProgress({ speed: 0.7, bitrate: 15_000 });
    await new Promise((resolve) => setImmediate(resolve));
    const slowed = await service.getSession(remembered.id);
    assert.equal(slowed.enhance.active, true);
    assert.equal(slowed.enhance.degradedReason, "transcodeTooSlow");
    assert.deepEqual(slowed.enhance.attempts, [{ encoder: "h264", targetHeight: 1440, reason: "transcodeTooSlow" }]);
    assert.equal(registrations.at(-1).enhance.shaderPath, null);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
