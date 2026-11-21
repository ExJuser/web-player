/**
 * 前后端共用的 FNV-1a 哈希（审计文档 C-1 / D-B5）。
 *
 * 这个算法以前在 10 个文件里各写一遍（src 8 份、server 2 份）。它算出来的值是**持久化身份**的
 * 一部分——媒体库 id、看图库 id 都用它——所以两侧必须逐字节一致，不允许"看起来一样"。
 * 这里只保留真正需要的几个变体，并且统一按 UTF-16 码元遍历（`charCodeAt` 逐下标），
 * 不在实现之间混用码点口径。
 */

/** FNV-1a（码元遍历），返回无符号 32 位整数。 */
export function fnv1aNumber(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** FNV-1a（码元遍历），返回 36 进制字符串；媒体库 id / 版本分组 id 用这个。 */
export function fnv1aBase36(value) {
  return fnv1aNumber(value).toString(36);
}

/** FNV-1a，但初始值先用 seed 异或（同一批数据的"换个顺序"用）。 */
export function fnv1aNumberSeeded(value, seed) {
  let hash = 2166136261 ^ (Number(seed) || 0);
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

