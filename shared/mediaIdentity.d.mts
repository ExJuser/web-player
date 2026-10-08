// shared/mediaIdentity.mjs 的类型声明。
// 口径本体在 .mjs（前后端共用），这里只描述它的公开签名。

export function normalizeTagKey(value: unknown): string;

export function createGlobalVideoId(
  mediaRootId: string,
  relativePath: string,
  size: number,
  lastModified: number,
): string;

export const globalVideoIdPattern: RegExp;

export function isGlobalVideoId(value: unknown): boolean;

export type ParsedGlobalVideoId = {
  mediaRootId: string;
  relativePath: string;
  size: number;
  lastModified: number;
};

export function parseGlobalVideoId(value: unknown): ParsedGlobalVideoId | null;
