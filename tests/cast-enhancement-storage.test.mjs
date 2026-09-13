import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const storageModule = await importTsModule(new URL("../src/casting/castEnhancementStorage.ts", import.meta.url));

test("cast enhancement preference defaults safely and round-trips without changing player data", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", resumeMode: "auto", prompted: false });
  storageModule.writeCastEnhancementPreference({ mode: "general", prompted: true }, storage);
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "general", resumeMode: "general", prompted: true });
  // 关掉增强不该丢掉用户记住的档位：关掉再打开要回到 general，而不是回落到自动。
  storageModule.writeCastEnhancementPreference({ mode: "off", prompted: true }, storage);
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", resumeMode: "general", prompted: true });
  values.set("local-web-player:cast-enhancement", JSON.stringify({ mode: "arbitrary", prompted: "yes" }));
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", resumeMode: "auto", prompted: false });
});

test("cast device enhancement profiles keep validated combinations and expire", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.equal(storageModule.readCastDeviceEnhancementProfile("tv-a", storage, 1_000), null);
  storageModule.updateCastDeviceEnhancementProfile("tv-a", {
    hevc2160: false,
    failureReasons: { hevc2160: "deviceRejected" },
  }, storage, 1_000);
  storageModule.updateCastDeviceEnhancementProfile("tv-a", { h2642160: true, transcodedMpegTs: true }, storage, 2_000);
  assert.deepEqual(storageModule.readCastDeviceEnhancementProfile("tv-a", storage, 2_000), {
    checkedAt: 2_000,
    failureReasons: { hevc2160: "deviceRejected" },
    hevc2160: false,
    h2642160: true,
    transcodedMpegTs: true,
  });
  assert.equal(storageModule.readCastDeviceEnhancementProfile("tv-a", storage, 2_000 + 31 * 24 * 60 * 60 * 1000), null);
});

test("verified and failed enhancement observations use one shared口径 for both cast paths", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  // 普通投屏：有实时 speed 才算跑通。
  storageModule.recordCastEnhancementObservation({
    id: "s1",
    protocol: "dlna",
    deviceId: "tv-a",
    enhance: { active: true, requestedMode: "auto", encoder: "hevc", targetHeight: 2160, speed: 2.1 },
  }, storage, 1_000);
  assert.deepEqual(storageModule.readCastDeviceEnhancementProfile("tv-a", storage, 1_000), {
    checkedAt: 1_000,
    hevc2160: true,
    transcodedMpegTs: true,
    failureReasons: {},
  });

  // 挂机投屏：没有长跑转码流，用"本段耗时 + 已就绪段数"作为跑通的证据。
  storageModule.recordCastEnhancementObservation({
    id: "s2",
    protocol: "dlna",
    deviceId: "tv-b",
    enhance: { active: true, requestedMode: "general", encoder: "hevc", targetHeight: 1440, segmentSeconds: 12, preparedSegments: 3 },
  }, storage, 1_000);
  assert.deepEqual(storageModule.readCastDeviceEnhancementProfile("tv-b", storage, 1_000), {
    checkedAt: 1_000,
    hevc1440: true,
    transcodedMpegTs: true,
    failureReasons: {},
  });

  // 降级尝试要留痕：下一次投屏按同一份记忆直接跳档。
  storageModule.recordCastEnhancementObservation({
    id: "s3",
    protocol: "dlna",
    deviceId: "tv-c",
    enhance: {
      active: false,
      requestedMode: "auto",
      encoder: "h264",
      targetHeight: 1440,
      degradedReason: "transcodeTooSlow",
      attempts: [{ encoder: "hevc", targetHeight: 2160, reason: "transcodeTooSlow" }],
    },
  }, storage, 1_000);
  const recorded = storageModule.readCastDeviceEnhancementProfile("tv-c", storage, 1_000);
  assert.equal(recorded.hevc2160, false);
  assert.equal(recorded.failureReasons.hevc2160, "transcodeTooSlow");

  // 系统投屏（原生）没有设备身份，也没有本机增强：不写画像。
  assert.equal(storageModule.recordCastEnhancementObservation({
    id: "native:1",
    protocol: "native",
    deviceId: null,
    enhance: { active: true, requestedMode: "auto", encoder: "hevc", targetHeight: 2160, speed: 2 },
  }, storage, 1_000), null);
});

test("观测签名只在真正变化时改变：轮询不该每次都重写设备画像", () => {
  const dlna = {
    id: "s1", protocol: "dlna", deviceId: "tv-a",
    enhance: { active: true, requestedMode: "auto", encoder: "hevc", targetHeight: 2160, preparedSegments: 3 },
  };
  // 同一个会话每 1.5s 就是一份新快照：数字在动，但观测签名必须稳定。
  const first = storageModule.castEnhancementObservationKey(dlna);
  assert.equal(storageModule.castEnhancementObservationKey({ ...dlna, enhance: { ...dlna.enhance, preparedSegments: 9, elapsedSeconds: 300 } }), first);
  // 但"第一次拿到真实数字"必须换签名：否则这一档跑通了这条观测永远写不进设备画像。
  assert.notEqual(storageModule.castEnhancementObservationKey({ ...dlna, enhance: { ...dlna.enhance, segmentSeconds: 12 } }), first);
  assert.notEqual(storageModule.castEnhancementObservationKey({ ...dlna, enhance: { ...dlna.enhance, active: false, attempts: [{ encoder: "hevc", targetHeight: 2160, reason: "deviceRejected" }] } }), first);
  assert.equal(storageModule.castEnhancementObservationKey({ id: "native:1", protocol: "native", deviceId: null, enhance: dlna.enhance }), "");
  assert.equal(storageModule.castEnhancementObservationKey({ ...dlna, enhance: { active: false, requestedMode: "off" } }), "");
});
