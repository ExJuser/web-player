// src/thunderLinkCore.mjs 的类型声明。
// 统一判定口径在 .mjs（前后端共用），这里只描述公开签名。

export type ThunderLinkKind = "magnet" | "ed2k";

/** 原文里的写法：直接粘的磁力/ed2k，还是从 `thunder://` 解出来的。 */
export type ThunderLinkSource = "magnet" | "ed2k" | "thunder";

export type ThunderLinkCandidate = {
  kind: ThunderLinkKind;
  /** 归一化后的完整链接，拉起迅雷时原样传递。 */
  url: string;
  /** info hash（磁力）或文件哈希（ed2k），小写；去重与查重都用它。 */
  id: string;
  /** 任务名；没有时为空串，由界面给占位文案。 */
  displayName: string;
  /** ed2k 自带文件体积；磁力在拉起前拿不到，为 null。 */
  sizeBytes: number | null;
  source: ThunderLinkSource;
};

export type ThunderProtocolParseResult =
  | {
      ok: true;
      decodedUrl: string;
      magnetUrl: string | null;
      ed2kUrl: string | null;
      reason?: "not-download";
      message?: string;
    }
  | {
      ok: false;
      reason: "not-thunder" | "invalid" | "nested";
      message: string;
      decodedUrl?: undefined;
      magnetUrl?: undefined;
      ed2kUrl?: undefined;
    };

export type ThunderProtocolLink = {
  raw: string;
} & ThunderProtocolParseResult;

export function parseThunderProtocolLink(value: unknown): ThunderProtocolParseResult;
export function decodeThunderProtocolUrl(value: unknown): string | null;
export function extractThunderProtocolLinksFromText(text: unknown): ThunderProtocolLink[];

export function describeThunderLink(value: unknown): ThunderLinkCandidate | null;
export function analyzeThunderLinks(text: unknown): {
  links: ThunderLinkCandidate[];
  warnings: string[];
};
export function extractThunderLinksFromText(text: unknown): ThunderLinkCandidate[];
export function parseThunderLinks(text: unknown): ThunderLinkCandidate[];
