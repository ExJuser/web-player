/**
 * 缩略图缓存键的前后端共同口径。
 *
 * 客户端用它算 URL/缓存槽位，服务端的诊断接口用它统计"当前片库有多少张已经缓存"。
 * 以前版本号只写在 `src/playerConstants.ts`，服务端要统计就得复制字符串；
 * 任何一次版本 bump 两边不同步，诊断数字就会撒谎。这里作为唯一来源。
 */

import { fnv1aBase36 } from "./hashUtils.mjs";

export const thumbnailCacheVersions = {
  standard: "v4",
  playlist: "v3-list1",
  resume: "resume1",
};

export function createThumbnailCacheId(libraryId, videoId, variant = "standard") {
  const version = thumbnailCacheVersions[variant] ?? thumbnailCacheVersions.standard;
  return `${libraryId}.${version}.${fnv1aBase36(`${version}|${libraryId}|${videoId}`)}`;
}
