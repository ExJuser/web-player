import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const interactionUtils = await importTsModule(new URL("../src/playerInteractionUtils.ts", import.meta.url));

const shortcuts = {
  togglePlay: "Space",
  seekBackward: "ArrowLeft",
  seekForward: "ArrowRight",
  holdSpeed: "ArrowRight",
  volumeUp: "ArrowUp",
  volumeDown: "ArrowDown",
  toggleMute: "KeyM",
  toggleFullscreen: "KeyF",
  toggleFavorite: "KeyS",
  playPrevious: "KeyB",
  playNext: "KeyN",
  togglePrivacy: "KeyP",
  toggleCinema: "KeyT",
  toggleShortcuts: "Slash",
};

test("clamps numeric values to the provided range", () => {
  assert.equal(interactionUtils.clamp(-1, 0, 1), 0);
  assert.equal(interactionUtils.clamp(0.4, 0, 1), 0.4);
  assert.equal(interactionUtils.clamp(2, 0, 1), 1);
});

test("formats shortcut key codes for display", () => {
  assert.equal(interactionUtils.formatShortcutKey("Space"), "空格");
  assert.equal(interactionUtils.formatShortcutKey("Slash"), "?");
  assert.equal(interactionUtils.formatShortcutKey("KeyS"), "S");
  assert.equal(interactionUtils.formatShortcutKey("Digit7"), "7");
  assert.equal(interactionUtils.formatShortcutKey("ArrowLeft"), "←");
  assert.equal(interactionUtils.formatShortcutKey("NumpadAdd"), "小键盘 Add");
  assert.equal(interactionUtils.formatShortcutKey("PageDown"), "Page Down");
});

test("normalizes keyboard events to shortcut codes", () => {
  assert.equal(interactionUtils.shortcutCodeFromEvent({ code: "Slash", key: "?", shiftKey: true }), "Slash");
  assert.equal(interactionUtils.shortcutCodeFromEvent({ code: "KeyA", key: "a", shiftKey: false }), "KeyA");
  assert.equal(interactionUtils.shortcutCodeFromEvent({ code: "", key: "Enter", shiftKey: false }), "Enter");
});

test("detects shortcut conflicts while allowing seek and hold speed to share a key", () => {
  assert.equal(interactionUtils.getShortcutConflict(shortcuts, "toggleMute", "Space"), "togglePlay");
  assert.equal(interactionUtils.getShortcutConflict(shortcuts, "holdSpeed", "ArrowRight"), undefined);
  assert.equal(interactionUtils.getShortcutConflict(shortcuts, "seekForward", "ArrowRight"), undefined);
});

test("resolves shortcut actions by scope while preserving shared-key priority", () => {
  assert.equal(interactionUtils.resolveShortcutAction(shortcuts, "Slash", "global"), "toggleShortcuts");
  assert.equal(interactionUtils.resolveShortcutAction(shortcuts, "Space", "global"), undefined);
  assert.equal(interactionUtils.resolveShortcutAction(shortcuts, "ArrowRight", "privacy"), "seekForward");
  assert.equal(interactionUtils.resolveShortcutAction(shortcuts, "ArrowRight", "playback"), "holdSpeed");
});

test("steps the hold-speed rate between presets without wrapping", () => {
  assert.equal(interactionUtils.stepHoldPlaybackRate(1.5, 1), 2);
  assert.equal(interactionUtils.stepHoldPlaybackRate(3, -1), 2.5);
  // 4x 以上仍继续开放：按住加速时上下键可以一路调到 8x。
  assert.equal(interactionUtils.stepHoldPlaybackRate(4, 1), 5);
  assert.equal(interactionUtils.stepHoldPlaybackRate(5, 1), 6);
  assert.equal(interactionUtils.stepHoldPlaybackRate(6, 1), 8);
  // 两端夹住不回环：回环会让人分不清当前档位。
  assert.equal(interactionUtils.stepHoldPlaybackRate(8, 1), 8);
  assert.equal(interactionUtils.stepHoldPlaybackRate(1.5, -1), 1.5);
  // 当前值不在档位里（旧偏好、快捷键给过的临时值）：按方向取最近的下一档，不跳回第一档。
  assert.equal(interactionUtils.stepHoldPlaybackRate(1.75, 1), 2);
  assert.equal(interactionUtils.stepHoldPlaybackRate(1.75, -1), 1.5);
  assert.equal(interactionUtils.stepHoldPlaybackRate(10, -1), 8);
  assert.equal(interactionUtils.stepHoldPlaybackRate(0.1, 1), 1.5);
  // 空/单档位列表与"不调"都不能抛，夹在唯一档位上。
  assert.equal(interactionUtils.stepHoldPlaybackRate(2, 1, [2]), 2);
  assert.equal(interactionUtils.stepHoldPlaybackRate(2, 1, []), 2);
  assert.equal(interactionUtils.stepHoldPlaybackRate(2, 0), 2);
  assert.ok(Number.isNaN(interactionUtils.stepHoldPlaybackRate(Number.NaN, 1)));
});

test("uses the first high energy segment as initial playback time when enabled", () => {
  const startTime = interactionUtils.resolveInitialPlaybackTime({
    progressTime: 120,
    highlights: [
      { id: "late", startTime: 80, endTime: 90, updatedAt: 100 },
      { id: "early", startTime: 35, endTime: 45, updatedAt: 101 },
    ],
    startFromHighEnergy: true,
  });

  assert.equal(startTime, 35);
});

const frameTop = 100;
const frameBottom = 800;
/** 浮层控制条贴在画面底部 80px 上，底边和画面底边重合。 */
const overlayBar = { controlBarTop: 720, controlBarBottom: 800 };

test("scales the player control reveal zone with the frame height", () => {
  // 800px 高的画面 → 18% = 144px；700px 高会算成 126px，由 140px 下限兜住。
  assert.equal(interactionUtils.resolveControlRevealZoneHeight(800), 144);
  assert.equal(interactionUtils.resolveControlRevealZoneHeight(700), 140);
  // 矮窗口不能只剩几十像素，否则用户得精确指到进度条上才唤得出控制条。
  assert.equal(interactionUtils.resolveControlRevealZoneHeight(500), 140);
  // 很高的画面也不让整个下半屏都变成热区。
  assert.equal(interactionUtils.resolveControlRevealZoneHeight(4000), 320);
  assert.equal(interactionUtils.resolveControlRevealZoneHeight(Number.NaN), 140);
});

test("reveals player controls only when the pointer reaches the bottom control zone", () => {
  const isInZone = (pointerClientY) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      frameBottom,
      frameHeight: frameBottom - frameTop,
      ...overlayBar,
    });

  assert.equal(isInZone(800), true, "贴住画面底边应唤出控制条");
  assert.equal(isInZone(680), true, "热区要覆盖到控制条上方一大段画面，不能只在进度条上");
  assert.equal(isInZone(650), false, "再往上（距画面底边 150px）就超出热区");
  assert.equal(isInZone(400), false, "画面中部不该唤出控制条");
});

test("keeps the wide hot zone when the control bar is a normal bottom overlay", () => {
  // 常态下控制条是绝对定位贴在画面底部的浮层，底边和画面底边重合；
  // 这种情形热区不能被压回控制条自身那条窄带（那正是"只有指到进度条才显示"的原因）。
  const isInZone = (pointerClientY) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      frameBottom: 800,
      frameHeight: 700,
      controlBarTop: 720,
      controlBarBottom: 800,
    });

  assert.equal(isInZone(700), true, "控制条上方 100px 处仍应命中");
  assert.equal(isInZone(659), false, "热区上沿以下不再命中");
  assert.equal(isInZone(660), true, "热区上沿本身属于热区");
});

test("treats the pointer over a control bar that sits below the stage as visible", () => {
  const frameBoxInFlow = { frameBottom: 760, frameHeight: 660 };
  const barBelowStage = { controlBarTop: 700, controlBarBottom: 760 };
  const isInZone = (pointerClientY) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      ...frameBoxInFlow,
      ...barBelowStage,
    });

  assert.equal(isInZone(730), true, "指针落在画面下方的控制条上要算命中");
  assert.equal(isInZone(620), true, "控制条底边紧上方仍在画面底部热区内");
  assert.equal(isInZone(619), false, "画面中部不能因为控制条在流里就变成热区");
});

test("rejects unusable geometry instead of revealing controls everywhere", () => {
  assert.equal(
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY: 400,
      frameBottom: Number.NaN,
      frameHeight: 700,
      controlBarTop: Number.NaN,
      controlBarBottom: Number.NaN,
    }),
    false,
  );
});

test("keeps explicit beginning and disabled preference ahead of high energy starts", () => {
  assert.equal(
    interactionUtils.resolveInitialPlaybackTime({
      progressTime: 120,
      highlights: [{ id: "h1", startTime: 35, endTime: 45, updatedAt: 100 }],
      startFromHighEnergy: true,
      forceBeginning: true,
    }),
    0,
  );
  assert.equal(
    interactionUtils.resolveInitialPlaybackTime({
      progressTime: 120,
      progressDuration: 600,
      highlights: [{ id: "h1", startTime: 35, endTime: 45, updatedAt: 100 }],
      startFromHighEnergy: false,
    }),
    120,
  );
});
