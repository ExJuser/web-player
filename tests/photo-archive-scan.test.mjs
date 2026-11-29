import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import {
  readConfiguredPhotoArchiveEntry,
  scanConfiguredPhotoAlbums,
} from "../server/mediaRoots.mjs";

/** 造一个真实 ZIP：本地头 + 中央目录 + EOCD，deflate 压缩，只写中央目录需要的字段。 */
function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "", "utf8");
    const body = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 14); // CRC 只信中央目录
    local.writeUInt32LE(0, 18);
    local.writeUInt32LE(0, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0808, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function withRoot(fn) {
  const directory = await mkdtemp(path.join(tmpdir(), "web-player-photo-archive-"));
  try {
    await fn(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("压缩包成书：按中央目录出页序，坏的包只留扫描问题不产生空图集", async () => {
  await withRoot(async (directory) => {
    const seriesDirectory = path.join(directory, "葬送的芙莉莲");
    await mkdir(seriesDirectory, { recursive: true });
    await writeFile(
      path.join(seriesDirectory, "第02卷.cbz"),
      buildZip([
        { name: "10.png", data: "ten" },
        { name: "2.png", data: "two" },
        { name: "__MACOSX/._2.png", data: "junk" },
        { name: "readme.txt", data: "not a page" },
      ]),
    );
    await writeFile(path.join(seriesDirectory, "第01卷.zip"), buildZip([{ name: "001.jpg", data: "one" }]));
    await writeFile(path.join(seriesDirectory, "坏包.cbz"), Buffer.from("definitely not a zip"));

    const config = { photoAlbums: { roots: [{ id: "comics", label: "漫画", path: directory }] } };
    const result = await scanConfiguredPhotoAlbums(config);

    const archiveAlbums = result.albums.filter((album) => album.kind === "archive");
    assert.deepEqual(archiveAlbums.map((album) => album.chapterTitle), ["第01卷", "第02卷"]);
    assert.equal(archiveAlbums.every((album) => album.seriesTitle === "葬送的芙莉莲"), true);
    assert.equal(archiveAlbums.every((album) => album.seriesId === "comics|series:葬送的芙莉莲"), true);

    const second = archiveAlbums.find((album) => album.chapterTitle === "第02卷");
    // 页序是自然序而不是字典序：2.png 排在 10.png 之前，__MACOSX 与 txt 被挡掉。
    assert.deepEqual(second.images.map((image) => image.archiveEntryName), ["2.png", "10.png"]);
    assert.equal(second.imageCount, 2);
    assert.match(second.coverImageUrl, /^\/api\/photo-albums\/archive-entry\?/);
    assert.equal(second.archivePath, "葬送的芙莉莲/第02卷.cbz");
    // 坏包不进书架，但要在扫描结果里说清楚。
    assert.equal(result.albums.some((album) => album.relativePath === "葬送的芙莉莲/坏包.cbz"), false);
    assert.equal(result.metadata.scanIssueCount >= 1, true);
  });
});

test("压缩包取页：按条目名读出字节与 MIME，越界与不在白名单的都挡掉", async () => {
  await withRoot(async (directory) => {
    const archivePath = path.join(directory, "本子.cbz");
    await writeFile(archivePath, buildZip([{ name: "p/001.JPG", data: "first-page-bytes" }]));
    const config = { photoAlbums: { roots: [{ id: "comics", label: "漫画", path: directory }] } };

    const first = await readConfiguredPhotoArchiveEntry(config, {
      rootId: "comics",
      archivePath: "本子.cbz",
      entryName: "p/001.JPG",
    });
    assert.equal(first.buffer.toString("utf8"), "first-page-bytes");
    assert.equal(first.contentType, "image/jpeg");
    assert.match(first.etag, /^"/);

    await assert.rejects(
      readConfiguredPhotoArchiveEntry(config, { rootId: "comics", archivePath: "本子.cbz", entryName: "p/002.jpg" }),
      /missingEntry|找不到|not found/i,
    );
    await assert.rejects(
      readConfiguredPhotoArchiveEntry(config, { rootId: "comics", archivePath: "../外部.cbz", entryName: "p/001.JPG" }),
    );
    await assert.rejects(
      readConfiguredPhotoArchiveEntry(config, { rootId: "other", archivePath: "本子.cbz", entryName: "p/001.JPG" }),
    );
  });
});
