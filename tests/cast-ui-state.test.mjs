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
