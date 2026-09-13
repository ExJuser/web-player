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
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", prompted: false });
  storageModule.writeCastEnhancementPreference({ mode: "general", prompted: true }, storage);
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "general", prompted: true });
  values.set("local-web-player:cast-enhancement", JSON.stringify({ mode: "arbitrary", prompted: "yes" }));
  assert.deepEqual(storageModule.readCastEnhancementPreference(storage), { mode: "off", prompted: false });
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
