// src/ed2kCore.mjs 的类型声明。
// ed2k 解析口径的单一事实来源在 .mjs（前后端共用），这里只描述公开签名。

export type ThunderEd2kCandidate = {
  /** 归一化后的完整 ed2k 链接，拉起迅雷时原样传递。 */
  ed2kUrl: string;
  /** 32 位 MD4 文件哈希（小写），用于展示与去重。 */
  fileHash: string;
  /** `|file|` 后面的文件名；没有时这种链接根本不会被识别。 */
  fileName: string;
  /** 文件字节数；ed2k 链接自带，拉起前就能用于查重比大小。 */
  fileSize: number;
};

/** ed2k 文件链接的匹配源串；`thunderLinkCore` 用它合成多协议扫描（文件名允许空格）。 */
export const ed2kFileLinkSource: string;

export function normalizeEd2kLink(value: unknown): string | null;
export function describeEd2kLink(value: unknown): ThunderEd2kCandidate | null;
export function extractEd2kLinksFromText(text: unknown): string[];
export function parseEd2kLinks(text: unknown): ThunderEd2kCandidate[];
