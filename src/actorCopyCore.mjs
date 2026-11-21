import { isMaleActorProfile } from "../shared/actorProfileMetadata.mjs";
import { normalizeActorKey } from "./actorNfoCore.mjs";

/**
 * 复制演员表的口径只有这一份：顶栏入口的摘要、弹窗筛选、复制文本都从这里取。
 *
 * 有的影片 NFO 会带几十位演员（解析上限 `maxActorsPerVideo` 是 100），
 * 所以任何"把演员名拼进顶栏/标题"的地方都必须先收窄，不能把整份名单铺出去。
 */

/** 每行一位：贴进搜索框、备忘录或表格时最稳。 */
export const actorCopyLineSeparator = "\n";
/** 一行以内用顿号：贴进单行输入框时不用再手动删换行。 */
export const actorCopyInlineSeparator = "、";
/** 演员多到这个数才值得出现筛选框，否则筛选框比名单本身还占地方。 */
export const actorCopyFilterThreshold = 8;
/** 顶栏提示里最多预览几位演员，避免 100 位演员撑出一条超长 tooltip。 */
export const actorCopyTitlePreviewLimit = 6;

/**
 * @typedef {"lines" | "inline"} ActorCopyMode
 */

/**
 * 去空白、按归一化 key 去重，但保留原始显示名与 NFO 里的顺序（通常主演在前）。
 * 返回新数组，调用方可以安全地当作渲染数据源。
 */
export function normalizeActorCopyNames(names) {
  const result = [];
  const seen = new Set();
  for (const value of names ?? []) {
    // 展示名保留原始大小写与全半角（NFO 里怎么写就怎么复制），只把连续空白压成一个空格；
    // 去重和筛选另走 normalizeActorKey 的归一化结果。
    const name = String(value ?? "").replace(/\s+/gu, " ").trim();
    if (!name) continue;
    const key = normalizeActorKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

/**
 * 顶栏演员入口的展示模型。
 * 多演员时只给"首位 + 剩余人数"，`title` 也只预览前几位：
 * 顶栏是固定高度的一行，演员再多也不能把入口撑开或把提示写成一张名单。
 */
export function createActorCopyEntryModel(names) {
  const list = normalizeActorCopyNames(names);
  const count = list.length;
  if (!count) {
    return {
      names: list,
      count: 0,
      isMulti: false,
      primaryName: "",
      extraCount: 0,
      title: "",
      ariaLabel: "",
    };
  }
  const primaryName = list[0];
  const extraCount = count - 1;
  if (!extraCount) {
    return {
      names: list,
      count,
      isMulti: false,
      primaryName,
      extraCount,
      title: `演员：${primaryName}\n点击复制演员名`,
      ariaLabel: `复制演员名：${primaryName}`,
    };
  }
  const preview = list.slice(0, actorCopyTitlePreviewLimit).join("、");
  const previewSuffix = count > actorCopyTitlePreviewLimit ? "…" : "";
  return {
    names: list,
    count,
    isMulti: true,
    primaryName,
    extraCount,
    title: `共 ${count} 位演员：${preview}${previewSuffix}\n点击查看演员表，可逐个复制`,
    ariaLabel: `查看演员表，共 ${count} 位演员`,
  };
}

/**
 * 复制用的文本：两种分隔方式在弹窗里是并列的两个动作，不靠调用方手写 join。
 * @param {unknown[]} names
 * @param {ActorCopyMode} [mode]
 */
export function joinActorNamesForCopy(names, mode = "lines") {
  const list = normalizeActorCopyNames(names);
  return list.join(mode === "inline" ? actorCopyInlineSeparator : actorCopyLineSeparator);
}

/** 筛选只按归一化后的包含关系匹配：大小写、全半角与多余空白都不影响结果。 */
export function filterActorCopyNames(names, query) {
  const list = normalizeActorCopyNames(names);
  const keyword = normalizeActorKey(query);
  if (!keyword) return list;
  return list.filter((name) => normalizeActorKey(name).includes(keyword));
}

export function shouldShowActorCopyFilter(count) {
  return Number(count) >= actorCopyFilterThreshold;
}

/**
 * 按演员档案的性别把复制名单拆成"其余演员"和"男演员"两组。
 *
 * 只有档案明确标成 male 的演员才进 `maleNames`；性别未知/缺失的留在 `names`，
 * 与演员视图"默认只隐藏明确男性"的口径一致。档案按归一化 key 对齐，
 * 名单里的显示名保持原样。
 *
 * @param {readonly unknown[] | null | undefined} names
 * @param {readonly { id?: string, name?: string, gender?: string }[] | null | undefined} [targets]
 * @returns {{ names: string[], maleNames: string[] }}
 */
export function partitionActorCopyNamesByGender(names, targets) {
  const genderByKey = new Map();
  for (const target of targets ?? []) {
    const key = normalizeActorKey(target?.name);
    if (!key || genderByKey.has(key)) continue;
    genderByKey.set(key, target?.gender);
  }
  const kept = [];
  const maleNames = [];
  for (const name of normalizeActorCopyNames(names)) {
    if (isMaleActorProfile({ gender: genderByKey.get(normalizeActorKey(name)) })) maleNames.push(name);
    else kept.push(name);
  }
  return { names: kept, maleNames };
}

/**
 * 把"演员名 → 档案 id"按归一化 key 对齐到名单顺序，名单里查不到档案的给 null。
 *
 * 弹窗的每一行都要能直接进对应演员的档案：只给第一位留出口会让名单里其他演员
 * 完全没有可达路径。显示名与档案名可能只差大小写/全半角/空白，所以两边都归一化。
 *
 * @param {readonly string[]} names
 * @param {readonly { id: string, name: string }[]} [targets]
 * @returns {(string | null)[]}
 */
export function resolveActorCopyArchiveIds(names, targets) {
  const idsByKey = new Map();
  for (const target of targets ?? []) {
    const id = String(target?.id ?? "").trim();
    const key = normalizeActorKey(target?.name);
    if (!id || !key || idsByKey.has(key)) continue;
    idsByKey.set(key, id);
  }
  return normalizeActorCopyNames(names).map((name) => idsByKey.get(normalizeActorKey(name)) ?? null);
}
