import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

/** App.tsx 里从某个标记开始的一段源码，用来把断言限定在自适应列宽这一段内。 */
function sliceFrom(startMarker, endMarker) {
  const start = appSource.indexOf(startMarker);
  assert.notEqual(start, -1, `找不到 ${startMarker}`);
  const end = appSource.indexOf(endMarker, start);
  assert.notEqual(end, -1, `找不到 ${endMarker}`);
  return appSource.slice(start, end);
}

test("自适应分配也要给侧边播放列表封顶", () => {
  // 竖屏影片铺满列高只需要很窄的播放器列（列高 × 视频宽高比），不封顶时剩余宽度全部塞给列表：
  // 实测 2547px 宽的窗口里播放器列 870px、列表列 1570px，条目卡片整片留白。
  const block = sliceFrom("const maxPlaylistWidth = Math.max(", "const playerHeight = maxFrameHeight;");
  assert.match(block, /Math\.min\(playlistResizeMaxWidth, availablePlaylistWidth\)/, "上限要沿用手动拖动的最大值");
  assert.doesNotMatch(
    block,
    /playlistWidthOverride == null[\s\S]*?availablePlaylistWidth[\s\S]*?\)/,
    "未手动调整时不能再把剩余宽度无条件给列表",
  );
});

test("列表封顶腾出来的宽度留在播放器边框外，画面与信息轨一起居中", () => {
  // 把多出来的宽度塞进边框就是画面两侧黑边，所以边框继续按视频宽高比收窄、在列里居中。
  assert.match(
    stylesSource,
    /\.player-frame\s*\{[^}]*width:\s*var\(--player-frame-width,\s*100%\);[^}]*align-self:\s*center;[^}]*\}/s,
    "播放器边框宽度由 --player-frame-width 给出并居中",
  );
  assert.match(
    stylesSource,
    /\.app-shell:not\(\.home-view\) \.player-top-rail\s*\{[^}]*width:\s*var\(--player-top-rail-width,\s*100%\);[^}]*\}/s,
    "紧凑信息轨要跟画面同宽，否则会比画面宽出几百像素",
  );
  assert.match(appSource, /const frameWidth = Math\.min\(playerWidth, videoWidth \+ frameBorderX\)/);
  assert.match(appSource, /"--player-frame-width": adaptiveColumns \? `\$\{adaptiveColumns\.frameWidth\}px` : "100%"/);
  assert.match(appSource, /"--player-top-rail-width": adaptiveColumns \? `\$\{adaptiveColumns\.topRailWidth\}px` : "100%"/);
});
