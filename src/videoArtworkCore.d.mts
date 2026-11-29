// src/videoArtworkCore.mjs 的类型声明。
// 命名与匹配口径的单一事实来源在 .mjs（前后端共用），这里只描述公开签名。

export function isVideoFileName(name: string): boolean;

export function findFolderArtworkName(fileNames: string[], suffix: "poster" | "fanart" | "thumb"): string | undefined;

export function shouldUseFolderArtwork(videoName: string, fileNames: string[]): boolean;

export function findVideoArtworkName(
  videoName: string,
  fileNames: string[],
  suffix: "poster" | "fanart" | "thumb",
  options?: { allowFolderLevel?: boolean },
): string | undefined;

export const extraFanartDirectoryName: string;

export const maxVideoFanarts: number;

export function isExtraFanartDirectoryName(name: string): boolean;

export function collectExtraFanartNames(fileNames: string[], limit?: number): string[];
