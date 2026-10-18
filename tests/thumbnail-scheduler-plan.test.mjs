import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const plan = await importTsModule(new URL("../src/thumbnailSchedulerPlan.ts", import.meta.url));

test("自动重试按 2s / 8s / 30s 退避，超过三档沿用最后一档", () => {
  assert.equal(plan.resolveThumbnailRetryDelay(1), 2000);
  assert.equal(plan.resolveThumbnailRetryDelay(2), 8000);
  assert.equal(plan.resolveThumbnailRetryDelay(3), 30000);
  assert.equal(plan.resolveThumbnailRetryDelay(9), 30000);
  // 0 / 负数属于非法调用，按第一次处理
  assert.equal(plan.resolveThumbnailRetryDelay(0), 2000);
});

test("ready / 终态失败 / 退避未到 / 已有在跑的任务都不再排队", () => {
  const now = 1000;
  assert.equal(plan.isThumbnailJobDue({ status: undefined, attempts: 0, retryAt: 0 }, now), true);
  assert.equal(plan.isThumbnailJobDue({ status: "loading", attempts: 0, retryAt: 0 }, now), true);
  assert.equal(plan.isThumbnailJobDue({ status: "ready", attempts: 0, retryAt: 0 }, now), false);
  assert.equal(plan.isThumbnailJobDue({ status: "failed", attempts: 1, retryAt: 0 }, now), false);
  assert.equal(plan.isThumbnailJobDue({ status: "idle", attempts: 1, retryAt: now + 1 }, now), false);
  assert.equal(plan.isThumbnailJobDue({ status: "idle", attempts: 1, retryAt: now }, now), true);
  assert.equal(plan.isThumbnailJobDue({ status: undefined, attempts: 0, retryAt: 0, inFlight: true }, now), false);
  assert.equal(
    plan.isThumbnailJobDue({ status: "idle", attempts: plan.thumbnailMaxAttempts, retryAt: 0 }, now),
    false,
  );
});

test("源文件 / 媒体库 / ffmpeg 这类环境错误不自动重试，超时和网络错误仍重试", () => {
  assert.equal(plan.isTerminalThumbnailError("源文件不存在或当前媒体库不可读。"), true);
  assert.equal(plan.isTerminalThumbnailError("浏览器媒体库需要先配置本机路径，才能由服务端生成缩略图。"), true);
  assert.equal(plan.isTerminalThumbnailError("未检测到 ffmpeg，无法由服务端生成缩略图。"), true);
  assert.equal(plan.isTerminalThumbnailError("Unknown media root."), true);
  assert.equal(plan.isTerminalThumbnailError("生成视频缩略图超时。"), false);
  assert.equal(plan.isTerminalThumbnailError("Failed to fetch"), false);
  assert.equal(plan.isTerminalThumbnailError("[Parsed_pad_2] Padded dimensions cannot be smaller…"), false);
});

test("下一次重试时间取未来最近的一条，不把 Infinity 算进去", () => {
  const now = 1000;
  assert.equal(plan.nextThumbnailRetryAt([
    { retryAt: now + 5000 },
    { retryAt: now + 1200 },
    { retryAt: Number.POSITIVE_INFINITY },
    { retryAt: now - 10 },
  ], now), now + 1200);
  assert.equal(plan.nextThumbnailRetryAt([{ retryAt: Number.POSITIVE_INFINITY }], now), null);
  assert.equal(plan.nextThumbnailRetryAt([], now), null);
});
