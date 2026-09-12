import { open, stat } from "node:fs/promises";
import path from "node:path";

/**
 * 挂机投屏换段时要"从片段起点出流"：把起点写进媒体 URL，
 * 网关直接从这个字节位置开始供给，电视端就不必在 SetAVTransportURI 之后再发一次
 * Seek REL_TIME（那一步是换段时最明显的转圈来源：设备此时往往还没拿到时长，
 * 于是要么忽略、要么在缓慢状态下执行）。
 *
 * 这里只做"按容器索引算字节位置"，不做解码：
 * - MP4 走 sample table（stts/stsc/stsz/stco），能精确落到目标时间所在的 chunk；
 * - 没有 sample table 的 fMP4 走 moof/mfhd 分片定位；
 * - 其它容器（MKV 等）没有可靠索引时返回 null，由上层退回"播起来再 Seek"。
 */

const mp4Extensions = new Set([".mp4", ".m4v", ".mov"]);
const mebibyte = 1024 * 1024;
/** 目标位置前留一点数据，避免正好落在非关键帧上。 */
const safetySeconds = 2;
/** 同一部影片会被反复取帧，缓存最近解析过的索引，避免每段都重读 moov。 */
const cacheLimit = 8;
const cache = new Map();

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * 解析 box 头。`limit` 是所在容器的字节边界：
 * 顶层扫描时只读了一小段头，不能用"读取窗口长度"当文件末尾，否则第一个 box 就会被误判为损坏。
 */
function readBoxHeader(buffer, offset, limit = buffer.length) {
  if (offset < 0 || offset + 8 > buffer.length || offset + 8 > limit) return null;
  let size = buffer.readUInt32BE(offset);
  const type = buffer.toString("latin1", offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > buffer.length) return null;
    const large = buffer.readBigUInt64BE(offset + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (size < headerSize || offset + size > limit) return null;
  return { type, size, headerSize };
}

async function readRange(handle, start, length) {
  if (length <= 0 || start < 0) return Buffer.alloc(0);
  const target = Math.min(Math.floor(length), 64 * mebibyte);
  const buffer = Buffer.alloc(target);
  const { bytesRead } = await handle.read(buffer, 0, target, start);
  return buffer.subarray(0, bytesRead);
}

async function readTopLevelBoxes(handle, fileSize) {
  const boxes = [];
  let offset = 0;
  let guard = 0;
  while (offset + 8 <= fileSize && guard < 512) {
    guard += 1;
    const box = readBoxHeader(await readRange(handle, offset, 16), 0, fileSize);
    if (!box) break;
    boxes.push({ ...box, offset });
    offset += box.size;
  }
  return boxes;
}

/** 在 [start, end) 内收集指定类型的直接子 box。 */
function findChildBoxes(buffer, start, end, wanted) {
  const found = new Map();
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBoxHeader(buffer, offset);
    if (!box || offset + box.size > end) break;
    if (wanted.has(box.type) && !found.has(box.type)) found.set(box.type, { start: offset + box.headerSize, end: offset + box.size });
    offset += box.size;
  }
  return found;
}

function parseTrackHeaderId(buffer, range) {
  if (!range || range.start + 4 > range.end) return null;
  const version = buffer[range.start];
  return buffer.readUInt32BE(range.start + 4 + (version === 1 ? 16 : 8));
}

function parseTrackTimescale(buffer, range) {
  if (!range || range.start + 4 > range.end) return null;
  const version = buffer[range.start];
  const value = buffer.readUInt32BE(range.start + 4 + (version === 1 ? 16 : 8));
  return value > 0 ? value : null;
}

/** stts：每个 sample 的时长；顺带记下每个 entry 之前的累计 sample 数。 */
function buildTimeTable(buffer, range) {
  if (!range || range.start + 8 > range.end) return null;
  const count = buffer.readUInt32BE(range.start + 4);
  if (count <= 0 || range.start + 8 + count * 8 > range.end) return null;
  const entries = [];
  let samples = 0;
  let units = 0;
  for (let index = 0; index < count; index += 1) {
    const sampleCount = buffer.readUInt32BE(range.start + 8 + index * 8);
    const sampleDelta = buffer.readUInt32BE(range.start + 12 + index * 8);
    if (!sampleCount || !sampleDelta) continue;
    entries.push({ firstSample: samples, firstUnit: units, count: sampleCount, delta: sampleDelta });
    samples += sampleCount;
    units += sampleCount * sampleDelta;
  }
  return entries.length ? { entries, samples, units } : null;
}

/** stsz / stz2：每个 sample 的字节大小。 */
function buildSizeTable(buffer, range, type) {
  if (!range || range.start + 12 > range.end) return null;
  const uniform = buffer.readUInt32BE(range.start + 4);
  const sampleCount = buffer.readUInt32BE(range.start + 8);
  if (!sampleCount) return null;
  if (uniform) return { uniform, sizes: null, count: sampleCount };
  if (type === "stsz") {
    if (range.start + 12 + sampleCount * 4 > range.end) return null;
    const sizes = new Uint32Array(sampleCount);
    for (let index = 0; index < sampleCount; index += 1) sizes[index] = buffer.readUInt32BE(range.start + 12 + index * 4);
    return { uniform: 0, sizes, count: sampleCount };
  }
  if (range.start + 16 > range.end) return null;
  const compact = buffer.readUInt32BE(range.start + 12);
  const bits = compact & 0xff;
  const tableSize = compact >>> 8;
  if (![4, 8, 16].includes(bits) || range.start + 16 + tableSize > range.end) return null;
  const sizes = new Uint32Array(sampleCount);
  const perByte = 8 / bits;
  const mask = (1 << bits) - 1;
  for (let index = 0; index < sampleCount; index += 1) {
    const byte = buffer[range.start + 16 + Math.floor(index / perByte)];
    sizes[index] = (byte >> ((perByte - 1 - (index % perByte)) * bits)) & mask;
  }
  return { uniform: 0, sizes, count: sampleCount };
}

/** stsc：第 N 个 chunk 里有多少个 sample。 */
function parseSampleToChunk(buffer, range) {
  if (!range || range.start + 8 > range.end) return null;
  const count = buffer.readUInt32BE(range.start + 4);
  if (count <= 0 || range.start + 8 + count * 12 > range.end) return null;
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    entries.push({
      firstChunk: buffer.readUInt32BE(range.start + 8 + index * 12),
      samplesPerChunk: buffer.readUInt32BE(range.start + 12 + index * 12),
    });
  }
  return entries;
}

function parseChunkOffsets(buffer, range, type) {
  if (!range || range.start + 8 > range.end) return null;
  const count = buffer.readUInt32BE(range.start + 4);
  const wide = type === "co64";
  const entrySize = wide ? 8 : 4;
  if (count <= 0 || range.start + 8 + count * entrySize > range.end) return null;
  const offsets = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    offsets[index] = wide ? Number(buffer.readBigUInt64BE(range.start + 8 + index * 8)) : buffer.readUInt32BE(range.start + 8 + index * 4);
  }
  return offsets;
}

/** 把秒映射到 sample 序号，再按 stsc/stco 找到该 sample 所属 chunk 的字节位置。 */
function sampleOffsetForTime(track, seconds) {
  const { timescale, times, sizes, chunks, chunkOffsets } = track;
  if (!timescale || !times || !sizes || !chunks?.length || !chunkOffsets?.length) return null;
  const target = Math.max(0, seconds) * timescale;
  let low = 0;
  let high = times.entries.length - 1;
  let entry = times.entries[0];
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (times.entries[middle].firstUnit <= target) { entry = times.entries[middle]; low = middle + 1; }
    else high = middle - 1;
  }
  const within = Math.min(entry.count - 1, Math.max(0, Math.floor((target - entry.firstUnit) / entry.delta)));
  const sampleIndex = clamp(entry.firstSample + within, 0, sizes.count - 1);
  let chunkIndex = 0;
  for (let index = 0; index < chunks.length; index += 1) {
    if (chunks[index].firstChunk - 1 > sampleIndex) break;
    chunkIndex = index;
  }
  let chunkStartSample = 0;
  for (let index = 0; index < chunkIndex; index += 1) {
    const nextFirstChunk = chunks[index + 1]?.firstChunk ?? Number.POSITIVE_INFINITY;
    chunkStartSample += Math.max(0, nextFirstChunk - chunks[index].firstChunk) * chunks[index].samplesPerChunk;
  }
  let offset = chunkOffsets[chunkIndex];
  if (!Number.isFinite(offset)) return null;
  const perSample = sizes.uniform || (sizes.sizes?.[Math.min(sampleIndex, sizes.count - 1)] ?? 0);
  offset += (sampleIndex - chunkStartSample) * perSample;
  return Number.isFinite(offset) ? offset : null;
}

function parseMoov(moov) {
  const tracks = [];
  let fragmented = false;
  let offset = 0;
  while (offset + 8 <= moov.length) {
    const box = readBoxHeader(moov, offset);
    if (!box) break;
    if (box.type === "mvex") fragmented = true;
    if (box.type === "trak") {
      const trak = findChildBoxes(moov, offset + box.headerSize, offset + box.size, new Set(["tkhd", "mdia"]));
      const mdia = trak.get("mdia");
      const mdiaChildren = mdia ? findChildBoxes(moov, mdia.start, mdia.end, new Set(["mdhd", "hdlr", "minf"])) : new Map();
      const handler = mdiaChildren.get("hdlr");
      const minf = mdiaChildren.get("minf");
      const stbl = minf ? findChildBoxes(moov, minf.start, minf.end, new Set(["stbl"])).get("stbl") : null;
      const tables = stbl ? findChildBoxes(moov, stbl.start, stbl.end, new Set(["stts", "stsc", "stsz", "stz2", "stco", "co64"])) : new Map();
      tracks.push({
        trackId: parseTrackHeaderId(moov, trak.get("tkhd")),
        handlerType: handler && handler.start + 12 <= handler.end ? moov.toString("latin1", handler.start + 8, handler.start + 12) : "",
        timescale: parseTrackTimescale(moov, mdiaChildren.get("mdhd")),
        times: buildTimeTable(moov, tables.get("stts")),
        sizes: buildSizeTable(moov, tables.get("stsz"), "stsz") ?? buildSizeTable(moov, tables.get("stz2"), "stz2"),
        chunks: parseSampleToChunk(moov, tables.get("stsc")),
        chunkOffsets: parseChunkOffsets(moov, tables.get("stco"), "stco") ?? parseChunkOffsets(moov, tables.get("co64"), "co64"),
      });
    }
    offset += box.size;
  }
  return { tracks, fragmented };
}

function findBoxStart(buffer, type, from) {
  const index = buffer.indexOf(Buffer.from(type, "latin1"), from);
  return index >= 4 ? index - 4 : -1;
}

/** fMP4：从 moof 里的 tfdt 读分片起点（单位是 track timescale）。 */
function fragmentBase(buffer, moofOffset) {
  const box = readBoxHeader(buffer, moofOffset);
  if (!box) return null;
  let offset = moofOffset + box.headerSize;
  const end = moofOffset + box.size;
  while (offset + 8 <= end) {
    const child = readBoxHeader(buffer, offset);
    if (!child) return null;
    if (child.type === "tfdt") {
      const content = offset + child.headerSize;
      const version = buffer[content];
      return version === 1 ? Number(buffer.readBigUInt64BE(content + 4)) : buffer.readUInt32BE(content + 4);
    }
    offset += child.size;
  }
  return null;
}

function fragmentOffset(tail, tailStart, fileSize, seconds, timescale) {
  const fragments = [];
  for (let offset = findBoxStart(tail, "moof", 0); offset >= 0; offset = findBoxStart(tail, "moof", offset + 4)) {
    const base = fragmentBase(tail, offset);
    if (base === null) continue;
    fragments.push({ start: tailStart + offset, unit: base });
  }
  if (!fragments.length) return null;
  const scale = timescale > 0 ? timescale : 1000;
  const chosen = fragments.filter((fragment) => fragment.unit / scale <= seconds).at(-1) ?? fragments[0];
  const measured = chosen.unit > 0 ? chosen.start / (chosen.unit / scale) : 0;
  return clamp(chosen.start - safetySeconds * measured, 0, fileSize - 1);
}

async function buildIndex(filePath, fileSize) {
  const handle = await open(filePath, "r");
  try {
    const boxes = await readTopLevelBoxes(handle, fileSize);
    const moovBox = boxes.find((box) => box.type === "moov");
    const mdat = boxes.find((box) => box.type === "mdat");
    if (!moovBox) return null;
    const moovStart = moovBox.offset + moovBox.headerSize;
    const moov = await readRange(handle, moovStart, moovBox.size - moovBox.headerSize);
    if (!moov.length) return null;
    const header = moov.subarray(0, Math.min(moov.length, 128));
    const movieTimescale = header.length >= 24 ? header.readUInt32BE(12) : 0;
    const duration = header.length >= 24 ? header.readUInt32BE(16) / (movieTimescale || 1) : 0;
    const { tracks, fragmented } = parseMoov(moov);
    if (fragmented) {
      const tailLength = Math.min(fileSize, 4 * mebibyte);
      const tailStart = fileSize - tailLength;
      return { fragmented: true, tail: await readRange(handle, tailStart, tailLength), tailStart, timescale: movieTimescale, moovDuration: null, mdatStart: 0 };
    }
    if (!mdat) return null;
    return {
      fragmented: false,
      mdatStart: mdat.offset + mdat.headerSize,
      mdatSize: mdat.size,
      moovDuration: duration > 0 ? duration : null,
      timescale: movieTimescale,
      tracks: tracks.filter((track) => track.handlerType === "vide" || track.handlerType === "soun"),
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function readIndex(filePath, fileSize) {
  let signature = "";
  try {
    const info = await stat(filePath);
    signature = `${info.size}:${Math.round(info.mtimeMs)}`;
  } catch {
    return null;
  }
  const key = `${filePath}|${signature}`;
  if (cache.has(key)) {
    const cached = cache.get(key);
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const index = await buildIndex(filePath, fileSize).catch(() => null);
  cache.set(key, index);
  while (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
  return index;
}

/**
 * 返回容器内 `seconds` 对应的字节位置；容器没有可靠索引时返回 null（交给旧路径）。
 * 起点会向前留一点余量并夹在文件范围内，保证能解到关键帧。
 */
export async function resolveMediaByteOffset(filePath, fileSize, seconds) {
  const extension = path.extname(String(filePath || "")).toLowerCase();
  if (!mp4Extensions.has(extension)) return null;
  if (!Number.isFinite(fileSize) || fileSize <= 0 || !Number.isFinite(seconds) || seconds < 0) return null;
  const index = await readIndex(filePath, fileSize);
  if (!index) return null;
  if (index.fragmented) return fragmentOffset(index.tail, index.tailStart, fileSize, seconds, index.timescale);
  const candidates = [];
  for (const track of index.tracks) {
    const offset = sampleOffsetForTime(track, seconds);
    if (Number.isFinite(offset)) candidates.push(offset);
  }
  const start = index.mdatStart;
  if (candidates.length) {
    const bytesPerSecond = index.moovDuration ? index.mdatSize / index.moovDuration : 0;
    return clamp(Math.min(...candidates) - safetySeconds * bytesPerSecond, start, fileSize - 1);
  }
  if (index.moovDuration && index.mdatSize) {
    return clamp(start + index.mdatSize * (seconds / index.moovDuration), start, fileSize - 1);
  }
  return null;
}
