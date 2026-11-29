import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";

import {
  ZIP_COMPRESSION_METHODS,
  ZIP_EOCD_SEARCH_BYTES,
  ZipFormatError,
  assertZipEntryReadable,
  findEndOfCentralDirectory,
  findZipEntry,
  findZipEntryDataRange,
  parseZipCentralDirectory,
  verifyZipEntryBytes,
  zipLocalHeaderProbeLength,
} from "../shared/zipArchiveCore.mjs";
import { isPhotoPageEntryName } from "../shared/photoBookModel.mjs";

/**
 * ZIP 只读读取器：看图页 / 漫画包（CBZ）的中央目录与单页解压。
 *
 * 职责边界：
 * - 结构解析（EOCD、中央目录、ZIP64/加密判定、条目名归一化、CRC32）**不在这里**，唯一实现是
 *   `shared/zipArchiveCore.mjs`——浏览器端读句柄里的压缩包也走那一份，偏移量与判定口径必须只有一份，
 *   否则同一个 CBZ 在桌面和手机会列出两套页序。本文件只做「文件 IO + 解压」。
 * - 只支持单卷、非加密、非 ZIP64，压缩方法只认 0(store) / 8(deflate)；越界情况一律抛带 code 的
 *   ZipFormatError（本模块以 ZipArchiveError 的名字对外），调用方据此挑具象文案。
 * - 全程只按区间读字节，不做整包 readFile：500MB 的 CBZ 也只该读尾巴 + 中央目录 + 当前这一页。
 * - 解压用异步 inflateRaw，不用 inflateRawSync：一页 4K 图几百 KB，同步解压会把事件循环按在那里，
 *   而看图页天然是「一次要很多页」的场景。
 */

export { ZipFormatError as ZipArchiveError } from "../shared/zipArchiveCore.mjs";
// 默认上限只有一份（shared/zipArchiveCore.mjs），这里仅转出去给调用方做展示/断言，不复制字面量。
export { ZIP_ARCHIVE_DEFAULTS } from "../shared/zipArchiveCore.mjs";

const inflateRawAsync = promisify(inflateRaw);

/**
 * 按区间读满 length 字节。read 允许少读（信号、大体量文件），所以必须循环；
 * 读到 0 说明文件被截断，比"静默返回短 Buffer"更有用的是让上层按 badArchive 出文案。
 */
async function readExactly(handle, position, length, label) {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead <= 0) {
      throw new ZipFormatError(`不是合法 ZIP：${label}被截断（期望 ${length} 字节，实际 ${filled} 字节）`, "badArchive");
    }
    filled += bytesRead;
  }
  return buffer;
}

/**
 * 读中央目录。
 *
 * entries 是「结构上存在的文件条目」，不等于「可读」：加密/不支持的压缩方法在这里不抛，
 * 留到真正读某一条时再抛——一个 CBZ 里掺了一条 bzip2 不该让整本看图页都打不开。
 * 上限（条目数、单条体积、总量）由 core 在解析阶段抛，这里不重复判，避免两份默认值走偏。
 */
export async function readZipCentralDirectory(archivePath, options = {}) {
  const handle = await open(archivePath, "r");
  try {
    const { size: fileSize } = await handle.stat();
    // 只为找 EOCD 读文件尾部：注释最长 65535，再往前的字节与定位无关。
    const tailLength = Math.min(fileSize, ZIP_EOCD_SEARCH_BYTES);
    const tail = await readExactly(handle, fileSize - tailLength, tailLength, "ZIP 尾部");
    const eocd = findEndOfCentralDirectory(tail, fileSize);
    const directoryBuffer = await readExactly(
      handle,
      eocd.centralDirectoryOffset,
      eocd.centralDirectorySize,
      "中央目录",
    );
    return parseZipCentralDirectory(directoryBuffer, options);
  } finally {
    await handle.close();
  }
}

/**
 * 本地头的位置信息。core 的探针长度假设名字 ≤1024、extra ≤4096；个别打包器会超出，
 * 那种情况用满额（65535 + 65535）再算一次，避免把"头太长"误报成"头不完整"。
 */
async function resolveEntryDataRange(handle, entry, fileSize) {
  const headerLimit = fileSize - entry.localHeaderOffset;
  if (headerLimit < 30) {
    throw new ZipFormatError(`不是合法 ZIP：条目本地头偏移越界（${entry.normalizedName}）`, "badArchive");
  }
  const probeLength = Math.min(zipLocalHeaderProbeLength(), headerLimit);
  const probe = await readExactly(handle, entry.localHeaderOffset, probeLength, `条目本地头（${entry.normalizedName}）`);
  let range;
  try {
    range = findZipEntryDataRange(probe, entry);
  } catch (error) {
    const fullLength = Math.min(30 + 0xffff + 0xffff, headerLimit);
    if (fullLength <= probeLength) throw error;
    const fullHeader = await readExactly(handle, entry.localHeaderOffset, fullLength, `条目本地头（${entry.normalizedName}）`);
    range = findZipEntryDataRange(fullHeader, entry);
  }
  return { dataOffset: entry.localHeaderOffset + range.dataOffset, dataLength: range.dataLength };
}

/**
 * 读单条目的解压后内容。
 * entryOrName 传中央目录里的元素，或条目名（名字会自己再读一次中央目录去反查，找不到是 missingEntry）。
 * 本地头的名字/extra 长度必须重读：它们允许与中央目录不同，差几个字节就会把压缩数据切歪。
 */
export async function readZipEntryBuffer(archivePath, entryOrName, options = {}) {
  const verifyCrc = options.verifyCrc !== false;
  const entry = typeof entryOrName === "string"
    ? findZipEntry((await readZipCentralDirectory(archivePath, options)).entries, entryOrName)
    : entryOrName;

  if (!entry || typeof entry !== "object") {
    throw new TypeError("readZipEntryBuffer 需要中央目录条目或条目名");
  }
  // 廉价判定先做：为一条注定读不出来的条目开文件、读头、读数据都是浪费。
  assertZipEntryReadable(entry);

  const handle = await open(archivePath, "r");
  let data;
  try {
    const { size: fileSize } = await handle.stat();
    const range = await resolveEntryDataRange(handle, entry, fileSize);
    if (range.dataOffset + range.dataLength > fileSize) {
      throw new ZipFormatError(`不是合法 ZIP：条目数据越界（${entry.normalizedName}）`, "badArchive");
    }

    const compressed = range.dataLength === 0
      ? Buffer.alloc(0)
      : await readExactly(handle, range.dataOffset, range.dataLength, `条目数据（${entry.normalizedName}）`);

    if (entry.compressionMethod === ZIP_COMPRESSION_METHODS.store) {
      data = compressed;
    } else {
      try {
        data = await inflateRawAsync(compressed);
      } catch (error) {
        throw new ZipFormatError(
          `不是合法 ZIP：条目解压失败（${entry.normalizedName}）：${error?.message ?? error}`,
          "badArchive",
        );
      }
    }
  } finally {
    await handle.close();
  }

  // 大小与 CRC 的判定在 core：解压后才拿得到完整字节，也正是校验该发生的时机。
  if (!verifyCrc) {
    if (data.length !== entry.uncompressedSize) {
      throw new ZipFormatError(`ZIP 条目大小与中央目录不一致：${entry.normalizedName}`, "badArchive");
    }
    return data;
  }
  return Buffer.from(verifyZipEntryBytes(entry, data));
}

/** 看图页清单：只保留非目录条目，归一化名交给看图页判定函数裁决（跨端同一份口径）。 */
export async function listZipImageEntries(archivePath, options = {}) {
  const isPageEntryName = options.isPhotoPageEntryName ?? isPhotoPageEntryName;
  const { entries } = await readZipCentralDirectory(archivePath, options);
  return entries.filter((entry) => entry.isDirectory === false && isPageEntryName(entry.normalizedName));
}
