import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const policy = await importTsModule(new URL("../src/shortcutActionPolicy.ts", import.meta.url));
const { isRepeatSensitiveShortcutAction, shouldRunShortcutAction, shortcutActionsIgnoringRepeat } = policy;

// 审计文档 F-2：`handleKeyDown` 里原先每个分支自己写 `if (!event.repeat)`，同一件事散在十来处。
// 这张表把它收敛成一份可测的口径。

const repeat = { repeat: true };
const firstPress = { repeat: false };

test("按一下生效一次的动作忽略按键重复", () => {
  for (const action of ["togglePlay", "toggleMute", "toggleFullscreen", "toggleFavorite", "playNext", "playPrevious", "togglePrivacy", "toggleCinema"]) {
    assert.equal(isRepeatSensitiveShortcutAction(action), true, `${action} 应忽略重复`);
    assert.equal(shouldRunShortcutAction(action, firstPress), true, `${action} 首次按下要执行`);
    assert.equal(shouldRunShortcutAction(action, repeat), false, `${action} 按住不放不应重复执行`);
  }
});

test("连续型动作保留按住连发", () => {
  for (const action of ["seekBackward", "seekForward", "volumeUp", "volumeDown", "holdSpeed"]) {
    assert.equal(isRepeatSensitiveShortcutAction(action), false, `${action} 应允许连发`);
    assert.equal(shouldRunShortcutAction(action, repeat), true, `${action} 重复按键仍要执行`);
  }
});

test("命令面板快捷键保持现状（允许重复触发），不当成疏漏顺手改掉", () => {
  // 现状是按住 Ctrl/Cmd+K 会连续开关面板。本轮只做口径收敛，改它属于行为变化。
  assert.equal(isRepeatSensitiveShortcutAction("toggleShortcuts"), false);
  assert.equal(shouldRunShortcutAction("toggleShortcuts", repeat), true);
});

test("没有命中动作时一律不执行", () => {
  assert.equal(shouldRunShortcutAction(null, firstPress), false);
  assert.equal(shouldRunShortcutAction(undefined, firstPress), false);
  assert.equal(shouldRunShortcutAction("", firstPress), false);
  assert.equal(isRepeatSensitiveShortcutAction(null), false);
});

test("清单本身去重且非空（漏项会让某个动作按住连发）", () => {
  assert.ok(shortcutActionsIgnoringRepeat.length > 0);
  assert.equal(new Set(shortcutActionsIgnoringRepeat).size, shortcutActionsIgnoringRepeat.length);
});
