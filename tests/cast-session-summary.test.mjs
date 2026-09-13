import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { castSessionStateText, describeCastSessionRow, detachedCastCommandLabel } = await importTsModule(
  new URL("../src/casting/castSessionSummary.ts", import.meta.url),
);

const formatTime = (seconds) => `${Math.round(seconds)}s`;
const base = {
  id: "session-1",
  protocol: "dlna",
  state: "casting",
  deviceId: "tv",
  deviceName: "客厅电视",
  videoId: "root:movie",
  currentTime: 60,
  duration: 120,
  volume: null,
  playbackRate: 1,
  canSeek: true,
  canPause: true,
  canSetVolume: false,
  canSetPlaybackRate: true,
  lastUpdatedAt: 1_000,
};

test("挂机投屏行说明段/轮与异常，而不是给一条会误导的进度条", () => {
  const row = describeCastSessionRow({
    ...base,
    title: "挂机片段",
    idle: { index: 3, round: 2, elapsed: 12, paused: true, failureCount: 2, consecutiveFailures: 1, completedKeys: [], failures: [], continuous: true },
  }, formatTime);
  assert.equal(row.title, "挂机片段");
  assert.equal(row.kindLabel, "挂机投屏（单流连播）");
  assert.equal(row.statusText, "正在投屏");
  assert.match(row.meta, /客厅电视/);
  assert.match(row.meta, /第 4 段 · 第 2 轮/);
  assert.match(row.meta, /挂机已暂停/);
  assert.match(row.meta, /连续 1 段异常/);
  assert.match(row.meta, /片段异常 2 次/);
  assert.equal(row.percent, null, "挂机是服务端推进的长任务，进度条只会误导");
});

test("后台任务行要带出增强状态：网页异常中断后这是唯一的入口", () => {
  const enhancing = describeCastSessionRow({
    ...base,
    idle: { index: 0, round: 1, elapsed: 0, paused: false, failureCount: 0, consecutiveFailures: 0, completedKeys: [], failures: [], continuous: true },
    enhance: { active: true, requestedMode: "auto", targetHeight: 2160, preparedSegments: 4, plannedSegments: 9, eligibleSegments: 8, segmentSeconds: 12 },
  }, formatTime);
  assert.match(enhancing.meta, /增强中 · 4K · 已备 4\/8 段/);

  const degraded = describeCastSessionRow({
    ...base,
    idle: { index: 0, round: 1, elapsed: 0, paused: false, failureCount: 0, consecutiveFailures: 0, completedKeys: [], failures: [], continuous: true },
    enhance: { active: false, requestedMode: "auto", degradedReason: "hdrUnsupported" },
  }, formatTime);
  assert.match(degraded.meta, /已降级为原画/);

  // 没请求过增强的普通投屏行不该多一句"增强已关闭"。
  assert.doesNotMatch(describeCastSessionRow({ ...base, enhance: { active: false, requestedMode: "off" } }, formatTime).meta, /增强/);
  assert.doesNotMatch(describeCastSessionRow(base, formatTime).meta, /增强/);
});

test("普通影片投屏行保留进度，标题缺失时有明确占位", () => {
  const row = describeCastSessionRow({ ...base, title: "   " }, formatTime);
  assert.equal(row.title, "投屏影片");
  assert.equal(row.kindLabel, "影片投屏");
  assert.equal(row.percent, 50);
  assert.match(row.meta, /60s \/ 120s/);
  assert.equal(describeCastSessionRow({ ...base, duration: 0 }, formatTime).percent, null, "时长未知时不能编一个百分比");
});

test("会话状态文案覆盖全部断线口径", () => {
  assert.equal(castSessionStateText("connecting"), "正在连接");
  assert.equal(castSessionStateText("paused"), "投屏已暂停");
  assert.equal(castSessionStateText("stopping"), "正在停止");
  assert.equal(castSessionStateText("disconnected"), "电视已断开");
  assert.equal(castSessionStateText("error"), "投屏异常");
  assert.equal(castSessionStateText("casting"), "正在投屏");
});

test("断开命令标题带设备名，避免两台电视同名影片分不清", () => {
  assert.equal(detachedCastCommandLabel({ ...base, title: "电影" }), "电影（客厅电视）");
  assert.equal(detachedCastCommandLabel({ ...base, title: "", idle: { index: 0, round: 1 } }), "挂机连播（客厅电视）");
});
