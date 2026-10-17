import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const pip = await importTsModule(new URL("../src/documentPipWindow.ts", import.meta.url));

const documentHost = { documentPictureInPicture: { requestWindow: () => undefined }, pictureInPictureEnabled: false };
const nativeHost = { pictureInPictureEnabled: true };
const noneHost = {};

test("detects which picture-in-picture implementation is available", () => {
  assert.equal(pip.supportsNativePictureInPicture(nativeHost), true);
  assert.equal(pip.supportsNativePictureInPicture(documentHost), false);
  assert.equal(pip.resolvePictureInPictureWindowMode(documentHost), "document");
  assert.equal(pip.resolvePictureInPictureWindowMode(nativeHost), "native");
  assert.equal(pip.resolvePictureInPictureWindowMode(noneHost), null);
  // 宿主字段可能是别的类型（扩展注入、老浏览器），不能把它当成可调用的 requestWindow。
  assert.equal(pip.resolvePictureInPictureWindowMode({ documentPictureInPicture: { requestWindow: "yes" } }), null);
  assert.equal(pip.resolvePictureInPictureWindowMode(null), null);
});

test("toggle picks exit before entering and never claims support it does not have", () => {
  // 已经在定制小窗里：即使宿主也支持原生小窗，也必须判成"退出"。
  assert.equal(
    pip.resolvePictureInPictureToggleAction({ host: documentHost, isDocumentWindowOpen: true, isNativePictureInPicture: false }),
    "exit",
  );
  assert.equal(
    pip.resolvePictureInPictureToggleAction({ host: nativeHost, isDocumentWindowOpen: false, isNativePictureInPicture: true }),
    "exit",
  );
  assert.equal(
    pip.resolvePictureInPictureToggleAction({ host: nativeHost, isDocumentWindowOpen: false, isNativePictureInPicture: false }),
    "enter-native",
  );
  assert.equal(
    pip.resolvePictureInPictureToggleAction({ host: noneHost, isDocumentWindowOpen: false, isNativePictureInPicture: false }),
    "unavailable",
  );
});

test("custom window failure falls back to the native one only when nothing is open", () => {
  assert.equal(pip.resolveDocumentWindowFallbackAction({ host: nativeHost, isDocumentWindowOpen: false }), "enter-native");
  // 定制小窗已经开着时不再叠加一个原生小窗。
  assert.equal(pip.resolveDocumentWindowFallbackAction({ host: nativeHost, isDocumentWindowOpen: true }), "none");
  assert.equal(pip.resolveDocumentWindowFallbackAction({ host: noneHost, isDocumentWindowOpen: false }), "none");
});

test("unavailable notice separates browsers without any picture in picture from ones without the custom window", () => {
  assert.equal(pip.describePictureInPictureUnavailable(nativeHost), "当前浏览器不支持定制画中画小窗");
  assert.equal(pip.describePictureInPictureUnavailable(noneHost), "当前浏览器不支持画中画");
});

test("clock placeholders never claim a zero duration", () => {
  assert.equal(pip.formatPictureInPictureClock(0), "00:00");
  assert.equal(pip.formatPictureInPictureClock(65), "01:05");
  assert.equal(pip.formatPictureInPictureClock(3725), "1:02:05");
  assert.equal(pip.formatPictureInPictureClock(Number.NaN), "--:--");
  assert.equal(pip.formatPictureInPictureClock(Number.POSITIVE_INFINITY), "--:--");
  assert.equal(pip.formatPictureInPictureClock(-3), "--:--");
});

test("progress and seek inputs stay inside the media duration", () => {
  assert.equal(pip.resolveProgressPercent(30, 120), 25);
  assert.equal(pip.resolveProgressPercent(200, 120), 100);
  assert.equal(pip.resolveProgressPercent(-5, 120), 0);
  // 时长未知：给 0 而不是 NaN，避免进度条和文本框出现 NaN。
  assert.equal(pip.resolveProgressPercent(30, 0), 0);
  assert.equal(pip.resolveProgressPercent(30, Number.NaN), 0);
  assert.equal(pip.resolveSeekTarget(25, 120), 30);
  assert.equal(pip.resolveSeekTarget(400, 120), 120);
  assert.equal(pip.resolveSeekTarget(25, Number.NaN), 0);
});

test("playback rate cycling wraps and starts from the nearest step", () => {
  assert.equal(pip.getNextPlaybackRate(1), 1.25);
  assert.equal(pip.getNextPlaybackRate(2), 0.5);
  // 快捷键给过的临时倍速不在档位里：从最接近的档位继续，而不是跳回第一档。
  assert.equal(pip.getNextPlaybackRate(1.75), 2);
  assert.equal(pip.getNextPlaybackRate(0.6), 0.75);
  assert.equal(pip.formatPlaybackRateLabel(1), "1x");
  assert.equal(pip.formatPlaybackRateLabel(1.25), "1.25x");
  assert.equal(pip.formatPlaybackRateLabel(Number.NaN), "1x");
});

test("closing the window pauses playback only when something was playing", () => {
  assert.deepEqual(pip.resolvePictureInPictureCloseIntent({ reason: "manual", isPlaying: true }), {
    shouldPause: true,
    notice: "已退出画中画，播放已暂停",
  });
  assert.deepEqual(pip.resolvePictureInPictureCloseIntent({ reason: "manual", isPlaying: false }), {
    shouldPause: false,
    notice: "已退出画中画",
  });
  // 播完不算"打断"：不该再补一次暂停提示。
  assert.deepEqual(pip.resolvePictureInPictureCloseIntent({ reason: "ended", isPlaying: false }), {
    shouldPause: false,
    notice: "画中画已播放结束",
  });
});

test("minimized strip reports playback instead of claiming it stopped", () => {
  // 画面被隐藏后状态字是判断音频还在不在走的唯一线索：播放/暂停/播完必须分开。
  assert.equal(pip.describePictureInPictureCompactState({ isPlaying: true, isEnded: false }), "播放中");
  assert.equal(pip.describePictureInPictureCompactState({ isPlaying: false, isEnded: false }), "已暂停");
  assert.equal(pip.describePictureInPictureCompactState({ isPlaying: false, isEnded: true }), "已播完");
  // 细条要真的比完整窗口窄：只隐藏画面、窗口不缩，等于还是挡着桌面。
  assert.ok(pip.pictureInPictureCompactWindowSize.width < 420);
  assert.ok(pip.pictureInPictureCompactWindowSize.height <= 60);
});

test("mode labels keep the custom window distinguishable from the native one", () => {
  assert.match(pip.describePictureInPictureModeLabel("document"), /定制小窗/);
  assert.match(pip.describePictureInPictureModeLabel("native"), /画中画窗口/);
  assert.notEqual(pip.describePictureInPictureModeLabel("document"), pip.describePictureInPictureModeLabel("native"));
});

test("episode hotkeys follow the user's shortcut map instead of a hard-coded key", () => {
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

  assert.equal(pip.resolveEpisodeNavigationAction("KeyN", shortcuts), "next");
  assert.equal(pip.resolveEpisodeNavigationAction("KeyB", shortcuts), "previous");
  // 用户在设置里改过键位后，小窗必须跟着改：写死 N/B 会让小窗里的切集键突然失灵。
  assert.equal(pip.resolveEpisodeNavigationAction("KeyB", { ...shortcuts, playNext: "KeyB", playPrevious: "KeyJ" }), "next");
  assert.equal(pip.resolveEpisodeNavigationAction("KeyJ", { ...shortcuts, playPrevious: "KeyJ" }), "previous");
  // 主窗口里属于别的动作的键，小窗不能顺手当成切集。
  assert.equal(pip.resolveEpisodeNavigationAction("KeyM", shortcuts), null);
  assert.equal(pip.resolveEpisodeNavigationAction("Space", shortcuts), null);
  // 快捷表还没读到（React 偏好尚未落地）时不能猜一个默认键出来。
  assert.equal(pip.resolveEpisodeNavigationAction("KeyN", null), null);
  assert.equal(pip.resolveEpisodeNavigationAction("", shortcuts), null);
});
