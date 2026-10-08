/**
 * 前后端共用的身份口径（审计文档 C-2 / C-3 / D-B1 / D-B3 / D-B4）。
 *
 * 这些函数决定"两个东西是不是同一个"：
 * - `normalizeTagKey` 决定标签身份（合并、统计、搜索排除都用它）；
 * - `createGlobalVideoId` / `parseGlobalVideoId` 决定影片身份（播放进度、标签、收藏全挂在它上面）。
 *
 * 它们以前在 `src/` 与 `server/` 各写一份，只靠注释约定同步：改一侧忘了另一侧，
 * id 就不再匹配，用户会看到"进度/标签/收藏全丢"。所以本体只放在这里，两侧做薄包装。
 *
 * 纯 JS、无框架与 `node:` 依赖。
 */

/**
 * 标签/演员身份键：NFKC 归一 + 小写 + 去掉全部空白与标点符号。
 * 前端另有一层 Map 缓存（大媒体库上会反复算同一个标签），缓存留在调用方，这里保持纯函数。
 */
export function normalizeTagKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

/**
 * 全局影片 id：`mediaRootId|relativePath|size|lastModified`。
 * 只有带 mediaRootId 才能区分 `F:\学习资料` 与 `G:\学习资料` 里的同名文件。
 */
export function createGlobalVideoId(mediaRootId, relativePath, size, lastModified) {
  return `${mediaRootId}|${relativePath}|${size}|${lastModified}`;
}

/** 全局影片 id 的形态校验（服务端在收到客户端提交的 id 时用它）。 */
export const globalVideoIdPattern = /^[^|]+\|.+\|-?\d+(?:\.\d+)?\|-?\d+(?:\.\d+)?$/;

export function isGlobalVideoId(value) {
  return typeof value === "string" && globalVideoIdPattern.test(value);
}

/**
 * 解析全局影片 id；不符合形态时返回 `null`。
 * 从右往左找分隔符：relativePath 本身可以包含 `|`，只有最后两个是 size/lastModified。
 */
export function parseGlobalVideoId(value) {
  if (typeof value !== "string") return null;
  const firstSeparator = value.indexOf("|");
  const lastSeparator = value.lastIndexOf("|");
  if (firstSeparator <= 0 || lastSeparator <= firstSeparator) return null;
  const sizeSeparator = value.lastIndexOf("|", lastSeparator - 1);
  if (sizeSeparator <= firstSeparator) return null;

  const mediaRootId = value.slice(0, firstSeparator);
  const relativePath = value.slice(firstSeparator + 1, sizeSeparator);
  const size = Number(value.slice(sizeSeparator + 1, lastSeparator));
  const lastModified = Number(value.slice(lastSeparator + 1));
  if (!mediaRootId || !relativePath || !Number.isFinite(size) || !Number.isFinite(lastModified)) return null;
  return { mediaRootId, relativePath, size, lastModified };
}
