import { PHOTO_EXTENSIONS, SUBTITLE_EXTENSIONS } from "../shared/mediaConstants.mjs";
import { createMatchingNfoNameLookup } from "./actorNfoCore.mjs";
import { findVideoArtworkName, isExtraFanartDirectoryName, isVideoFileName } from "./videoArtworkCore.mjs";

/**
 * "删掉这部影片时，同目录里哪些文件属于它"的口径（服务端磁盘删除与浏览器删除共用）。
 *
 * 只认三种附属文件：
 * - 同主干 NFO（`<主干>.nfo`，匹配口径复用 `actorNfoCore.createMatchingNfoNameLookup`）；
 * - 影片专属图 `<主干>-poster|fanart|thumb.<图片扩展名>`（复用 `videoArtworkCore.findVideoArtworkName`）；
 * - 同主干字幕 `<主干>.<字幕扩展名>`、`<主干>.<语言>.srt`、`<主干>-translated.<字幕扩展名>`。
 *
 * 文件夹级 `poster.jpg`/`fanart.jpg`/`thumb.jpg`/`folder.jpg` 只有在这个目录里**只有这一部影片**
 * 时才算它的（`shouldUseFolderArtwork` 在"多部影片同番号"时也会返回 true，那样会误删另一部影片的图，
 * 所以这里更严格）。目录里还有别的影片、字幕、未知文件时一律不碰，是否残留交给目录清理决定。
 *
 * 附属**目录**（`extrafanart/` 剧照）同一口径，见 `collectVideoSidecarDirectoryNames`。
 */
const artworkSuffixes = ["poster", "fanart", "thumb"];
const subtitleExtensions = new Set(SUBTITLE_EXTENSIONS);
// 文件夹级图：`poster.jpg` 与旧式的 `folder.jpg` 都要算进来，所以逐个拼候选名而不是只取首个命中。
const folderArtworkBaseNames = ["poster", "fanart", "thumb", "folder"];

function normalizeName(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase();
}

function splitFileName(fileName) {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) return { stem: fileName, extension: "" };
  return { stem: fileName.slice(0, dotIndex), extension: fileName.slice(dotIndex).toLowerCase() };
}

function collectFolderLevelArtworkNames(fileNames) {
  const candidates = new Set();
  for (const base of folderArtworkBaseNames) {
    for (const extension of PHOTO_EXTENSIONS) candidates.add(normalizeName(`${base}${extension}`));
  }
  return fileNames.filter((name) => candidates.has(normalizeName(name)));
}

function isSubtitleOfVideo(subtitleStem, videoStem) {
  const normalizedStem = normalizeName(subtitleStem);
  const normalizedVideoStem = normalizeName(videoStem);
  if (!normalizedVideoStem) return false;
  if (normalizedStem === normalizedVideoStem) return true;
  if (normalizedStem === `${normalizedVideoStem}-translated`) return true;
  // `影片.chs.srt` / `影片.zh-CN.srt` 这类带语言后缀的字幕同样属于这部影片。
  return normalizedStem.startsWith(`${normalizedVideoStem}.`);
}

/**
 * 这个目录是否只有这一部影片。
 *
 * 目录级资产（文件夹级 `poster/fanart/thumb/folder.*`、`extrafanart/` 剧照目录）只有在本目录里
 * 只有这一部影片时才算它的，删这部影片时才能跟着删；同目录还有别的影片就一律不碰。
 */
export function isOnlyVideoInDirectory(videoName, fileNames) {
  if (typeof videoName !== "string" || !videoName || !Array.isArray(fileNames)) return false;
  const videoFileNames = fileNames.filter((name) => isVideoFileName(name));
  return videoFileNames.length === 1 && normalizeName(videoFileNames[0]) === normalizeName(videoName);
}

export function collectVideoSidecarFileNames(videoName, fileNames) {
  if (typeof videoName !== "string" || !videoName || !Array.isArray(fileNames)) return [];
  const names = new Set();
  const nfoName = createMatchingNfoNameLookup(fileNames)(videoName);
  if (nfoName) names.add(nfoName);

  const onlyVideoInDirectory = isOnlyVideoInDirectory(videoName, fileNames);

  for (const suffix of artworkSuffixes) {
    const dedicatedName = findVideoArtworkName(videoName, fileNames, suffix, { allowFolderLevel: false });
    if (dedicatedName) names.add(dedicatedName);
  }
  if (onlyVideoInDirectory) {
    for (const folderArtworkName of collectFolderLevelArtworkNames(fileNames)) names.add(folderArtworkName);
  }

  const { stem } = splitFileName(videoName);
  for (const fileName of fileNames) {
    const parts = splitFileName(fileName);
    if (!subtitleExtensions.has(parts.extension)) continue;
    if (!isSubtitleOfVideo(parts.stem, stem)) continue;
    names.add(fileName);
  }

  // 同一个文件可能被多条规则命中（例如 `<主干>.nfo` 不会被当成字幕），Set 去重。
  return [...names];
}

/**
 * 删掉这部影片时要一起删掉的附属**目录**（目前只有 `extrafanart/`）。
 *
 * 剧照目录是目录级资产，归属沿用 `isOnlyVideoInDirectory`：只有本目录里只有这一部影片时才算它的。
 * 同目录多部影片（含同番号多碟）共用一份 `extrafanart/` 时不能删，否则删第一部就把别人的剧照清空了；
 * 不删的那些留给"目录只在完全空掉时才 rmdir"的收尾逻辑，不会凭空消失。
 */
export function collectVideoSidecarDirectoryNames(videoName, directoryNames, fileNames) {
  if (!Array.isArray(directoryNames) || !isOnlyVideoInDirectory(videoName, fileNames)) return [];
  return directoryNames.filter((name) => isExtraFanartDirectoryName(name));
}
