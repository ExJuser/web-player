import { createWatchActivityKey } from "./watchActivityInsights";
import type { PersistedEmbeddedSubtitle, PlayerDataStore } from "./playerTypes";

/**
 * 旧数据（按相对路径 id 存的进度库）迁移到全局 id（审计文档 E-5）。
 *
 * 这段逻辑原先在 `App.tsx` 里写了两套：`importLegacyStoreForScannedRoot` 内 8 段同构循环，
 * `loadDirectoryMedia` 里又内联 3 段——只迁 progress / videoRatings / videoComments，
 * 却在同一段代码里把旧文件删掉。也就是说走这条路径时，收藏、标签、统计、观看记录、
 * 内嵌字幕是**直接丢**的（不是"暂时没迁"）。
 *
 * 现在按"每类 store 一条迁移规则"表驱动，两处共用同一份实现；新增一类 store 时只加一行规则。
 */

export type LegacyStoreMergeInput = {
  /** 当前已经攒出来的数据（合并目标；已有的值优先，不被旧数据覆盖）。 */
  baseStore: PlayerDataStore;
  legacyStore: PlayerDataStore;
  /** 旧 id → 全局 id。 */
  legacyToGlobalId: Map<string, string>;
};

export type LegacyStoreMergeResult = {
  store: PlayerDataStore;
  /** 是否真的迁移进来了东西：没有的话调用方不必保存（避免无意义写库）。 */
  didImport: boolean;
};

/**
 * 按 videoId 作 key 的四类 store。
 * `isMissing` 的口径必须逐类照旧：评分用 `=== undefined`（0 分是合法值，用 `!value` 会把它当成没有），
 * 其余三类沿用真假判断（空串/空对象都算"没有"）。
 */
const videoKeyedStores = {
  progress: (value: unknown) => !value,
  videoTags: (value: unknown) => !value,
  videoRatings: (value: unknown) => value === undefined,
  videoComments: (value: unknown) => !value,
} as const;

export function mergeLegacyPlayerDataStore({
  baseStore,
  legacyStore,
  legacyToGlobalId,
}: LegacyStoreMergeInput): LegacyStoreMergeResult {
  if (!legacyToGlobalId.size) return { store: baseStore, didImport: false };
  let didImport = false;
  const next: PlayerDataStore = { ...baseStore };

  // ① 按 videoId 作 key 的四类：同一套"legacyId → 全局 id，已有就不覆盖"
  for (const [storeName, isMissing] of Object.entries(videoKeyedStores) as Array<
    [keyof typeof videoKeyedStores, (value: unknown) => boolean]
  >) {
    const current = { ...(baseStore[storeName] as Record<string, unknown>) };
    for (const [legacyId, value] of Object.entries(legacyStore[storeName] ?? {})) {
      const globalId = legacyToGlobalId.get(legacyId);
      if (!globalId || !isMissing(current[globalId])) continue;
      current[globalId] = value;
      didImport = true;
    }
    (next as unknown as Record<string, unknown>)[storeName] = current;
  }

  // ② 收藏是一组 id，不是映射
  const favorites = new Set(baseStore.favorites);
  for (const legacyId of legacyStore.favorites ?? []) {
    const globalId = legacyToGlobalId.get(legacyId);
    if (!globalId || favorites.has(globalId)) continue;
    favorites.add(globalId);
    didImport = true;
  }
  next.favorites = Array.from(favorites);

  // ③ 统计按"统计键"存，键本身不是影片 id：照键合并，不做映射（与旧实现一致）
  const videoStats = { ...baseStore.videoStats };
  for (const [statsKey, stats] of Object.entries(legacyStore.videoStats ?? {})) {
    if (videoStats[statsKey]) continue;
    videoStats[statsKey] = stats;
    didImport = true;
  }
  next.videoStats = videoStats;

  // ④ 观看记录：key 由（日期 + 全局 id）重算，值里的 videoId 也要换成全局 id
  const watchActivity = { ...baseStore.watchActivity };
  for (const activity of Object.values(legacyStore.watchActivity ?? {})) {
    const globalId = legacyToGlobalId.get(activity.videoId);
    if (!globalId) continue;
    const key = createWatchActivityKey(activity.date, globalId);
    if (watchActivity[key]) continue;
    watchActivity[key] = { ...activity, videoId: globalId };
    didImport = true;
  }
  next.watchActivity = watchActivity;

  // ⑤ 内嵌字幕按（全局 id + 轨道号）去重
  const embeddedSubtitles: PersistedEmbeddedSubtitle[] = [...baseStore.embeddedSubtitles];
  const existingSubtitleKeys = new Set(
    embeddedSubtitles.map((subtitle) => `${subtitle.videoId}:${subtitle.embeddedTrack.streamIndex}`),
  );
  for (const subtitle of legacyStore.embeddedSubtitles ?? []) {
    const globalId = legacyToGlobalId.get(subtitle.videoId);
    if (!globalId) continue;
    const key = `${globalId}:${subtitle.embeddedTrack.streamIndex}`;
    if (existingSubtitleKeys.has(key)) continue;
    existingSubtitleKeys.add(key);
    embeddedSubtitles.push({ ...subtitle, videoId: globalId });
    didImport = true;
  }
  next.embeddedSubtitles = embeddedSubtitles;

  // ⑥ 标签合并决策：按 key 合并，不涉及影片 id
  const tagMergeDecisions = { ...baseStore.tagMergeDecisions, ...legacyStore.tagMergeDecisions };
  if (Object.keys(tagMergeDecisions).length !== Object.keys(baseStore.tagMergeDecisions).length) didImport = true;
  next.tagMergeDecisions = tagMergeDecisions;

  return { store: didImport ? next : baseStore, didImport };
}

/**
 * 旧数据里被迁移的 store 类别清单（给测试与文档用）：
 * 这个清单就是"新增一类 store 要补一行规则"的锚点。
 */
export const legacyMergedStoreKinds = [
  "progress",
  "videoTags",
  "videoRatings",
  "videoComments",
  "favorites",
  "videoStats",
  "watchActivity",
  "embeddedSubtitles",
  "tagMergeDecisions",
] as const;
