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

const frameBox = { frameBottom: 700 };
const overlayBar = { controlBarTop: 615, controlBarBottom: 700 };

test("reveals player controls only when the pointer reaches the bottom control zone", () => {
  const isInZone = (pointerClientY, controlBarHeight = 85) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      ...frameBox,
      ...overlayBar,
      controlBarHeight,
    });

  assert.equal(isInZone(700), true, "贴住画面底边应唤出控制条");
  assert.equal(isInZone(615), true, "控制条顶边仍在热区里");
  assert.equal(isInZone(590), false, "画面中部不该唤出控制条");
  assert.equal(isInZone(300), false, "画面上半部不该唤出控制条");
});

test("falls back to a minimum bar height when the expanded height was never measured", () => {
  const isInZone = (pointerClientY, controlBarHeight) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      ...frameBox,
      ...overlayBar,
      controlBarHeight,
    });

  assert.equal(isInZone(680, 0), true, "没实测值也要留出最小热区");
  assert.equal(isInZone(600, 0), false);
});

test("treats the pointer over a control bar that sits below the stage as visible", () => {
  const frameBoxInFlow = { frameBottom: 760 };
  const barBelowStage = { controlBarTop: 700, controlBarBottom: 760 };
  const isInZone = (pointerClientY) =>
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY,
      ...frameBoxInFlow,
      ...barBelowStage,
      controlBarHeight: 60,
    });

  assert.equal(isInZone(730), true, "指针落在画面下方的控制条上要算命中");
  assert.equal(isInZone(650), false, "画面中部不能因为控制条在流里就变成热区");
});

test("rejects unusable geometry instead of revealing controls everywhere", () => {
  assert.equal(
    interactionUtils.isPointerInControlRevealZone({
      pointerClientY: 400,
      frameBottom: Number.NaN,
      controlBarTop: Number.NaN,
      controlBarBottom: Number.NaN,
      controlBarHeight: Number.NaN,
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
