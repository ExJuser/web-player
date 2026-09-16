// src/videoAvidCore.mjs 的类型声明。
// 番号提取口径的单一事实来源在 .mjs（前后端共用），这里只描述它的公开签名。

export function baseNameWithoutExtension(name: string): string;
export function extractFilenameAvid(name: string): string | null;
export function normalizeAvidKey(name: string): string | null;
