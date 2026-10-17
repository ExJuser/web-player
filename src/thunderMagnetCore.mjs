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
