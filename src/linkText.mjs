/**
 * 链接文本的共用清洗（浏览器与服务端共用）。
 *
 * 从网页/剪贴板复制出来的链接常夹着 HTML 实体、控制字符和多余空白：
 * `&amp;`、Markdown 尾部括号、换行。磁力、ed2k、thunder:// 三条解析路径
 * 必须走同一份清洗，否则会出现“界面识别到了、服务端说不是链接”的矛盾。
 */

/** 还原最常见的 HTML 实体；只处理链接里会出现的字符，不引入 DOM 解析。 */
export function decodeLinkEntities(value) {
  return String(value ?? "")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&#0*39;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

/** 任务展示名：去掉控制字符并把连续空白折成单个空格。 */
export function sanitizeLinkDisplayName(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** 文本里的链接经常被括号/标点包住；只剥掉尾部这些，不动链接内部字符。 */
export const linkTrailingPunctuation = /[)\]}>.,;!?，。；！？、】）》」』]+$/u;
