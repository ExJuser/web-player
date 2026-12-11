import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const optionControlsSource = await readFile(new URL("../src/PlayerOptionControls.tsx", import.meta.url), "utf8");

function readFontSizeOptions() {
  const match = optionControlsSource.match(/const subtitleFontSizeOptions = \[([^\]]+)\]/);
  assert.ok(match, "PlayerOptionControls.tsx 里找不到 subtitleFontSizeOptions");
  return match[1]
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value));
}

/**
 * Chromium（Chrome/Edge）会用系统字幕外观现场生成一张 UA 样式表 `video::cue { ... }`，
 * 它压过页面样式，连 `!important` 都翻不回来：`.subtitle-size-N::cue { font-size }` 在
 * 这些浏览器里整条失效，只有 UA 表没管的 font-weight 还能调。字号只有同时下发到
 * text track 容器（`::-webkit-media-text-track-container`，UA 表没覆盖它）才真正生效，
 * 也就是"文本字幕轨加载后调不了字号"这个 bug 的修法。
 *
 * 两处都要写：容器那份给 Chromium，`::cue` 那份给不认这个伪元素的浏览器。
 */
test("每个字幕字号都同时下发到 ::cue 与 text track 容器", () => {
  const fontSizes = readFontSizeOptions();
  assert.ok(fontSizes.length > 0, "字幕字号选项不能为空");

  for (const fontSize of fontSizes) {
    assert.match(
      stylesSource,
      new RegExp(`\\.video-element\\.subtitle-size-${fontSize}::cue\\s*\\{[^}]*font-size:\\s*${fontSize}px`),
      `styles.css 缺少 subtitle-size-${fontSize} 的 ::cue 字号`,
    );
    assert.match(
      stylesSource,
      new RegExp(`\\.video-element\\.subtitle-size-${fontSize}::-webkit-media-text-track-container\\s*\\{[^}]*font-size:\\s*${fontSize}px`),
      `styles.css 缺少 subtitle-size-${fontSize} 的 text track 容器字号（Chromium 里 ::cue 字号不生效）`,
    );
    assert.match(
      stylesSource,
      new RegExp(`\\.player-subtitle-overlay\\.subtitle-size-${fontSize}\\s*\\{[^}]*font-size:\\s*${fontSize}px`),
      `styles.css 缺少 subtitle-size-${fontSize} 的自绘字幕叠层字号`,
    );
  }
});

test("字幕叠层自动避让底部控制条并在收起态回落到底部安全距", () => {
  assert.match(
    stylesSource,
    /\.player-subtitle-overlay\s*\{[^}]*bottom:\s*calc\(var\(--player-control-bar-height,\s*\d+px\)[^)]*\)/,
    "styles.css 的 .player-subtitle-overlay 必须消费 --player-control-bar-height 避让底部控制条",
  );
  assert.match(
    stylesSource,
    /\.player-frame\.controls-hidden\s+\.player-subtitle-overlay\s*\{[^}]*bottom:\s*\d+px/,
    "styles.css 必须在控制条收起态让 .player-subtitle-overlay 回落到底部安全距",
  );
  assert.match(
    stylesSource,
    /\.player-viewport:not\(\.pip-active\)\s+\.video-element::cue\s*\{[^}]*visibility:\s*hidden\s*!important/,
    "主窗口使用自绘叠层时必须隐藏原生 ::cue，避免切换字幕样式或轨道时与叠层重叠",
  );
});
