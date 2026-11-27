/**
 * 播放器顶栏标题的复制口径（唯一实现）。
 *
 * 顶栏那块文字显示的是 `relativePath`（口径见 `src/topBarFallbackText.ts`），点击标题默认复制的是
 * 文件名里识别出的番号（口径见 `src/videoAvidCore.mjs`）。同一块文字要能按三种粒度复制：
 * 完整标题原文、去掉番号后的标题、纯番号。三份文本都只在这里算一次，顶栏右键菜单与命令面板
 * 共用同一份结果，避免"菜单里的去番号版"和"命令面板里的去番号版"各写一条正则。
 *
 * 纯字符串模块：不引入 DOM / Node / React。
 */
import { extractFilenameAvid } from "./videoAvidCore.mjs";

/** 标题里出现的分隔符（半角 + 全角）：去番号后要连着一起清掉，不然会留下孤零零的 `-` 或 `·`。 */
const TITLE_SEPARATOR_PATTERN = /[\s\u3000._\-－—–·・|/,;:]+/u;
const LEADING_SEPARATOR_PATTERN = /^[\s\u3000._\-－—–·・|/,;:]+/u;
const TRAILING_SEPARATOR_PATTERN = /[\s\u3000._\-－—–·・|/,;:]+$/u;
/** 番号两侧可能是空格、点、下划线、连字符，也可能是全角连字符。 */
const AVID_BODY_SEPARATOR = "[\\s\\u3000._\\-－—–·・]+";
const EMPTY_BRACKET_PATTERN = /\[\s*\]|【\s*】|\(\s*\)|（\s*）|〔\s*〕|《\s*》/gu;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * 把番号拆成"字母段 / 数字段"，段之间放宽成任意分隔符：
 * `ABP-123`、`abp_123`、`ABP 123`、`ABP-123C` 都要能删干净。
 * 返回 null 表示这个番号没有可用的字符段（调用方据此退化成"原样返回"）。
 */
function createAvidStripPattern(avid) {
  const chunks = String(avid ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter(Boolean);
  if (!chunks.length) return null;
  const body = chunks.map(escapeRegExp).join(AVID_BODY_SEPARATOR);
  // 番号后面可能粘着 1~2 个字母后缀（`ABP-123C`、`MXGS-846UC`），它们属于番号本体。
  return new RegExp(`(^|[^A-Za-z0-9])${body}(?:[A-Z]{1,2}(?![A-Z]))?(?=$|[^A-Za-z0-9])`, "giu");
}

function removeAvidToken(text, avid) {
  const pattern = createAvidStripPattern(avid);
  if (!pattern) return text;
  const replaced = text.replace(pattern, "$1");
  if (replaced !== text) return replaced;
  // 全角写法（`ＡＢＰ－１２３`）在原文里过不了上面的 ASCII 正则：按 NFKC 归一后再试一次。
  // 这条兜底只在真的识别不到时才跑，正常标题不会被归一化改写。
  const normalized = text.normalize("NFKC");
  if (normalized === text) return text;
  return normalized.replace(pattern, "$1");
}

/** 去番号后收拾残局：空括号、行首行尾的悬挂分隔符、被拆成双份的空格。 */
function cleanupTitleText(text) {
  return text
    .replace(EMPTY_BRACKET_PATTERN, " ")
    .replace(TITLE_SEPARATOR_PATTERN, " ")
    .replace(LEADING_SEPARATOR_PATTERN, "")
    .replace(TRAILING_SEPARATOR_PATTERN, "")
    .trim();
}

/**
 * 从标题里去掉番号。识别不到番号、或删完什么都不剩时，调用方应看 `canCopyWithoutAvid`：
 * 空结果不当作"可用副本"，否则菜单里会出现一个点了只会复制空串的条目。
 */
export function stripAvidFromTitle(title, avid) {
  const text = String(title ?? "");
  if (!text.trim()) return "";
  if (!String(avid ?? "").trim()) return cleanupTitleText(text);
  return cleanupTitleText(removeAvidToken(text, avid));
}

/**
 * 顶栏标题的三种复制文本。
 *
 * `filename` 用来看番号（与点击标题的既有口径一致）；`title` 是屏幕上正在显示的那段文字。
 * 标题里也可能带番号（例如路径里就含番号），所以文件名没识别到时再拿标题兜一次。
 */
export function buildPlayerTitleCopyTargets({ title, filename } = {}) {
  const full = String(title ?? "").trim();
  const avid = extractFilenameAvid(filename ?? "") ?? extractFilenameAvid(full) ?? "";
  const withoutAvid = avid ? stripAvidFromTitle(full, avid) : full;
  return {
    full,
    withoutAvid,
    avid,
    hasAvid: Boolean(avid),
    canCopyWithoutAvid: Boolean(avid) && Boolean(withoutAvid) && withoutAvid !== full,
    canCopyFull: Boolean(full),
  };
}

/** 按粒度取要写入剪贴板的文本。 */
export function resolvePlayerTitleCopyText(targets, part) {
  if (part === "avid") return targets?.avid ?? "";
  if (part === "withoutAvid") return targets?.withoutAvid ?? "";
  return targets?.full ?? "";
}

/** 提示条只放得下一行：完整文本照进剪贴板，提示里给截断版。 */
export function shortenForNotice(text, maxLength = 32) {
  const value = String(text ?? "");
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(1, maxLength - 1))}…`;
}

/** 顶栏菜单与命令面板共用的成功提示文案；番号那条沿用原来的"已复制番号：…"。 */
export function createPlayerTitleCopyMessage(targets, part) {
  const text = resolvePlayerTitleCopyText(targets, part);
  if (part === "avid") return `已复制番号：${text}`;
  const label = part === "withoutAvid" ? "标题（去番号）" : "标题";
  return `已复制${label}：${shortenForNotice(text)}`;
}
