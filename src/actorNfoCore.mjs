export const maxActorNfoBytes = 2 * 1024 * 1024;
export const maxActorsPerVideo = 100;
export const maxActorNameLength = 120;
export const maxNfoTags = 100;
export const maxNfoGenres = 100;
export const maxNfoTagLength = 120;
export const maxNfoDirectors = 3;
export const maxNfoSeriesLength = 160;
export const maxNfoPlotLength = 4000;

const namedEntities = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

// 归一化结果缓存：演员名去重后数量有限，避免大媒体库重复执行 NFKC + 正则归一化。
const normalizeActorKeyCache = new Map();

export function normalizeActorKey(value) {
  const raw = String(value ?? "");
  const cached = normalizeActorKeyCache.get(raw);
  if (cached !== undefined) return cached;
  const normalized = raw.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
  normalizeActorKeyCache.set(raw, normalized);
  return normalized;
}

export function isUnknownActorName(value) {
  return normalizeActorKey(value) === "未知演员";
}

function decodeXmlEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|quot);/giu, (match, entity) => {
    const normalized = entity.toLowerCase();
    if (normalized.startsWith("#x")) {
      const codePoint = Number.parseInt(normalized.slice(2), 16);
      return isValidXmlCodePoint(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (normalized.startsWith("#")) {
      const codePoint = Number.parseInt(normalized.slice(1), 10);
      return isValidXmlCodePoint(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return namedEntities[normalized] ?? match;
  });
}

function isValidXmlCodePoint(codePoint) {
  return Number.isInteger(codePoint)
    && codePoint >= 0
    && codePoint <= 0x10ffff
    && !(codePoint >= 0xd800 && codePoint <= 0xdfff);
}

function readElementText(block, elementName) {
  const match = block.match(new RegExp(`<${elementName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${elementName}\\s*>`, "iu"));
  if (!match) return "";
  return decodeXmlEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/giu, "$1").replace(/<[^>]+>/gu, ""))
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeNfoTagKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function readElementTexts(block, elementName, limit) {
  const values = [];
  const seen = new Set();
  const expression = new RegExp(String.raw`<${elementName}(?:\s[^>]*)?>([\s\S]*?)<\/${elementName}\s*>`, "giu");
  for (const match of block.matchAll(expression)) {
    const value = decodeXmlEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/giu, "$1").replace(/<[^>]+>/gu, ""))
      .normalize("NFKC")
      .replace(/\s+/gu, " ")
      .trim();
    const key = normalizeNfoTagKey(value);
    if (!key || value.length > maxNfoTagLength || seen.has(key)) continue;
    seen.add(key);
    values.push(value);
    if (values.length >= limit) break;
  }
  return values;
}

function decodeNfoBytes(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2);
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      swapped[index - 2] = bytes[index + 1];
      swapped[index - 1] = bytes[index];
    }
    return new TextDecoder("utf-16le").decode(swapped);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function parseActorHintsFromXml(xml, fileName) {
  const blocks = Array.from(xml.matchAll(/<actor(?:\s[^>]*)?>([\s\S]*?)<\/actor\s*>/giu));
  if (!blocks.length) {
    return {
      fileName,
      names: [],
      status: /<actor(?:\s|>)/iu.test(xml) ? "invalid" : "noActors",
    };
  }

  const names = [];
  const seen = new Set();
  for (const block of blocks) {
    const type = readElementText(block[1], "type");
    if (type && type.toLocaleLowerCase() !== "actor") continue;
    const name = readElementText(block[1], "name");
    const key = normalizeActorKey(name);
    if (!key || isUnknownActorName(name) || name.length > maxActorNameLength || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= maxActorsPerVideo) break;
  }

  return { fileName, names, status: names.length ? "parsed" : "noActors" };
}

function createNfoParseResult(fileName, status) {
  return {
    actorHints: { fileName, names: [], status },
    metadata: { fileName, status, tags: [], genres: [] },
  };
}

function readSupportedRootBody(xml) {
  const rootMatch = xml.match(/<(movie|episodedetails|musicvideo)(?:\s[^>]*)?\/?\s*>/iu);
  if (!rootMatch) return null;
  if (/\/\s*>$/u.test(rootMatch[0])) return "";
  const rootName = rootMatch[1];
  const bodyMatch = xml.slice(rootMatch.index + rootMatch[0].length)
    .match(new RegExp(String.raw`([\s\S]*)<\/${rootName}\s*>`, "iu"));
  return bodyMatch ? bodyMatch[1] : null;
}

function removeActorBlocks(block) {
  return block.replace(/<actor(?:\s[^>]*)?>[\s\S]*?<\/actor\s*>/giu, "");
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isValidDateParts(year, month, day) {
  if (month < 1 || month > 12) return false;
  if (day === undefined) return true;
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

export function parseVideoNfoReleaseDate(value, source) {
  const raw = String(value ?? "").trim();
  if (!raw || !["releasedate", "release", "premiered", "year"].includes(source)) return undefined;
  const match = raw.match(/^(\d{4})(?:[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?)?(?:(?:T|\s)\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/iu);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : undefined;
  const day = match[3] ? Number(match[3]) : undefined;
  if (year < 1000 || year > 9999 || (month !== undefined && !isValidDateParts(year, month, day))) return undefined;
  if (day !== undefined && month === undefined) return undefined;
  const precision = day !== undefined ? "day" : month !== undefined ? "month" : "year";
  const normalizedValue = precision === "day"
    ? `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    : precision === "month"
      ? `${year}-${String(month).padStart(2, "0")}`
      : String(year);
  return {
    value: normalizedValue,
    sortKey: year * 10000 + (month ?? 1) * 100 + (day ?? 1),
    precision,
    source,
  };
}

export function parseVideoNfoBytes(input, fileName = "") {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input ?? 0);
  if (bytes.byteLength > maxActorNfoBytes) return createNfoParseResult(fileName, "tooLarge");

  const xml = decodeNfoBytes(bytes).replace(/^\uFEFF/u, "");
  if (!xml.trim() || /<!DOCTYPE|<!ENTITY/iu.test(xml)) return createNfoParseResult(fileName, "invalid");

  const actorHints = parseActorHintsFromXml(xml, fileName);
  const movieBody = readSupportedRootBody(xml);
  if (movieBody === null || actorHints.status === "invalid") {
    return { actorHints, metadata: { fileName, status: "invalid", tags: [], genres: [] } };
  }

  const metadataBody = removeActorBlocks(movieBody);
  const tags = readElementTexts(metadataBody, "tag", maxNfoTags);
  const genres = readElementTexts(metadataBody, "genre", maxNfoGenres);
  // Amane 刮削会把站点评分写进 NFO：`<rating>4.42</rating>`（javdb 0–5 制）与
  // `<criticrating>44</criticrating>`（同一分数的 0–50 写法）。这里只保存原值，
  // 统一换算到 0–10 的口径在 `src/videoScore.ts`，避免两处各写一套。
  const rating = readElementTexts(metadataBody, "rating", 1)
    .map(parseNfoRatingValue)
    .find((value) => value !== undefined);
  const criticRating = readElementTexts(metadataBody, "criticrating", 1)
    .map(parseNfoRatingValue)
    .find((value) => value !== undefined);
  // 厂牌：Amane 写 `<studio>`，部分源只写 `<maker>`（同为发行厂牌），studio 优先、maker 兜底。
  // 这里同样只存原值，别名归一（`PRESTIGE,プレステージ` 这类双写）在 `src/videoStudioDirector.ts`。
  const studio = readElementTexts(metadataBody, "studio", 1)[0]
    ?? readElementTexts(metadataBody, "maker", 1)[0];
  // 导演：`<director>` 可能是 0–N 个，取前几位即可（实测 929 个 NFO 里最多 3 位）。
  const directors = readElementTexts(metadataBody, "director", maxNfoDirectors);
  // 系列：Kodi/Emby/Amane 标准写法是 `<set><name>系列名</name></set>`，也兼容纯文本 `<set>` 与 `<series>`。
  const series = parseNfoSeriesValue(metadataBody);
  // 子品牌/发行商：`<label>`（独立于 `<studio>`/`<maker>`，详情抽屉与筛选可按需去重展示）。
  const label = readElementTexts(metadataBody, "label", 1)[0];
  // 剧情简介：`<plot>` 优先，缺失时回落 `<outline>`；超长截断到上限，避免整篇日志塞爆缓存。
  const plot = parseNfoPlotValue(metadataBody);
  // 评分人数：`<votes>` 正整数（允许千分位逗号如 `1,234`），0 或非正数按缺失处理。
  const votes = parseNfoVotesValue(readElementText(metadataBody, "votes"));
  const dateFields = [
    ["releasedate", "releasedate"],
    ["release", "release"],
    ["premiered", "premiered"],
    ["year", "year"],
  ];
  let releaseDate;
  for (const [fieldName, source] of dateFields) {
    releaseDate = readElementTexts(metadataBody, fieldName, maxNfoTags)
      .map((dateValue) => parseVideoNfoReleaseDate(dateValue, source))
      .find(Boolean);
    if (releaseDate) break;
  }
  return {
    actorHints,
    metadata: {
      fileName,
      status: "parsed",
      tags,
      genres,
      ...(releaseDate ? { releaseDate } : {}),
      ...(rating !== undefined ? { rating } : {}),
      ...(criticRating !== undefined ? { criticRating } : {}),
      ...(votes !== undefined ? { votes } : {}),
      ...(studio ? { studio } : {}),
      ...(label ? { label } : {}),
      ...(series ? { series } : {}),
      ...(plot ? { plot } : {}),
      ...(directors.length ? { directors } : {}),
    },
  };
}

function parseNfoSeriesValue(metadataBody) {
  const setBlockMatch = metadataBody.match(/<set(?:\s[^>]*)?>([\s\S]*?)<\/set\s*>/iu);
  if (setBlockMatch) {
    const innerName = readElementText(setBlockMatch[1], "name");
    const rawSet = innerName
      || decodeXmlEntities(setBlockMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/giu, "$1").replace(/<[^>]+>/gu, ""))
        .normalize("NFKC")
        .replace(/\s+/gu, " ")
        .trim();
    if (rawSet && rawSet.length <= maxNfoSeriesLength) return rawSet;
  }
  const seriesText = readElementText(metadataBody, "series");
  if (seriesText && seriesText.length <= maxNfoSeriesLength) return seriesText;
  return undefined;
}

function parseNfoPlotValue(metadataBody) {
  // 简介是给人读的多段文本：保留换行，只把行内空白压成一个空格（`readElementText` 会把换行压平）。
  const raw = readRawElementText(metadataBody, "plot") || readRawElementText(metadataBody, "outline");
  if (!raw) return undefined;
  return raw.length > maxNfoPlotLength ? `${raw.slice(0, maxNfoPlotLength - 1).trimEnd()}…` : raw;
}

/** 保留换行地读一个元素：用于简介这类多段文本，标签一律替换成空格避免把两段话黏在一起。 */
function readRawElementText(block, elementName) {
  const match = block.match(new RegExp(`<${elementName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${elementName}\\s*>`, "iu"));
  if (!match) return "";
  return decodeXmlEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/giu, "$1").replace(/<[^>]+>/gu, " "))
    .normalize("NFKC")
    .replace(/\r\n?/gu, "\n")
    .replace(/[^\S\n]+/gu, " ")
    .replace(/ ?\n ?/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function parseNfoVotesValue(value) {
  const raw = String(value ?? "").trim().replace(/,/gu, "");
  if (!/^\d+$/u.test(raw)) return undefined;
  const numeric = Number.parseInt(raw, 10);
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : undefined;
}

/** NFO 评分的原值：接受 `4.42` / `44` 这类写法，非数字和负数按缺失处理。 */
function parseNfoRatingValue(value) {
  const raw = String(value ?? "").trim().replace(",", ".");
  if (!raw) return undefined;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) return undefined;
  return numeric;
}

function normalizeFileStem(fileName) {
  const dotIndex = fileName.lastIndexOf(".");
  return (dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName).normalize("NFKC").toLowerCase();
}

export function createMatchingNfoNameLookup(entryNames) {
  const nfoNameByStem = new Map();
  entryNames.forEach((name) => {
    const extensionIndex = name.lastIndexOf(".");
    if (extensionIndex <= 0 || name.slice(extensionIndex).toLowerCase() !== ".nfo") return;
    const stem = normalizeFileStem(name);
    if (!nfoNameByStem.has(stem)) nfoNameByStem.set(stem, name);
  });
  return (videoName) => nfoNameByStem.get(normalizeFileStem(videoName)) ?? null;
}

export function findMatchingNfoName(videoName, entryNames) {
  return createMatchingNfoNameLookup(entryNames)(videoName);
}
