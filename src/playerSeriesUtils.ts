import { baseNameWithoutExtension } from "./mediaPathUtils";

const ignoredIdPatterns = [
  /(144|240|360|480|720|1080)P/giu,
  /[24]K/giu,
  /\w{3,10}\.(?:COM|NET|APP|XYZ)/giu,
  /CARIB(?:BEANCOM)?/giu,
  /[^A-Z\d](?:F?HD|LT)[^A-Z\d]/giu,
];

/** 按 JavSP avid.py 的优先级从文件名提取完整番号。 */
export function extractFilenameAvid(name: string): string | null {
  const original = baseNameWithoutExtension(name).toUpperCase();
  const normalized = ignoredIdPatterns.reduce((value, pattern) => value.replace(pattern, " "), original);
  const search = (pattern: RegExp, format: (match: RegExpExecArray) => string = (match) => match[0]) => {
    const match = pattern.exec(normalized);
    pattern.lastIndex = 0;
    return match ? format(match) : null;
  };

  if (normalized.includes("FC2")) {
    const match = search(/FC2[^A-Z\d]{0,5}(?:PPV[^A-Z\d]{0,5})?(\d{5,7})/u, (value) => `FC2-${value[1]}`);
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
    ?? (normalized.includes(")(") ? extractFilenameAvid(normalized.replaceAll(")(", "-")) : null);
}

/**
 * FC2 番号没有“前缀 + 集号”层级：号码本身就是作品身份，且 FC2 / FC2-PPV 的写法在 avid 里
 * 统一归一为 `FC2-<数字>`。这里显式给出分组键，避免落进下面那条要求“前缀紧邻分隔符 + 数字”的
 * 通用校验（6~7 位号码与 `FC2PPV-1234567` 这类连写形式都过不了该校验，导致 FC2 从不分组）。
 */
const fc2SeriesCode = "FC2";
const fc2AvidPattern = /^FC2-\d{5,7}$/u;

/** 返回番号的系列前缀；无法可靠识别时不参与系列分组。 */
export function extractFilenameSeriesCode(name: string) {
  const avid = extractFilenameAvid(name);
  if (!avid) return null;
  if (fc2AvidPattern.test(avid)) return fc2SeriesCode;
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
