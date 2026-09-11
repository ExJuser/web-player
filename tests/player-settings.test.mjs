import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { parsePlayerSettings } = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));
const { defaultPlayerSettings } = await importTsModule(new URL("../src/playerConstants.ts", import.meta.url));

test("mute state survives a reload alongside volume", () => {
  // 静音以前完全不持久化：刷新后 isMuted 回到 false，于是按已保存音量直接出声。
  const restored = parsePlayerSettings({ volume: 0.5, muted: true });
  assert.equal(restored.volume, 0.5);
  assert.equal(restored.muted, true);
});

test("missing or invalid settings fall back to the defaults", () => {
  assert.equal(parsePlayerSettings(undefined).muted, defaultPlayerSettings.muted);
  assert.equal(parsePlayerSettings({}).muted, false);
  assert.equal(parsePlayerSettings({ muted: "yes" }).muted, false);
  assert.equal(parsePlayerSettings(null).volume, defaultPlayerSettings.volume);
});

test("volume is clamped and mute is coerced to a boolean", () => {
  assert.equal(parsePlayerSettings({ volume: 3 }).volume, 1);
  assert.equal(parsePlayerSettings({ volume: -1 }).volume, 0);
  assert.equal(parsePlayerSettings({ volume: 0.25, muted: false }).muted, false);
});
