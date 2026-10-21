/**
 * “一条下载链接是什么协议”的唯一判定（浏览器与服务端共用）。
 *
 * 迅雷同时接受三种粘贴形式：
 * - `magnet:?xt=…`（磁力）；
 * - `ed2k://|file|…|/`（eD2k 文件链接）；
 * - `thunder://` + base64(`AA` + 原始链接 + `ZZ`)（迅雷分享链接，内部可能是前两种）。
 *
 * 磁力解析在 `thunderMagnetCore.mjs`，ed2k 在 `ed2kCore.mjs`；这里只做编排，
 * 保证界面识别、服务端校验、拉起迅雷三处对“同一个任务”得到同一个 `kind + id`。
 * 纯字符串处理，不读 DOM / 剪贴板。
 */
import { decodeLinkEntities } from "./linkText.mjs";
import { describeEd2kLink, ed2kFileLinkSource, normalizeEd2kLink } from "./ed2kCore.mjs";
import { describeMagnetLink, normalizeMagnetLink } from "./thunderMagnetCore.mjs";

// ed2k 的匹配源串只从 `ed2kCore.mjs` 来：文件名允许空格，不能用 `\S+` 截断。
const thunderLinkPattern = new RegExp(
  String.raw`magnet:\?[^\s<>"']+|thunder:\/\/[A-Za-z0-9+/=_-]+|${ed2kFileLinkSource}`,
  "giu",
);

function decodeBase64Utf8(value) {
  const normalized = String(value ?? "")
    .replace(/\s+/gu, "")
    .replace(/-/gu, "+")
    .replace(/_/gu, "/");
  if (!normalized) return null;
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return null;
  }
}

function decodeThunderPayload(value) {
  const decoded = decodeBase64Utf8(value);
  if (!decoded || decoded.length < 4) return null;
  if (!decoded.startsWith("AA") || !decoded.endsWith("ZZ")) return null;
  return decoded.slice(2, -2);
}

/**
 * 解析一条 `thunder://` 链接。
 *
 * 返回 `{ ok: true, decodedUrl, magnetUrl, ed2kUrl }` 或带 `reason/message` 的失败。
 * `magnetUrl` / `ed2kUrl` 都为空表示解码成功但里面不是可下载地址（例如 http 直链）——
 * 调用方不能把这种情况当成“没有链接”，否则用户得不到任何解释。
 */
export function parseThunderProtocolLink(value) {
  let candidate = String(value ?? "").trim();
  if (!/^thunder:\/\//iu.test(candidate)) {
    return { ok: false, reason: "not-thunder", message: "不是 thunder:// 链接。" };
  }

  let decodedUrl = "";
  for (let depth = 0; depth < 2; depth += 1) {
    const payload = candidate
      .replace(/^thunder:\/\//iu, "")
      .replace(/[)\]}>.,;!?，。；！？、】）》」』]+$/u, "")
      .replace(/\s+/gu, "");
    const decoded = decodeThunderPayload(payload);
    if (!decoded) {
      return { ok: false, reason: "invalid", message: "不是有效的迅雷链接。" };
    }
    // 只处理“整条 URL 被 URL 编码”的分享形式（`thunder%3A%2F%2F…`）。
    // 磁力链接自己的 `dn`/`tr` 参数里的 `%5B`、`%3A` 是合法编码，不能整段解掉。
    let resolved = decoded;
    if (!/^[a-z][a-z0-9+.-]*:/iu.test(resolved) && /%[0-9a-f]{2}/iu.test(resolved)) {
      try {
        const unescaped = decodeURIComponent(resolved);
        if (unescaped) resolved = unescaped;
      } catch {
        // 保留原解码结果：有些链接的 `%` 是正文的一部分。
      }
    }
    decodedUrl = resolved;
    if (/^thunder:\/\//iu.test(resolved)) {
      candidate = resolved;
      continue;
    }
    const magnetUrl = normalizeMagnetLink(resolved);
    const ed2kUrl = normalizeEd2kLink(resolved);
    return {
      ok: true,
      decodedUrl,
      magnetUrl,
      ed2kUrl,
      ...(magnetUrl || ed2kUrl ? {} : { reason: "not-download", message: "迅雷链接里不是磁力或 ed2k 地址。" }),
    };
  }

  return { ok: false, reason: "nested", message: "迅雷链接嵌套层数过多，无法识别。" };
}

/** 解码 `thunder://`；失败返回 null。供只需要 URL 的调用方使用。 */
export function decodeThunderProtocolUrl(value) {
  const parsed = parseThunderProtocolLink(value);
  return parsed.ok ? parsed.decodedUrl : null;
}

/** 从任意文本里提取 `thunder://` 链接并逐条解析，顺序与原文一致。 */
export function extractThunderProtocolLinksFromText(text) {
  const source = decodeLinkEntities(text);
  const results = [];
  for (const match of source.matchAll(/thunder:\/\/[A-Za-z0-9+/=_-]+/giu)) {
    const raw = match[0];
    results.push({ raw, ...parseThunderProtocolLink(raw) });
  }
  return results;
}

function magnetCandidate(value, source) {
  const candidate = describeMagnetLink(value);
  if (!candidate) return null;
  return {
    kind: "magnet",
    url: candidate.magnetUrl,
    id: candidate.infoHash.toLowerCase(),
    displayName: candidate.displayName,
    sizeBytes: null,
    source,
  };
}

function ed2kCandidate(value, source) {
  const candidate = describeEd2kLink(value);
  if (!candidate) return null;
  return {
    kind: "ed2k",
    url: candidate.ed2kUrl,
    id: candidate.fileHash,
    displayName: candidate.fileName,
    sizeBytes: candidate.fileSize,
    source,
  };
}

/**
 * 把一条文本解析成统一的任务摘要；不是下载链接时返回 null。
 * `source` 表示它来自原文里的哪种写法（直接粘贴 `magnet`/`ed2k`，还是 `thunder://` 解出来的）。
 */
export function describeThunderLink(value) {
  return magnetCandidate(value, "magnet") ?? ed2kCandidate(value, "ed2k");
}

/**
 * 从整段文本里提取下载链接，按出现顺序返回并按 `kind + id` 去重。
 *
 * 与 `parseThunderLinks` 的区别：这里额外返回无法解析的 `thunder://` 原因，
 * 供剪贴板识别面板原样回话；失败项不能静默变成“没有链接”。
 */
export function analyzeThunderLinks(text) {
  const source = decodeLinkEntities(text);
  const links = [];
  const warnings = [];
  const seen = new Set();
  const add = (candidate) => {
    if (!candidate) return;
    const key = `${candidate.kind}:${candidate.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push(candidate);
  };

  for (const match of source.matchAll(thunderLinkPattern)) {
    const raw = match[0];
    if (/^magnet:/iu.test(raw)) {
      add(magnetCandidate(raw, "magnet"));
      continue;
    }
    if (/^ed2k:/iu.test(raw)) {
      add(ed2kCandidate(raw, "ed2k"));
      continue;
    }
    const parsed = parseThunderProtocolLink(raw);
    if (!parsed.ok) {
      warnings.push(parsed.message || "不是有效的迅雷链接。");
      continue;
    }
    if (parsed.magnetUrl) {
      add(magnetCandidate(parsed.magnetUrl, "thunder"));
      continue;
    }
    if (parsed.ed2kUrl) {
      add(ed2kCandidate(parsed.ed2kUrl, "thunder"));
      continue;
    }
    warnings.push(parsed.message || "迅雷链接里不是磁力或 ed2k 地址。");
  }

  return { links, warnings };
}

/** 只要候选列表（按出现顺序、已去重）；警告由 `analyzeThunderLinks` 提供。 */
export function extractThunderLinksFromText(text) {
  return analyzeThunderLinks(text).links;
}

/** 手动粘贴框的富解析：只要候选，不关心警告。 */
export function parseThunderLinks(text) {
  return extractThunderLinksFromText(text);
}
