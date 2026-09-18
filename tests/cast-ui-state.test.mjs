import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const castUiState = await importTsModule(new URL("../src/casting/castUiState.ts", import.meta.url));

test("casting availability reports the first actionable boundary", () => {
  const base = { castingEnabled: true, hasCurrentVideo: true, isSegmentPlaybackActive: false, hasServerMediaAccess: true };
  assert.equal(castUiState.getCastDisabledReason(base), "");
  assert.equal(castUiState.getCastDisabledReason({ ...base, castingEnabled: false }), "投屏功能已在本机配置中禁用");
  assert.equal(castUiState.getCastDisabledReason({ ...base, hasCurrentVideo: false }), "请先选择影片");
  assert.equal(castUiState.getCastDisabledReason({ ...base, isSegmentPlaybackActive: true }), "片段连播暂不支持投屏");
  assert.equal(castUiState.getCastDisabledReason({ ...base, hasServerMediaAccess: false }), "该媒体库需要先配置本机真实路径才能投屏");
});

test("relative seeking uses the remote timeline while casting", () => {
  const local = { currentTime: 12, duration: 90 };
  const remote = { currentTime: 48, duration: 120 };
  assert.equal(castUiState.resolveRelativeSeekSnapshot(remote, local), remote);
  assert.equal(castUiState.resolveRelativeSeekSnapshot(null, local), local);
});

test("设备被旧投屏会话占用时补上断开入口的提示", () => {
  const busy = "该设备已有投屏会话，请先停止原投屏。";
  assert.match(castUiState.withDetachedCastHint(busy), /后台任务/);
  // 其它错误原样透传，不要给每条失败都塞一句无关提示。
  assert.equal(castUiState.withDetachedCastHint("投屏设备已离线，请重新搜索。"), "投屏设备已离线，请重新搜索。");
});

/**
 * 挂机画面区的状态口径：会话存在 ≠ 电视还在播。
 * 电视断开/失联时必须如实说断开，准备下一段时要说在准备，只有真在播才说"正在投屏"。
 */
test("挂机画面区按服务端状态说明电视到底在做什么", () => {
  assert.equal(castUiState.describeIdleCastStage(null), null);

  const connecting = castUiState.describeIdleCastStage({
    state: "connecting",
    deviceName: "客厅电视",
    idle: { preparedSegments: 1, plannedSegments: 8, preparingSegmentSeconds: 12.8 },
  });
  assert.equal(connecting.tone, "preparing");
  assert.equal(connecting.title, "正在准备投屏到 客厅电视");
  assert.match(connecting.detail, /已完成 1\/8/);
  assert.match(connecting.detail, /本段已处理 12 秒/);

  const casting = castUiState.describeIdleCastStage({ state: "casting", deviceName: "客厅电视" });
  assert.equal(casting.tone, "casting");
  assert.match(casting.title, /正在投屏到 客厅电视/);

  for (const state of ["disconnected", "error"]) {
    const offline = castUiState.describeIdleCastStage({ state, deviceName: "客厅电视" });
    assert.equal(offline.tone, "offline");
    assert.match(offline.title, /连接已断开/);
    assert.match(offline.detail, /后台任务/);
    assert.doesNotMatch(offline.title, /正在投屏/);
  }

  // 这一批播完、下一段还在切：既不能说"正在投屏"，也不能说"电视已断开"（电视是好的）。
  const preparing = castUiState.describeIdleCastStage({ state: "disconnected", deviceName: "客厅电视", idle: { waitingForNextBatch: true } });
  assert.equal(preparing.tone, "preparing");
  assert.match(preparing.title, /正在准备下一段/);

  const paused = castUiState.describeIdleCastStage({ state: "paused", deviceName: "客厅电视" });
  assert.match(paused.title, /已在 客厅电视 暂停/);
});
