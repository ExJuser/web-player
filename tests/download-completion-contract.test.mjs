import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [monitorSource, appSource] = await Promise.all([
  read("src/useMediaDownloadMonitor.ts"),
  read("src/App.tsx"),
]);

test("下载完成信号把消失的条目交给 App，而不是只传一个空回调", () => {
  assert.match(monitorSource, /selectRemovedDownloadItems/);
  assert.match(monitorSource, /onItemsRemovedRef\.current\?\.\(removedItems\)/);
});

test("完成通知在刷新媒体库后映射到影片，并提供立即播放", () => {
  assert.match(appSource, /onItemsRemoved: handleDownloadItemsRemoved/);
  assert.match(appSource, /resolveDownloadCompletionVideos\(\{/);
  assert.match(appSource, /previousVideos/);
  assert.match(appSource, /label: "立即播放"/);
  assert.match(appSource, /openDownloadedVideoRef\.current\(first\.id\)/);
  // 隐私模式不带片名，和现有提示条口径一致。
  assert.match(appSource, /isPrivacyMode \? `下载完成，已加入媒体库/);
});
