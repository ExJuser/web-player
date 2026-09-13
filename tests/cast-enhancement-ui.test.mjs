import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const enhancementUi = await importTsModule(new URL("../src/casting/castEnhancementUi.ts", import.meta.url));

test("cast enhancement status exposes output resolution, speed, and bitrate", () => {
  assert.equal(enhancementUi.formatCastEnhancementStatus({
    active: true,
    requestedMode: "auto",
    targetHeight: 2160,
    speed: 1.76,
    bitrate: 18.94,
    elapsedSeconds: 12.8,
  }), "增强中 · 4K · 1.8x · 18.9 Mbps · 运行 12s");
});

test("cast enhancement degradation is explained in Chinese", () => {
  assert.equal(enhancementUi.formatCastEnhancementStatus({
    active: false,
    requestedMode: "anime",
    degradedReason: "hdrUnsupported",
  }), "已降级为原画 · HDR 或 10-bit 片源暂不启用增强");
  assert.match(enhancementUi.describeCastEnhancementCapability({
    available: false,
    vulkan: true,
    encoders: { hevc: false, h264: false },
    profiles: { anime: { available: false, shader: false }, general: { available: false, shader: false } },
    reason: "nvencUnavailable",
  }), /NVIDIA/);
});
