import type { RecommendationFeedItem, RecommendationFeedResponse } from "./recommendationFeedClient";

/** 挂机队列目标段数：一轮的时长已经足够长，再堆没有意义。 */
export const idleQueueTarget = 120;
/**
 * 单次进入挂机的翻页上限。服务端 idle 流的候选总量是"影片数 × 轮数"（几百部就是几千个），
 * 而这里只收"当日没播过"的片段：挂得越久，被去重滤掉的越多，不设上限就会为了凑满目标段数
 * 一路翻到游标耗尽（几千个候选 = 上百次串行请求，每次都跑一遍服务端扫描 + 排序 + 状态统计）。
 */
export const idlePrefetchPageLimit = 15;

export const idleSegmentKey = (item: RecommendationFeedItem) => JSON.stringify([item.videoId, item.startTime, item.endTime]);
export function appendIdleItems(queue: RecommendationFeedItem[], items: RecommendationFeedItem[], limit = idleQueueTarget) {
  const keys = new Set(queue.map(idleSegmentKey));
  const result = [...queue];
  for (const item of items) {
    if (result.length >= limit) break;
    if (item.source === "fallback" || !Number.isFinite(item.startTime) || !Number.isFinite(item.endTime) || item.startTime < 0) continue;
    const endTime = item.duration > 0 ? Math.min(item.endTime, item.duration) : item.endTime;
    if (endTime <= item.startTime) continue;
    const normalized = { ...item, endTime };
    const key = idleSegmentKey(normalized);
    if (keys.has(key)) continue;
    keys.add(key);
    result.push(normalized);
  }
  return result;
}
export function remainingIdleSeconds(queue: RecommendationFeedItem[], index: number, currentTime: number) {
  return queue.slice(index).reduce((sum, item, offset) => sum + Math.max(0, item.endTime - (offset ? item.startTime : Math.max(item.startTime, currentTime))), 0);
}
const historyKey = "local-web-player:idle-history";
const dateKey = () => new Date().toLocaleDateString("sv-SE");
export function readIdleHistory(): Set<string> {
  try {
    const value = JSON.parse(localStorage.getItem(historyKey) || "null");
    return new Set(value?.day === dateKey() && Array.isArray(value.keys) ? value.keys.filter((key: unknown) => typeof key === "string") : []);
  } catch { return new Set(); }
}
export function saveIdleHistory(keys: string[]) {
  try { localStorage.setItem(historyKey, JSON.stringify({ day: dateKey(), keys: [...new Set([...readIdleHistory(), ...keys])].slice(-5000) })); }
  catch { /* 同日去重是便利数据，受限存储不影响播放。 */ }
}

export type IdlePrefetchPage = RecommendationFeedResponse & { totalCandidates?: number };
export type IdlePrefetchProgress = { done: number; total: number; collected: number };
export type IdleQueueCollection = {
  /** 本轮真正"当日没播过"的片段。 */
  items: RecommendationFeedItem[];
  /** 实际入队的队列：新片段不足且触到翻页上限时，用当日看过的片段补齐到目标段数。 */
  chosen: RecommendationFeedItem[];
  pages: number;
  /** 是否因翻页上限提前结束（此时队列可能含当日看过的片段）。 */
  capped: boolean;
  /** 是否因调用方要求中断（组件卸载 / 新一轮预取）而停下，结果必须丢弃。 */
  stopped: boolean;
  hasRepeats: boolean;
};

/**
 * 逐页收集挂机队列：优先收当日没播过的片段，达到目标段数、游标耗尽或触到翻页上限就停。
 * `fetchPage` 返回 null 表示调用方已作废这次预取（abort / 新一轮），收集立即停止且结果不可用。
 */
export async function collectIdleQueue({ fetchPage, history, onPage, target = idleQueueTarget, pageLimit = idlePrefetchPageLimit }: {
  fetchPage: (cursor: string) => Promise<IdlePrefetchPage | null>;
  history: Set<string>;
  onPage?: (page: IdlePrefetchPage, progress: IdlePrefetchProgress) => void;
  target?: number;
  pageLimit?: number;
}): Promise<IdleQueueCollection> {
  let cursor: string | null = "0";
  let items: RecommendationFeedItem[] = [];
  let repeatedItems: RecommendationFeedItem[] = [];
  let pages = 0;
  while (true) {
    const offset = Math.max(0, Number(cursor) || 0);
    const page = await fetchPage(cursor || "0");
    if (!page) return { items, chosen: [], pages, capped: false, stopped: true, hasRepeats: false };
    pages += 1;
    repeatedItems = appendIdleItems(repeatedItems, page.items);
    items = appendIdleItems(items, appendIdleItems([], page.items).filter((item) => !history.has(idleSegmentKey(item))));
    const total = Number(page.totalCandidates) || 0;
    const done = offset + page.items.length;
    onPage?.(page, { done: total > 0 ? Math.min(done, total) : done, total, collected: items.length });
    cursor = page.nextCursor;
    if (cursor === null || items.length >= target || pages >= pageLimit) break;
  }
  // 触到上限时用当日看过的片段补足目标段数：宁可重复也不要把队列缩成几段，
  // 但 hasRepeats 会如实置位，界面据此说明"同日可用片段已看过"。
  const capped = cursor !== null && items.length < target;
  const chosen = items.length ? (capped ? appendIdleItems(items, repeatedItems, target) : items) : repeatedItems;
  return { items, chosen, pages, capped, stopped: false, hasRepeats: chosen.length > items.length || (!items.length && repeatedItems.length > 0) };
}
