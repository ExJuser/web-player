import { baseNameWithoutExtension } from "./mediaPathUtils";
import { extractFilenameAvid } from "./videoAvidCore.mjs";

/**
 * 番号提取本体在 `videoAvidCore.mjs`（前后端共用，服务端下载监测也要同一口径）。
 * 这里只保留"番号 → 系列分组键"这层 UI 语义，以及剧集名推断。
 */
export { extractFilenameAvid };

/** 厂牌即番号的编号体系；分组键直接取厂牌名，不走"前缀 + 集号"校验。 */
const brandAvidPrefixes = ["FC2", "HEYZO"] as const;

/**
 * “厂牌即番号”的番号（FC2、HEYZO）没有“前缀 + 集号”层级，号码本身就是作品身份，
 * 且各种写法在 avid 里都归一为 `<厂牌>-<数字>`。这里直接取厂牌作为分组键，不落进下面那条
 * 要求“前缀紧邻分隔符 + 数字”的通用校验——6~7 位号码、`FC2PPV-1234567`、`HEYZO1234`
 * 这类写法都过不了该校验，会导致这些番号能复制却从不分组。
 */
function brandSeriesCodeFromAvid(avid: string) {
  return brandAvidPrefixes.find((brand) => avid.startsWith(`${brand}-`)) ?? null;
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
