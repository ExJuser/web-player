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
