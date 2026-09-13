import assert from "node:assert/strict";
import test from "node:test";

import { castEnhancementBitrateBudgetKbps, nextCastEnhancementPlan, shouldDegradeForReceiverStall } from "../server/casting/castEnhancementFallback.mjs";

const plan4k = {
  profile: "general",
  encoder: "hevc",
  targetWidth: 3840,
  targetHeight: 2160,
  maxrate: "25M",
  bufsize: "50M",
  shaderPath: "general.hook",
};

test("enhancement fallback follows the failure-specific route", () => {
  assert.equal(nextCastEnhancementPlan(plan4k, "deviceRejected", { encoders: { h264: true } }).encoder, "h264");
  assert.deepEqual(nextCastEnhancementPlan(plan4k, "receiverStalled", {}).targetHeight, 1440);
  const slow1440 = nextCastEnhancementPlan(plan4k, "transcodeTooSlow", {});
  assert.equal(slow1440.targetHeight, 1440);
  assert.equal(slow1440.maxrate, "15M");
  assert.equal(nextCastEnhancementPlan(slow1440, "transcodeTooSlow", {}).shaderPath, null);
  assert.equal(nextCastEnhancementPlan({ ...slow1440, shaderPath: null }, "transcodeTooSlow", {}), null);
  assert.equal(nextCastEnhancementPlan(plan4k, "transcodeFailed", {}), null);
});

test("bitrate budget is parsed from the actual enhancement plan", () => {
  assert.equal(castEnhancementBitrateBudgetKbps(plan4k), 25_000);
  assert.equal(castEnhancementBitrateBudgetKbps({ maxrate: "15M" }), 15_000);
  assert.equal(castEnhancementBitrateBudgetKbps({}), 0);
});

test("receiver stall requires position, bitrate, and HTTP backpressure together", () => {
  const pressured = {
    plan: plan4k,
    receiverEverAdvanced: true,
    lastReceiverProgressAt: 1_000,
    transfer: { backpressureCount: 3, lastBackpressureAt: 10_000 },
    outputBitrateKbps: 22_000,
    now: 11_000,
  };
  assert.equal(shouldDegradeForReceiverStall(pressured), true);
  assert.equal(shouldDegradeForReceiverStall({ ...pressured, receiverEverAdvanced: false }), false);
  assert.equal(shouldDegradeForReceiverStall({ ...pressured, outputBitrateKbps: 10_000 }), false);
  assert.equal(shouldDegradeForReceiverStall({ ...pressured, transfer: { backpressureCount: 0, lastBackpressureAt: 0 } }), false);
});
