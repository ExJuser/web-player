/**
 * 番号提取的唯一实现（前后端共用）。
 *
 * 原先这段逻辑只在 `src/playerSeriesUtils.ts` 里，只有浏览器拿得到；迅雷下载监测在服务端
 * 判断"这个待下载影片是不是已经在库里"时也要用同一口径，否则同一个文件在播放列表能分组、
 * 在后台任务里却认不出番号。两边各写一份必然漂移，所以把纯字符串口径搬到 .mjs，
 * TS 侧只做再导出（类型见 `videoAvidCore.d.mts`）。不要在这里引入任何 DOM / Node API。
 */

const ignoredIdPatterns = [
  /(144|240|360|480|720|1080)P/giu,
  /[24]K/giu,
  /\w{3,10}\.(?:COM|NET|APP|XYZ)/giu,
  /CARIB(?:BEANCOM)?/giu,
  /[^A-Z\d](?:F?HD|LT)[^A-Z\d]/giu,
  // 编码/封装标记：`HEVC-10bit`、`X264-10bit_AAC` 里的 `HEVC-10` 会被当成番号，
  // 抹掉标记后剩下的 `-10BIT` 不再构成"字母 + 分隔符 + 数字"，番号与分组键一起消失。
  /\b(?:HEVC|AVC|X264|X265|H264|H265)\b/giu,
];

/**
 * "厂牌即番号"的编号体系：号码本身就是作品身份，没有"系列前缀 + 集号"层级。
 * 这类番号的分组键直接取厂牌名（见 playerSeriesUtils 的 extractFilenameSeriesCode）。
 * pattern 只跑在去掉画质/编码噪声后的 normalized 上，捕获组必须是号码本体。
 */
const brandAvidPatterns = [
  { brand: "FC2", pattern: /FC2[^A-Z\d]{0,5}(?:PPV[^A-Z\d]{0,5})?(\d{5,7})/u },
  // HEYZO 同时存在 `HEYZO-1234`、`heyzo_1234`、`HEYZO 1234`、`3xplanet-heyzo1234` 等写法，
  // 分隔符可有可无；数字后要求非数字边界，避免把 `HEYZO123456` 之类误当番号。
  { brand: "HEYZO", pattern: /HEYZO[\s._-]*(\d{3,5})(?=$|[^0-9])/u },
];

/** 取路径的最后一段再去掉扩展名；与 `src/mediaPathUtils.ts` 的 baseNameWithoutExtension 同口径。 */
export function baseNameWithoutExtension(name) {
  const fileName = String(name ?? "").split(/[\\/]/).pop() || String(name ?? "");
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex >= 0 ? fileName.slice(0, dotIndex) : fileName;
}

/**
 * 番号里的数字必须是独立 token。`HEVC-10bit`、`YYDM-11FANS` 的数字后面还粘着 bit/fans 这类技术词，
 * 它们是编码标记和字幕组标记，不是番号；数字后跟 1~2 个字母的写法（`ABP-123C`、`MXGS-846UC`）仍算番号。
 * 在原始文件名里找不到"前缀 + 数字"时返回 true，宁可保留也不误杀。
 */
function hasStandaloneAvidNumber(avid, original) {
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

function resolveFilenameAvid(name) {
  // 先做 NFKC 归一：全角输入（`ＡＢＰ－１２３`、复制粘贴常见）在下面这些只看 ASCII 的
  // 正则里永远匹配不上，而后面的 normalizeAvidKey 又会把它折成 `ABP-123`，
  // 结果是"比较键认得、番号提取认不得"这种自相矛盾的状态。
  const original = baseNameWithoutExtension(name).normalize("NFKC").toUpperCase();
  const normalized = ignoredIdPatterns.reduce((value, pattern) => value.replace(pattern, " "), original);
  const search = (pattern, format = (match) => match[0]) => {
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

/** 按 JavSP avid.py 的优先级从文件名提取完整番号；识别不出时返回 null。 */
export function extractFilenameAvid(name) {
  const avid = resolveFilenameAvid(name);
  if (!avid) return null;
  return hasStandaloneAvidNumber(avid, baseNameWithoutExtension(name).normalize("NFKC").toUpperCase()) ? avid : null;
}

/**
 * 番号的比较键：大小写、分隔符与全角写法都不该让同一个番号变成两个。
 * `ABP-123` / `abp_123` / `ＡＢＰ－１２３` 归一后必须相等，否则"库里已有"永远匹配不上。
 */
export function normalizeAvidKey(name) {
  const avid = extractFilenameAvid(name);
  if (!avid) return null;
  return avid
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}
