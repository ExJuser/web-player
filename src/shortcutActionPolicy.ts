/**
 * 播放器快捷键的"动作策略"（审计文档 F-2 的按键处理那一块）。
 *
 * `handleKeyDown` 里原先每个分支自己写 `if (!event.repeat)`——同一件事散在十来处，
 * 新增一个动作时很容易漏掉（漏掉的后果是"按住键会连续触发"这种只有用户能碰到的问题）。
 * 这里把"这个动作要不要忽略按键重复"变成一张可测的表。
 */

/** 按一下就该生效一次的动作：按住不放不应该重复触发。 */
export const shortcutActionsIgnoringRepeat = [
  "togglePlay",
  "toggleMute",
  "toggleFullscreen",
  "toggleFavorite",
  "playNext",
  "playPrevious",
  "togglePrivacy",
  "toggleCinema",
] as const;

/**
 * 刻意**不在**上面清单里的动作：
 * - `toggleShortcuts`（Ctrl/Cmd+K）：现状允许重复触发（按住会连续开关命令面板）。
 *   这看着像疏漏，但改成"忽略重复"属于行为变化，本轮只做口径收敛，不动它。
 * - `seekBackward` / `seekForward` / `volumeUp` / `volumeDown` / `holdSpeed`：
 *   按住连发正是它们要的语义。
 *
 * 不在这张表里管的按键：看图阅读页的 `f`（全屏）与 `s`（收藏）是写死的字母键，
 * 不走 `ShortcutMap`，它们各自带 `!event.repeat` 判断（见 App 的 photoViewer 分支）。
 */

export type ShortcutActionIgnoringRepeat = (typeof shortcutActionsIgnoringRepeat)[number];

const ignoringRepeat = new Set<string>(shortcutActionsIgnoringRepeat);

/**
 * 这个动作是否必须在非重复按键时才生效。
 *
 * 返回 true 的动作：调用方负责判断 `!event.repeat`（或直接交给 `shouldRunShortcutAction`）。
 * 未列出的动作（快进/快退/音量/长按倍速）允许重复触发，那正是它们按住连发的语义。
 */
export function isRepeatSensitiveShortcutAction(action: string | null | undefined) {
  return Boolean(action && ignoringRepeat.has(action));
}

/** 一次按键是否应该执行该动作：重复键只放行允许连发的动作。 */
export function shouldRunShortcutAction(action: string | null | undefined, event: { repeat: boolean }) {
  if (!action) return false;
  if (!event.repeat) return true;
  return !isRepeatSensitiveShortcutAction(action);
}
