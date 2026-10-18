// src/thunderMagnetCore.mjs 的类型声明。
// 磁力链接解析口径的单一事实来源在 .mjs（前后端共用），这里只描述公开签名。

export type ThunderMagnetCandidate = {
  /** 归一化后的完整磁力链接，拉起迅雷时原样传递。 */
  magnetUrl: string;
  /** `xt` 里的 hash（btih/btmh 等），用于展示与去重。 */
  infoHash: string;
  /** `dn` 里的任务名；没有时为空串，由界面给占位文案。 */
  displayName: string;
};

export function normalizeMagnetLink(value: unknown): string | null;
export function describeMagnetLink(value: unknown): ThunderMagnetCandidate | null;
export function extractMagnetLinksFromText(text: unknown): string[];
export function parseMagnetLinks(text: unknown): ThunderMagnetCandidate[];

export type ThunderProtocolParseResult =
  | {
      ok: true;
      decodedUrl: string;
      magnetUrl: string | null;
      reason?: "not-magnet";
      message?: string;
    }
  | {
      ok: false;
      reason: "not-thunder" | "invalid" | "nested";
      message: string;
      decodedUrl?: undefined;
      magnetUrl?: undefined;
    };

export type ThunderProtocolLink = {
  raw: string;
} & ThunderProtocolParseResult;

export function parseThunderProtocolLink(value: unknown): ThunderProtocolParseResult;
export function decodeThunderProtocolUrl(value: unknown): string | null;
export function extractThunderProtocolLinksFromText(text: unknown): ThunderProtocolLink[];
