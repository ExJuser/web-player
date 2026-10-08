/**
 * 播放器快捷键的拦截口径（审计文档 E-7）。
 *
 * AGENTS：*播放器快捷键在任何一个破坏性确认弹窗打开时都必须停*。这条规则以前是一条 8 个条件的
 * `||` 长表达式写在 App 的 keydown 处理里，测试只能用源码文本断言它"看起来没被改坏"
 * （`tests/tech-debt-guard-contract.test.mjs` 的 indexOf 匹配）。抽成纯函数后可以真正断言行为，
 * 也能说清"为什么这次按键没有生效"。
 *
 * 注意顺序不影响行为（`||` 的短路只决定返回哪个原因），但决定**报告**哪一个原因。
 */

export type PlayerShortcutBlockInput = {
  hasCurrentVideo: boolean;
  isShortcutDialogOpen: boolean;
  hasPhotoDeleteCandidate: boolean;
  hasPhotoAlbumDeleteCandidate: boolean;
  hasVideoDeleteCandidate: boolean;
  isClearCacheConfirmOpen: boolean;
  hasCompatibleMediaConfirm: boolean;
  /** 焦点在输入框/文本域/可编辑元素里：快捷键让位给打字。 */
  isFormControl: boolean;
};

export type PlayerShortcutBlockReason =
  | "no-video"
  | "shortcut-dialog"
  | "photo-delete-confirm"
  | "photo-album-delete-confirm"
  | "video-delete-confirm"
  | "clear-cache-confirm"
  | "compatible-media-confirm"
  | "form-control";

/** 返回第一个命中的拦截原因；null 表示这次按键可以继续按作用域处理。 */
export function resolvePlayerShortcutBlockReason(input: PlayerShortcutBlockInput): PlayerShortcutBlockReason | null {
  if (!input.hasCurrentVideo) return "no-video";
  if (input.isShortcutDialogOpen) return "shortcut-dialog";
  if (input.hasPhotoDeleteCandidate) return "photo-delete-confirm";
  if (input.hasPhotoAlbumDeleteCandidate) return "photo-album-delete-confirm";
  if (input.hasVideoDeleteCandidate) return "video-delete-confirm";
  if (input.isClearCacheConfirmOpen) return "clear-cache-confirm";
  if (input.hasCompatibleMediaConfirm) return "compatible-media-confirm";
  if (input.isFormControl) return "form-control";
  return null;
}

/** 破坏性确认弹窗的完整清单：改这里要同步 command/a11y 两侧（见 AGENTS「交互层扩展」）。 */
export const playerShortcutConfirmReasons = [
  "shortcut-dialog",
  "photo-delete-confirm",
  "photo-album-delete-confirm",
  "video-delete-confirm",
  "clear-cache-confirm",
  "compatible-media-confirm",
] as const satisfies readonly PlayerShortcutBlockReason[];
