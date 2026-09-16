import type {
  ActorTagDefinitionStore,
  HiddenVideoTag,
  RecentVideoTag,
  VideoTagStore,
} from "./playerTypes";
import { normalizeTagKey } from "./tagUtils";

/**
 * 标签管理（重命名 / 删除）的纯逻辑。
 *
 * 两件事的口径不同，由需求决定：
 * - 重命名是真改：把库里所有影片的这个标签就地换成新名字（同名标签自动合并，不产生重复）。
 * - 删除是软删除：只往隐藏清单里写一条，影片的 videoTags、播放时长、进度等数据一律不动，
 *   所有展示/统计/搜索口径按隐藏清单过滤；随时可以原样恢复。
 */

/** 隐藏清单上限（防脏数据无限膨胀）；与 playerStorage 的解析口径共用同一个常量。 */
export const maxHiddenVideoTags = 500;
/** 重命名后的标签名长度上限。 */
export const maxManagedTagLength = 120;

export type TagManagerEntry = {
  key: string;
  label: string;
  /** 使用该标签的影片数（全库口径，不分媒体模式）。 */
  videoCount: number;
  isHidden: boolean;
  /** 隐藏时间；未隐藏时为 null。 */
  hiddenAt: number | null;
  /**
   * 演员标签（actorTagDefinitions 里登记过的名字）：它其实是演员身份的载体，
   * 改名/隐藏会让影片的演员归属失效，所以这里只列出来说明，不提供操作。
   */
  isActorTag: boolean;
};

export function createHiddenTagKeySet(hiddenTags: readonly HiddenVideoTag[] | undefined) {
  return new Set((hiddenTags ?? []).map((entry) => entry.key).filter(Boolean));
}

/**
 * 按隐藏清单过滤用户标签。
 * 没有隐藏项时原样返回同一个对象：避免给 memo 依赖换身份，白白触发全库重算。
 */
export function filterHiddenVideoTags(videoTags: VideoTagStore, hiddenKeys: ReadonlySet<string>) {
  if (!hiddenKeys.size) return videoTags;
  const next: VideoTagStore = {};
  let changed = false;
  Object.entries(videoTags).forEach(([videoId, tags]) => {
    const visibleTags = tags.filter((tag) => !hiddenKeys.has(normalizeTagKey(tag)));
    if (visibleTags.length !== tags.length) changed = true;
    if (visibleTags.length) next[videoId] = visibleTags;
  });
  return changed ? next : videoTags;
}

function normalizeTagLabel(label: string) {
  return label.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/** 标签管理清单：全库标签使用量 ∪ 隐藏清单（隐藏但已无影片使用的标签也要能恢复）。 */
export function createTagManagerEntries(input: {
  videoTags: VideoTagStore;
  hiddenTags?: readonly HiddenVideoTag[];
  actorTagDefinitions?: ActorTagDefinitionStore;
}): TagManagerEntry[] {
  const actorTagKeys = new Set(Object.keys(input.actorTagDefinitions ?? {}));
  const entriesByKey = new Map<string, TagManagerEntry>();
  Object.values(input.videoTags).forEach((tags) => {
    const seenKeys = new Set<string>();
    tags.forEach((tag) => {
      const label = tag.trim();
      const key = normalizeTagKey(label);
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      const existing = entriesByKey.get(key);
      if (existing) {
        existing.videoCount += 1;
        return;
      }
      entriesByKey.set(key, {
        key,
        label,
        videoCount: 1,
        isHidden: false,
        hiddenAt: null,
        isActorTag: actorTagKeys.has(key),
      });
    });
  });

  (input.hiddenTags ?? []).forEach((hidden) => {
    const existing = entriesByKey.get(hidden.key);
    if (existing) {
      existing.isHidden = true;
      existing.hiddenAt = hidden.hiddenAt || null;
      return;
    }
    entriesByKey.set(hidden.key, {
      key: hidden.key,
      label: hidden.label,
      videoCount: 0,
      isHidden: true,
      hiddenAt: hidden.hiddenAt || null,
      isActorTag: actorTagKeys.has(hidden.key),
    });
  });

  return Array.from(entriesByKey.values()).sort((a, b) =>
    Number(a.isHidden) - Number(b.isHidden)
    || b.videoCount - a.videoCount
    || a.label.localeCompare(b.label, "zh-Hans-CN", { numeric: true }),
  );
}

/**
 * 全库重命名一个标签。
 * 同一部影片里如果已经有目标标签，就去重合并（不会出现两个同名标签）。
 */
export function renameVideoTag(input: {
  videoTags: VideoTagStore;
  fromKey: string;
  toLabel: string;
}) {
  const nextLabel = normalizeTagLabel(input.toLabel);
  const toKey = normalizeTagKey(nextLabel);
  const affectedVideoIds: string[] = [];
  let mergedVideoCount = 0;
  if (!input.fromKey || !toKey || toKey === input.fromKey) {
    return { videoTags: input.videoTags, affectedVideoIds, mergedVideoCount, nextLabel, toKey };
  }

  const nextVideoTags: VideoTagStore = { ...input.videoTags };
  Object.entries(input.videoTags).forEach(([videoId, tags]) => {
    const fromIndex = tags.findIndex((tag) => normalizeTagKey(tag) === input.fromKey);
    if (fromIndex < 0) return;
    const seenKeys = new Set(tags.map(normalizeTagKey));
    const hasTarget = seenKeys.has(toKey);
    if (hasTarget) {
      // 目标标签已存在：删掉旧标签即完成合并。
      nextVideoTags[videoId] = tags.filter((tag) => normalizeTagKey(tag) !== input.fromKey);
      mergedVideoCount += 1;
    } else {
      nextVideoTags[videoId] = tags.map((tag, index) => (index === fromIndex ? nextLabel : tag));
    }
    affectedVideoIds.push(videoId);
  });

  return {
    videoTags: affectedVideoIds.length ? nextVideoTags : input.videoTags,
    affectedVideoIds,
    mergedVideoCount,
    nextLabel,
    toKey,
  };
}

/** 隐藏一个标签（软删除）。重复隐藏只更新显示名与时间。 */
export function hideVideoTag(
  hiddenTags: readonly HiddenVideoTag[],
  tag: { key: string; label: string },
  hiddenAt = Date.now(),
): HiddenVideoTag[] {
  const label = normalizeTagLabel(tag.label);
  const key = tag.key || normalizeTagKey(label);
  if (!key || !label) return [...hiddenTags];
  return [
    { key, label, hiddenAt },
    ...hiddenTags.filter((entry) => entry.key !== key),
  ].slice(0, maxHiddenVideoTags);
}

/** 恢复一个或多个被隐藏的标签。 */
export function restoreVideoTags(hiddenTags: readonly HiddenVideoTag[], keys: readonly string[]): HiddenVideoTag[] {
  const restoreKeys = new Set(keys.filter(Boolean));
  if (!restoreKeys.size) return [...hiddenTags];
  return hiddenTags.filter((entry) => !restoreKeys.has(entry.key));
}

/** 重命名后同步"最近使用标签"，否则快捷添加里会重新冒出旧名字。 */
export function renameRecentVideoTags(
  recentTags: readonly RecentVideoTag[],
  fromKey: string,
  toLabel: string,
): RecentVideoTag[] {
  const nextLabel = normalizeTagLabel(toLabel);
  const toKey = normalizeTagKey(nextLabel);
  if (!fromKey || !toKey) return [...recentTags];
  const seenKeys = new Set<string>();
  return recentTags.flatMap((entry) => {
    const key = entry.key === fromKey ? toKey : entry.key;
    const label = entry.key === fromKey ? nextLabel : entry.label;
    if (!key || seenKeys.has(key)) return [];
    seenKeys.add(key);
    return [{ key, label, usedAt: entry.usedAt }];
  });
}
