export const exploreUsageStorageKey = "local-web-player-explore-usage";
/** 记录后广播：概览里的"本周探索"不用轮询，事件到就重读。 */
export const exploreUsageEventName = "local-web-player:explore-usage";
export const exploreUsageRetentionDays = 30;

export const exploreUsageKinds = [
  "actorViewOpened",
  "actorCardOpened",
  "actorVideoOpened",
  "actorRandomOpened",
  "actorShuffle",
  "actorTagFiltered",
  "actorBatchAssignments",
  "actorBatchVideos",
] as const;

export type ExploreUsageKind = (typeof exploreUsageKinds)[number];
export type ExploreUsageCounters = Record<ExploreUsageKind, number>;

export type ExploreUsageDay = {
  date: string;
  counters: ExploreUsageCounters;
};

export type ExploreUsageStore = {
  version: 1;
  updatedAt: number;
  days: Record<string, ExploreUsageDay>;
};

export type ExploreUsageSummary = {
  hasActivity: boolean;
  activeDays: number;
  viewOpened: number;
  cardOpened: number;
  videoOpened: number;
  randomOpened: number;
  shuffleCount: number;
  tagFiltered: number;
  batchAssignments: number;
  batchVideos: number;
};

const dayMs = 24 * 60 * 60 * 1000;

export function createEmptyExploreUsageCounters(): ExploreUsageCounters {
  return {
    actorViewOpened: 0,
    actorCardOpened: 0,
    actorVideoOpened: 0,
    actorRandomOpened: 0,
    actorShuffle: 0,
    actorTagFiltered: 0,
    actorBatchAssignments: 0,
    actorBatchVideos: 0,
  };
}

export function createExploreUsageDateKey(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function createEmptyStore(): ExploreUsageStore {
  return { version: 1, updatedAt: 0, days: {} };
}

/**
 * 只做本地聚合计数：不记片名、演员名、时间点，也不上传。
 * 目的只有一个——回答"这几轮改版有没有让人更愿意用演员视图"。
 */
export function parseExploreUsageStore(raw: unknown): ExploreUsageStore {
  if (!raw || typeof raw !== "object") return createEmptyStore();
  const source = raw as { updatedAt?: unknown; days?: unknown };
  const days: Record<string, ExploreUsageDay> = {};
  if (!source.days || typeof source.days !== "object") return createEmptyStore();
  for (const [date, value] of Object.entries(source.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !value || typeof value !== "object") continue;
    const counters = createEmptyExploreUsageCounters();
    const sourceCounters = (value as { counters?: unknown }).counters;
    if (sourceCounters && typeof sourceCounters === "object") {
      for (const kind of exploreUsageKinds) {
        const count = Number((sourceCounters as Record<string, unknown>)[kind]);
        if (Number.isFinite(count) && count > 0) counters[kind] = Math.floor(count);
      }
    }
    days[date] = { date, counters };
  }
  const updatedAt = Number(source.updatedAt);
  return { version: 1, updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0, days };
}

export function addExploreUsage(
  store: ExploreUsageStore,
  kind: ExploreUsageKind,
  amount = 1,
  now = Date.now(),
): ExploreUsageStore {
  const normalizedAmount = Math.max(0, Math.floor(amount));
  if (!normalizedAmount) return store;
  const date = createExploreUsageDateKey(now);
  const current = store.days[date] ?? { date, counters: createEmptyExploreUsageCounters() };
  const counters = {
    ...current.counters,
    [kind]: Math.max(0, Math.floor((current.counters[kind] ?? 0) + normalizedAmount)),
  };
  const days = { ...store.days, [date]: { date, counters } };
  // 只保留最近 N 天：这是使用率指标，不是长期档案。
  const keptDates = Object.keys(days).sort().slice(-exploreUsageRetentionDays);
  return {
    version: 1,
    updatedAt: now,
    days: Object.fromEntries(keptDates.map((key) => [key, days[key]])),
  };
}

export function summarizeExploreUsage(store: ExploreUsageStore, now = Date.now(), days = 7): ExploreUsageSummary {
  const windowDays = Math.max(1, Math.floor(days));
  const startKey = createExploreUsageDateKey(now - (windowDays - 1) * dayMs);
  const endKey = createExploreUsageDateKey(now);
  const summary: ExploreUsageSummary = {
    hasActivity: false,
    activeDays: 0,
    viewOpened: 0,
    cardOpened: 0,
    videoOpened: 0,
    randomOpened: 0,
    shuffleCount: 0,
    tagFiltered: 0,
    batchAssignments: 0,
    batchVideos: 0,
  };
  for (const [date, day] of Object.entries(store.days)) {
    if (date < startKey || date > endKey) continue;
    const counters = day.counters;
    const total = exploreUsageKinds.reduce((sum, kind) => sum + counters[kind], 0);
    if (!total) continue;
    summary.activeDays += 1;
    summary.viewOpened += counters.actorViewOpened;
    summary.cardOpened += counters.actorCardOpened;
    summary.videoOpened += counters.actorVideoOpened;
    summary.randomOpened += counters.actorRandomOpened;
    summary.shuffleCount += counters.actorShuffle;
    summary.tagFiltered += counters.actorTagFiltered;
    summary.batchAssignments += counters.actorBatchAssignments;
    summary.batchVideos += counters.actorBatchVideos;
  }
  summary.hasActivity = summary.activeDays > 0;
  return summary;
}

function browserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readExploreUsageStore(storage: Storage | null = browserStorage()): ExploreUsageStore {
  if (!storage) return createEmptyStore();
  try {
    return parseExploreUsageStore(JSON.parse(storage.getItem(exploreUsageStorageKey) ?? "null"));
  } catch {
    return createEmptyStore();
  }
}

export function writeExploreUsageStore(store: ExploreUsageStore, storage: Storage | null = browserStorage()) {
  try {
    storage?.setItem(exploreUsageStorageKey, JSON.stringify(store));
  } catch {
    // 隐私模式或配额满：统计失败不影响任何实际功能。
  }
}

export function recordExploreUsage(kind: ExploreUsageKind, amount = 1, now = Date.now()) {
  const next = addExploreUsage(readExploreUsageStore(), kind, amount, now);
  writeExploreUsageStore(next);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(exploreUsageEventName));
  return next;
}

export function clearExploreUsage(storage: Storage | null = browserStorage()) {
  try {
    storage?.removeItem(exploreUsageStorageKey);
  } catch {
    // 同上：清不掉也不影响功能。
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(exploreUsageEventName));
}

export function getExploreUsageCacheInfo(store: ExploreUsageStore = readExploreUsageStore()) {
  return {
    entries: Object.keys(store.days).length,
    updatedAt: store.updatedAt > 0 ? store.updatedAt : null,
  };
}
