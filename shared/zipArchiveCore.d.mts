// shared/zipArchiveCore.mjs 的类型声明。
// 解析本体在 .mjs（Node 与浏览器共用同一份实现），这里只描述公开签名。

export type ZipEntry = {
  name: string;
  normalizedName: string;
  isDirectory: false;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  localHeaderOffset: number;
  encrypted: boolean;
  flags: number;
};

export type ZipCentralDirectory = {
  entries: ZipEntry[];
  directoryCount: number;
  entryCount: number;
  totalUncompressedSize: number;
};

export type ZipOptions = {
  maxEntries?: number;
  maxEntryUncompressedSize?: number;
  maxTotalUncompressedSize?: number;
  verifyCrc?: boolean;
};

export type ZipEndOfCentralDirectory = {
  centralDirectoryOffset: number;
  centralDirectorySize: number;
  entryCount: number;
  entryCountOnDisk: number;
  commentLength: number;
  eocdOffset: number;
};

export const ZIP_ERROR_CODES: Readonly<{
  badArchive: string;
  unsupportedZip64: string;
  tooManyEntries: string;
  entryTooLarge: string;
  encryptedEntry: string;
  unsupportedMethod: string;
  missingEntry: string;
}>;

export const ZIP_COMPRESSION_METHODS: Readonly<{ store: 0; deflate: 8 }>;

export const ZIP_ARCHIVE_DEFAULTS: Readonly<{
  maxEntries: number;
  maxEntryUncompressedSize: number;
  maxTotalUncompressedSize: number;
}>;

export const ZIP_EOCD_SEARCH_BYTES: number;

export class ZipFormatError extends Error {
  constructor(message: string, code?: string);
  code: string;
}

export function findEndOfCentralDirectory(tailBytes: Uint8Array, fileSize: number): ZipEndOfCentralDirectory;
export function normalizeZipEntryName(rawName: string): { normalizedName: string; isDirectory: boolean; segments: string[]; rawName: string };
export function parseZipCentralDirectory(directoryBytes: Uint8Array, options?: ZipOptions): ZipCentralDirectory;
export function findZipEntryDataRange(localHeaderBytes: Uint8Array, entry: ZipEntry): { dataOffset: number; dataLength: number };
export function zipLocalHeaderProbeLength(maxExtraBytes?: number): number;
export function assertZipEntryReadable(entry: ZipEntry): void;
export function crc32(source: Uint8Array): number;
export function verifyZipEntryBytes(entry: ZipEntry, bytes: Uint8Array): Uint8Array;
export function findZipEntry(entries: ZipEntry[], name: string): ZipEntry;
