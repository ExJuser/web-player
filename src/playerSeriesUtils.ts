import { baseNameWithoutExtension } from "./mediaPathUtils";

const ignoredIdPatterns = [
  /(144|240|360|480|720|1080)P/giu,
  /[24]K/giu,
  /\w{3,10}\.(?:COM|NET|APP|XYZ)/giu,
  /CARIB(?:BEANCOM)?/giu,
  /[^A-Z\d](?:F?HD|LT)[^A-Z\d]/giu,
  // 编码/封装标记：`HEVC-10bit`、`X264-10bit_AAC` 里的 `HEVC-10` 会被当成番号，
  // 抹掉标记后剩下的 `-10BIT` 不再构成“字母 + 分隔符 + 数字”，番号与分组键一起消失。
  /\b(?:HEVC|AVC|X264|X265|H264|H265)\b/giu,
];

/**
 * “厂牌即番号”的编号体系：号码本身就是作品身份，没有“系列前缀 + 集号”层级。
 * 这类番号的分组键直接取厂牌名（见 extractFilenameSeriesCode）。
 * pattern 只跑在去掉画质/编码噪声后的 normalized 上，捕获组必须是号码本体。
 */
const brandAvidPatterns: ReadonlyArray<{ brand: string; pattern: RegExp }> = [
  { brand: "FC2", pattern: /FC2[^A-Z\d]{0,5}(?:PPV[^A-Z\d]{0,5})?(\d{5,7})/u },
  // HEYZO 同时存在 `HEYZO-1234`、`heyzo_1234`、`HEYZO 1234`、`3xplanet-heyzo1234` 等写法，
  // 分隔符可有可无；数字后要求非数字边界，避免把 `HEYZO123456` 之类误当番号。
  { brand: "HEYZO", pattern: /HEYZO[\s._-]*(\d{3,5})(?=$|[^0-9])/u },
];

/**
 * 番号里的数字必须是独立 token。`HEVC-10bit`、`YYDM-11FANS` 的数字后面还粘着 bit/fans 这类技术词，
 * 它们是编码标记和字幕组标记，不是番号；数字后跟 1~2 个字母的写法（`ABP-123C`、`MXGS-846UC`）仍算番号。
 * 在原始文件名里找不到“前缀 + 数字”时返回 true，宁可保留也不误杀。
 */
function hasStandaloneAvidNumber(avid: string, original: string) {
  const separatorIndex = avid.lastIndexOf("-");
  if (separatorIndex <= 0) return true;
  const prefix = avid.slice(0, separatorIndex);
  const number = avid.slice(separatorIndex + 1);
  if (!/^\d+$/u.test(number)) return true;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = new RegExp(`${escapedPrefix}[\\s._-]*${number}`, "u").exec(original);
  if (!found) return true;
  return !/^[A-Z]{3}/u.test(original.slice(found.index + found[0].length));
}

/** 按 JavSP avid.py 的优先级从文件名提取完整番号。 */
export function extractFilenameAvid(name: string): string | null {
  const avid = resolveFilenameAvid(name);
  if (!avid) return null;
  return hasStandaloneAvidNumber(avid, baseNameWithoutExtension(name).toUpperCase()) ? avid : null;
}

function resolveFilenameAvid(name: string): string | null {
  const original = baseNameWithoutExtension(name).toUpperCase();
  const normalized = ignoredIdPatterns.reduce((value, pattern) => value.replace(pattern, " "), original);
  const search = (pattern: RegExp, format: (match: RegExpExecArray) => string = (match) => match[0]) => {
    const match = pattern.exec(normalized);
    pattern.lastIndex = 0;
    return match ? format(match) : null;
  };

  for (const { brand, pattern } of brandAvidPatterns) {
    if (!normalized.includes(brand)) continue;
    const match = search(pattern, (value) => `${brand}-${value[1]}`);
    if (match) return match;
  }
  const special = search(/HEYDOUGA[-_]*(\d{4})[-_]0?(\d{3,5})/u, (match) => `HEYDOUGA-${match[1]}-${match[2]}`)
    ?? search(/(?:HEY)[-_]*(\d{4})[-_]0?(\d{3,5})/u, (match) => `HEYDOUGA-${match[1]}-${match[2]}`)
    ?? search(/GETCHU[-_]*(\d+)/u, (match) => `GETCHU-${match[1]}`)
    ?? search(/GYUTTO-(\d+)/u, (match) => `GYUTTO-${match[1]}`)
    ?? search(/259LUXU-(\d+)/u, (match) => `259LUXU-${match[1]}`)
    ?? search(/(MKB?D)[-_]*(S\d{2,3})|(MK3D2DBD|S2M|S2MBD)[-_]*(\d{2,3})/u, (match) => match[1] ? `${match[1]}-${match[2]}` : `${match[3]}-${match[4]}`)
    ?? search(/IBW[-_](\d{2,5}Z)/u, (match) => `IBW-${match[1]}`)
    ?? search(/([A-Z]{2,10})[-_](\d{2,5})/u, (match) => `${match[1]}-${match[2]}`);
  if (special) return special;

  return search(/(RED[01]\d\d|SKY[0-3]\d\d|EX00[01]\d)/u)
    ?? search(/T[23]8[-_]\d{3}/u)
    ?? search(/(?:N\d{4}|K\d{4})/u)
    ?? search(/R18-?\d{3}/u)
    ?? search(/\d{6}[-_]\d{2,3}/u)
    ?? search(/(?:^|[^A-Z0-9])([A-Z]{2,})(\d{2,5})(?=$|[^A-Z0-9])/u, (match) => `${match[1]}-${match[2]}`)
    ?? (normalized.includes(")(") ? resolveFilenameAvid(normalized.replaceAll(")(", "-")) : null);
}

/**
 * “厂牌即番号”的番号（FC2、HEYZO）没有“前缀 + 集号”层级，号码本身就是作品身份，
 * 且各种写法在 avid 里都归一为 `<厂牌>-<数字>`。这里直接取厂牌作为分组键，不落进下面那条
 * 要求“前缀紧邻分隔符 + 数字”的通用校验——6~7 位号码、`FC2PPV-1234567`、`HEYZO1234`
 * 这类写法都过不了该校验，会导致这些番号能复制却从不分组。
 */
function brandSeriesCodeFromAvid(avid: string) {
  return brandAvidPatterns.find(({ brand }) => avid.startsWith(`${brand}-`))?.brand ?? null;
}

/** 返回番号的系列前缀；无法可靠识别时不参与系列分组。 */
export function extractFilenameSeriesCode(name: string) {
  const avid = extractFilenameAvid(name);
  if (!avid) return null;
  const brand = brandSeriesCodeFromAvid(avid);
  if (brand) return brand;
  const match = avid.match(/^([A-Z][A-Z\d]{1,9})-/u);
  if (match) {
    const explicit = new RegExp(`(?:^|[^A-Z0-9])${match[1]}[-_]\\d{2,5}(?=$|[^0-9])`, "u");
    if (explicit.test(baseNameWithoutExtension(name).toUpperCase())) return match[1];
  }
  return /^(?:RED|SKY|EX|N|K)\d/u.test(avid) ? avid.replace(/\d.*$/u, "") : null;
}

export type SeriesVideo = {
  name: string;
  relativePath: string;
  mediaRootId?: string;
};

export function inferSeriesTitle(video: SeriesVideo) {
  const normalizedPath = video.relativePath.replace(/\\/g, "/");
  const pathParts = normalizedPath.split("/").filter(Boolean);
  if (pathParts.length > 1) return pathParts[0];

  return (
    baseNameWithoutExtension(video.name)
      .replace(/\[[^\]]+\]/g, " ")
      .replace(/【[^】]+】/g, " ")
      .replace(/\b(?:S\d{1,2}E\d{1,3}|EP?\s*\d{1,4}|第\s*\d{1,4}\s*[集话話]|[._ -]\d{1,4})\b/gi, " ")
      .replace(/\b(?:1080p|2160p|720p|4k|8k|x264|x265|h264|h265|hevc|avc|aac|web-dl|bdrip|bluray)\b/gi, " ")
      .replace(/[._-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || baseNameWithoutExtension(video.name)
  );
}

export function seriesKeyFromTitle(title: string) {
  return title.trim().toLowerCase();
}

export function scopedSeriesKeyForVideo(video: SeriesVideo, title: string) {
  const titleKey = seriesKeyFromTitle(title);
  return video.mediaRootId ? `${video.mediaRootId}:${titleKey}` : titleKey;
}
