/**
 * 影片搜索历史（首页顶部搜索浮层与播放器侧边搜索共用一份）。
 *
 * 属于纯 UI 便利数据：只落 localStorage，不进 sqlite 偏好存储，
 * 也不改 playerDataStoreVersion（该版本必须与 server/sqliteStorage.mjs 同步）。
 */

export const videoSearchHistoryStorageKey = "local-web-player:video-search-history";
/** 最多保留多少条：面板是一整片可换行的标签网格，再多就会盖住画面。 */
export const maxVideoSearchHistoryEntries = 20;

export type VideoSearchHistoryEntry = {
  /** 用户搜索过的关键词（已折叠空白），展示与回填都用它。 */
  query: string;
  /** 最后一次搜索的时间戳（毫秒），仅用于悬浮提示上的"多久以前"。 */
  searchedAt: number;
};

/**
 * 去重口径：忽略大小写、首尾空白与连续空白，
 * 避免 `Foo`、`foo `、`foo  bar` / `foo bar` 各占一条。
 */
export function normalizeVideoSearchQueryKey(query: string): string {
  return query.replace(/\s+/g, " ").trim().toLowerCase();
}

/** 展示用关键词：把连续空白折叠成一个空格并去掉首尾空白。 */
export function normalizeVideoSearchQueryText(query: string): string {
  return query.replace(/\s+/g, " ").trim();
}

export function normalizeVideoSearchHistory(raw: unknown, max = maxVideoSearchHistoryEntries): VideoSearchHistoryEntry[] {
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
  const limit = Math.max(1, Math.floor(max));
  const seen = new Set<string>();
  const entries: VideoSearchHistoryEntry[] = [];
  for (const item of parsed) {
    // 兼容只存字符串的旧数据：读不出来就当作没有这一条，而不是整份丢掉。
    const sourceQuery = typeof item === "string"
      ? item
      : item && typeof item === "object" && typeof (item as { query?: unknown }).query === "string"
        ? (item as { query: string }).query
        : "";
    const query = normalizeVideoSearchQueryText(sourceQuery);
    const key = normalizeVideoSearchQueryKey(query);
    if (!key || seen.has(key)) continue;
    const rawSearchedAt = item && typeof item === "object" ? (item as { searchedAt?: unknown }).searchedAt : undefined;
    seen.add(key);
    entries.push({
      query,
      searchedAt: typeof rawSearchedAt === "number" && Number.isFinite(rawSearchedAt) && rawSearchedAt > 0 ? rawSearchedAt : 0,
    });
    if (entries.length >= limit) break;
  }
  return entries;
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

export function readVideoSearchHistory(storage?: Storage | null, max = maxVideoSearchHistoryEntries): VideoSearchHistoryEntry[] {
  const target = resolveStorage(storage);
  if (!target) return [];
  try {
    return normalizeVideoSearchHistory(target.getItem(videoSearchHistoryStorageKey), max);
  } catch {
    return [];
  }
}

/**
 * 写入历史并返回归一化后的结果。
 * 清空时直接删掉这个键：留一个 `[]` 只会让"从没搜过"和"清过一次"看起来一样。
 */
export function writeVideoSearchHistory(
  entries: readonly VideoSearchHistoryEntry[],
  storage?: Storage | null,
  max = maxVideoSearchHistoryEntries,
): VideoSearchHistoryEntry[] {
  const normalized = normalizeVideoSearchHistory(entries, max);
  const target = resolveStorage(storage);
  if (target) {
    try {
      if (normalized.length) target.setItem(videoSearchHistoryStorageKey, JSON.stringify(normalized));
      else target.removeItem(videoSearchHistoryStorageKey);
    } catch {
      // 隐私模式或配额不足时静默降级：搜索历史只是便利功能。
    }
  }
  return normalized;
}

/** 把一条关键词提到最前（已存在的先移除再插入），去重并截断，返回新数组。 */
export function pushVideoSearchHistoryEntry(
  entries: readonly VideoSearchHistoryEntry[],
  query: string,
  searchedAt = Date.now(),
  max = maxVideoSearchHistoryEntries,
): VideoSearchHistoryEntry[] {
  const text = normalizeVideoSearchQueryText(query);
  const key = normalizeVideoSearchQueryKey(text);
  if (!key) return normalizeVideoSearchHistory(entries, max);
  const rest = normalizeVideoSearchHistory(entries, max)
    .filter((entry) => normalizeVideoSearchQueryKey(entry.query) !== key);
  return normalizeVideoSearchHistory([{ query: text, searchedAt }, ...rest], max);
}
