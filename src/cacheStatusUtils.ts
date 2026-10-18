export const cacheStatusPageSize = 10;

/** 缓存的落点：磁盘文件、sqlite 数据库里的记录、浏览器内存。 */
export type CacheStorageKind = "disk" | "database" | "memory";
/** 数量口径：文件个数、数据库记录条数、内存条目数。 */
export type CacheCountKind = "files" | "rows" | "entries";

export type CacheStatusItem = {
  id: string;
  label: string;
  path: string;
  bytes: number;
  files: number;
  updatedAt: number | null;
  storage?: CacheStorageKind;
  countKind?: CacheCountKind;
  /** 一句话说明这块缓存是什么、清了会怎样，避免只给数字让人不敢动。 */
  note?: string;
  memoryBytes?: number;
  memoryEntries?: number;
  error?: string;
  clearable?: boolean;
};

export type CacheStatus = {
  rootPath: string;
  diskBytes: number;
  memoryBytes: number;
  totalBytes: number;
  totalFiles: number;
  updatedAt: number | null;
  items: CacheStatusItem[];
};

export type ClearCacheResponse = {
  cleared: string[];
  status: CacheStatus;
};

export function getClearableCacheStatusItems(items: CacheStatusItem[]) {
  return items.filter((item) => item.clearable !== false);
}

export function getSelectedCacheStatusItems(items: CacheStatusItem[], selectedIds: ReadonlySet<string>) {
  return items.filter((item) => selectedIds.has(item.id));
}

export function getCacheStatusPageState(items: CacheStatusItem[], page: number, pageSize = cacheStatusPageSize) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const visiblePage = Math.min(Math.max(page, 1), pageCount);
  const startIndex = (visiblePage - 1) * pageSize;
  return {
    pageCount,
    visiblePage,
    items: items.slice(startIndex, startIndex + pageSize),
    start: items.length ? startIndex + 1 : 0,
    end: Math.min(visiblePage * pageSize, items.length),
  };
}

export function getAvailableCacheItemIds(items: CacheStatusItem[]) {
  return new Set(getClearableCacheStatusItems(items).map((item) => item.id));
}

export function getCacheStorageKind(item: CacheStatusItem): CacheStorageKind {
  if (item.storage) return item.storage;
  return item.memoryBytes === undefined ? "disk" : "memory";
}

export function getCacheCountKind(item: CacheStatusItem): CacheCountKind {
  if (item.countKind) return item.countKind;
  return item.memoryEntries === undefined ? "files" : "entries";
}

export const cacheStorageKindLabels: Record<CacheStorageKind, string> = {
  disk: "磁盘",
  database: "数据库",
  memory: "浏览器内存",
};

/**
 * 清缓存时要分清哪些条目由客户端自己处理、哪些发给服务端。
 * 以 id 前缀/白名单判断：只认 `photo-runtime-` 的话，新增的本地统计项
 * 会被发给服务端，接口清不掉、客户端也不清，界面上会"清了个寂寞"。
 */
export function isClientCacheItemId(id: string) {
  return id.startsWith("photo-runtime-") || id === "explore-usage";
}

export function getCacheCountUnit(countKind: CacheCountKind) {
  return countKind === "rows" ? "条记录" : countKind === "entries" ? "项" : "个文件";
}

/**
 * 按落点汇总体积与数量：用户最关心的是"东西到底占在哪、清了大头是哪块"，
 * 光有一个总大小看不出是磁盘、数据库还是浏览器内存。
 */
export function summarizeCacheStatusSources(items: CacheStatusItem[]) {
  const sources: Record<CacheStorageKind, { bytes: number; count: number; items: number }> = {
    disk: { bytes: 0, count: 0, items: 0 },
    database: { bytes: 0, count: 0, items: 0 },
    memory: { bytes: 0, count: 0, items: 0 },
  };
  for (const item of items) {
    const kind = getCacheStorageKind(item);
    sources[kind].bytes += item.bytes + (item.memoryBytes ?? 0);
    sources[kind].count += kind === "memory" ? (item.memoryEntries ?? 0) : item.files;
    sources[kind].items += 1;
  }
  return sources;
}

export function toggleCacheItemSelection(previous: ReadonlySet<string>, id: string, checked: boolean) {
  const next = new Set(previous);
  if (checked) {
    next.add(id);
  } else {
    next.delete(id);
  }
  return next;
}

export function toggleAllCacheItemSelection(previous: Set<string>, clearableItems: CacheStatusItem[]) {
  if (!clearableItems.length) return previous;
  const shouldSelectAll = !clearableItems.every((item) => previous.has(item.id));
  return shouldSelectAll ? new Set(clearableItems.map((item) => item.id)) : new Set<string>();
}
