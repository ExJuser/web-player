import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const previewWidth = await importTsModule(new URL("../src/cleanupPreviewWidth.ts", import.meta.url));

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, value); },
  };
}

test("预览宽度夹在允许区间内，坏值回落到默认", () => {
  assert.equal(previewWidth.clampCleanupPreviewWidth(500), 500);
  assert.equal(previewWidth.clampCleanupPreviewWidth(10), previewWidth.cleanupPreviewWidthMin);
  assert.equal(previewWidth.clampCleanupPreviewWidth(9999), previewWidth.cleanupPreviewWidthMax);
  assert.equal(previewWidth.clampCleanupPreviewWidth(9999, 420), 420, "容器不够宽时按容器上限夹");
  assert.equal(previewWidth.clampCleanupPreviewWidth(Number.NaN), previewWidth.cleanupPreviewWidthDefault);
  assert.equal(previewWidth.clampCleanupPreviewWidth(380.4), 380);
});

test("缩放极限：容器再窄也要给清单留出最小宽度", () => {
  // 容器 1200：1200 - 清单最小 360 - 分隔条 12 = 828 → 超过最大 760，取 760。
  assert.equal(previewWidth.cleanupPreviewWidthLimit(1200), previewWidth.cleanupPreviewWidthMax);
  // 容器 900：900 - 360 - 12 = 528。
  assert.equal(previewWidth.cleanupPreviewWidthLimit(900), 528);
  // 容器很窄（或没量到 = 0）：只能给最小宽度，不能让预览列塌成 0。
  assert.equal(previewWidth.cleanupPreviewWidthLimit(400), previewWidth.cleanupPreviewWidthMin);
  assert.equal(previewWidth.cleanupPreviewWidthLimit(0), previewWidth.cleanupPreviewWidthMin);
  assert.equal(previewWidth.cleanupPreviewWidthLimit(Number.NaN), previewWidth.cleanupPreviewWidthMin);
});

test("拖动位移换算：向左拖预览变宽，向右拖变窄，并夹在区间内", () => {
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, -60), 460);
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, 60), 340);
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, 0), 400);
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, -100000), previewWidth.cleanupPreviewWidthMax);
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, 100000), previewWidth.cleanupPreviewWidthMin);
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, -60, 420), 420, "容器上限要生效");
  assert.equal(previewWidth.cleanupPreviewWidthFromDrag(400, Number.NaN), 400);
});

test("宽度偏好读写：坏值当没存过，storage 抛异常也不影响使用", () => {
  const storage = createStorage();
  assert.equal(previewWidth.readCleanupPreviewWidth(storage), null, "没存过就用默认");
  previewWidth.writeCleanupPreviewWidth(storage, 520);
  assert.equal(storage.values.get(previewWidth.cleanupPreviewWidthStorageKey), "520");
  assert.equal(previewWidth.readCleanupPreviewWidth(storage), 520);

  previewWidth.writeCleanupPreviewWidth(storage, 99999);
  assert.equal(previewWidth.readCleanupPreviewWidth(storage), previewWidth.cleanupPreviewWidthMax, "写入也要夹取");

  assert.equal(previewWidth.readCleanupPreviewWidth(createStorage({ [previewWidth.cleanupPreviewWidthStorageKey]: "垃圾" })), null);
  assert.equal(previewWidth.readCleanupPreviewWidth(null), null);
  previewWidth.writeCleanupPreviewWidth(null, 400);

  const throwing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
  };
  assert.equal(previewWidth.readCleanupPreviewWidth(throwing), null);
  previewWidth.writeCleanupPreviewWidth(throwing, 400);
});
