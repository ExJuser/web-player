/**
 * 磁力链接解析的唯一实现（浏览器与服务端共用）。
 *
 * 剪贴板里的磁力链接经常夹着多余内容：网页复制出来的 `&amp;`、Markdown 的
 * `[种子](magnet:?...)` 尾部括号、多条链接换行、同一 hash 的大小写差异。
 * 如果客户端先解析一份、服务端再按另一套正则校验，就会出现"界面识别到了、
 * 服务端说不是磁力链接"的自相矛盾状态。这里只做纯字符串处理，不引入 DOM/Node API。
 */

const magnetLinkPattern = /magnet:\?[^\s<>"']+/giu;
// 文本里的磁力链接经常被括号/标点包住；只剥掉尾部这些，不动链接内部的 `&`、`=`、`%`。
const trailingMagnetPunctuation = /[)\]}>.,;!?，。；！？、】）》」』]+$/u;

function decodeMagnetEntities(value) {
  return String(value ?? "")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&#0*39;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

function sanitizeDisplayName(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * 取第一个可用的 `xt` 值（`urn:btih:` / `urn:btmh:` / 其他 urn 都接受）。
 * 只要求有非空 hash，不在客户端按迅雷支持范围做二次猜测：服务端真正拉起时
 * 由迅雷决定能不能识别，前端提前拒绝只会让新协议失效。
 */
function readMagnetInfoHash(params) {
  for (const value of params.getAll("xt")) {
    const match = /^urn:[^:]+:(.+)$/iu.exec(value.trim());
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return "";
}

/**
 * 归一化一条磁力链接：去掉 HTML 实体与尾部标点、校验至少有非空 xt。
 * 返回可直接交给迅雷的链接；不是磁力链接时返回 null。
 */
export function normalizeMagnetLink(value) {
  const decoded = decodeMagnetEntities(value).trim();
  if (!decoded) return null;
  const link = decoded.replace(/^magnet:/iu, "magnet:").replace(trailingMagnetPunctuation, "");
  if (!/^magnet:\?/u.test(link)) return null;
  const queryIndex = link.indexOf("?");
  if (queryIndex === -1) return null;
  const params = new URLSearchParams(link.slice(queryIndex + 1));
  if (!readMagnetInfoHash(params)) return null;
  return link;
}

/**
 * 给界面用的磁力链接摘要：`dn` 是展示名，`infoHash` 只用于去重/短标识。
 * 完整链接仍保留在 `magnetUrl`，拉起迅雷时原样传递。
 */
export function describeMagnetLink(value) {
  const magnetUrl = normalizeMagnetLink(value);
  if (!magnetUrl) return null;
  const params = new URLSearchParams(magnetUrl.slice(magnetUrl.indexOf("?") + 1));
  return {
    magnetUrl,
    infoHash: readMagnetInfoHash(params),
    displayName: sanitizeDisplayName(params.get("dn")),
  };
}

/**
 * 从任意剪贴板文本里提取磁力链接：按首次出现顺序返回，同一 info hash 只留第一条。
 * 解析失败/重复的条目直接跳过，不把不可下载的文本交给服务端。
 */
export function extractMagnetLinksFromText(text) {
  const source = decodeMagnetEntities(text);
  const links = [];
  const seen = new Set();
  for (const match of source.matchAll(magnetLinkPattern)) {
    const candidate = describeMagnetLink(match[0]);
    if (!candidate) continue;
    const key = candidate.infoHash.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(candidate.magnetUrl);
  }
  return links;
}

/** `extractMagnetLinksFromText` 的富版本：手动粘贴框需要展示识别到的任务名。 */
export function parseMagnetLinks(text) {
  return extractMagnetLinksFromText(text)
    .map((link) => describeMagnetLink(link))
    .filter(Boolean);
}

// ── thunder:// 解码 ────────────────────────────────────────────────
//
// 迅雷分享出来的链接大量是 `thunder://` + base64(`AA` + 原始 URL + `ZZ`)。
// 编码方向在服务端（`server/thunderMagnetLauncher.mjs` 的 createThunderProtocolUrl），
// 这里补对称的解码，供首页搜索框识别粘贴内容。纯字符串处理，不读 DOM / 剪贴板。

const thunderLinkPattern = /thunder:\/\/[A-Za-z0-9+/=_-]+/giu;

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
 * 返回 `{ ok: true, decodedUrl, magnetUrl }` 或带 `reason/message` 的失败。
 * `magnetUrl` 为空表示解码成功但里面不是磁力地址（例如 http 直链）——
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
      .replace(trailingMagnetPunctuation, "")
      .replace(/\s+/gu, "");
    let decoded = decodeThunderPayload(payload);
    if (!decoded) {
      return { ok: false, reason: "invalid", message: "不是有效的迅雷链接。" };
    }
    // 只处理“整条 URL 被 URL 编码”的分享形式（`thunder%3A%2F%2F…`）。
    // 磁力链接自己的 `dn`/`tr` 参数里的 `%5B`、`%3A` 是合法编码，不能整段解掉。
    if (!/^[a-z][a-z0-9+.-]*:/iu.test(decoded) && /%[0-9a-f]{2}/iu.test(decoded)) {
      try {
        const unescaped = decodeURIComponent(decoded);
        if (unescaped) decoded = unescaped;
      } catch {
        // 保留原解码结果：有些链接的 `%` 是正文的一部分。
      }
    }
    decodedUrl = decoded;
    if (/^thunder:\/\//iu.test(decoded)) {
      candidate = decoded;
      continue;
    }
    const magnetUrl = normalizeMagnetLink(decoded);
    return {
      ok: true,
      decodedUrl,
      magnetUrl,
      ...(magnetUrl ? {} : { reason: "not-magnet", message: "迅雷链接里不是磁力地址。" }),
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
  const source = decodeMagnetEntities(text);
  const results = [];
  for (const match of source.matchAll(thunderLinkPattern)) {
    const raw = match[0];
    results.push({ raw, ...parseThunderProtocolLink(raw) });
  }
  return results;
}
