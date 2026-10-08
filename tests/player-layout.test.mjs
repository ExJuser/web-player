import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const layout = await importTsModule(new URL("../src/playerLayout.ts", import.meta.url));

// 审计文档 E-5：这套数字以前在 App.tsx 里算了两遍（自适应分配 effect + 拖拽指针处理），
// 两处的列间距兜底还不一样（12 / 16），而且都写成 `parseFloat(...) || 兜底`——
// 计算样式里的 `gap: 0`（影院/全屏变体）是合法值，会被多减 12~16px。

const baseInput = {
  availableWidth: 1_600,
  playerColumnHeight: 900,
  topBarHeight: 44,
  playerColumnGap: 14,
  columnGap: 12,
  frameBorderX: 2,
  frameBorderY: 2,
  playlistWidthOverride: null,
  videoAspectRatio: 16 / 9,
  isVideoSideways: false,
  viewportWidth: 1_920,
};

test("窄视口不接管：返回 null 让 CSS 单栏布局生效", () => {
  assert.equal(layout.resolveAdaptivePlayerColumns({ ...baseInput, viewportWidth: 980 }), null);
  assert.equal(layout.resolveAdaptivePlayerColumns({ ...baseInput, viewportWidth: 900 }), null);
  assert.notEqual(layout.resolveAdaptivePlayerColumns({ ...baseInput, viewportWidth: 981 }), null);
});

test("横屏影片：画面按宽高比铺满可用高度，列宽之和 + 间距 = 可用宽度", () => {
  const columns = layout.resolveAdaptivePlayerColumns(baseInput);
  const expectedVideoHeight = Math.floor(900 - 44 - 14);
  assert.equal(columns.playerHeight, expectedVideoHeight);
  assert.equal(columns.playerWidth + baseInput.columnGap + columns.playlistWidth, baseInput.availableWidth);
  assert.ok(columns.playlistWidth >= layout.playlistAutoFitMinWidth);
});

test("竖屏影片：侧边列表被手动上限封顶，腾出的宽度交给播放器列", () => {
  const columns = layout.resolveAdaptivePlayerColumns({
    ...baseInput,
    isVideoSideways: true,
    videoAspectRatio: 16 / 9,
  });
  // 竖屏（宽高比取倒数）只需很窄的播放器列，剩余宽度不能全塞给侧边列表
  assert.ok(
    columns.playlistWidth <= layout.playlistResizeMaxWidth,
    `侧边列表应封顶在 ${layout.playlistResizeMaxWidth}，实际 ${columns.playlistWidth}`,
  );
  assert.ok(columns.playerWidth > layout.playlistResizeMaxWidth, "封顶腾出的宽度应交给播放器列");
});

test("手动拖过的宽度仍受 min/max 夹住，并成为播放器列计算的目标", () => {
  const wide = layout.resolveAdaptivePlayerColumns({ ...baseInput, playlistWidthOverride: 5_000 });
  assert.equal(wide.playlistWidth, layout.playlistResizeMaxWidth);
  const narrow = layout.resolveAdaptivePlayerColumns({ ...baseInput, playlistWidthOverride: 10 });
  assert.equal(narrow.playlistWidth, layout.playlistResizeMinWidth);
  // 手动值参与分配后，两列之和仍等于可用宽度
  assert.equal(wide.playerWidth + baseInput.columnGap + wide.playlistWidth, baseInput.availableWidth);
});

test("列间距为 0 时按 0 计算，不被兜底值多减", () => {
  const zeroGap = layout.parseCssNumber("0px", 12);
  assert.equal(zeroGap, 0, "0px 是合法值，不能当成读不到");
  assert.equal(layout.parseCssNumber("", 12), 12);
  assert.equal(layout.parseCssNumber(undefined, 14), 14);
  assert.equal(layout.parseCssNumber("12px", 0), 12);

  const withZeroGap = layout.resolveAdaptivePlayerColumns({ ...baseInput, columnGap: 0 });
  assert.equal(withZeroGap.playerWidth + withZeroGap.playlistWidth, baseInput.availableWidth);
});

test("画面高度不足时按最小高度兜底，宽高比不一致时按宽度回算高度", () => {
  const tiny = layout.resolveAdaptivePlayerColumns({ ...baseInput, playerColumnHeight: 100 });
  assert.equal(tiny.playerHeight, layout.adaptiveMinFrameHeight);

  // 可用宽度很窄：画面宽度被 maxVideoWidth 卡住，高度按宽高比回算
  const narrow = layout.resolveAdaptivePlayerColumns({ ...baseInput, availableWidth: 900 });
  assert.ok(narrow.playerWidth >= layout.minPlayerWidth);
  assert.equal(narrow.playerWidth + baseInput.columnGap + narrow.playlistWidth, 900);
});

test("侧边列表上限口径只有一份：拖拽与自适应共用", () => {
  assert.equal(
    layout.resolvePlaylistMaxWidth({ availableWidth: 1_600, columnGap: 12 }),
    layout.playlistResizeMaxWidth,
  );
  // 可用宽度不够时退到最小宽度（不能让 max < min 反过来把宽度算成负数）
  assert.equal(
    layout.resolvePlaylistMaxWidth({ availableWidth: 500, columnGap: 12 }),
    layout.playlistResizeMinWidth,
  );
});

test("容差内视为没变化：小于 2px 的抖动不触发重排", () => {
  const previous = { playerWidth: 1_000, playerHeight: 800, playlistWidth: 460 };
  assert.equal(layout.isSameAdaptivePlayerColumns(previous, { ...previous }), true);
  assert.equal(layout.isSameAdaptivePlayerColumns(previous, { ...previous, playlistWidth: 461 }), true);
  assert.equal(layout.isSameAdaptivePlayerColumns(previous, { ...previous, playlistWidth: 463 }), false);
  assert.equal(layout.isSameAdaptivePlayerColumns(previous, { ...previous, playerHeight: 803 }), false);
  assert.equal(layout.isSameAdaptivePlayerColumns(null, previous), false);
});
