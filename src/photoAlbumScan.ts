/**
 * 浏览器侧看图扫描：把文件夹句柄里的文件整理成「系列 / 章节 / 页」。
 *
 * 判定规则（哪一级目录算一本、压缩包里哪些条目算页）一律来自 shared/photoBookModel.mjs，
 * 与服务端扫本机路径的那份完全同源——否则同一个目录在桌面和手机上会长出两套书架，
 * 进度、标签、收藏都会指向不同的 id。
 */

import type {
  CachedPhotoAlbumScan,
  FileSystemDirectoryHandle,
  FileSystemFileHandle,
  PhotoAlbum,
  PhotoAlbumImage,
  PhotoAlbumLibraryRoot,
  PlayerMediaRootStatus,
} from "./playerTypes";
import { photoAlbumScanCacheVersion } from "./photoAlbumStorage";
import {
  comparePhotoChapterTitles,
  comparePhotoPageNames,
  describePhotoBook,
  isPhotoArchiveName,
  isPhotoPageEntryName,
} from "../shared/photoBookModel.mjs";
import { describePhotoArchiveReadError, readPhotoArchiveDirectory, readPhotoArchiveEntryFile } from "./photoArchiveReader";
import {
  createGlobalVideoId,
  createPhotoAlbumFolderId,
  hashString,
  isPhotoFile,
  sanitizeLibraryName,
} from "./playerLibraryUtils";

export type BrowserPhotoFile = {
  file: File;
  relativePath: string;
  parentDirectory: FileSystemDirectoryHandle;
};

export type BrowserPhotoArchiveFile = {
  file: File;
  relativePath: string;
  parentDirectory: FileSystemDirectoryHandle;
};

/** 压缩包解析失败的记录：只用来在界面上如实说明「这个包读不了」，不产生空图集。 */
export type BrowserPhotoScanIssue = { path: string; reason: string };

/**
 * 目录里的一张图属于哪一本书。
 *
 * 与服务端 scanPhotoAlbumsRoot 同口径：深度 0/1 的目录自己成书，深度 2 起把整棵子树并进
 * 第 2 层那一本——`系列/第01话/分镜A/` 不该凭空多出一本只有几页的假章节。
 */
function photoBookPathForAlbumPath(albumPath: string) {
  const segments = albumPath.split("/").filter(Boolean);
  if (segments.length <= 2) return segments.join("/");
  return segments.slice(0, 2).join("/");
}

export function collectPhotoAlbumsFromBrowserFiles(
  rootLabel: string,
  rootId: string,
  photoFiles: BrowserPhotoFile[],
  extraAlbums: PhotoAlbum[] = [],
) {
  const albumImages = new Map<string, PhotoAlbumImage[]>();
  const albumParentDirectories = new Map<string, FileSystemDirectoryHandle>();

  for (const photoFile of photoFiles) {
    const { file } = photoFile;
    const relativePath = photoFile.relativePath.replace(/\\/g, "/");
    const pathParts = relativePath.split("/").filter(Boolean);
    const scopedParts = pathParts[0] === rootLabel ? pathParts.slice(1) : pathParts;
    const name = scopedParts.at(-1) || file.name;
    if (!isPhotoFile(name)) continue;

    const albumPath = photoBookPathForAlbumPath(scopedParts.slice(0, -1).join("/"));
    const imageRelativePath = scopedParts.join("/");
    const images = albumImages.get(albumPath) ?? [];
    images.push({
      id: createGlobalVideoId(rootId, imageRelativePath, file),
      name,
      relativePath: imageRelativePath,
      url: "",
      file,
      size: file.size,
      lastModified: file.lastModified,
      mediaRootId: rootId,
      index: 0,
      parentDirectory: photoFile.parentDirectory,
    });
    albumImages.set(albumPath, images);
    if (!albumParentDirectories.has(albumPath)) albumParentDirectories.set(albumPath, photoFile.parentDirectory);
  }

  const albums = Array.from(albumImages.entries()).map(([relativePath, images]) => {
    images.sort((a, b) => comparePhotoPageNames(a.relativePath, b.relativePath));
    const indexedImages = images.map((image, index) => ({ ...image, index }));
    const totalSize = indexedImages.reduce((sum, image) => sum + image.size, 0);
    const updatedAt = indexedImages.reduce((latest, image) => Math.max(latest, image.lastModified), 0);
    const location = describePhotoBook({ rootId, rootLabel, relativePath });
    return {
      id: createPhotoAlbumFolderId(rootId, relativePath),
      title: location.chapterTitle,
      relativePath,
      mediaRootId: rootId,
      mediaRootLabel: rootLabel,
      coverImageUrl: "",
      imageCount: indexedImages.length,
      totalSize,
      updatedAt,
      folderModifiedAt: updatedAt,
      kind: "folder" as const,
      seriesId: location.seriesId,
      seriesTitle: location.seriesTitle,
      chapterTitle: location.chapterTitle,
      archivePath: null,
      images: indexedImages,
    } satisfies PhotoAlbum;
  });

  const allAlbums = [...albums, ...extraAlbums];
  allAlbums.sort((a, b) => b.updatedAt - a.updatedAt
    || comparePhotoChapterTitles(a.chapterTitle ?? a.title, b.chapterTitle ?? b.title));

  return {
    rootId,
    rootLabel,
    albums: allAlbums,
    scannedFiles: photoFiles.length,
  };
}

/**
 * 把文件夹里的压缩包读成「一包 = 一话」。
 *
 * 页清单来自 ZIP 中央目录（只读尾部与目录区），不解压任何图片：一本 300MB 的 CBZ
 * 扫库时只花几毫秒，真正解压留到读者翻到那一页。读不了的包记进 issues，不进书架。
 */
export async function collectPhotoArchiveAlbumsFromBrowserArchives(
  rootLabel: string,
  rootId: string,
  archiveFiles: BrowserPhotoArchiveFile[],
) {
  const albums: PhotoAlbum[] = [];
  const issues: BrowserPhotoScanIssue[] = [];
  // 解析一个包的中央目录是纯磁盘读 + 少量计算，2 个并发已经能吃满本地盘。
  const archiveScanConcurrency = 2;

  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < archiveFiles.length) {
      const current = archiveFiles[nextIndex];
      nextIndex += 1;
      const archivePath = current.relativePath.replace(/\\/g, "/");
      const scopedPath = archivePath.startsWith(`${rootLabel}/`) ? archivePath.slice(rootLabel.length + 1) : archivePath;
      try {
        const { entries } = await readPhotoArchiveDirectory(current.file);
        const pages = entries
          .filter((entry) => isPhotoPageEntryName(entry.normalizedName))
          .sort((a, b) => comparePhotoPageNames(a.normalizedName, b.normalizedName));
        if (!pages.length) {
          issues.push({ path: scopedPath, reason: "压缩包里没有能显示的图片页（只支持 jpg/png/webp/gif/avif/bmp）。" });
          continue;
        }
        const location = describePhotoBook({ rootId, rootLabel, relativePath: scopedPath });
        const lastModified = current.file.lastModified;
        const images: PhotoAlbumImage[] = pages.map((entry, index) => ({
          id: createGlobalVideoId(rootId, `${scopedPath}#${entry.normalizedName}`, current.file),
          name: entry.normalizedName.split("/").at(-1) ?? entry.normalizedName,
          relativePath: `${scopedPath}#${entry.normalizedName}`,
          url: "",
          size: entry.uncompressedSize,
          lastModified,
          mediaRootId: rootId,
          index,
          parentDirectory: current.parentDirectory,
          archiveFile: current.file,
          archiveEntryName: entry.normalizedName,
        }));
        albums.push({
          id: createPhotoAlbumFolderId(rootId, scopedPath),
          title: location.chapterTitle,
          relativePath: scopedPath,
          mediaRootId: rootId,
          mediaRootLabel: rootLabel,
          coverImageUrl: "",
          imageCount: images.length,
          totalSize: images.reduce((sum, image) => sum + image.size, 0),
          updatedAt: lastModified,
          folderModifiedAt: lastModified,
          kind: "archive",
          seriesId: location.seriesId,
          seriesTitle: location.seriesTitle,
          chapterTitle: location.chapterTitle,
          archivePath: scopedPath,
          images,
        });
      } catch (error) {
        issues.push({ path: scopedPath, reason: describePhotoArchiveReadError(error) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(archiveScanConcurrency, archiveFiles.length) }, () => worker()));

  return { albums, issues };
}

export async function collectPhotoAlbumsFromDirectory(
  directory: FileSystemDirectoryHandle,
  options?: { rootId?: string; rootLabel?: string },
) {
  const photoFiles: BrowserPhotoFile[] = [];
  const archiveFiles: BrowserPhotoArchiveFile[] = [];
  // 图片文件读取并发上限：getFile() 是真实磁盘 I/O，串行会放大延迟到文件数倍。
  const photoScanConcurrency = 8;

  async function walk(handle: FileSystemDirectoryHandle, segments: string[]) {
    const entries: Array<FileSystemDirectoryHandle | FileSystemFileHandle> = [];
    for await (const entry of handle.values()) entries.push(entry);

    // 先深度优先处理子目录（保持目录顺序）
    for (const entry of entries) {
      if (entry.kind === "directory") {
        await walk(entry, [...segments, entry.name]);
      }
    }

    // 图片文件级有界并发读取，结果按原顺序收集
    const photoEntries = entries.filter((entry): entry is FileSystemFileHandle => entry.kind === "file" && isPhotoFile(entry.name));
    const collected = new Array<BrowserPhotoFile | null>(photoEntries.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < photoEntries.length) {
        const index = nextIndex;
        nextIndex += 1;
        const entry = photoEntries[index];
        const file = await entry.getFile();
        collected[index] = {
          file,
          relativePath: [...segments, entry.name].join("/"),
          parentDirectory: handle,
        };
      }
    };
    await Promise.all(Array.from({ length: Math.min(photoScanConcurrency, photoEntries.length) }, () => worker()));
    for (const item of collected) {
      if (item) photoFiles.push(item);
    }

    // 压缩包是「一本」，只需要 File 句柄，不必在扫库阶段解压。
    for (const entry of entries) {
      if (entry.kind !== "file" || !isPhotoArchiveName(entry.name)) continue;
      archiveFiles.push({
        file: await entry.getFile(),
        relativePath: [...segments, entry.name].join("/"),
        parentDirectory: handle,
      });
    }
  }

  await walk(directory, []);

  const rootLabel = options?.rootLabel?.trim() || directory.name || "看图";
  const rootId = options?.rootId || `browser-photo:${sanitizeLibraryName(rootLabel)}-${hashString(rootLabel)}`;

  const archiveResult = await collectPhotoArchiveAlbumsFromBrowserArchives(rootLabel, rootId, archiveFiles);
  const scan = collectPhotoAlbumsFromBrowserFiles(rootLabel, rootId, photoFiles, archiveResult.albums);
  return {
    ...scan,
    scannedFiles: photoFiles.length + archiveFiles.length,
    scanIssues: archiveResult.issues,
  };
}

export function createPhotoAlbumLibraryRoot(directory: FileSystemDirectoryHandle, label: string): PhotoAlbumLibraryRoot {
  const uniquePart = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  return {
    id: `browser-photo:${sanitizeLibraryName(directory.name || label)}-${hashString(uniquePart)}`,
    label: label.trim(),
    basename: directory.name,
    directory,
    createdAt: Date.now(),
  };
}

export function createCachedPhotoAlbumLibraryScan(albums: PhotoAlbum[]): CachedPhotoAlbumScan {
  return {
    version: photoAlbumScanCacheVersion,
    rootId: "browser-photo-libraries",
    rootName: "看图媒体库",
    albums,
    scannedFiles: albums.reduce((sum, album) => sum + album.imageCount, 0),
    updatedAt: Date.now(),
  };
}

export function createPhotoAlbumLibraryRootStatus(
  root: PhotoAlbumLibraryRoot,
  albums: PhotoAlbum[],
  status: PlayerMediaRootStatus["status"],
  error?: string,
): PlayerMediaRootStatus {
  const rootAlbums = albums.filter((album) => album.mediaRootId === root.id);
  return {
    id: root.id,
    label: root.label,
    source: "browser",
    status,
    videoCount: rootAlbums.length,
    scannedFiles: rootAlbums.reduce((sum, album) => sum + album.imageCount, 0),
    updatedAt: Date.now(),
    error,
  };
}

export async function resolvePhotoParentDirectory(rootDirectory: FileSystemDirectoryHandle, relativePath: string) {
  const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const directoryParts = parts.slice(0, -1);
  let directory = rootDirectory;

  for (const part of directoryParts) {
    directory = await directory.getDirectoryHandle(part);
  }

  return directory;
}

export async function resolvePhotoAlbumDirectory(rootDirectory: FileSystemDirectoryHandle, relativePath: string) {
  const directoryParts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  let directory = rootDirectory;

  for (const part of directoryParts) {
    directory = await directory.getDirectoryHandle(part);
  }

  return directory;
}

export async function photoFileExists(parentDirectory: FileSystemDirectoryHandle, name: string) {
  try {
    await parentDirectory.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

export async function getPhotoImageFileFromDirectory(directory: FileSystemDirectoryHandle, relativePath: string) {
  const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const fileName = parts.pop();
  if (!fileName || !isPhotoFile(fileName)) return null;

  let currentDirectory = directory;
  for (const part of parts) {
    currentDirectory = await currentDirectory.getDirectoryHandle(part);
  }

  const fileHandle = await currentDirectory.getFileHandle(fileName);
  return fileHandle.getFile();
}

/** 一张图的实际来源：压缩包内条目，或文件夹里的文件。读不到返回 null，由调用方显示「暂时无法读取」。 */
export async function readPhotoImageFile(
  image: PhotoAlbumImage,
  directory?: FileSystemDirectoryHandle | null,
): Promise<File | null> {
  if (image.file) return image.file;
  if (image.archiveFile && image.archiveEntryName) {
    return readPhotoArchiveEntryFile(image.archiveFile, image.archiveEntryName);
  }
  if (directory) return getPhotoImageFileFromDirectory(directory, image.relativePath);
  return null;
}
