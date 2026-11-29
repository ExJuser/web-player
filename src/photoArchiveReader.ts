/**
 * 浏览器端读取 ZIP/CBZ：把「一个 File 就是一个压缩包」拆成「条目清单」和「按需取某一页」。
 *
 * 为什么不让服务端代劳：桌面用户加库走的是文件夹句柄（File System Access API），
 * 文件根本没经过服务端，只有本地有这个 File。所以压缩包解析必须在前端也有一份，
 * 解析逻辑本身复用 shared/zipArchiveCore.mjs，前端这里只管「怎么从 File 里切字节」。
 *
 * 只按需切片，不整包读进内存：一本 200 页 300MB 的 CBZ 整包 arrayBuffer 会直接顶爆内存，
 * 而阅读时同一时刻真正需要解压的只有当前页和相邻几页。
 */

import {
  ZIP_COMPRESSION_METHODS,
  ZIP_EOCD_SEARCH_BYTES,
  ZipFormatError,
  assertZipEntryReadable,
  crc32,
  findEndOfCentralDirectory,
  findZipEntry,
  findZipEntryDataRange,
  parseZipCentralDirectory,
  zipLocalHeaderProbeLength,
  type ZipEntry,
} from "../shared/zipArchiveCore.mjs";

export type { ZipEntry };

/** 中央目录解析结果缓存：同一个包在同一份会话里反复进阅读器不该重读尾部。 */
const archiveDirectoryCache = new Map<string, Promise<{ entries: ZipEntry[]; totalUncompressedSize: number }>>();

/** 条目名 → 预览用的 MIME。浏览器只会拿它当提示，真正的解码仍看字节。 */
const photoMimeTypesByExtension: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
};

export function photoArchiveMimeTypeForName(name: string) {
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  return photoMimeTypesByExtension[extension] ?? "application/octet-stream";
}

function archiveCacheKey(file: File) {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

async function readFileSlice(file: File, start: number, end: number) {
  const clampedStart = Math.max(0, Math.min(start, file.size));
  const clampedEnd = Math.max(clampedStart, Math.min(end, file.size));
  return new Uint8Array(await file.slice(clampedStart, clampedEnd).arrayBuffer());
}

/** 读中央目录：先读尾部找 EOCD，再按 EOCD 里的偏移/长度切出中央目录本身。 */
export async function readPhotoArchiveDirectory(file: File) {
  const key = archiveCacheKey(file);
  const cached = archiveDirectoryCache.get(key);
  if (cached) return cached;

  const pending = (async () => {
    if (!file.size) throw new ZipFormatError("这个压缩包是空文件。", "badArchive");
    const tailLength = Math.min(file.size, ZIP_EOCD_SEARCH_BYTES);
    const tail = await readFileSlice(file, file.size - tailLength, file.size);
    const eocd = findEndOfCentralDirectory(tail, file.size);
    const directoryBytes = await readFileSlice(
      file,
      eocd.centralDirectoryOffset,
      eocd.centralDirectoryOffset + eocd.centralDirectorySize,
    );
    const parsed = parseZipCentralDirectory(directoryBytes);
    return { entries: parsed.entries, totalUncompressedSize: parsed.totalUncompressedSize };
  })().catch((error) => {
    // 失败不缓存：用户可能刚把包换掉，重试一次就该重新读。
    archiveDirectoryCache.delete(key);
    throw error;
  });

  archiveDirectoryCache.set(key, pending);
  return pending;
}

/** 清掉某个包的解析缓存（重新授权/换文件后调用，避免一直拿着旧清单）。 */
export function forgetPhotoArchiveDirectory(file: File) {
  archiveDirectoryCache.delete(archiveCacheKey(file));
}

async function inflateRaw(bytes: Uint8Array) {
  if (typeof DecompressionStream !== "function") {
    throw new ZipFormatError("当前浏览器不支持解压 deflate 压缩包，请改用桌面版或让图片以未压缩方式打包。", "unsupportedMethod");
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * 取压缩包里的某一页，返回一个 File（这样后面 object URL / 收藏封面 / 重试都能复用同一套流程）。
 *
 * 顺序是「探本地头 → 切压缩数据 → 解压 → 校验大小与 CRC」：本地头的 name/extra 长度可能与
 * 中央目录不同，所以必须按本地头重算数据起点，否则会切歪几个字节，解压出来是一堆噪点。
 */
export async function readPhotoArchiveEntryFile(file: File, entryOrName: ZipEntry | string): Promise<File> {
  const { entries } = await readPhotoArchiveDirectory(file);
  const entry = typeof entryOrName === "string" ? findZipEntry(entries, entryOrName) : entryOrName;
  assertZipEntryReadable(entry);

  const probeLength = Math.min(zipLocalHeaderProbeLength(), Math.max(0, file.size - entry.localHeaderOffset));
  const localHeaderBytes = await readFileSlice(file, entry.localHeaderOffset, entry.localHeaderOffset + probeLength);
  const { dataOffset, dataLength } = findZipEntryDataRange(localHeaderBytes, entry);
  const dataStart = entry.localHeaderOffset + dataOffset;
  const compressed = await readFileSlice(file, dataStart, dataStart + dataLength);

  const bytes = entry.compressionMethod === ZIP_COMPRESSION_METHODS.store ? compressed : await inflateRaw(compressed);
  if (bytes.length !== entry.uncompressedSize) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 大小与中央目录不一致。`, "badArchive");
  }
  if (crc32(bytes) !== entry.crc32) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 校验失败，文件可能已损坏。`, "badArchive");
  }

  const name = entry.normalizedName.split("/").at(-1) ?? entry.normalizedName;
  return new File([bytes as BlobPart], name, {
    type: photoArchiveMimeTypeForName(entry.normalizedName),
    lastModified: file.lastModified,
  });
}

/** 界面上「为什么这一页打不开」的人话文案；码表本体在 shared/zipArchiveCore.mjs。 */
export function describePhotoArchiveReadError(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case "encryptedEntry":
      return "这一页在加密的压缩包里，读不了。";
    case "unsupportedMethod":
      return "压缩包用了不支持的压缩算法，另存为标准 ZIP 再试。";
    case "unsupportedZip64":
      return "压缩包是 ZIP64 结构，当前版本读不了。";
    case "entryTooLarge":
    case "tooManyEntries":
      return "压缩包太大或条目太多，超出了看图模式的读取上限。";
    case "missingEntry":
      return "压缩包里找不到这一页，文件可能已被改动。";
    default:
      return error instanceof Error && error.message ? error.message : "无法读取压缩包里的这一页。";
  }
}
