import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

import {
  ZipArchiveError,
  listZipImageEntries,
  readZipCentralDirectory,
  readZipEntryBuffer,
} from "../server/zipArchive.mjs";

/**
 * server/zipArchive.mjs 的契约测试：全部用本地自造的 ZIP，不依赖外部工具、不联网。
 *
 * 造包用的 crc32 是这里独立实现的位运算版本（不复用模块里的查表版）：
 * 同一个函数自己验自己，CRC 表写错也会"两边一起错"，那种测试是没有意义的。
 */

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// AGENTS.md：临时产物只能落在仓库内的 .local-web-player-data/ 下，禁止系统临时目录与用户目录。
const tempRoot = path.join(projectRoot, ".local-web-player-data", "tmp");

async function createTempDir(t) {
  const directory = path.join(tempRoot, `zip-archive-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

/** 独立的 CRC32 实现（多项式 0xEDB88320），故意不用查表，跟模块里的实现错开。 */
function testCrc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function findEocdOffset(buffer) {
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50) continue;
    if (offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) return offset;
  }
  throw new Error("造出来的 ZIP 里没有 EOCD，检查 buildZip");
}

/**
 * 造一个 ZIP。
 *
 * entry: { name, data, deflate?, method?, encrypted?, utf8Name? }
 * - 本地头的压缩大小/原始大小一律写 0：真实世界里流式打包就是这个样子，模块必须只信中央目录；
 * - method 只有 8 才真压缩，其它方法号（12 bzip2、99 AES）按原样塞字节，用来测"方法不支持/加密"。
 */
function buildZip(entries, { comment = "" } = {}) {
  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, entry.utf8Name === false ? "latin1" : "utf8");
    const payload = entry.data === undefined
      ? Buffer.alloc(0)
      : Buffer.isBuffer(entry.data)
        ? entry.data
        : Buffer.from(String(entry.data), "utf8");
    const method = entry.method ?? (entry.deflate ? 8 : 0);
    const flags = (entry.utf8Name === false ? 0 : 0x0800) | (entry.encrypted ? 0x0001 : 0);
    const compressed = method === 8 ? deflateRawSync(payload) : payload;
    const crc = testCrc32(payload);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(0, 18);
    localHeader.writeUInt32LE(0, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localChunks.push(localHeader, nameBuffer, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(payload.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralChunks.push(centralHeader, nameBuffer);

    localOffset += 30 + nameBuffer.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralChunks);
  const commentBuffer = Buffer.from(comment, "utf8");
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(commentBuffer.length, 20);

  return Buffer.concat([...localChunks, centralDirectory, eocd, commentBuffer]);
}

async function writeZip(directory, fileName, entries, options) {
  const filePath = path.join(directory, fileName);
  await writeFile(filePath, buildZip(entries, options));
  return filePath;
}

/** 手工把中央目录里第一条的 crc32 改错：用来证明 CRC 校验分支真的在跑。 */
function corruptFirstCentralCrc(buffer) {
  const patched = Buffer.from(buffer);
  const eocdOffset = findEocdOffset(patched);
  const centralDirectoryOffset = patched.readUInt32LE(eocdOffset + 16);
  const wrongCrc = (patched.readUInt32LE(centralDirectoryOffset + 16) ^ 0xffffffff) >>> 0;
  patched.writeUInt32LE(wrongCrc, centralDirectoryOffset + 16);
  return patched;
}

function assertZipError(error, code) {
  assert.ok(error instanceof ZipArchiveError, `期望 ZipArchiveError，实际是 ${error?.constructor?.name}: ${error?.message}`);
  assert.equal(error.code, code);
}

test("混合 store / deflate 条目：条目清单、解压内容与 CRC 都对得上", async (t) => {
  const directory = await createTempDir(t);
  const storePayload = Buffer.from("store payload 01", "utf8");
  const deflatePayload = Buffer.from("deflate payload ".repeat(200), "utf8");
  const filePath = await writeZip(directory, "mixed.cbz", [
    { name: "a/01.jpg", data: storePayload },
    { name: "a/02.jpg", data: deflatePayload, deflate: true },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.equal(listing.entryCount, 2);
  assert.equal(listing.directoryCount, 0);
  assert.equal(listing.totalUncompressedSize, storePayload.length + deflatePayload.length);
  assert.deepEqual(listing.entries.map((entry) => entry.name), ["a/01.jpg", "a/02.jpg"]);
  assert.deepEqual(listing.entries.map((entry) => entry.compressionMethod), [0, 8]);
  assert.deepEqual(listing.entries.map((entry) => entry.crc32), [testCrc32(storePayload), testCrc32(deflatePayload)]);
  assert.equal(listing.entries[0].uncompressedSize, storePayload.length);
  assert.equal(listing.entries[1].uncompressedSize, deflatePayload.length);
  assert.ok(listing.entries[1].compressedSize < deflatePayload.length);

  assert.deepEqual(await readZipEntryBuffer(filePath, listing.entries[0]), storePayload);
  assert.deepEqual(await readZipEntryBuffer(filePath, listing.entries[1]), deflatePayload);
  // 本地头里的大小字段全是 0，能读对说明真的走了中央目录 + 重读本地头算数据起点。
});

test("目录条目被计入 directoryCount，且不算进 entryCount", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "folder.zip", [
    { name: "folder/" },
    { name: "folder/01.jpg", data: Buffer.from("page", "utf8") },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.equal(listing.entryCount, 1);
  assert.equal(listing.directoryCount, 1);
  assert.deepEqual(listing.entries.map((entry) => entry.normalizedName), ["folder/01.jpg"]);
  assert.ok(listing.entries.every((entry) => entry.isDirectory === false));
});

test("listZipImageEntries 只留图片扩展名，挡掉系统垃圾与 __MACOSX", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "shelf.cbz", [
    { name: "a/01.JPG", data: Buffer.from("1") },
    { name: "a/02.jpg", data: Buffer.from("2") },
    { name: "a/03.png", data: Buffer.from("3") },
    { name: "__MACOSX/x.jpg", data: Buffer.from("4") },
    { name: ".DS_Store", data: Buffer.from("5") },
    { name: "Thumbs.db", data: Buffer.from("6") },
    { name: "a/notes", data: Buffer.from("7") },
    { name: "readme.txt", data: Buffer.from("8") },
    { name: "b/" },
  ]);

  const pages = await listZipImageEntries(filePath);
  assert.deepEqual(pages.map((entry) => entry.normalizedName), ["a/01.JPG", "a/02.jpg", "a/03.png"]);
});

test("加密位与方法 99：中央目录标 encrypted，读条目抛 encryptedEntry", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "encrypted.zip", [
    { name: "secret/01.jpg", data: Buffer.from("secret", "utf8"), encrypted: true },
    { name: "aes/02.jpg", data: Buffer.from("aes", "utf8"), method: 99 },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.deepEqual(listing.entries.map((entry) => entry.encrypted), [true, true]);

  for (const entry of listing.entries) {
    await assert.rejects(readZipEntryBuffer(filePath, entry), (error) => {
      assertZipError(error, "encryptedEntry");
      return true;
    });
  }
});

test("压缩方法 12（bzip2）：条目清单能出，读内容抛 unsupportedMethod", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "bzip2.zip", [
    { name: "packed/01.jpg", data: Buffer.from("not really bzip2", "utf8"), method: 12 },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.equal(listing.entries[0].compressionMethod, 12);
  assert.equal(listing.entries[0].encrypted, false);

  await assert.rejects(readZipEntryBuffer(filePath, "packed/01.jpg"), (error) => {
    assertZipError(error, "unsupportedMethod");
    return true;
  });
});

test("截断文件与随机字节：都按 badArchive 报错", async (t) => {
  const directory = await createTempDir(t);

  const randomPath = path.join(directory, "random.bin");
  await writeFile(randomPath, Buffer.from("这根本不是一个 ZIP 文件，只是一串字节。".repeat(4), "utf8"));
  await assert.rejects(readZipCentralDirectory(randomPath), (error) => {
    assertZipError(error, "badArchive");
    return true;
  });

  const validBuffer = buildZip([{ name: "a/01.jpg", data: Buffer.from("page", "utf8") }]);
  const truncatedPath = path.join(directory, "truncated.cbz");
  await writeFile(truncatedPath, validBuffer.subarray(0, validBuffer.length - 40));
  await assert.rejects(readZipCentralDirectory(truncatedPath), (error) => {
    assertZipError(error, "badArchive");
    return true;
  });
});

test("maxEntries 小上限触发 tooManyEntries", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "many.cbz", [
    { name: "a/01.jpg", data: Buffer.from("1") },
    { name: "a/02.jpg", data: Buffer.from("2") },
    { name: "a/03.jpg", data: Buffer.from("3") },
  ]);

  await assert.rejects(readZipCentralDirectory(filePath, { maxEntries: 2 }), (error) => {
    assertZipError(error, "tooManyEntries");
    return true;
  });
  const listing = await readZipCentralDirectory(filePath, { maxEntries: 3 });
  assert.equal(listing.entryCount, 3);
});

test("按名字读条目：命中就返回内容，找不到是 missingEntry", async (t) => {
  const directory = await createTempDir(t);
  const payload = Buffer.from("page 01 bytes", "utf8");
  const filePath = await writeZip(directory, "name-lookup.cbz", [
    { name: "a/01.jpg", data: payload },
  ]);

  assert.deepEqual(await readZipEntryBuffer(filePath, "a/01.jpg"), payload);
  // 前后端都会拿 URL 里带 "./" 的名字来反查，这条归一化是必需的。
  assert.deepEqual(await readZipEntryBuffer(filePath, "./a/01.jpg"), payload);

  await assert.rejects(readZipEntryBuffer(filePath, "a/99.jpg"), (error) => {
    assertZipError(error, "missingEntry");
    return true;
  });
});

test("CRC 不匹配：verifyCrc 默认抛 badArchive，关掉开关才能读", async (t) => {
  const directory = await createTempDir(t);
  const payload = Buffer.from("page with broken crc", "utf8");
  const validBuffer = buildZip([{ name: "a/01.jpg", data: payload }]);
  const filePath = path.join(directory, "bad-crc.cbz");
  await writeFile(filePath, corruptFirstCentralCrc(validBuffer));

  await assert.rejects(readZipEntryBuffer(filePath, "a/01.jpg"), (error) => {
    assertZipError(error, "badArchive");
    assert.match(error.message, /校验失败/);
    return true;
  });

  assert.deepEqual(await readZipEntryBuffer(filePath, "a/01.jpg", { verifyCrc: false }), payload);
});

test("单条解压上限：超过 maxEntryUncompressedSize 直接 entryTooLarge", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "big.cbz", [
    { name: "a/01.jpg", data: Buffer.alloc(4096, 1) },
  ]);

  await assert.rejects(readZipCentralDirectory(filePath, { maxEntryUncompressedSize: 1024 }), (error) => {
    assertZipError(error, "entryTooLarge");
    return true;
  });
});

test("条目名归一化：去掉 ./ 前缀，带 .. 的包判成 badArchive", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "normalize.cbz", [
    { name: "./a/01.jpg", data: Buffer.from("1") },
    { name: "b\\02.jpg", data: Buffer.from("2") },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.deepEqual(listing.entries.map((entry) => entry.normalizedName), ["a/01.jpg", "b/02.jpg"]);

  const escapePath = await writeZip(directory, "escape.cbz", [
    { name: "../secret.jpg", data: Buffer.from("3") },
  ]);
  await assert.rejects(readZipCentralDirectory(escapePath), (error) => {
    assertZipError(error, "badArchive");
    return true;
  });
});

test("非 UTF-8 标志位的名字走 latin1 兜底，中文名字走 UTF-8 正常解码", async (t) => {
  const directory = await createTempDir(t);
  const filePath = await writeZip(directory, "names.cbz", [
    { name: "café/01.jpg", data: Buffer.from("1"), utf8Name: false },
    { name: "画集/02.jpg", data: Buffer.from("2") },
  ]);

  const listing = await readZipCentralDirectory(filePath);
  assert.deepEqual(listing.entries.map((entry) => entry.name), ["café/01.jpg", "画集/02.jpg"]);
  assert.deepEqual(listing.entries.map((entry) => entry.normalizedName), ["café/01.jpg", "画集/02.jpg"]);
});

test("尾部注释里混入 EOCD 签名也不会被误认", async (t) => {
  const directory = await createTempDir(t);
  // 注释里塞 PK\x05\x06：只有「注释长度与剩余长度一致」才算真 EOCD，否则这一包就该判死。
  const filePath = await writeZip(directory, "comment.cbz", [
    { name: "a/01.jpg", data: Buffer.from("page", "utf8") },
  ], { comment: "PK\u0005\u0006 这是注释里的假签名" });

  const listing = await readZipCentralDirectory(filePath);
  assert.equal(listing.entryCount, 1);
  assert.deepEqual(await readZipEntryBuffer(filePath, "a/01.jpg"), Buffer.from("page", "utf8"));
});
