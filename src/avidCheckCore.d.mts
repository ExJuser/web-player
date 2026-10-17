// src/avidCheckCore.mjs 的类型声明。
// 剪贴板番号核对的纯逻辑在 .mjs（浏览器与 Node 测试共用），这里只描述公开签名。

export type AvidCheckVideo = {
  id: string;
  name: string;
  relativePath: string;
  mediaRootId?: string;
  size?: number;
  duration?: number;
};

export type AvidCheckEntry = {
  /** `normalizeAvidKey` 后的比较键。 */
  key: string;
  /** 从文本里提取出的展示番号（可能带 `C`/`UC` 等后缀）。 */
  avid: string;
};

export type AvidCheckMatch = {
  videoId: string;
  name: string;
  relativePath: string;
  mediaRootId?: string;
  size: number;
  duration?: number;
  /** 番号来自文件名还是某一级目录。 */
  matchedFrom: "name" | "path";
};

export type AvidCheckFoundEntry = AvidCheckEntry & {
  matches: AvidCheckMatch[];
};

export type AvidCheckResult = {
  entries: AvidCheckEntry[];
  found: AvidCheckFoundEntry[];
  missing: AvidCheckEntry[];
  unrecognized: string[];
  duplicateCount: number;
  truncated: boolean;
};

export const avidCheckMaxEntries: number;
export const avidCheckMaxUnrecognized: number;

export function extractAvidEntriesFromText(text: unknown): {
  entries: AvidCheckEntry[];
  unrecognized: string[];
  duplicateCount: number;
  truncated: boolean;
};
export function createAvidLibraryIndex(videos: readonly AvidCheckVideo[]): Map<string, AvidCheckMatch[]>;
export function checkAvidText(options?: {
  text?: unknown;
  videos?: readonly AvidCheckVideo[];
  index?: Map<string, AvidCheckMatch[]>;
}): AvidCheckResult;
