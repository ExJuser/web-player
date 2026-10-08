import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const layoutSource = await readFile(new URL("../src/playerLayout.ts", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

/** 从某段源码里取出一段，用来把断言限定在相关逻辑内。 */
function sliceFrom(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `找不到 ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `找不到 ${endMarker}`);
  return source.slice(start, end);
}

test("自适应分配的侧边列表宽度也封顶在手动上限", () => {
  // 竖屏影片铺满列高只需要很窄的播放器列（列高 × 视频宽高比），不封顶时剩余宽度全塞给列表：
  // 实测 2547px 宽的窗口里列表列被撑到 1570px，条目卡片整片留白。
  //
  // 这段口径已经搬到 src/playerLayout.ts（自适应分配与手动拖拽共用一份，见 E-5），
  // 所以这里断言纯函数里的封顶与夹取；行为侧的"竖屏下列表不超过上限"由
  // tests/player-layout.test.mjs 的用例覆盖。
  const cap = sliceFrom(layoutSource, "export function resolvePlaylistMaxWidth", "/**\n * 自适应列宽");
  assert.match(cap, /Math\.min\(playlistResizeMaxWidth, availableWidth - columnGap - minPlayer\)/, "上限要沿用手动拖动的最大值");
  const adaptive = sliceFrom(layoutSource, "export function resolveAdaptivePlayerColumns", "/** 两次自适应结果是否");
  assert.match(adaptive, /const maxPlaylistWidth = Math\.max\(/, "自适应分配也要算一次上限");
  assert.match(adaptive, /Math\.min\(Math\.max\(targetPlaylistWidth, minPlaylistWidth\), maxPlaylistWidth\)/, "目标宽度要夹在 min/max 之间");
});

test("播放器边框与顶部信息轨保持整列宽，不为贴合视频收窄或居中", () => {
  // 曾经按视频宽高比给边框和信息轨写宽度并 align-self: center，竖屏影片下顶部操作栏和画面
  // 会缩成屏幕中间一条浮岛。列表封顶腾出的宽度交给播放器列，画面在列内按原始画幅居中。
  assert.doesNotMatch(appSource, /--player-frame-width/, "不要给播放器边框按视频比例写宽度");
  assert.doesNotMatch(appSource, /--player-top-rail-width/, "不要给顶部信息轨按视频比例写宽度");
  assert.match(stylesSource, /\.player-frame\s*\{[^}]*align-self:\s*stretch;[^}]*\}/s, "边框要铺满播放器列");
});
