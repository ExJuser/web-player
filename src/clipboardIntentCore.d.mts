// src/clipboardIntentCore.mjs 的类型声明。
// 识别逻辑本体在 .mjs（浏览器与 Node 测试共用），这里只描述公开签名。

import type {
  AvidCheckEntry,
  AvidCheckFoundEntry,
  AvidCheckMatch,
  AvidCheckResult,
  AvidCheckVideo,
} from "./avidCheckCore.mjs";
import type { ThunderMagnetCandidate } from "./thunderMagnetCore.mjs";

export type ClipboardIntentKind = "empty" | "magnet" | "avid" | "path" | "url" | "keyword" | "unsupported";

export type ClipboardMagnet = ThunderMagnetCandidate & {
  /** 来自原始磁力链接，还是由 `thunder://` 解码得到。 */
  source: "magnet" | "thunder";
};

export type ClipboardAvidIntent = AvidCheckResult & {
  /** `exact`：整段就是番号/番号列表；`partial`：标题里夹了番号。 */
  confidence: "exact" | "partial";
};

export type ClipboardPathIntent = {
  raw: string;
  absolutePath: string;
  rootId: string | null;
  rootLabel: string;
  relativePath: string;
  videoId: string | null;
  videoName: string;
  kind: "file" | "unknown";
  inLibraryRoot: boolean;
  directory: string;
};

export type ClipboardUrlIntent = {
  href: string;
  host: string;
  path: string;
  /** 同源/裸 hash 路由（`#/player?...`）。 */
  hashRoute: string;
};

export type ClipboardSecondaryIntent = {
  kind: "avid";
  count: number;
  label: string;
};

export type ClipboardMediaRoot = {
  id: string;
  label: string;
  localPath: string;
};

export type ClipboardIntentAnalysis = {
  text: string;
  trimmed: string;
  isTruncated: boolean;
  primaryKind: ClipboardIntentKind;
  magnets: ClipboardMagnet[];
  avid: ClipboardAvidIntent | null;
  path: ClipboardPathIntent | null;
  url: ClipboardUrlIntent | null;
  ed2k: string | null;
  unsupportedReason: string | null;
  secondary: ClipboardSecondaryIntent | null;
  warnings: string[];
};

export const clipboardIntentMaxTextLength: number;

export function analyzeClipboardInput(options?: {
  text?: unknown;
  videos?: readonly AvidCheckVideo[];
  mediaRoots?: readonly ClipboardMediaRoot[];
  avidIndex?: Map<string, AvidCheckMatch[]>;
  forceKeyword?: boolean;
}): ClipboardIntentAnalysis;

export function clipboardPathFileName(value: unknown): string;

export type { AvidCheckEntry, AvidCheckFoundEntry, AvidCheckResult };
