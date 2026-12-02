import test from "node:test";
import assert from "node:assert/strict";

import { importTsModule } from "./importTsModule.mjs";

const {
  clampPhotoReaderZoom,
  formatPhotoReaderProgress,
  getPhotoReaderSettingsGroups,
  photoContinuousPageGapOptions,
  photoReaderBackgroundOptions,
  photoReaderImmersiveBottomRevealPx,
  photoReaderImmersiveEdgeHeightPx,
  photoReaderImmersiveRevealDelayMs,
  photoReaderImmersiveTopRevealPx,
  photoReaderZoomRange,
  photoSingleFitModeOptions,
  resolvePhotoReaderBackground,
  resolvePhotoReaderZoom,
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
  // `custom` 是拧过缩放之后的内部状态，不作为可点选项出现。
  assert.equal(photoSingleFitModeOptions.some((option) => option.value === "custom"), false);
});

test("getPhotoReaderSettingsGroups：连续只有间距，单页只有显示方式", () => {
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
  assert.deepEqual(single.map((group) => group.id), ["background", "fitMode"]);
  assert.equal(single[1].value, "custom");
  assert.equal(single[1].label, "单页显示");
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

test("formatPhotoReaderProgress：越界收敛，空集不写 1 / 0", () => {
  assert.equal(formatPhotoReaderProgress(0, 180), "1 / 180");
  assert.equal(formatPhotoReaderProgress(136, 180), "137 / 180");
  assert.equal(formatPhotoReaderProgress(999, 180), "180 / 180");
  assert.equal(formatPhotoReaderProgress(-3, 180), "1 / 180");
  assert.equal(formatPhotoReaderProgress(0, 0), "0 / 0");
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
