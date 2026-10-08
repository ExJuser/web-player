/**
 * 前后端共用的 FNV-1a 哈希（审计文档 C-1 / D-B5）。
 *
 * 这个算法以前在 10 个文件里各写一遍（src 8 份、server 2 份）。它算出来的值是**持久化身份**的
 * 一部分——媒体库 id、看图库 id、版本关系分组 id 都用它——所以两侧必须逐字节一致，不允许"看起来一样"。
 * 这里只保留真正需要的几种变体，并且**刻意不合并**其中两种：
 *
 * - `fnv1aNumber` / `fnv1aBase36` 按 UTF-16 码元遍历（`charCodeAt` 逐下标），是仓库里绝大多数调用点的口径。
 * - `fnv1aNumberOverCodePoints` 按码点遍历（`for…of` + `charCodeAt(0)`）。对 BMP 之外的字符
 *   （emoji 等代理对）结果与前者不同，而刷片流的排序/轮换已经在用它的结果；合并会静默改变
 *   推荐顺序，所以两个口径都留着，但只在这一个文件里各写一次。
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

/**
 * FNV-1a（码点遍历）。与 `fnv1aNumber` 的差别只在 BMP 之外的字符上：
 * 代理对被当成一个"字符"、只取高位码元。刷片流的稳定排序/轮换一直用这个口径。
 */
export function fnv1aNumberOverCodePoints(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
