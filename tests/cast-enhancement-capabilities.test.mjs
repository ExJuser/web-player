import assert from "node:assert/strict";
import test from "node:test";

import { createCastEnhancementCapabilitiesLoader } from "../server/casting/castEnhancementCapabilities.mjs";

test("probes executable Vulkan, NVENC, and shader profiles once", async () => {
  const calls = [];
  const load = createCastEnhancementCapabilitiesLoader({
    shaderPaths: { general: "D:\\app\\general.hook", anime: "D:\\app\\anime.hook" },
    accessImpl: async () => undefined,
    runProcess: async (command, args) => {
      calls.push([command, args]);
      if (args.includes("h264_nvenc")) throw new Error("not available");
    },
  });
  const first = await load();
  const second = await load();
  assert.equal(first, second);
  assert.deepEqual(first, {
    available: true,
    vulkan: true,
    encoders: { hevc: true, h264: false },
    profiles: {
      general: { available: true, shader: true },
      anime: { available: true, shader: true },
    },
    reason: null,
  });
  assert.equal(calls.length, 5);
  assert.ok(calls[0][1].some((arg) => arg.includes("libplacebo=w=64:h=64")));
  assert.ok(calls.some(([, args]) => args.includes("hevc_nvenc")));
  assert.ok(calls.some(([, args]) => args.some((arg) => arg.includes("D\\:/app/anime.hook"))));
});

test("reports a precise unavailable reason without compiling missing shaders", async () => {
  const calls = [];
  const load = createCastEnhancementCapabilitiesLoader({
    shaderPaths: { general: "D:\\missing.hook" },
    accessImpl: async () => { throw new Error("missing"); },
    runProcess: async (command, args) => { calls.push([command, args]); },
  });
  const result = await load();
  assert.equal(result.available, false);
  assert.equal(result.reason, "shaderUnavailable");
  assert.equal(result.profiles.general.available, false);
  assert.equal(result.profiles.anime.available, false);
  assert.equal(calls.length, 3);
});

test("reports Vulkan failure ahead of encoder and shader availability", async () => {
  const load = createCastEnhancementCapabilitiesLoader({
    shaderPaths: { general: "D:\\app\\general.hook" },
    accessImpl: async () => undefined,
    runProcess: async (command, args) => {
      if (args.includes("-init_hw_device")) throw new Error("no Vulkan");
    },
  });
  const result = await load();
  assert.equal(result.available, false);
  assert.equal(result.vulkan, false);
  assert.equal(result.reason, "vulkanUnavailable");
});
