import { isUnknownActorName, normalizeActorKey } from "./actorNfoCore.mjs";
import type { ActorTagDefinitionStore } from "./playerTypes";
import { normalizeTagKey } from "./tagUtils";

/** 挂机副标题里的影片元信息上限：够认人即可，多出来的折成 +N，不让一行变成信息墙。 */
export const idleFilmMetaActorLimit = 2;
export const idleFilmMetaTagLimit = 3;

export type IdleFilmMeta = {
  /** 0 表示没有评分（不显示）。 */
  rating: number;
  actors: string[];
  hiddenActorCount: number;
  tags: string[];
  hiddenTagCount: number;
};

/**
 * 挂机当前片段的影片元信息（评分 / 演员 / 标签）。规则：
 * - 演员名被归入演员后就不算标签（与演员视图 `commonTags` 同口径），否则同一个名字会以演员和标签出现两次；
 * - "未知演员"这种占位名不进展示；
 * - 全部按归一化 key 去重，超出上限只计数，由 UI 折成 +N。
 */
export function buildIdleFilmMeta(input: {
  rating?: number | null;
  tags: readonly string[];
  actorNames: readonly string[];
  actorAliasIndex: ReadonlyMap<string, string>;
  actorTagDefinitions: ActorTagDefinitionStore;
}): IdleFilmMeta | null {
  const actors: string[] = [];
  const seenActorKeys = new Set<string>();
  input.actorNames.forEach((name) => {
    const label = name.trim();
    if (!label || isUnknownActorName(label)) return;
    const key = normalizeActorKey(label);
    if (seenActorKeys.has(key)) return;
    seenActorKeys.add(key);
    actors.push(label);
  });

  const tags: string[] = [];
  const seenTagKeys = new Set<string>();
  input.tags.forEach((tag) => {
    const label = String(tag ?? "").trim();
    if (!label) return;
    const key = normalizeTagKey(label);
    if (!key || seenTagKeys.has(key)) return;
    if (input.actorTagDefinitions[key] || input.actorAliasIndex.has(normalizeActorKey(label))) return;
    seenTagKeys.add(key);
    tags.push(label);
  });

  const rating = Number(input.rating) > 0 ? Number(input.rating) : 0;
  if (!rating && !actors.length && !tags.length) return null;
  return {
    rating,
    actors: actors.slice(0, idleFilmMetaActorLimit),
    hiddenActorCount: Math.max(0, actors.length - idleFilmMetaActorLimit),
    tags: tags.slice(0, idleFilmMetaTagLimit),
    hiddenTagCount: Math.max(0, tags.length - idleFilmMetaTagLimit),
  };
}

/** 悬浮提示用的完整口径：被截断的 +N 项在这里也能看到数量。 */
export function describeIdleFilmMeta(meta: IdleFilmMeta) {
  const parts: string[] = [];
  if (meta.rating) parts.push(`评分 ${meta.rating}`);
  if (meta.actors.length) parts.push(`演员 ${meta.actors.join("、")}${meta.hiddenActorCount ? ` 等 ${meta.actors.length + meta.hiddenActorCount} 人` : ""}`);
  if (meta.tags.length) parts.push(`标签 ${meta.tags.join(" · ")}${meta.hiddenTagCount ? ` 等 ${meta.tags.length + meta.hiddenTagCount} 个` : ""}`);
  return parts.join(" · ");
}
