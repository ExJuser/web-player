/**
 * 命令面板"最近使用"的本地存储。
 *
 * 只保存命令 id 数组，属于纯 UI 偏好，因此使用 localStorage 而不是 sqlite 偏好存储，
 * 避免为了一个列表去改动 playerDataStoreVersion（客户端与服务端必须同步）。
 */

export const commandHistoryStorageKey = "local-web-player:recent-commands";
export const maxRecentCommandIds = 8;

export function normalizeRecentCommandIds(raw: unknown, max = maxRecentCommandIds): string[] {
  const parsed = typeof raw === "string"
    ? (() => {
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return null;
        }
      })()
    : raw;
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= Math.max(1, max)) break;
  }
  return ids;
}

function resolveStorage(storage?: Storage | null) {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRecentCommandIds(storage?: Storage | null, max = maxRecentCommandIds): string[] {
  const target = resolveStorage(storage);
  if (!target) return [];
  try {
    return normalizeRecentCommandIds(target.getItem(commandHistoryStorageKey), max);
  } catch {
    return [];
  }
}

export function writeRecentCommandIds(ids: string[], storage?: Storage | null, max = maxRecentCommandIds): string[] {
  const normalized = normalizeRecentCommandIds(ids, max);
  const target = resolveStorage(storage);
  if (target) {
    try {
      target.setItem(commandHistoryStorageKey, JSON.stringify(normalized));
    } catch {
      // 隐私模式或配额不足时静默降级：最近使用只是便利功能。
    }
  }
  return normalized;
}

/** 把命令 id 提到最前，去重并截断，返回新数组。 */
export function pushRecentCommandId(ids: string[], id: string, max = maxRecentCommandIds): string[] {
  const trimmed = id.trim();
  if (!trimmed) return normalizeRecentCommandIds(ids, max);
  return normalizeRecentCommandIds([trimmed, ...ids], max);
}
