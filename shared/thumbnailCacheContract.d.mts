// shared/thumbnailCacheContract.mjs 的类型声明。
// 缓存键算法本体在 .mjs（前后端共用），这里只描述公开签名。

export type ThumbnailCacheVariant = "standard" | "playlist" | "resume";

export const thumbnailCacheVersions: {
  standard: string;
  playlist: string;
  resume: string;
};

export function createThumbnailCacheId(
  libraryId: string,
  videoId: string,
  variant?: ThumbnailCacheVariant,
): string;
