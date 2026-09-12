import type { RecommendationFeedItem } from "./recommendationFeedClient";

export const idleSegmentKey = (item: RecommendationFeedItem) => JSON.stringify([item.videoId, item.startTime, item.endTime]);
export function appendIdleItems(queue: RecommendationFeedItem[], items: RecommendationFeedItem[], limit = 120) {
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
