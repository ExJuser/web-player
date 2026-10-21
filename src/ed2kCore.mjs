/**
 * ed2k 链接解析的唯一实现（浏览器与服务端共用）。
 *
 * 只接受 `ed2k://|file|<文件名>|<字节数>|<32 位 MD4>|/` 这种“文件链接”：
 * `|server|` / `|serverlist|` 指向 eD2k 服务器，不是可交给下载器的文件，
 * 把它们当成任务交给迅雷只会得到一个没有文件名的空任务。
 *
 * AICH 参数（尾部 `h=…`）原样保留在链接里——迅雷认这条完整链接，重写反而可能丢字段。
 * 纯字符串处理，不读 DOM / 剪贴板 / 网络。
 */
import { decodeLinkEntities, linkTrailingPunctuation, sanitizeLinkDisplayName } from "./linkText.mjs";

/**
 * ed2k 文件链接的匹配源串（`thunderLinkCore` 合成多协议扫描时复用这一份）。
 *
 * eD2k 用 `|` 分隔字段，**文件名本身允许空格**；旧写法 `ed2k:\/\/[^\s<>"']+`
 * 会在文件名的第一个空格处截断，`ed2k://|file|www.98T.la@PRWF-017 小松空…`
 * 只留下没有体积/哈希的半截文本，随后被丢弃——搜索框于是把整条链接当成关键词，
 * 里面的 `|` 还被当成“或”操作符。这里按结构定位到 32 位 MD4，不再靠空白定界。
 */
export const ed2kFileLinkSource = String.raw`ed2k:\/\/\|file\|[^|\r\n]*\|\d+\|[0-9a-f]{32}(?:\|(?:h=[^|\r\n]*\|)?\/?)?`;
const ed2kLinkPattern = new RegExp(ed2kFileLinkSource, "giu");

function parseEd2kFileLink(link) {
  if (!/^ed2k:\/\/\|file\|/iu.test(link)) return null;
  // `ed2k://|file|name|size|hash|/` → ["ed2k://", "file", name, size, hash, "/"]
  const parts = link.split("|");
  if (parts.length < 5) return null;
  const fileName = String(parts[2] ?? "").trim();
  const sizeText = String(parts[3] ?? "");
  const fileHash = String(parts[4] ?? "");
  if (!fileName) return null;
  if (!/^\d+$/u.test(sizeText)) return null;
  const fileSize = Number(sizeText);
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) return null;
  // eD2k 的文件哈希是 MD4，固定 32 位十六进制；长度不对的链接交给迅雷只会静默无任务。
  if (!/^[0-9a-f]{32}$/iu.test(fileHash)) return null;
  return { fileName, fileSize, fileHash };
}

/** 归一化一条 ed2k 文件链接（去 HTML 实体、首尾空白与尾部标点）；非法返回 null。 */
export function normalizeEd2kLink(value) {
  const decoded = decodeLinkEntities(value).trim();
  if (!decoded) return null;
  const link = decoded.replace(linkTrailingPunctuation, "");
  return parseEd2kFileLink(link) ? link : null;
}

/**
 * 给界面用的 ed2k 摘要：文件名、字节数与文件哈希。
 * 与磁力不同，ed2k 在拉起前就有确定体积，查重时可以直接比大小。
 */
export function describeEd2kLink(value) {
  const ed2kUrl = normalizeEd2kLink(value);
  if (!ed2kUrl) return null;
  const parsed = parseEd2kFileLink(ed2kUrl);
  return {
    ed2kUrl,
    fileHash: parsed.fileHash.toLowerCase(),
    fileName: sanitizeLinkDisplayName(parsed.fileName),
    fileSize: parsed.fileSize,
  };
}

/** 从任意文本里提取 ed2k 文件链接：按出现顺序返回，同一文件哈希只留第一条。 */
export function extractEd2kLinksFromText(text) {
  const source = decodeLinkEntities(text);
  const links = [];
  const seen = new Set();
  for (const match of source.matchAll(ed2kLinkPattern)) {
    const candidate = describeEd2kLink(match[0]);
    if (!candidate) continue;
    if (seen.has(candidate.fileHash)) continue;
    seen.add(candidate.fileHash);
    links.push(candidate.ed2kUrl);
  }
  return links;
}

/** `extractEd2kLinksFromText` 的富版本：手动粘贴框需要展示识别到的任务名。 */
export function parseEd2kLinks(text) {
  return extractEd2kLinksFromText(text)
    .map((link) => describeEd2kLink(link))
    .filter(Boolean);
}
