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

/**
 * 剧照目录：Amane organize 按 Kodi 约定把同片剧照写进 `<影片目录>/extrafanart/1.jpg`。
 *
 * 与 `poster.jpg` 一样是**目录级**资产，归属沿用 `shouldUseFolderArtwork`（目录只有一部影片，
 * 或目录里所有影片同番号时才认），否则会把别人家的剧照挂到这部影片上。
 */
export const extraFanartDirectoryName = "extrafanart";

// 详情抽屉里只铺一条横向缩略条，超过这个数量既拖慢抽屉也没有浏览价值。
export const maxVideoFanarts = 30;

export function isExtraFanartDirectoryName(name) {
  return typeof name === "string" && name.normalize("NFKC").trim().toLowerCase() === extraFanartDirectoryName;
}

/**
 * 从目录里的文件名挑出剧照：只认图片扩展名，按文件名自然序（`2.jpg` 排在 `10.jpg` 前），最多 `limit` 张。
 */
export function collectExtraFanartNames(fileNames, limit = maxVideoFanarts) {
  if (!Array.isArray(fileNames)) return [];
  const names = [];
  const seen = new Set();
  for (const fileName of fileNames) {
    if (typeof fileName !== "string" || !fileName) continue;
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex <= 0) continue;
    if (!photoExtensions.has(fileName.slice(dotIndex).toLowerCase())) continue;
    const key = fileName.normalize("NFKC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(fileName);
  }
  names.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }));
  return names.slice(0, Math.max(0, limit));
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
