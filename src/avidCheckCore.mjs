/**
 * 剪贴板番号核对（浏览器侧纯逻辑）。
 *
 * 用户常见的动作是：在网站复制一串番号，然后去本地 Everything 搜。这里把同一件事
 * 收敛成一次本地索引查询：解析剪贴板 → 按现有番号口径归一 → 和当前媒体库比对。
 *
 * 识别口径不在这里另写一套：仍然调用 `videoAvidCore.mjs` 的 `extractFilenameAvid`
 * 与 `normalizeAvidKey`，否则会出现"复制番号能识别、批量核对认不出"的分叉。
 */
import { extractFilenameAvid, normalizeAvidKey } from "./videoAvidCore.mjs";

export const avidCheckMaxEntries = 200;
export const avidCheckMaxUnrecognized = 50;

const tokenSeparators = /[\s,，;；|/\\、&·・+]+/u;
const edgePunctuation = /^[\[\]()【】（）<>《》"'“”‘’]+|[\[\]()【】（）<>《》"'“”‘’]+$/gu;
const potentialAvidPattern = /[A-Za-z]{2,10}[\s._-]*\d{2,7}[A-Za-z]{0,2}/iu;
const ignoredUnrecognizedLinePattern = /^(?:1080p|720p|2160p|4k|8k|hevc|x264|x265|h264|h265|avc|aac|flac|web-dl|bdrip|bluray|hdr|sdr)$/iu;
const knownNonAvidTokenPattern = /\b(?:1080p|720p|2160p|4k|8k|hevc|avc|x264|x265|h264|h265|aac|flac|web-dl|webrip|bdrip|bluray|hdr|sdr|10bit|8bit|60fps|30fps)\b/giu;
const qualityMarkerPrefixes = new Set([
  "HD", "FHD", "UHD", "SD", "HDR", "SDR", "WEB", "WEBRIP", "BD", "BDRIP", "BLURAY", "DVD",
  "AAC", "AC3", "DTS", "FLAC", "X264", "X265", "H264", "H265", "HEVC", "AVC", "VP9", "AV1",
  "MP4", "MKV", "AVI", "WMV",
]);
const qualityMarkerNumbers = new Set(["480", "576", "720", "1080", "2160", "4320", "10", "12"]);
const structuralMarkerPrefixes = new Set(["EP", "CD", "VOL", "PART", "DISC", "SEASON", "SE"]);

function cleanToken(value) {
  return String(value ?? "").replace(edgePunctuation, "").trim();
}

/** 画质/编码/分卷标记（HD-1080、HDR-10、EP-01）在番号口径里会被当成“字母+数字”，批量核对时要排除。 */
function isQualityMarkerAvid(avid) {
  const match = /^([A-Z][A-Z0-9]*)[-_](\d{2,4})$/iu.exec(avid);
  if (!match) return false;
  const prefix = match[1].toUpperCase();
  if (structuralMarkerPrefixes.has(prefix) && /^\d{1,3}$/u.test(match[2])) return true;
  return qualityMarkerPrefixes.has(prefix) && qualityMarkerNumbers.has(match[2]);
}

/** 这一行看起来像在写番号、但现有口径没认出来：放进"未识别"给用户一个解释，不静默吞掉。 */
function looksLikeAvidAttempt(line) {
  const normalized = line.normalize("NFKC").trim();
  if (!normalized || normalized.length > 160) return false;
  if (ignoredUnrecognizedLinePattern.test(normalized)) return false;
  if (!/[A-Za-z]/u.test(normalized) || !/[0-9]/u.test(normalized)) return false;
  // 先把画质/编码标记剥掉；只剩这些标记的行不是"疑似番号"。
  const remainder = normalized.replace(knownNonAvidTokenPattern, " ").replace(/[^A-Za-z0-9]+/gu, " ").trim();
  if (!remainder) return false;
  return potentialAvidPattern.test(remainder);
}

/**
 * 从任意文本里提取番号。每行先整行提取（支持 `FC2 PPV 1234567` 这种带空格的写法），
 * 再按逗号/空白/斜杠等分隔符切成 token 逐个提取（支持一行多个番号）。
 */
export function extractAvidEntriesFromText(text) {
  const source = String(text ?? "").normalize("NFKC");
  const entries = [];
  const unrecognized = [];
  const seenKeys = new Set();
  let duplicateCount = 0;
  let truncated = false;

  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;

    const candidates = new Set();
    const whole = extractFilenameAvid(line);
    if (whole) candidates.add(whole);
    for (const part of line.split(tokenSeparators)) {
      const token = cleanToken(part);
      if (token.length < 3) continue;
      const avid = extractFilenameAvid(token);
      if (avid) candidates.add(avid);
    }

    if (candidates.size) {
      for (const avid of candidates) {
        if (isQualityMarkerAvid(avid)) continue;
        const key = normalizeAvidKey(avid);
        if (!key) continue;
        if (seenKeys.has(key)) {
          duplicateCount += 1;
          continue;
        }
        if (entries.length >= avidCheckMaxEntries) {
          truncated = true;
          break;
        }
        seenKeys.add(key);
        entries.push({ key, avid });
      }
      if (truncated) break;
      continue;
    }

    if (unrecognized.length < avidCheckMaxUnrecognized) {
      if (looksLikeAvidAttempt(line)) {
        unrecognized.push(line.length > 160 ? `${line.slice(0, 157)}…` : line);
      }
    } else {
      truncated = true;
    }
  }

  return { entries, unrecognized, duplicateCount, truncated };
}

function addLibraryMatch(index, key, video, matchedFrom) {
  const matches = index.get(key) ?? [];
  if (matches.some((match) => match.videoId === video.id)) return;
  matches.push({
    videoId: video.id,
    name: typeof video.name === "string" ? video.name : "",
    relativePath: typeof video.relativePath === "string" ? video.relativePath : "",
    ...(video.mediaRootId ? { mediaRootId: video.mediaRootId } : {}),
    size: Number.isFinite(video.size) ? video.size : 0,
    ...(Number.isFinite(video.duration) ? { duration: video.duration } : {}),
    matchedFrom,
  });
  index.set(key, matches);
}

/**
 * 把当前媒体库建成 `归一化番号 -> 文件` 索引。
 * 文件名和每一级目录都参与：有些库把番号放在文件夹名里，只看文件名会漏掉。
 */
export function createAvidLibraryIndex(videos) {
  const index = new Map();
  for (const video of Array.isArray(videos) ? videos : []) {
    if (!video || typeof video.id !== "string" || !video.id) continue;

    const seenKeys = new Set();
    const nameKey = normalizeAvidKey(video.name);
    if (nameKey) {
      seenKeys.add(nameKey);
      addLibraryMatch(index, nameKey, video, "name");
    }

    const segments = String(video.relativePath ?? "").replace(/\\/gu, "/").split("/").filter(Boolean);
    for (const segment of segments) {
      const key = normalizeAvidKey(segment);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      addLibraryMatch(index, key, video, "path");
    }
  }
  return index;
}

/**
 * 核对一次文本。`index` 可以由调用方按媒体库 memo 后传入，避免每次手动核对都重建索引。
 * 返回的 `found/missing` 顺序与剪贴板里第一次出现的顺序一致，方便用户对照原网页。
 */
export function checkAvidText({ text, videos = [], index } = {}) {
  const parsed = extractAvidEntriesFromText(text);
  const libraryIndex = index instanceof Map ? index : createAvidLibraryIndex(videos);
  const found = [];
  const missing = [];
  for (const entry of parsed.entries) {
    const matches = libraryIndex.get(entry.key);
    if (matches?.length) found.push({ ...entry, matches });
    else missing.push(entry);
  }
  return { ...parsed, found, missing };
}
