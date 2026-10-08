import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const guard = await importTsModule(new URL("../src/playerShortcutGuard.ts", import.meta.url));

const allowed = {
  hasCurrentVideo: true,
  isShortcutDialogOpen: false,
  hasPhotoDeleteCandidate: false,
  hasPhotoAlbumDeleteCandidate: false,
  hasVideoDeleteCandidate: false,
  isClearCacheConfirmOpen: false,
  hasCompatibleMediaConfirm: false,
  isFormControl: false,
};

// 审计文档 E-7：这条规则以前只靠源码文本断言（indexOf 匹配 App.tsx 里的 || 长表达式），
// 现在抽成纯函数，可以真正断言"哪种情况会被拦、报告什么原因"。

test("没有任何拦截条件时放行", () => {
  assert.equal(guard.resolvePlayerShortcutBlockReason(allowed), null);
});

test("没有当前影片时一律不处理播放器快捷键", () => {
  assert.equal(guard.resolvePlayerShortcutBlockReason({ ...allowed, hasCurrentVideo: false }), "no-video");
});

test("每一个破坏性确认弹窗都会拦下快捷键", () => {
  const cases = [
    ["isShortcutDialogOpen", "shortcut-dialog"],
    ["hasPhotoDeleteCandidate", "photo-delete-confirm"],
    ["hasPhotoAlbumDeleteCandidate", "photo-album-delete-confirm"],
    ["hasVideoDeleteCandidate", "video-delete-confirm"],
    ["isClearCacheConfirmOpen", "clear-cache-confirm"],
    ["hasCompatibleMediaConfirm", "compatible-media-confirm"],
  ];
  for (const [flag, reason] of cases) {
    assert.equal(
      guard.resolvePlayerShortcutBlockReason({ ...allowed, [flag]: true }),
      reason,
      `${flag} 打开时必须拦住快捷键`,
    );
  }
  // 清单本身也要对得上：漏一项就会在某个弹窗里"空格键把视频播起来"
  assert.deepEqual(
    [...guard.playerShortcutConfirmReasons].sort(),
    cases.map(([, reason]) => reason).sort(),
  );
});

test("焦点在输入框里时让位给打字", () => {
  assert.equal(guard.resolvePlayerShortcutBlockReason({ ...allowed, isFormControl: true }), "form-control");
});

test("多个条件同时命中时按固定顺序报告原因（顺序稳定才可断言）", () => {
  assert.equal(
    guard.resolvePlayerShortcutBlockReason({ ...allowed, hasCurrentVideo: false, isFormControl: true }),
    "no-video",
  );
  assert.equal(
    guard.resolvePlayerShortcutBlockReason({ ...allowed, isClearCacheConfirmOpen: true, isFormControl: true }),
    "clear-cache-confirm",
  );
  assert.equal(
    guard.resolvePlayerShortcutBlockReason({ ...allowed, hasVideoDeleteCandidate: true, hasPhotoDeleteCandidate: true }),
    "photo-delete-confirm",
  );
});
