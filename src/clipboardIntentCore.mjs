/**
 * 首页搜索框的剪贴板意图识别（浏览器侧纯逻辑）。
 *
 * 用户把番号、磁力、路径或网址粘进同一个搜索框时，这里只回答一个问题：
 * “这段文本最像什么，应该走哪条动作”。真正的执行（查库、拉起迅雷、定位文件）
 * 仍由控制器和现有模块完成，这里不读 DOM、不读剪贴板、不发请求。
 *
 * 识别口径不在这里另写一套：
 * - 磁力：`thunderMagnetCore.mjs`
 * - 番号：`avidCheckCore.mjs` / `videoAvidCore.mjs`
 * - 路径扩展名：`shared/mediaConstants.mjs`
 */
import { createAvidLibraryIndex, checkAvidText, extractAvidEntriesFromText } from "./avidCheckCore.mjs";
import { describeMagnetLink, extractMagnetLinksFromText, extractThunderProtocolLinksFromText } from "./thunderMagnetCore.mjs";
import { VIDEO_EXTENSIONS } from "../shared/mediaConstants.mjs";

export const clipboardIntentMaxTextLength = 100_000;

const trailingPunctuation = /[)\]}>.,;!?，。；！？、】）》」』]+$/u;
const wrappingQuotes = /^["'“”‘’]+|["'“”‘’]+$/gu;
const ed2kPattern = /ed2k:\/\/[^\s<>"']+/iu;
const thunderOnlyPattern = /^\s*thunder:\/\/[^\s<>"']+\s*$/iu;
const httpUrlPattern = /^https?:\/\/[^\s<>"']+$/iu;
const internalRoutePattern = /^#\/[^\s]*$/u;
const windowsAbsolutePattern = /^[A-Za-z]:[\\/]/u;
const uncPattern = /^\\\\[^\\]/u;
const posixAbsolutePattern = /^\/(?:[^/]+\/)*[^/]*$/u;

const qualityMarkerPattern = /\b(?:480P|576P|720P|1080P|2160P|4320P|4K|8K|HDR|SDR|UHD|FHD|HD|WEB-DL|WEBRIP|BDRIP|BLURAY|HEVC|AVC|X264|X265|H264|H265|AAC|AC3|DTS|FLAC|10BIT|8BIT|60FPS|30FPS|MP4|MKV|AVI|WMV)\b/giu;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function stripQuotes(value) {
  return String(value ?? "").trim().replace(wrappingQuotes, "").trim();
}

function normalizePathForCompare(value) {
  return String(value ?? "")
    .replace(/\\/gu, "/")
    .replace(/\/+/gu, "/")
    .replace(/\/$/u, "")
    .toLowerCase();
}

function normalizeRelativePath(value) {
  return String(value ?? "").replace(/\\/gu, "/").replace(/^\/+/u, "");
}

function stripFileUrl(value) {
  const text = stripQuotes(value);
  if (!/^file:\/\//iu.test(text)) return text;
  let path = text.replace(/^file:\/\//iu, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // 保留原值：解码失败时至少还能让用户看到/复制原始路径。
  }
  // `file:///D:/a/b` → `D:/a/b`；`file:///mnt/a` → `/mnt/a`。
  return path.replace(/^\/+(?=[A-Za-z]:\/)/u, "");
}

function pathKindFor(value, video) {
  if (video) return "file";
  const lower = String(value ?? "").toLowerCase();
  return VIDEO_EXTENSIONS.some((extension) => lower.endsWith(extension)) ? "file" : "unknown";
}

function createAvidRegex(avid) {
  const parts = String(avid ?? "").split(/[^A-Za-z0-9]+/u).filter(Boolean).map(escapeRegExp);
  if (!parts.length) return null;
  // `extractFilenameAvid` 只把数字部分放进 avid 展示值，`ABP-123C` / `ABP-123-C`
  // 这类合法后缀会留在行内；允许分隔符后 1~2 个字母，但后面不能再跟字母，
  // 否则 `ABP-123 WEB-DL` 会把 `WE` 当成番号后缀吃掉。
  return new RegExp(`${parts.join("[\\s._-]*")}(?:[\\s._-]*[A-Z]{1,2}(?![A-Z]))?`, "giu");
}

/**
 * 判断“整段输入就是番号/番号列表”，还是“标题里夹了一个番号”。
 *
 * 精确模式才直接把面板切到番号核对；带标题的输入仍走关键词搜索，避免
 * `某电影 2024` 这类普通标题被误判成番号。纯中文表头（例如“以下番号：”）
 * 不算残留；`中文字幕`、`无码` 这类有筛选意义的标签算残留，交给关键词搜索。
 */
function isExactAvidText(text, entries, unrecognized) {
  if (!entries.length || unrecognized.length) return false;
  const patterns = entries.map((entry) => createAvidRegex(entry.avid)).filter(Boolean);
  for (const rawLine of String(text ?? "").split(/\r?\n/u)) {
    let residue = rawLine.normalize("NFKC").toUpperCase();
    if (!residue.trim()) continue;
    let hadAvid = false;
    for (const pattern of patterns) {
      const next = residue.replace(pattern, " ");
      if (next !== residue) hadAvid = true;
      residue = next;
    }
    // 没有番号的纯中文表头（“以下番号：”）忽略；有其它字母数字的行说明是标题，交给关键词搜索。
    if (!hadAvid) {
      if (/[A-Z0-9]/u.test(residue)) return false;
      continue;
    }
    residue = residue.replace(qualityMarkerPattern, " ");
    // 常见发布前缀 `[javdb]`、`hhd800.com@` 和尾部 `[C]` 不改变“这是番号”的判断。
    residue = residue.replace(/^[\[【][A-Z0-9._-]{2,40}[\]】]/u, " ")
      .replace(/^[A-Z0-9._-]{3,60}@/u, " ")
      .replace(/[\[【][A-Z0-9._-]{1,10}[\]】]$/u, " ");
    // 番号后面还有中文（标题/字幕/无码等）时按“部分识别”处理，交给关键词搜索；
    // 纯中文表头没有番号，走上面的 !hadAvid 分支忽略。
    if (/[\u4e00-\u9fff]/u.test(residue)) return false;
    residue = residue.replace(/[^A-Za-z0-9]+/gu, "");
    if (residue) return false;
  }
  return true;
}

/**
 * 去掉常见发布前缀，避免 `hhd800.com@ABP-123` 被 `baseNameWithoutExtension`
 * 当成“扩展名是 .com@ABP-123”而只留下站点名。只处理 ASCII 段，
 * `[某某字幕组]` 这类中文标题仍保留给“部分识别”判定。
 */
function cleanAvidSource(text) {
  return String(text ?? "")
    .split(/\r?\n/u)
    .map((line) => line
      .replace(/^[\[【][A-Za-z0-9._-]{1,40}[\]】]\s*/u, "")
      .replace(/^[A-Za-z0-9._-]{3,60}\.(?:COM|NET|ORG|CC|XYZ|APP)@/iu, ""))
    .join("\n");
}

function analyzeAvid(text, videos, avidIndex) {
  const source = cleanAvidSource(text);
  const parsed = extractAvidEntriesFromText(source);
  if (!parsed.entries.length) return null;
  const result = checkAvidText({
    text: source,
    index: avidIndex instanceof Map ? avidIndex : createAvidLibraryIndex(videos),
  });
  return {
    ...result,
    confidence: isExactAvidText(source, parsed.entries, parsed.unrecognized) ? "exact" : "partial",
  };
}

function analyzePath(text, videos, mediaRoots) {
  const raw = stripFileUrl(text);
  const normalized = raw.replace(wrappingQuotes, "").trim();
  const isWindows = windowsAbsolutePattern.test(normalized);
  const isUnc = uncPattern.test(normalized);
  const isPosix = posixAbsolutePattern.test(normalized) && normalized.length > 1;
  if (!isWindows && !isUnc && !isPosix) return null;

  const absoluteForCompare = normalizePathForCompare(normalized);
  let matchedRoot = null;
  let matchedRootLength = -1;
  for (const root of Array.isArray(mediaRoots) ? mediaRoots : []) {
    const rootPath = normalizePathForCompare(root?.localPath);
    if (!rootPath) continue;
    if (absoluteForCompare !== rootPath
      && !absoluteForCompare.startsWith(`${rootPath}/`)) continue;
    if (rootPath.length > matchedRootLength) {
      matchedRoot = root;
      matchedRootLength = rootPath.length;
    }
  }

  const absoluteForRelative = normalized.replace(/\\/gu, "/");
  const rootForRelative = String(matchedRoot?.localPath ?? "").replace(/\\/gu, "/").replace(/\/+$/u, "");
  const relativePath = matchedRoot
    ? normalizeRelativePath(absoluteForRelative.slice(rootForRelative.length))
    : "";
  const video = matchedRoot
    ? (Array.isArray(videos) ? videos : []).find((item) => item
      && item.mediaRootId === matchedRoot.id
      && normalizeRelativePath(item.relativePath).toLowerCase() === relativePath.toLowerCase()) ?? null
    : null;

  return {
    raw: text,
    absolutePath: normalized,
    rootId: matchedRoot?.id ?? null,
    rootLabel: matchedRoot?.label ?? "",
    relativePath,
    videoId: video?.id ?? null,
    videoName: video?.name ?? "",
    kind: pathKindFor(normalized, video),
    inLibraryRoot: Boolean(matchedRoot),
    directory: matchedRoot && relativePath ? relativePath.split("/").slice(0, -1).join("/") : "",
  };
}

function analyzeUrl(text) {
  const trimmed = stripQuotes(text);
  if (internalRoutePattern.test(trimmed)) {
    return { href: trimmed, host: "", path: "", hashRoute: trimmed };
  }
  if (!httpUrlPattern.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return {
      href: url.href,
      host: url.host,
      path: url.pathname,
      hashRoute: url.hash.startsWith("#/") ? url.hash : "",
    };
  } catch {
    return null;
  }
}

function analyzeMagnets(text) {
  const magnets = [];
  const seen = new Set();
  const warnings = [];
  const add = (candidate, source) => {
    if (!candidate) return;
    const key = candidate.infoHash.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    magnets.push({ ...candidate, source });
  };

  for (const link of extractMagnetLinksFromText(text)) {
    add(describeMagnetLink(link), "magnet");
  }
  for (const parsed of extractThunderProtocolLinksFromText(text)) {
    if (!parsed.ok) {
      warnings.push(parsed.message || "不是有效的迅雷链接。");
      continue;
    }
    if (!parsed.magnetUrl) {
      warnings.push("迅雷链接里不是磁力地址。");
      continue;
    }
    add(describeMagnetLink(parsed.magnetUrl), "thunder");
  }
  return { magnets, warnings };
}

function secondaryIntent(kind, analysis) {
  // 主意图已经是番号核对时不再重复建议；关键词/磁力/路径里夹着番号时给一个切换出口。
  if (kind === "avid" || !analysis.avid?.entries.length) return null;
  const first = analysis.avid.entries[0]?.avid ?? "";
  return {
    kind: "avid",
    count: analysis.avid.entries.length,
    label: `发现番号 ${first}${analysis.avid.entries.length > 1 ? ` 等 ${analysis.avid.entries.length} 个` : ""}，按番号核对`,
  };
}

/**
 * 识别一段输入。
 *
 * `mediaRoots` 只接受已经解析好的 `{ id, label, localPath }`：本机路径口径
 * （browser 源取 localPath、local 源取 path）仍由 `mediaPathUtils.ts` 决定，
 * 不在这个纯模块里再写一份。
 */
export function analyzeClipboardInput({
  text,
  videos = [],
  mediaRoots = [],
  avidIndex,
  forceKeyword = false,
} = {}) {
  const rawText = String(text ?? "");
  const isTruncated = rawText.length > clipboardIntentMaxTextLength;
  const source = isTruncated ? rawText.slice(0, clipboardIntentMaxTextLength) : rawText;
  const trimmed = source.trim();
  const warnings = [];
  if (isTruncated) warnings.push(`内容超过 ${clipboardIntentMaxTextLength} 个字符，只识别了前半部分。`);

  if (!trimmed) {
    return {
      text: rawText,
      trimmed,
      isTruncated,
      primaryKind: "empty",
      magnets: [],
      avid: null,
      path: null,
      url: null,
      ed2k: null,
      unsupportedReason: null,
      secondary: null,
      warnings,
    };
  }

  const magnetResult = analyzeMagnets(source);
  const magnets = magnetResult.magnets;
  warnings.push(...magnetResult.warnings);
  const avid = analyzeAvid(source, videos, avidIndex);
  const path = analyzePath(trimmed, videos, mediaRoots);
  const url = analyzeUrl(trimmed);
  const ed2kMatch = ed2kPattern.exec(source);
  const ed2k = ed2kMatch?.[0] ?? null;

  let primaryKind = "keyword";
  let unsupportedReason = null;
  if (magnets.length) {
    primaryKind = "magnet";
  } else if (ed2k) {
    primaryKind = "unsupported";
    unsupportedReason = "暂不支持 ed2k 链接；当前只能把磁力链接交给迅雷。";
  } else if (path) {
    primaryKind = "path";
  } else if (url) {
    primaryKind = "url";
  } else if (avid?.confidence === "exact") {
    primaryKind = "avid";
  } else if (thunderOnlyPattern.test(trimmed) && magnetResult.warnings.length) {
    primaryKind = "unsupported";
    unsupportedReason = magnetResult.warnings[0];
  }

  if (forceKeyword) {
    primaryKind = "keyword";
  }

  return {
    text: rawText,
    trimmed,
    isTruncated,
    primaryKind,
    magnets,
    avid,
    path,
    url,
    ed2k,
    unsupportedReason,
    secondary: secondaryIntent(primaryKind, { avid }),
    warnings,
  };
}

/** 只取显示用的文件名，供“按文件名搜索”的出口复用。 */
export function clipboardPathFileName(value) {
  const normalized = stripFileUrl(value).replace(/\\/gu, "/");
  const name = normalized.split("/").filter(Boolean).pop() ?? "";
  return name.replace(trailingPunctuation, "");
}
