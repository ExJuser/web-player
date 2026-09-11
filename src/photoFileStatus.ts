import type { PhotoAlbumImage } from "./playerTypes";

const photoLargeFileBytes = 20 * 1024 * 1024;
const broadlySupportedPhotoExtensions = new Set([".bmp", ".gif", ".jpeg", ".jpg", ".png"]);
const failedPhotoKeys = new Set<string>();

function getExtension(name: string) {
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex >= 0 ? name.slice(extensionIndex).toLowerCase() : "";
}

function getPhotoFailureKey(image: PhotoAlbumImage) {
  return `${image.id}:${image.lastModified}`;
}

export function isLargePhotoFile(image: PhotoAlbumImage) {
  return image.size >= photoLargeFileBytes;
}

export function formatPhotoFileSize(bytes: number) {
  return `${Math.max(0.1, bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function getPhotoDecodeFailureMessage(image: PhotoAlbumImage) {
  return broadlySupportedPhotoExtensions.has(getExtension(image.name))
    ? "图片文件可能已损坏，无法解码"
    : "当前浏览器可能不支持此图片格式，或文件已损坏";
}

export function hasCachedPhotoDecodeFailure(image: PhotoAlbumImage) {
  return failedPhotoKeys.has(getPhotoFailureKey(image));
}

export function cachePhotoDecodeFailure(image: PhotoAlbumImage) {
  failedPhotoKeys.add(getPhotoFailureKey(image));
}

/**
 * 清掉某张图的解码失败标记。
 *
 * 这个标记是模块级缓存，拿到新的 object URL 时说明又读到了文件、值得重新尝试解码，
 * 必须顺手清掉；否则一次瞬时失败会在这个会话里永久显示"图片文件可能已损坏"，
 * 重新进入图集、刷新扫描都没用，只能整页 F5。
 */
export function clearPhotoDecodeFailure(image: PhotoAlbumImage) {
  failedPhotoKeys.delete(getPhotoFailureKey(image));
}

/** 清掉全部解码失败标记（清缓存/重新扫描时调用）。 */
export function clearAllPhotoDecodeFailures() {
  failedPhotoKeys.clear();
}
