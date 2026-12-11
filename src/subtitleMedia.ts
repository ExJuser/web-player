import type { SubtitleItem } from "./playerTypes";
import {
  assToVtt,
  normalizeSubtitleText,
  srtToVtt,
  stripVttStyleBlocks,
} from "./subtitleUtils";
import { isObjectUrl } from "./playerLibraryUtils";

type SubtitleFormatSource = Pick<SubtitleItem, "format" | "relativePath" | "name">;

const assSubtitleExtensions = new Set([".ass", ".ssa"]);

function subtitleExtension(subtitle: SubtitleFormatSource) {
  const path = (subtitle.relativePath || subtitle.name || "").toLowerCase();
  const dotIndex = path.lastIndexOf(".");
  return dotIndex >= 0 ? path.slice(dotIndex) : "";
}

/**
 * 判定字幕原文的格式。扩展名优先（扫描会把 `.ass/.ssa` 原样带过来），
 * 其次才是内容特征——手动选的文件可能没有可靠扩展名。
 */
function resolveSubtitleFormat(rawText: string, subtitle: SubtitleFormatSource) {
  const extension = subtitleExtension(subtitle);
  if (assSubtitleExtensions.has(extension)) return extension === ".ssa" ? "ssa" : "ass";
  const format = subtitle.format?.toLowerCase();
  if (format === "ass" || format === "ssa") return format;
  if (format === "vtt" || extension === ".vtt") return "vtt";
  const normalized = normalizeSubtitleText(rawText);
  if (/^WEBVTT\b/i.test(normalized)) return "vtt";
  if (/^\[(?:script info|events)\]/im.test(normalized) || /^\s*dialogue\s*:/im.test(normalized)) return "ass";
  return "srt";
}

function subtitleTextToVtt(rawText: string, subtitle: SubtitleFormatSource) {
  const normalized = normalizeSubtitleText(rawText);
  const format = resolveSubtitleFormat(normalized, subtitle);
  if (format === "vtt") return stripVttStyleBlocks(normalized);
  if (format === "ass" || format === "ssa") return assToVtt(normalized);
  return srtToVtt(normalized);
}

async function readSubtitleRawText(subtitle: SubtitleItem) {
  if (subtitle.rawText) return subtitle.rawText;
  if (subtitle.url && !isObjectUrl(subtitle.url)) {
    const response = await fetch(subtitle.url, { headers: { Accept: "text/plain,text/vtt,*/*" } });
    if (!response.ok) throw new Error("Subtitle file is unavailable.");
    return await response.text();
  }
  if (!subtitle.file) throw new Error("Subtitle file is unavailable.");
  return await subtitle.file.text();
}

export function isSubtitleTrackReady(subtitle: Pick<SubtitleItem, "url" | "format" | "relativePath" | "name"> | null | undefined) {
  if (!subtitle?.url) return false;
  if (isObjectUrl(subtitle.url)) return true;
  if (subtitle.format?.toLowerCase() === "vtt") return true;
  return subtitleExtension(subtitle) === ".vtt";
}

export async function createSubtitleUrl(subtitle: SubtitleItem) {
  const rawText = await readSubtitleRawText(subtitle);
  const vtt = subtitleTextToVtt(rawText, subtitle);
  return URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
}

export async function readSubtitleText(subtitle: SubtitleItem) {
  try {
    const rawText = await readSubtitleRawText(subtitle);
    const normalized = normalizeSubtitleText(rawText);
    const format = resolveSubtitleFormat(normalized, subtitle);
    // 字幕统一按 `-->` 解析：ASS 原文没有时间轴行，先转成 VTT 再交出去。
    return format === "ass" || format === "ssa" ? assToVtt(normalized) : normalized;
  } catch {
    return "";
  }
}
