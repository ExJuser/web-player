/**
 * ZIP 结构解析的**唯一一份**实现（中央目录 / 本地头 / CRC32），服务端与浏览器共用。
 *
 * 为什么要有这个文件：
 * - 看图库既要能在桌面上读浏览器句柄里的压缩包（File.slice + DecompressionStream），
 *   又要在手机上读服务端本机路径里的压缩包（fs.read + zlib.inflateRaw）。两边如果各写一份
 *   解析，偏移量、ZIP64 判定、条目名解码这些细节迟早会走偏，而且测试只能覆盖其中一侧。
 * - 所以这里只做「字节数组进、结构化条目出」的纯函数，不碰 fs、不碰 fetch、不碰解压算法。
 *   解压由调用方注入：Node 用 `zlib.inflateRawSync`，浏览器用 `DecompressionStream("deflate-raw")`。
 *
 * 边界：本文件不校验 CRC（解压之后才有完整字节，见 `verifyZipEntryCrc32`），不做 ZIP64，
 * 不做分卷，不做加密解密——遇到这些情况一律抛带 code 的 `ZipFormatError`，交给上层出人话文案。
 */

/** 上层按这个 code 决定给用户看哪句提示，不要改成中文文案做判断依据。 */
export const ZIP_ERROR_CODES = Object.freeze({
  badArchive: "badArchive",
  encryptedEntry: "encryptedEntry",
  unsupportedMethod: "unsupportedMethod",
  unsupportedZip64: "unsupportedZip64",
  entryTooLarge: "entryTooLarge",
  tooManyEntries: "tooManyEntries",
  missingEntry: "missingEntry",
});

export const ZIP_COMPRESSION_METHODS = Object.freeze({ store: 0, deflate: 8 });

/** 默认上限：一本 200 页 4K 画集解压后大约 1GB，再往上就不是「看图」而是别的用途了。 */
export const ZIP_ARCHIVE_DEFAULTS = Object.freeze({
  maxEntries: 20000,
  maxEntryUncompressedSize: 64 * 1024 * 1024,
  maxTotalUncompressedSize: 2 * 1024 * 1024 * 1024,
});

/** EOCD 之后最多还有 65535 字节注释，所以文件尾部这一段必须整段读出来找签名。 */
export const ZIP_EOCD_SEARCH_BYTES = 22 + 65535;

export class ZipFormatError extends Error {
  constructor(message, code = ZIP_ERROR_CODES.badArchive) {
    super(message);
    this.name = "ZipFormatError";
    this.code = code;
  }
}

const eocdSignature = 0x06054b50;
const centralDirectorySignature = 0x02014b50;
const localHeaderSignature = 0x04034b50;
const zip64EocdLocatorSignature = 0x07064b50;
const flagEncrypted = 0x0001;
const flagUtf8Name = 0x0800;
const zip64Sentinel16 = 0xffff;
const zip64Sentinel32 = 0xffffffff;

function toBytes(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  throw new ZipFormatError("ZIP 解析需要字节数组。", ZIP_ERROR_CODES.badArchive);
}

function readUint16(bytes, offset) {
  if (offset < 0 || offset + 2 > bytes.length) throw new ZipFormatError("ZIP 结构越界（读 2 字节）。", ZIP_ERROR_CODES.badArchive);
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.length) throw new ZipFormatError("ZIP 结构越界（读 4 字节）。", ZIP_ERROR_CODES.badArchive);
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/**
 * 在文件尾部字节里定位 EOCD。
 *
 * 不能「找到第一个签名就返回」：注释里也可能出现 `PK\x05\x06`。判据是
 * 「注释长度 == 文件剩余长度」，这个条件只有真正的 EOCD 才满足。
 */
export function findEndOfCentralDirectory(tailBytes, fileSize) {
  const bytes = toBytes(tailBytes);
  const tailStart = fileSize - bytes.length;
  if (tailStart < 0) throw new ZipFormatError("ZIP 尾部长度超过文件长度。", ZIP_ERROR_CODES.badArchive);
  for (let index = bytes.length - 22; index >= 0; index -= 1) {
    if (readUint32(bytes, index) !== eocdSignature) continue;
    const commentLength = readUint16(bytes, index + 20);
    if (index + 22 + commentLength !== bytes.length) continue;
    const entryCountOnDisk = readUint16(bytes, index + 8);
    const entryCount = readUint16(bytes, index + 10);
    const centralDirectorySize = readUint32(bytes, index + 12);
    const centralDirectoryOffset = readUint32(bytes, index + 16);
    if (entryCount === zip64Sentinel16 || entryCountOnDisk === zip64Sentinel16
      || centralDirectorySize === zip64Sentinel32 || centralDirectoryOffset === zip64Sentinel32) {
      throw new ZipFormatError("这个压缩包用了 ZIP64，当前版本读不了。", ZIP_ERROR_CODES.unsupportedZip64);
    }
    const absoluteOffset = tailStart + index;
    // ZIP64 的实际记录在 EOCD 之前 20 字节处会有 locator；大小字段没到哨兵位也可能带它。
    if (absoluteOffset >= 20 && readUint32(bytes, index - 20) === zip64EocdLocatorSignature) {
      throw new ZipFormatError("这个压缩包用了 ZIP64，当前版本读不了。", ZIP_ERROR_CODES.unsupportedZip64);
    }
    if (centralDirectoryOffset + centralDirectorySize > fileSize) {
      throw new ZipFormatError("压缩包中央目录偏移越界，文件可能已损坏。", ZIP_ERROR_CODES.badArchive);
    }
    return {
      centralDirectoryOffset,
      centralDirectorySize,
      entryCount,
      entryCountOnDisk,
      commentLength,
      eocdOffset: absoluteOffset,
    };
  }
  throw new ZipFormatError("找不到 ZIP 中央目录结尾记录，这不是有效的压缩包。", ZIP_ERROR_CODES.badArchive);
}

/**
 * 条目名字节转字符串。
 *
 * ZIP 规范里只有「UTF-8 标志位」和「CP437」两种可能，但 CP437 的对照表在 Node 与浏览器里
 * 都没有现成的。这里按「严格 UTF-8 → latin1 兜底」处理：中日文名字基本都带 UTF-8 标志位，
 * 真正落到 latin1 分支的只有很老的 Windows 打包工具，latin1 至少保住 ASCII 部分不乱码。
 */
function decodeEntryName(nameBytes, flags) {
  const hasUtf8Flag = (flags & flagUtf8Name) === flagUtf8Name;
  if (!hasUtf8Flag) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(nameBytes);
    } catch {
      return new TextDecoder("latin1").decode(nameBytes);
    }
  }
  return new TextDecoder("utf-8").decode(nameBytes);
}

/**
 * 归一化条目名，顺带把「能逃出压缩包」的名字挡掉。
 *
 * 条目名是压缩包作者写的，不是我们写的：`../../secret.jpg` 这种名字一旦被拼进路径就会读到
 * 包外文件。所以这里直接判死，而不是留给调用方记得检查。
 */
export function normalizeZipEntryName(rawName) {
  const slashed = rawName.replace(/\\/g, "/");
  const isDirectory = slashed.endsWith("/");
  const segments = slashed
    .split("/")
    .filter((segment) => segment && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    throw new ZipFormatError(`压缩包里有非法条目名：${rawName}`, ZIP_ERROR_CODES.badArchive);
  }
  const normalizedName = segments.join("/");
  return { normalizedName, isDirectory, segments, rawName };
}

/**
 * 解析中央目录。传进来的字节必须**正好**是中央目录那一段（上层按 EOCD 的 offset/size 切片）。
 */
export function parseZipCentralDirectory(directoryBytes, options = {}) {
  const maxEntries = options.maxEntries ?? ZIP_ARCHIVE_DEFAULTS.maxEntries;
  const maxEntryUncompressedSize = options.maxEntryUncompressedSize ?? ZIP_ARCHIVE_DEFAULTS.maxEntryUncompressedSize;
  const maxTotalUncompressedSize = options.maxTotalUncompressedSize ?? ZIP_ARCHIVE_DEFAULTS.maxTotalUncompressedSize;
  const bytes = toBytes(directoryBytes);
  const entries = [];
  let offset = 0;
  let totalUncompressedSize = 0;
  let directoryCount = 0;

  while (offset + 46 <= bytes.length) {
    const signature = readUint32(bytes, offset);
    if (signature !== centralDirectorySignature) break;
    const flags = readUint16(bytes, offset + 8);
    const compressionMethod = readUint16(bytes, offset + 10);
    const crc32Value = readUint32(bytes, offset + 16);
    const compressedSize = readUint32(bytes, offset + 20);
    const uncompressedSize = readUint32(bytes, offset + 24);
    const nameLength = readUint16(bytes, offset + 28);
    const extraLength = readUint16(bytes, offset + 30);
    const commentLength = readUint16(bytes, offset + 32);
    const localHeaderOffset = readUint32(bytes, offset + 42);
    const nameStart = offset + 46;
    if (nameStart + nameLength + extraLength + commentLength > bytes.length) {
      throw new ZipFormatError("压缩包中央目录条目越界。", ZIP_ERROR_CODES.badArchive);
    }
    const nameBytes = bytes.subarray(nameStart, nameStart + nameLength);
    const decoded = decodeEntryName(nameBytes, flags);
    const { normalizedName, isDirectory } = normalizeZipEntryName(decoded);
    offset = nameStart + nameLength + extraLength + commentLength;

    if (compressedSize === zip64Sentinel32 || uncompressedSize === zip64Sentinel32 || localHeaderOffset === zip64Sentinel32) {
      throw new ZipFormatError("这个压缩包用了 ZIP64，当前版本读不了。", ZIP_ERROR_CODES.unsupportedZip64);
    }
    if (isDirectory) {
      directoryCount += 1;
      continue;
    }
    if (entries.length + 1 > maxEntries) {
      throw new ZipFormatError(`压缩包条目数超过 ${maxEntries} 个。`, ZIP_ERROR_CODES.tooManyEntries);
    }
    if (uncompressedSize > maxEntryUncompressedSize) {
      throw new ZipFormatError(`压缩包里的 ${normalizedName} 解压后超过 ${maxEntryUncompressedSize} 字节。`, ZIP_ERROR_CODES.entryTooLarge);
    }
    totalUncompressedSize += uncompressedSize;
    if (totalUncompressedSize > maxTotalUncompressedSize) {
      throw new ZipFormatError(`压缩包解压总量超过 ${maxTotalUncompressedSize} 字节。`, ZIP_ERROR_CODES.entryTooLarge);
    }
    entries.push({
      name: decoded,
      normalizedName,
      isDirectory: false,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      crc32: crc32Value,
      localHeaderOffset,
      encrypted: (flags & flagEncrypted) === flagEncrypted || compressionMethod === 99,
      flags,
    });
  }

  if (!entries.length && !directoryCount) {
    throw new ZipFormatError("压缩包里没有任何条目。", ZIP_ERROR_CODES.badArchive);
  }
  return { entries, directoryCount, entryCount: entries.length, totalUncompressedSize };
}

/**
 * 从本地头算出「数据从哪开始、多少字节」。
 *
 * 必须重读本地头而不能用中央目录里的 30 字节固定长度：本地头自己的 name/extra 长度不一定
 * 等于中央目录里的（ZIP 规范允许两者不同），差几个字节就会把压缩数据切歪。
 */
export function findZipEntryDataRange(localHeaderBytes, entry) {
  const bytes = toBytes(localHeaderBytes);
  if (readUint32(bytes, 0) !== localHeaderSignature) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 的本地头签名不对。`, ZIP_ERROR_CODES.badArchive);
  }
  const nameLength = readUint16(bytes, 26);
  const extraLength = readUint16(bytes, 28);
  const dataOffset = 30 + nameLength + extraLength;
  if (dataOffset > bytes.length && bytes.length > 0 && bytes.length < dataOffset) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 的本地头不完整。`, ZIP_ERROR_CODES.badArchive);
  }
  return { dataOffset, dataLength: entry.compressedSize };
}

/** 上层据此决定读多少字节的本地头：30 固定 + 名字 + extra，extra 上限实测不超过 4KB 就够了。 */
export function zipLocalHeaderProbeLength(maxExtraBytes = 4096) {
  return 30 + 1024 + maxExtraBytes;
}

/** 解压前先挡掉读不了的情况，省得读完 64MB 才发现是 bzip2。 */
export function assertZipEntryReadable(entry) {
  if (entry.encrypted) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 已加密，无法读取。`, ZIP_ERROR_CODES.encryptedEntry);
  }
  if (entry.compressionMethod !== ZIP_COMPRESSION_METHODS.store && entry.compressionMethod !== ZIP_COMPRESSION_METHODS.deflate) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 使用了不支持的压缩方式 ${entry.compressionMethod}。`, ZIP_ERROR_CODES.unsupportedMethod);
  }
}

let crc32Table = null;

function getCrc32Table() {
  if (crc32Table) return crc32Table;
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    table[index] = value >>> 0;
  }
  crc32Table = table;
  return table;
}

/** 标准 CRC32（ZIP 用的那个，多项式 0xEDB88320）。 */
export function crc32(source) {
  const bytes = toBytes(source);
  const table = getCrc32Table();
  let value = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) value = table[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** 解压后校验：大小与 CRC 都对不上就说明包坏了，别把半张图当正常页送进阅读器。 */
export function verifyZipEntryBytes(entry, bytes) {
  const data = toBytes(bytes);
  if (entry.uncompressedSize !== data.length) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 大小与中央目录不一致。`, ZIP_ERROR_CODES.badArchive);
  }
  if (crc32(data) !== entry.crc32) {
    throw new ZipFormatError(`压缩包条目 ${entry.normalizedName} 校验失败，文件可能已损坏。`, ZIP_ERROR_CODES.badArchive);
  }
  return data;
}

/** 按归一化名字找条目；上层拿到 URL 里的条目名时用它反查。 */
export function findZipEntry(entries, name) {
  const normalized = name.replace(/\\/g, "/").replace(/^\.\//, "");
  const hit = entries.find((entry) => entry.normalizedName === normalized);
  if (!hit) throw new ZipFormatError(`压缩包里找不到条目 ${name}。`, ZIP_ERROR_CODES.missingEntry);
  return hit;
}
