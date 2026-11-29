/**
 * 看图的书架模型：把「一堆图片落在哪些目录/压缩包里」翻译成「系列 / 章节 / 页」。
 *
 * 为什么单独立一个前后端共用的文件：
 * 服务端扫本机路径、浏览器扫文件夹句柄是两套 IO，但「哪一级目录算一本」「压缩包里
 * 哪些条目算页」「同一系列里第 2 话要排在 第 10 话 前面」这些判定必须完全一致——
 * 否则同一个目录在桌面和手机上会长出两种书架，进度和标签也会对不上同一个 id。
 *
 * 定位是「阅读写真集或漫画」，所以模型固定为两层（用户已拍板：系列 = 看图库根下的第一级目录）：
 *   <根>/<系列>/<章节>/…页        文件夹形态
 *   <根>/<系列>/<章节>.cbz|zip    压缩包形态
 * 根目录直属的图片或压缩包没有系列，自己就是一本（`seriesId = null`）。
 */

import { PHOTO_EXTENSIONS } from "./mediaConstants.mjs";

/** 只认 ZIP 容器：CBZ 就是改了名的 ZIP。RAR/7z 需要外部解压器，本版不做。 */
export const PHOTO_ARCHIVE_EXTENSIONS = Object.freeze([".zip", ".cbz"]);

/** 压缩包里这些名字是打包工具/系统留下的垃圾，不是页。 */
const junkEntryBaseNames = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

const photoExtensionSet = new Set(PHOTO_EXTENSIONS);

/** 全局一份：数字感知的自然排序，前后端结果一致。 */
const photoNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function normalizePhotoRelativePath(relativePath) {
  return String(relativePath ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .join("/");
}

function extensionOf(name) {
  const normalized = String(name ?? "").replace(/\\/g, "/");
  const base = normalized.split("/").at(-1) ?? "";
  const dotIndex = base.lastIndexOf(".");
  return dotIndex > 0 ? base.slice(dotIndex).toLowerCase() : "";
}

export function isPhotoArchiveName(name) {
  return PHOTO_ARCHIVE_EXTENSIONS.includes(extensionOf(name));
}

export function stripPhotoArchiveExtension(name) {
  const base = String(name ?? "").replace(/\\/g, "/").split("/").at(-1) ?? "";
  const extension = extensionOf(base);
  return extension ? base.slice(0, -extension.length) : base;
}

/**
 * 压缩包条目是不是「一页图」。
 *
 * 除了扩展名，还要挡掉 macOS 的 `__MACOSX/`、`._xxx.jpg` 资源叉和隐藏文件：这些东西
 * 混进页序会让读者每翻几页就撞上一张裂图，而用户在文件管理器里根本看不见它们。
 */
export function isPhotoPageEntryName(name) {
  const normalized = normalizePhotoRelativePath(name);
  if (!normalized) return false;
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "__MACOSX" || segment.startsWith("."))) return false;
  const base = segments.at(-1).toLowerCase();
  if (junkEntryBaseNames.has(base)) return false;
  return photoExtensionSet.has(extensionOf(base));
}

export function comparePhotoPageNames(a, b) {
  return photoNameCollator.compare(normalizePhotoRelativePath(a), normalizePhotoRelativePath(b));
}

export function comparePhotoChapterTitles(a, b) {
  return photoNameCollator.compare(String(a ?? ""), String(b ?? ""));
}

/**
 * 一个「书」的坐标：系统用 `seriesId` 聚合，界面用 `chapterTitle` 展示。
 *
 * `relativePath` 传的是书本身的位置：文件夹形态是目录相对路径（根目录是空串），
 * 压缩包形态是压缩包文件的相对路径。
 */
export function describePhotoBook({ rootId, rootLabel, relativePath }) {
  const normalized = normalizePhotoRelativePath(relativePath);
  const kind = isPhotoArchiveName(normalized) ? "archive" : "folder";
  const segments = normalized ? normalized.split("/") : [];
  const locationSegments = kind === "archive" ? segments.slice(0, -1) : segments;
  // 系列 = 根下第一级；章节 = 第二级（压缩包则是去扩展名的文件名）。
  // 更深的目录不再切分，整棵子树立同一话——扫描层已经把"多深算一本"压到两段了，
  // 这里保持一致，否则同一批图在服务端与浏览器会长出不同的章节名。
  // 只有一段（根目录直属的图集/压缩包）没有系列，自己就是一本。
  const seriesTitle = locationSegments.length > 1 || kind === "archive" ? locationSegments[0] ?? null : null;
  const chapterTitle = kind === "archive"
    ? stripPhotoArchiveExtension(normalized)
    : (segments[1] || segments[0] || rootLabel || "根目录");
  return {
    kind,
    relativePath: normalized,
    archivePath: kind === "archive" ? normalized : null,
    seriesId: seriesTitle ? `${rootId}|series:${seriesTitle}` : null,
    seriesTitle,
    chapterTitle,
  };
}

/**
 * 把章节按系列聚成「书架卡片」。
 *
 * 只做聚合与排序，不做筛选：筛选/搜索/标签仍在相册层完成（`getVisiblePhotoAlbums`），
 * 这里拿到的是已经被筛过的那批章节，避免两处各写一份「什么算可见」。
 */
export function groupPhotoBooksIntoSeries(albums) {
  const seriesById = new Map();
  const standalone = [];
  for (const album of albums ?? []) {
    const seriesId = album?.seriesId ?? null;
    if (!seriesId) {
      standalone.push({ type: "album", id: album.id, album, updatedAt: album.updatedAt ?? 0, imageCount: album.imageCount ?? 0 });
      continue;
    }
    let series = seriesById.get(seriesId);
    if (!series) {
      series = {
        type: "series",
        id: seriesId,
        seriesTitle: album.seriesTitle || album.title || "未命名系列",
        chapters: [],
        imageCount: 0,
        updatedAt: 0,
        coverImageUrl: "",
        order: 0,
      };
      seriesById.set(seriesId, series);
    }
    series.chapters.push(album);
    series.imageCount += album.imageCount ?? 0;
    series.updatedAt = Math.max(series.updatedAt, album.updatedAt ?? 0);
  }

  const groups = [...seriesById.values()];
  for (const series of groups) {
    series.chapters.sort((a, b) => comparePhotoChapterTitles(a.chapterTitle ?? a.title, b.chapterTitle ?? b.title));
    // 封面取第一章的封面：漫画/写真集的第一话封面通常就是整部作品的门面。
    series.coverImageUrl = series.chapters[0]?.coverImageUrl ?? "";
    series.order = series.chapters[0]?.chapterOrder ?? 0;
  }
  return [...groups, ...standalone];
}

/** 书架卡片的排序：更新时间优先，其次自然序标题；系列与单本混排。 */
export function comparePhotoShelfCards(a, b) {
  const updatedDiff = (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  if (updatedDiff) return updatedDiff;
  return comparePhotoChapterTitles(a.seriesTitle ?? a.album?.title ?? "", b.seriesTitle ?? b.album?.title ?? "");
}
