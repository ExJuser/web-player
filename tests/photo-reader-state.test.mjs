import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  clampPhotoReaderZoom,
  formatPhotoReaderProgress,
  getPhotoReaderSettingsGroups,
  photoAutoPlayIntervalOptions,
  photoContinuousPageGapOptions,
  photoReaderBackgroundOptions,
  photoReaderImmersiveBottomRevealPx,
  photoReaderImmersiveEdgeHeightPx,
  photoReaderImmersiveRevealDelayMs,
  photoReaderImmersiveTopRevealPx,
  photoReaderZoomRange,
  photoSingleFitModeOptions,
  photoSinglePageLayoutOptions,
  photoSpreadCoverOptions,
  photoSpreadDirectionOptions,
  resolveNextPhotoSpreadIndex,
  resolvePhotoReaderBackground,
  resolvePhotoReaderZoom,
  resolvePhotoSpreadIndices,
} = await importTsModule(new URL("../src/photoReaderState.ts", import.meta.url));

test("选项表：取值与顺序都照旧，别在别处再抄一份", () => {
  assert.deepEqual(
    photoReaderBackgroundOptions.map((option) => option.value),
    ["black", "dark", "light", "white", "sepia"],
  );
  assert.deepEqual(
    photoContinuousPageGapOptions.map((option) => option.value),
    ["none", "narrow", "normal", "wide"],
  );
  assert.deepEqual(
    photoSingleFitModeOptions.map((option) => option.value),
    ["fit", "width", "original"],
  );
  assert.deepEqual(
    photoSinglePageLayoutOptions.map((option) => option.value),
    ["single", "double"],
  );
  assert.deepEqual(
    photoSpreadDirectionOptions.map((option) => option.value),
    ["ltr", "rtl"],
  );
  assert.deepEqual(
    photoSpreadCoverOptions.map((option) => option.value),
    ["alone", "paired"],
  );
  assert.deepEqual(
    photoAutoPlayIntervalOptions.map((option) => option.value),
    ["0", "3", "5", "10"],
  );
  // `custom` 是拧过缩放之后的内部状态，不作为可点选项出现。
  assert.equal(photoSingleFitModeOptions.some((option) => option.value === "custom"), false);
});

test("getPhotoReaderSettingsGroups：连续只有间距，单页含排版/自动翻页，双页切换方向与封面项", () => {
  const continuous = getPhotoReaderSettingsGroups({
    isContinuousReading: true,
    readerBackground: "sepia",
    pageGap: "wide",
    singleFitMode: "custom",
  });
  assert.deepEqual(continuous.map((group) => group.id), ["background", "pageGap"]);
  assert.equal(continuous[0].value, "sepia");
  assert.equal(continuous[1].value, "wide");
  assert.equal(continuous[1].label, "图片间距");

  const single = getPhotoReaderSettingsGroups({
    isContinuousReading: false,
    readerBackground: "black",
    pageGap: "wide",
    singleFitMode: "custom",
  });
  assert.deepEqual(single.map((group) => group.id), ["background", "pageLayout", "fitMode", "autoPlay"]);
  assert.equal(single[1].value, "single");
  assert.equal(single[2].value, "custom");
  assert.equal(single[2].label, "单页显示");
  assert.equal(single[3].value, "0");

  const doubleSpread = getPhotoReaderSettingsGroups({
    isContinuousReading: false,
    readerBackground: "black",
    pageGap: "wide",
    singleFitMode: "fit",
    singlePageLayout: "double",
    spreadDirection: "rtl",
    spreadCoverMode: "paired",
    autoPlayInterval: "5",
  });
  assert.deepEqual(
    doubleSpread.map((group) => group.id),
    ["background", "pageLayout", "spreadDirection", "spreadCover", "autoPlay"],
  );
  assert.equal(doubleSpread[1].value, "double");
  assert.equal(doubleSpread[2].value, "rtl");
  assert.equal(doubleSpread[3].value, "paired");
  assert.equal(doubleSpread[4].value, "5");
});

test("getPhotoReaderSettingsGroups：引用的是共享选项表，不是复制品", () => {
  const [background] = getPhotoReaderSettingsGroups({
    isContinuousReading: false,
    readerBackground: "black",
    pageGap: "normal",
    singleFitMode: "fit",
  });
  assert.equal(background.options, photoReaderBackgroundOptions);
});

test("resolvePhotoReaderBackground / Zoom：按当前阅读模式取值", () => {
  assert.equal(
    resolvePhotoReaderBackground({ readingMode: "single", singleReaderBackground: "white", continuousReaderBackground: "black" }),
    "white",
  );
  assert.equal(
    resolvePhotoReaderBackground({ readingMode: "continuous", singleReaderBackground: "white", continuousReaderBackground: "black" }),
    "black",
  );
  assert.equal(resolvePhotoReaderZoom({ readingMode: "single", singleZoom: 2, continuousZoom: 1.4 }), 2);
  assert.equal(resolvePhotoReaderZoom({ readingMode: "continuous", singleZoom: 2, continuousZoom: 1.4 }), 1.4);
});

test("clampPhotoReaderZoom：两套区间各自收敛，精度跟着区间走", () => {
  assert.deepEqual(photoReaderZoomRange.single, { min: 1, max: 5, step: 0.25, precision: 2 });
  assert.deepEqual(photoReaderZoomRange.continuous, { min: 0.5, max: 2, step: 0.1, precision: 1 });

  assert.equal(clampPhotoReaderZoom(false, 9), 5);
  assert.equal(clampPhotoReaderZoom(false, 0.2), 1);
  assert.equal(clampPhotoReaderZoom(false, 1.333), 1.33);
  assert.equal(clampPhotoReaderZoom(true, 9), 2);
  assert.equal(clampPhotoReaderZoom(true, 0.1), 0.5);
  assert.equal(clampPhotoReaderZoom(true, 1.44), 1.4);
  // 脏值退回区间下界，而不是 NaN。
  assert.equal(clampPhotoReaderZoom(false, Number.NaN), 1);
});

test("formatPhotoReaderProgress：越界收敛，空集不写 1 / 0，双页返回区间", () => {
  assert.equal(formatPhotoReaderProgress(0, 180), "1 / 180");
  assert.equal(formatPhotoReaderProgress(136, 180), "137 / 180");
  assert.equal(formatPhotoReaderProgress(1, 180, 2), "2-3 / 180");
  assert.equal(formatPhotoReaderProgress(999, 180), "180 / 180");
  assert.equal(formatPhotoReaderProgress(-3, 180), "1 / 180");
  assert.equal(formatPhotoReaderProgress(0, 0), "0 / 0");
});

test("resolvePhotoSpreadIndices：正确处理单页、首图单页、首图成对、尾页落单与 RTL 顺序", () => {
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 2, layout: "single", direction: "ltr", coverMode: "alone" }),
    { primaryIndex: 2, secondaryIndex: null, leftIndex: 2, rightIndex: null, isSpread: false },
  );
  // 首图单页：第 1 张独立，第 2-3 张成对
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 0, layout: "double", direction: "ltr", coverMode: "alone" }),
    { primaryIndex: 0, secondaryIndex: null, leftIndex: 0, rightIndex: null, isSpread: false },
  );
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 2, layout: "double", direction: "ltr", coverMode: "alone" }),
    { primaryIndex: 1, secondaryIndex: 2, leftIndex: 1, rightIndex: 2, isSpread: true },
  );
  // 日漫 RTL：页码更大的放左侧，页码更小的放右侧
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 1, layout: "double", direction: "rtl", coverMode: "alone" }),
    { primaryIndex: 1, secondaryIndex: 2, leftIndex: 2, rightIndex: 1, isSpread: true },
  );
  // 首图单页下 6 张图的第 6 张（index 5）落单
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 5, layout: "double", direction: "rtl", coverMode: "alone" }),
    { primaryIndex: 5, secondaryIndex: null, leftIndex: 5, rightIndex: null, isSpread: false },
  );
  // 首图成对：0-1, 2-3, 4-5
  assert.deepEqual(
    resolvePhotoSpreadIndices({ imageCount: 6, currentIndex: 1, layout: "double", direction: "ltr", coverMode: "paired" }),
    { primaryIndex: 0, secondaryIndex: 1, leftIndex: 0, rightIndex: 1, isSpread: true },
  );
});

test("resolveNextPhotoSpreadIndex：按跨页锚点步进，末跨页不拆散", () => {
  // 首图单页（6 页）：锚点 [0, 1, 3, 5]
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 0, logicalDelta: 1, layout: "double", coverMode: "alone" }), 1);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 1, logicalDelta: 1, layout: "double", coverMode: "alone" }), 3);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 2, logicalDelta: -1, layout: "double", coverMode: "alone" }), 0);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 5, logicalDelta: -1, layout: "double", coverMode: "alone" }), 3);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 5, logicalDelta: 1, layout: "double", coverMode: "alone" }), 5);

  // 首图成对（6 页）：锚点 [0, 2, 4]，停在 [4, 5] 时点下一页保持锚点 4
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 4, logicalDelta: 1, layout: "double", coverMode: "paired" }), 4);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 5, logicalDelta: 1, layout: "double", coverMode: "paired" }), 4);
  assert.equal(resolveNextPhotoSpreadIndex({ imageCount: 6, currentIndex: 4, logicalDelta: -1, layout: "double", coverMode: "paired" }), 2);
});

test("沉浸常量：延迟、边缘带高度与上下感应阈值都在这里定义", () => {
  assert.equal(photoReaderImmersiveRevealDelayMs, 1800);
  assert.equal(photoReaderImmersiveEdgeHeightPx, 18);
  assert.equal(photoReaderImmersiveTopRevealPx, 72);
  assert.equal(photoReaderImmersiveBottomRevealPx, 96);
  // 顶部阈值必须大于边缘带，否则控件一出现就自己触发「想用控件」。
  assert.ok(photoReaderImmersiveTopRevealPx > photoReaderImmersiveEdgeHeightPx);
  assert.ok(photoReaderImmersiveBottomRevealPx > photoReaderImmersiveEdgeHeightPx);
});

test("阅读设置面板的选中态在深色、浅色与沉浸模式下均不被通用按钮规则压掉", async () => {
  const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(stylesSource, /\.app-shell\.theme-dark \.photo-action-options \.photo-reader-setting-options button\.active/);
  assert.match(stylesSource, /\.app-shell\.theme-light \.photo-reader-setting-options button\.active/);
  assert.match(stylesSource, /\.photo-immersive-toolbar \.photo-action-options\.photo-reader-settings button\.active/);
});

test("非沉浸看图视图隐藏全局顶栏、压缩边距并采用微进度条与按需浮出缩略图", async () => {
  const [stylesSource, filmstripSource, toolbarSource] = await Promise.all([
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/PhotoViewerFilmstrip.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/PhotoReaderToolbar.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(stylesSource, /\.app-shell\.home-view\.photo-viewer-view \.top-bar\s*\{\s*display:\s*none;/);
  assert.match(stylesSource, /\.app-shell\.photo-viewer-view\s*\{\s*--app-shell-padding:\s*4px;/);
  assert.match(stylesSource, /\.photo-thumbnails-popover/);
  assert.match(filmstripSource, /photo-progress-range/);
  assert.match(filmstripSource, /photo-thumbnails-toggle/);
  assert.match(toolbarSource, /actions\.goHome/);
  assert.match(toolbarSource, /actions\.toggleTheme/);
});
