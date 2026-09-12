import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { resolveMediaByteOffset } from "../server/casting/mediaByteOffset.mjs";

const box = (type, ...payloads) => {
  const parts = payloads.map((payload) => (Buffer.isBuffer(payload) ? payload : Buffer.from(payload)));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, ...parts]);
};

const u32 = (...values) => {
  const buffer = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => buffer.writeUInt32BE(value, index * 4));
  return buffer;
};

/** 只包含测试需要的表：mvhd + 一条 video trak，5 个 sample、每 sample 1000 字节、共 5 秒。 */
function buildMoov(sampleOffsets) {
  const mvhd = box("mvhd", u32(0, 0, 0, 1000, 5000));
  const tkhd = box("tkhd", u32(0, 0, 0, 1));
  const mdhd = box("mdhd", u32(0, 0, 0, 1000, 5000));
  const hdlr = box("hdlr", u32(0, 0), "vide", u32(0, 0, 0));
  const stbl = box("stbl",
    box("stts", u32(0, 1, 5, 1000)),
    box("stsc", u32(0, 1, 1, 1, 1)),
    box("stsz", u32(0, 1000, sampleOffsets.length)),
    box("stco", u32(0, sampleOffsets.length, ...sampleOffsets)));
  return box("moov", mvhd, box("trak", tkhd, box("mdia", mdhd, hdlr, box("minf", stbl))));
}

async function writeSyntheticMp4(directory, offsets) {
  const ftyp = box("ftyp", "isom", u32(512), "isom");
  const mdatStart = ftyp.length + buildMoov(offsets).length + 8;
  const absoluteOffsets = offsets.map((offset) => mdatStart + offset);
  const file = Buffer.concat([ftyp, buildMoov(absoluteOffsets), box("mdat", Buffer.alloc(5 * 1000))]);
  const target = path.join(directory, "movie.mp4");
  await writeFile(target, file);
  return { target, absoluteOffsets, mdatStart };
}

test("maps playback time to a byte offset through the MP4 sample table", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "byte-offset-"));
  try {
    const { target, absoluteOffsets, mdatStart } = await writeSyntheticMp4(directory, [0, 1000, 2000, 3000, 4000]);
    const fileSize = (await stat(target)).size;
    // 5 秒 / 5 个 sample：第 2 秒落在索引 2 的 sample。
    assert.equal(await resolveMediaByteOffset(target, fileSize, 2), absoluteOffsets[2]);
    // 最后一段不会越过文件末尾。
    const tail = await resolveMediaByteOffset(target, fileSize, 4.99);
    assert.ok(tail >= absoluteOffsets[4] && tail < fileSize, `片尾取帧应落在数据区内，实际 ${tail}`);
    // 片头附近会被余量夹到数据区起点，不会退到 moov 里。
    const head = await resolveMediaByteOffset(target, fileSize, 0.01);
    assert.ok(head >= mdatStart && head < absoluteOffsets[1], `片头取帧应落在数据区内，实际 ${head}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("keeps unsupported containers on the legacy seek path", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "byte-offset-"));
  try {
    const target = path.join(directory, "movie.mkv");
    await writeFile(target, Buffer.alloc(2048));
    assert.equal(await resolveMediaByteOffset(target, 2048, 30), null, "MKV 没有索引解析时交给旧路径");
    assert.equal(await resolveMediaByteOffset(path.join(directory, "missing.mp4"), 2048, 30), null, "文件读不到时不猜位置");
    assert.equal(await resolveMediaByteOffset(target, 0, 30), null, "文件大小无效时不猜位置");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
