// src/playerTitleCopyCore.mjs 的类型声明。
// 顶栏标题的复制口径（完整 / 去番号 / 番号）在 .mjs 里（浏览器、Node 测试与命令面板共用），
// 这里只描述公开签名。

export type PlayerTitleCopyPart = "full" | "withoutAvid" | "avid";

export type PlayerTitleCopyTargets = {
  /** 屏幕上显示的标题原文（当前实现是 `relativePath`）。 */
  full: string;
  /** 去掉番号后的标题；识别不到番号时等于 `full`。 */
  withoutAvid: string;
  /** 文件名里识别出的番号；识别不到时为空串。 */
  avid: string;
  hasAvid: boolean;
  /** 去番号版是否是一个"可点"的副本：有番号、非空、且与原文不同。 */
  canCopyWithoutAvid: boolean;
  canCopyFull: boolean;
};

export function stripAvidFromTitle(title: string | null | undefined, avid: string | null | undefined): string;

export function buildPlayerTitleCopyTargets(input?: {
  title?: string | null;
  filename?: string | null;
}): PlayerTitleCopyTargets;

export function resolvePlayerTitleCopyText(
  targets: PlayerTitleCopyTargets | null | undefined,
  part: PlayerTitleCopyPart
): string;

export function shortenForNotice(text: string | null | undefined, maxLength?: number): string;

export function createPlayerTitleCopyMessage(
  targets: PlayerTitleCopyTargets,
  part: PlayerTitleCopyPart
): string;
