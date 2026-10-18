import { addActorProfile } from "./actorUtils";
import type { ActorProfileStore, VideoActorOverrideStore } from "./playerTypes";

export type BatchActorAssignment = {
  profiles: ActorProfileStore;
  overrides: VideoActorOverrideStore;
  /** 真正写入了人工名单的影片 id（去重后）。为空时调用方不应持久化。 */
  assignedVideoIds: string[];
  actorIds: string[];
};

/**
 * 待归档片目的批量指定：把多部影片一次归到同一位演员名下。
 *
 * 只写人工覆盖（`videoActorOverrides`），不动影片标签与 NFO 解析结果——
 * 批量操作是"纠正"，不是"改写原始元数据"。已有的人工名单会被覆盖成这一位，
 * 未选中的影片保持原样。
 *
 * 没有有效演员时返回空结果且不产生覆盖：否则会给选中的影片写一条
 * `actorIds: []` 的手动记录，看起来像"已整理"但实际仍是无演员影片。
 */
export function buildBatchActorAssignment(input: {
  videoIds: readonly string[];
  profiles: ActorProfileStore;
  overrides: VideoActorOverrideStore;
  actorIds: readonly string[];
  newActorName?: string;
  now?: number;
}): BatchActorAssignment {
  const now = input.now ?? Date.now();
  const videoIds = Array.from(new Set(input.videoIds.filter(Boolean)));
  let profiles = input.profiles;
  const actorIds = input.actorIds.filter((actorId) => Boolean(profiles[actorId]));
  const newActorName = input.newActorName?.trim();
  if (newActorName) {
    const created = addActorProfile(profiles, newActorName, now);
    profiles = created.profiles;
    if (created.actorId && !actorIds.includes(created.actorId)) actorIds.push(created.actorId);
  }
  const uniqueActorIds = Array.from(new Set(actorIds));
  if (!uniqueActorIds.length || !videoIds.length) {
    return { profiles: input.profiles, overrides: input.overrides, assignedVideoIds: [], actorIds: [] };
  }
  const overrides: VideoActorOverrideStore = { ...input.overrides };
  videoIds.forEach((videoId) => {
    overrides[videoId] = { actorIds: uniqueActorIds, updatedAt: now };
  });
  return { profiles, overrides, assignedVideoIds: videoIds, actorIds: uniqueActorIds };
}
