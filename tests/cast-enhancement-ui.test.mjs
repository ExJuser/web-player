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

test("idle enhancement status counts cut segments instead of pretending a realtime stream", () => {
  // 挂机没有长跑的转码流：用"已切好的段数 / 队列段数 + 本段耗时"表达进展。
  assert.equal(enhancementUi.formatCastEnhancementStatus({
    active: true,
    requestedMode: "auto",
    targetHeight: 2160,
    segmentSeconds: 21.6,
    preparedSegments: 24,
    plannedSegments: 60,
    bitrate: 18.4,
    elapsedSeconds: 512,
  }), "增强中 · 4K · 已备 24/60 段 · 本段 22s · 18.4 Mbps · 运行 512s");

  // 队列里有 HDR/10-bit 片段被排除时必须说出来，不能悄悄少播。
  assert.match(enhancementUi.formatCastEnhancementStatus({
    active: true,
    requestedMode: "general",
    targetHeight: 1440,
    segmentSeconds: 8,
    preparedSegments: 3,
    plannedSegments: 10,
    ineligibleSegments: 2,
  }), /跳过 2 段/);

  // 分母是"可增强段数"：被排除的段永远切不出来，用队列总数会得到一个到不了的分子/分母。
  assert.match(enhancementUi.formatCastEnhancementStatus({
    active: true,
    requestedMode: "general",
    targetHeight: 1440,
    preparedSegments: 8,
    plannedSegments: 10,
    eligibleSegments: 8,
    ineligibleSegments: 2,
  }), /已备 8\/8 段/);

  assert.equal(enhancementUi.describeCastEnhancementReason("idleContinuousRequired"), "挂机连续流不可用，无法启用增强");
  assert.equal(enhancementUi.describeCastEnhancementReason("noEligibleSegments"), "队列里没有可以进入增强流的片段");
});
