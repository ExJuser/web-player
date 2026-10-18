import { IGNORED_VIDEO_BASENAMES, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from "../shared/mediaConstants.mjs";
import { extractFilenameAvid, normalizeAvidKey } from "./videoAvidCore.mjs";

/**
 * 影片同目录附属图的命名与匹配口径（前后端共用）。
 *
 * 两种来源都要支持：
 * - MDCx 默认：`<视频主干>-poster.jpg` / `-fanart.jpg` / `-thumb.jpg`；
 * - Amane 默认：`poster.jpg` / `fanart.jpg` / `thumb.jpg`（文件夹级），
 *   需要 `src/playerTypes.ts` 里的 `posterUrl` 等字段能吃到。
 *
 * 文件夹级图片只有在“这个文件夹里只有一部影片”或“所有影片都属于同一个番号”
 * 时才采用；否则一张 poster.jpg 会被错配给同目录里互不相关的影片。
 */

const videoExtensions = new Set(VIDEO_EXTENSIONS);
const photoExtensions = new Set(PHOTO_EXTENSIONS);
const ignoredVideoBasenames = new Set(IGNORED_VIDEO_BASENAMES.map((name) => String(name).toLowerCase()));

export function isVideoFileName(name) {
  if (typeof name !== "string" || !name) return false;
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex < 0 || !videoExtensions.has(name.slice(dotIndex).toLowerCase())) return false;
  const baseName = name.slice(0, dotIndex).toLowerCase();
  return !ignoredVideoBasenames.has(baseName);
}

export function findFolderArtworkName(fileNames, suffix) {
  if (!Array.isArray(fileNames) || !fileNames.length) return undefined;
  const namesByLowerCase = new Map(
    fileNames.map((fileName) => [String(fileName).toLowerCase(), String(fileName)]),
  );
  for (const extension of photoExtensions) {
    const match = namesByLowerCase.get(`${suffix}${extension}`.toLowerCase());
    if (match) return match;
    // `folder.jpg` 是 Kodi 常见的海报别名，只对 poster 生效。
    if (suffix === "poster") {
      const folderMatch = namesByLowerCase.get(`folder${extension}`.toLowerCase());
      if (folderMatch) return folderMatch;
    }
  }
  return undefined;
}

export function shouldUseFolderArtwork(videoName, fileNames) {
  if (!Array.isArray(fileNames)) return false;
  const videoNames = fileNames.filter(isVideoFileName);
  if (videoNames.length === 0) return false;
  if (videoNames.length === 1) return true;
  const targetKey = normalizeAvidKey(extractFilenameAvid(videoName));
  if (!targetKey) return false;
  return videoNames.every((name) => normalizeAvidKey(extractFilenameAvid(name)) === targetKey);
}

export function findVideoArtworkName(videoName, fileNames, suffix, { allowFolderLevel = true } = {}) {
  if (typeof videoName !== "string" || !videoName) return undefined;
  const dotIndex = videoName.lastIndexOf(".");
  const baseName = dotIndex >= 0 ? videoName.slice(0, dotIndex) : videoName;
  const namesByLowerCase = new Map(
    (Array.isArray(fileNames) ? fileNames : []).map((fileName) => [String(fileName).toLowerCase(), String(fileName)]),
  );

  for (const extension of photoExtensions) {
    const match = namesByLowerCase.get(`${baseName}-${suffix}${extension}`.toLowerCase());
    if (match) return match;
  }

  if (!allowFolderLevel || !shouldUseFolderArtwork(videoName, fileNames)) return undefined;
  return findFolderArtworkName(fileNames, suffix);
}
