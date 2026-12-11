import { createHash } from "node:crypto";
import { open } from "node:fs/promises";

import * as OpenCC from "opencc-js";

import { SUBTITLE_EXTENSIONS } from "../shared/mediaConstants.mjs";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const XUNLEI_TIMEOUT_MS = 10_000;
const SUBTITLECAT_TIMEOUT_MS = 7_000;
const SUBTITLECAT_MAX_DETAIL_PAGES = 5;

const ALLOWED_SUBTITLE_FORMATS = new Set(["srt", "ass", "ssa", "vtt"]);
const SUBTITLE_EXTENSION_SET = new Set(SUBTITLE_EXTENSIONS);

/**
 * 仅放行已接入的字幕源下载域名，防止 `/api/subtitles/download` 被滥用为任意内网/公网代理（SSRF）。
 */
const ALLOWED_DOWNLOAD_HOST_PATTERNS = [
  /(?:^|\.)geilijiasu\.com$/iu,
  /(?:^|\.)xunlei\.com$/iu,
  /(?:^|\.)sandai\.net$/iu,
  /(?:^|\.)subtitlecat\.com$/iu,
];

let cachedTraditionalToSimplifiedConverter = null;

function getTraditionalToSimplifiedConverter() {
  if (!cachedTraditionalToSimplifiedConverter) {
    const createConverter = OpenCC.Converter ?? OpenCC.default?.Converter;
    if (typeof createConverter === "function") {
      cachedTraditionalToSimplifiedConverter = createConverter({ from: "t", to: "cn" });
    }
  }
  return cachedTraditionalToSimplifiedConverter;
}

export function isAllowedSubtitleDownloadUrl(rawUrl) {
  const value = String(rawUrl ?? "").trim();
  if (!value) return false;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const hostname = parsed.hostname.toLowerCase();
  return ALLOWED_DOWNLOAD_HOST_PATTERNS.some((pattern) => pattern.test(hostname));
}

export function normalizeSubtitleFormat(rawFormat, fallbackName = "") {
  const cleaned = String(rawFormat ?? "").trim().toLowerCase().replace(/^\./u, "");
  if (ALLOWED_SUBTITLE_FORMATS.has(cleaned)) return cleaned;
  const candidate = String(fallbackName ?? "").trim().toLowerCase().split(/[?#]/u)[0];
  const dotIndex = candidate.lastIndexOf(".");
  if (dotIndex >= 0) {
    const ext = candidate.slice(dotIndex);
    if (SUBTITLE_EXTENSION_SET.has(ext)) return ext.slice(1);
  }
  return "srt";
}

function decodeHtmlEntities(value) {
  return String(value ?? "")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&nbsp;/gu, " ")
    .trim();
}

function createTimeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (timer.unref) timer.unref();
  return controller.signal;
}

function formatNetworkError(error) {
  if (!error) return "网络请求失败";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "连接超时";
  const code = error.cause?.code || error.code || "";
  if (code === "ECONNRESET") return "连接被重置（可能需要代理）";
  if (code === "ENOTFOUND") return "无法解析域名";
  if (code === "ECONNREFUSED") return "连接被拒绝";
  if (code === "ETIMEDOUT") return "连接超时";
  return error instanceof Error ? error.message : String(error);
}

const XUNLEI_CID_SAMPLE_BYTES = 0x5000;
const XUNLEI_CID_SMALL_FILE_THRESHOLD = 0xf000;

/**
 * 计算迅雷字幕库使用的稀疏抽样 SHA-1 文件特征码（CID）。
 *
 * 小于 60KB 读全文件；否则只读开头、1/3 处、结尾各 20KB，毫秒级完成，不读整部视频。
 */
export async function computeXunleiCid(filePath) {
  const handle = await open(filePath, "r");
  try {
    const fileStat = await handle.stat();
    const size = Number(fileStat.size);
    if (!Number.isFinite(size) || size <= 0) return "";
    const hash = createHash("sha1");
    if (size < XUNLEI_CID_SMALL_FILE_THRESHOLD) {
      const buffer = Buffer.allocUnsafe(size);
      const { bytesRead } = await handle.read(buffer, 0, size, 0);
      hash.update(buffer.subarray(0, bytesRead));
    } else {
      const buffer = Buffer.allocUnsafe(XUNLEI_CID_SAMPLE_BYTES);
      const offsets = [0, Math.floor(size / 3), size - XUNLEI_CID_SAMPLE_BYTES];
      for (const offset of offsets) {
        const { bytesRead } = await handle.read(buffer, 0, XUNLEI_CID_SAMPLE_BYTES, offset);
        hash.update(buffer.subarray(0, bytesRead));
      }
    }
    return hash.digest("hex").toUpperCase();
  } finally {
    await handle.close();
  }
}

async function fetchXunleiSubtitleList(url, query, fetchImpl, { markExact = false, targetCid = "" } = {}) {
  const response = await fetchImpl(url, {
    headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "application/json,*/*" },
    signal: createTimeoutSignal(XUNLEI_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const payload = await response.json();
  const list = Array.isArray(payload?.data) ? payload.data : [];
  const normalizedTargetCid = String(targetCid ?? "").trim().toUpperCase();
  const items = [];
  for (const entry of list) {
    const downloadUrl = String(entry?.url ?? "").trim();
    if (!downloadUrl || !isAllowedSubtitleDownloadUrl(downloadUrl)) continue;
    const format = normalizeSubtitleFormat(entry?.ext, entry?.name || downloadUrl);
    if (!ALLOWED_SUBTITLE_FORMATS.has(format)) continue;
    const title = String(entry?.name || entry?.simple_name || "").trim() || `${query}.${format}`;
    const languages = Array.isArray(entry?.languages)
      ? entry.languages.map((lang) => String(lang ?? "").trim()).filter(Boolean)
      : [];
    const durationMs = Number(entry?.duration);
    const entryCid = String(entry?.cid ?? "").trim().toUpperCase();
    items.push({
      id: `xunlei:${String(entry?.cid || entry?.gcid || downloadUrl)}`,
      provider: "xunlei",
      providerLabel: "迅雷字幕",
      title,
      format,
      languages,
      durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : null,
      exactHashMatch: Boolean(markExact || (normalizedTargetCid && entryCid === normalizedTargetCid)),
      downloadUrl,
      detailUrl: null,
    });
  }
  return items;
}

async function searchXunleiSubtitles(query, fetchImpl, { cid = "" } = {}) {
  const normalizedCid = String(cid ?? "").trim().toUpperCase();
  const nameUrl = `https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=${encodeURIComponent(query)}`;
  if (!normalizedCid) {
    return fetchXunleiSubtitleList(nameUrl, query, fetchImpl);
  }

  const cidUrl = `https://api-shoulei-ssl.xunlei.com/oracle/subtitle?cid=${encodeURIComponent(normalizedCid)}&name=`;
  const [cidSettled, nameSettled] = await Promise.allSettled([
    fetchXunleiSubtitleList(cidUrl, query, fetchImpl, { markExact: true, targetCid: normalizedCid }),
    fetchXunleiSubtitleList(nameUrl, query, fetchImpl, { markExact: false, targetCid: normalizedCid }),
  ]);

  if (cidSettled.status === "rejected" && nameSettled.status === "rejected") {
    throw nameSettled.reason ?? cidSettled.reason;
  }

  const merged = [];
  if (cidSettled.status === "fulfilled") merged.push(...cidSettled.value);
  if (nameSettled.status === "fulfilled") merged.push(...nameSettled.value);
  return merged;
}

function classifySubtitleCatLanguage(href) {
  const lower = href.toLowerCase();
  if (/zh[-_]?cn|chs|simplified/iu.test(lower)) return { label: "简体", languages: ["简体"] };
  if (/zh[-_]?tw|zh[-_]?hk|cht|traditional/iu.test(lower)) return { label: "繁体", languages: ["繁体"] };
  if (/[._-]zh(?:\.|$)/iu.test(lower)) return { label: "中文", languages: ["中文"] };
  return { label: "原版", languages: ["原版"] };
}

function parseSubtitleCatSearchLinks(html) {
  const matches = [...String(html ?? "").matchAll(/href="(subs\/[^"]+\.html)"[^>]*>([^<]+)</giu)];
  const seen = new Set();
  const links = [];
  for (const match of matches) {
    const href = match[1];
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({
      href,
      title: decodeHtmlEntities(match[2]),
    });
    if (links.length >= SUBTITLECAT_MAX_DETAIL_PAGES) break;
  }
  return links;
}

function parseSubtitleCatDetailSrtLinks(html) {
  const matches = [...String(html ?? "").matchAll(/href="(\/subs\/[^"]+\.srt)"/giu)];
  const seen = new Set();
  const zhLinks = [];
  const otherLinks = [];
  for (const match of matches) {
    const srtPath = match[1];
    if (seen.has(srtPath)) continue;
    seen.add(srtPath);
    if (/(?:zh[-_]?cn|zh[-_]?tw|zh[-_]?hk|zh|chs|cht)\.srt$/iu.test(srtPath)) {
      zhLinks.push(srtPath);
    } else if (otherLinks.length < 1) {
      otherLinks.push(srtPath);
    }
  }
  return zhLinks.length ? zhLinks.slice(0, 2) : otherLinks;
}

async function searchSubtitleCatSubtitles(query, fetchImpl) {
  const searchUrl = `https://www.subtitlecat.com/index.php?search=${encodeURIComponent(query)}`;
  const response = await fetchImpl(searchUrl, {
    headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "text/html,*/*" },
    signal: createTimeoutSignal(SUBTITLECAT_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const html = await response.text();
  if (/cf-browser-verification|just a moment|challenge-platform/iu.test(html)) {
    throw new Error("触发站点人机验证，请通过网页打开搜索");
  }
  const detailLinks = parseSubtitleCatSearchLinks(html);
  if (!detailLinks.length) return [];

  const detailResults = await Promise.allSettled(
    detailLinks.map(async (link) => {
      const detailUrl = `https://www.subtitlecat.com/${link.href.replace(/^\/+/u, "")}`;
      const detailResponse = await fetchImpl(detailUrl, {
        headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "text/html,*/*" },
        signal: createTimeoutSignal(SUBTITLECAT_TIMEOUT_MS),
      });
      if (!detailResponse.ok) return [];
      const detailHtml = await detailResponse.text();
      const srtPaths = parseSubtitleCatDetailSrtLinks(detailHtml);
      return srtPaths.map((srtPath) => {
        const lang = classifySubtitleCatLanguage(srtPath);
        return {
          id: `subtitlecat:${srtPath}`,
          provider: "subtitlecat",
          providerLabel: "SubtitleCat",
          title: link.title ? `${link.title} (${lang.label})` : srtPath.split("/").pop() || `${query}.srt`,
          format: "srt",
          languages: lang.languages,
          durationMs: null,
          exactHashMatch: false,
          downloadUrl: `https://www.subtitlecat.com${srtPath}`,
          detailUrl,
        };
      });
    }),
  );

  const items = [];
  for (const result of detailResults) {
    if (result.status === "fulfilled" && Array.isArray(result.value)) {
      items.push(...result.value);
    }
  }
  return items;
}

function languagePriorityScore(languages, title) {
  const joined = `${(languages ?? []).join(" ")} ${title ?? ""}`.toLowerCase();
  if (/简体|chs|zh[-_]?cn|简中|简日|双语/iu.test(joined)) return 300;
  if (/繁体|繁體|cht|zh[-_]?tw|zh[-_]?hk|繁中/iu.test(joined)) return 240;
  if (/中文|中字|zh/iu.test(joined)) return 200;
  return 50;
}

function durationMatchScore(durationMs, videoDurationSeconds) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  if (!Number.isFinite(videoDurationSeconds) || videoDurationSeconds <= 0) return 0;
  const diffSeconds = Math.abs(durationMs / 1000 - videoDurationSeconds);
  if (diffSeconds <= 15) return 160;
  if (diffSeconds <= 60) return 120;
  if (diffSeconds <= 180) return 70;
  if (diffSeconds <= 600) return 20;
  return -40;
}

function queryMatchScore(title, normalizedQuery) {
  if (!normalizedQuery) return 0;
  const normalizedTitle = String(title ?? "").toUpperCase().replace(/[^A-Z0-9]+/gu, "");
  if (!normalizedTitle) return 0;
  return normalizedTitle.includes(normalizedQuery) ? 50 : 0;
}

export function rankOnlineSubtitleResults(items, { query = "", videoDurationSeconds = null } = {}) {
  const normalizedQuery = String(query ?? "").toUpperCase().replace(/[^A-Z0-9]+/gu, "");
  const deduped = [];
  const byUrl = new Map();
  for (const item of items) {
    if (!item?.downloadUrl) continue;
    const existing = byUrl.get(item.downloadUrl);
    if (existing) {
      if (item.exactHashMatch) existing.exactHashMatch = true;
      continue;
    }
    const copy = { ...item, exactHashMatch: Boolean(item.exactHashMatch) };
    byUrl.set(item.downloadUrl, copy);
    deduped.push(copy);
  }
  return deduped
    .map((item, index) => {
      const durationDiffSeconds =
        Number.isFinite(item.durationMs) &&
        item.durationMs > 0 &&
        Number.isFinite(videoDurationSeconds) &&
        videoDurationSeconds > 0
          ? Math.round(Math.abs(item.durationMs / 1000 - videoDurationSeconds))
          : null;
      const score =
        (item.exactHashMatch ? 400 : 0) +
        languagePriorityScore(item.languages, item.title) +
        durationMatchScore(item.durationMs, videoDurationSeconds) +
        queryMatchScore(item.title, normalizedQuery) +
        (item.format === "srt" || item.format === "ass" ? 10 : 0);
      return {
        item: {
          ...item,
          durationDiffSeconds,
        },
        score,
        index,
      };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.item);
}

export async function searchOnlineSubtitles({
  query,
  videoDurationSeconds = null,
  cid = "",
  fetchImpl = globalThis.fetch,
} = {}) {
  const trimmedQuery = String(query ?? "").trim();
  if (!trimmedQuery) {
    throw new Error("请输入要搜索的番号或关键词。");
  }

  const [xunleiResult, subtitleCatResult] = await Promise.allSettled([
    searchXunleiSubtitles(trimmedQuery, fetchImpl, { cid }),
    searchSubtitleCatSubtitles(trimmedQuery, fetchImpl),
  ]);

  const providerStatuses = [];
  const rawItems = [];

  if (xunleiResult.status === "fulfilled") {
    rawItems.push(...xunleiResult.value);
    providerStatuses.push({
      provider: "xunlei",
      label: "迅雷字幕",
      ok: true,
      count: xunleiResult.value.length,
      error: null,
    });
  } else {
    providerStatuses.push({
      provider: "xunlei",
      label: "迅雷字幕",
      ok: false,
      count: 0,
      error: formatNetworkError(xunleiResult.reason),
    });
  }

  if (subtitleCatResult.status === "fulfilled") {
    rawItems.push(...subtitleCatResult.value);
    providerStatuses.push({
      provider: "subtitlecat",
      label: "SubtitleCat",
      ok: true,
      count: subtitleCatResult.value.length,
      error: null,
    });
  } else {
    providerStatuses.push({
      provider: "subtitlecat",
      label: "SubtitleCat",
      ok: false,
      count: 0,
      error: formatNetworkError(subtitleCatResult.reason),
    });
  }

  return {
    query: trimmedQuery,
    usedCid: Boolean(String(cid ?? "").trim()),
    results: rankOnlineSubtitleResults(rawItems, {
      query: trimmedQuery,
      videoDurationSeconds,
    }),
    providerStatuses,
    fallbackLinks: [
      {
        provider: "subtitlecat",
        label: "在 SubtitleCat 网页搜索",
        url: `https://www.subtitlecat.com/index.php?search=${encodeURIComponent(trimmedQuery)}`,
      },
    ],
  };
}

export function decodeSubtitleBytes(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.length >= 3 && view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(view.subarray(3));
  }
  if (view.length >= 2 && view[0] === 0xff && view[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(view.subarray(2));
  }
  if (view.length >= 2 && view[0] === 0xfe && view[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(view.subarray(2));
  }

  for (const encoding of ["utf-8", "gb18030", "big5"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(view);
    } catch {
      // 当前编码不匹配，继续尝试下一个候选编码。
    }
  }
  return new TextDecoder("utf-8").decode(view);
}

export function isValidSubtitleContent(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return false;
  if (/^<!doctype\s+html|^<html\b/iu.test(trimmed)) return false;
  if (trimmed.includes("-->")) return true;
  if (/^\[script info\]/imu.test(trimmed) || /^dialogue\s*:/imu.test(trimmed)) return true;
  return false;
}

export async function downloadOnlineSubtitleContent({
  downloadUrl,
  format = "",
  convertToSimplified = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const url = String(downloadUrl ?? "").trim();
  if (!isAllowedSubtitleDownloadUrl(url)) {
    throw new Error("不支持的字幕下载地址。");
  }

  const response = await fetchImpl(url, {
    headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "text/plain,text/vtt,*/*" },
    signal: createTimeoutSignal(XUNLEI_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`字幕下载失败（HTTP ${response.status}）。`);
  }

  const contentLength = Number(response.headers?.get?.("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_SUBTITLE_BYTES) {
    throw new Error("字幕文件体积超过上限（5 MB）。");
  }

  const buffer = new Uint8Array(await response.arrayBuffer());
  if (!buffer.length) {
    throw new Error("下载到的字幕文件为空。");
  }
  if (buffer.length > MAX_SUBTITLE_BYTES) {
    throw new Error("字幕文件体积超过上限（5 MB）。");
  }

  let text = decodeSubtitleBytes(buffer).replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
  if (!isValidSubtitleContent(text)) {
    throw new Error("下载到的内容不是有效的字幕文件（可能被站点拦截或已失效）。");
  }

  if (convertToSimplified) {
    const converter = getTraditionalToSimplifiedConverter();
    if (converter) {
      text = converter(text);
    }
  }

  return {
    content: text,
    format: normalizeSubtitleFormat(format, url),
    bytes: Buffer.byteLength(text, "utf8"),
  };
}
