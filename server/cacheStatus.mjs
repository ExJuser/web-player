import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

const cacheKindsByStatusId = {
  thumbnails: ["thumbnail"],
  "actor-covers": ["actor-cover"],
  mosaics: [],
  "danmaku-sources": ["danmaku-source"],
  "ai-summaries": ["ai-summary"],
  "ai-qa": ["ai-qa"],
  "ai-recaps": ["ai-recap"],
  "bangumi-matches": ["bangumi-match"],
  "compatible-media": ["compatible-media"],
  subtitles: ["embedded-subtitle"],
};

function createEmptyStats() {
  return { bytes: 0, files: 0, updatedAt: null };
}

function isMissingPathError(error) {
  return error && error.code === "ENOENT";
}

function createStatsError(error, fallbackMessage) {
  return {
    ...createEmptyStats(),
    error: error instanceof Error ? error.message : fallbackMessage,
  };
}

export async function getPathStats(targetPath) {
  try {
    const entryStat = await stat(targetPath);
    if (!entryStat.isDirectory()) {
      return {
        bytes: entryStat.size,
        files: entryStat.isFile() ? 1 : 0,
        updatedAt: entryStat.mtimeMs,
      };
    }

    let bytes = 0;
    let files = 0;
    let updatedAt = null;
    const entries = await readdir(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      const childStats = await getPathStats(path.join(targetPath, entry.name));
      bytes += childStats.bytes;
      files += childStats.files;
      updatedAt = Math.max(updatedAt ?? 0, childStats.updatedAt ?? 0) || null;
    }
    return { bytes, files, updatedAt };
  } catch (error) {
    return isMissingPathError(error) ? createEmptyStats() : createStatsError(error, "Unable to inspect cache path.");
  }
}

export async function createDanmakuSourcesStats(danmakuSourcesRoot) {
  try {
    const entries = await readdir(danmakuSourcesRoot, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".json"));
    const stats = await Promise.all(files.map((entry) => stat(path.join(danmakuSourcesRoot, entry.name))));
    return {
      bytes: stats.reduce((sum, entryStat) => sum + entryStat.size, 0),
      files: stats.length,
      updatedAt: stats.reduce((latest, entryStat) => Math.max(latest, entryStat.mtimeMs), 0) || null,
    };
  } catch (error) {
    return isMissingPathError(error) ? createEmptyStats() : createStatsError(error, "Unable to inspect danmaku sources.");
  }
}

export async function createCacheStatus({ dataRoot, definitions, createDatabaseStatusItem, databaseItems = [] }) {
  const items = await Promise.all(
    definitions.map(async (definition) => ({
      ...definition,
      ...(await (definition.getStats ? definition.getStats() : getPathStats(definition.path))),
    })),
  );
  // 每一项都列出来（哪怕当前是 0）：这张表的意义就是让用户看清应用到底缓存了哪些东西，
  // 只有有内容才出现会让"没缓存"和"没这个缓存"分不清。
  const visibleItems = [...items];
  const databaseItemStats = createDatabaseStatusItem ? await createDatabaseStatusItem() : null;
  if (databaseItemStats) visibleItems.push({ storage: "disk", countKind: "files", ...databaseItemStats });
  // 数据库分组：调用方给原始分组统计（行数 / 张数 / 说明）。空分组也保留，
  // 让用户看到"这里有哪些缓存"，而不是没内容就整块消失、看不出应用都缓存了什么。
  for (const group of databaseItems) {
    if (!group) continue;
    visibleItems.push({
      id: group.id,
      label: group.label,
      path: group.path,
      bytes: 0,
      files: group.entries ?? group.files ?? 0,
      updatedAt: group.updatedAt ?? null,
      clearable: group.clearable !== false,
      storage: "database",
      countKind: "rows",
      note: group.note,
    });
  }

  const rootStats = await getPathStats(dataRoot);
  const classifiedBytes = visibleItems.reduce((sum, item) => sum + item.bytes, 0);
  const memoryBytes = visibleItems.reduce((sum, item) => sum + (item.memoryBytes ?? 0), 0);
  // 总数口径要和展示一致：磁盘文件走 dataRoot 的真实统计（数据库文件本身也算在内，
  // 所以 sqlite-database 那一项的 1 个文件不再重复计入），数据库分组贡献的是逻辑记录条数。
  const databaseRowCount = visibleItems.reduce(
    (sum, item) => sum + (item.countKind === "rows" ? item.files : 0),
    0,
  );
  const totalFiles = rootStats.files + databaseRowCount;
  const unclassifiedBytes = Math.max(rootStats.bytes - classifiedBytes, 0);
  const physicalFileCount = visibleItems.reduce(
    (sum, item) => sum + (item.countKind === "rows" ? 0 : item.files),
    0,
  );
  const unclassifiedFiles = Math.max(rootStats.files - physicalFileCount, 0);
  if (unclassifiedBytes > 0 || unclassifiedFiles > 0) {
    visibleItems.push({
      id: "other-local-data",
      label: "其他本地数据",
      path: dataRoot,
      bytes: unclassifiedBytes,
      files: unclassifiedFiles,
      updatedAt: rootStats.updatedAt,
      clearable: false,
      storage: "disk",
      countKind: "files",
      note: "未归类到上面各项的本地文件；里面有可再生成缓存时，可在确认后再手动清理。",
    });
  }
  const updatedAt = visibleItems.reduce((latest, item) => Math.max(latest, item.updatedAt ?? 0), 0) || null;

  return {
    rootPath: dataRoot,
    diskBytes: rootStats.bytes,
    memoryBytes,
    totalBytes: rootStats.bytes + memoryBytes,
    totalFiles,
    updatedAt,
    items: visibleItems,
  };
}

function assertCachePathIsSafe(dataRoot, targetPath) {
  const resolvedDataRoot = path.resolve(dataRoot);
  const resolvedTarget = path.resolve(targetPath);
  const rootWithSeparator = resolvedDataRoot.endsWith(path.sep) ? resolvedDataRoot : `${resolvedDataRoot}${path.sep}`;
  if (resolvedTarget !== resolvedDataRoot && !resolvedTarget.startsWith(rootWithSeparator)) {
    throw new Error("Refusing to clear a path outside the local data directory.");
  }
}

export async function clearLocalCacheItems(payload, options) {
  const ids = Array.isArray(payload?.ids) ? payload.ids.filter((id) => typeof id === "string") : [];
  const uniqueIds = Array.from(new Set(ids));
  if (!uniqueIds.length) throw new Error("No cache items selected.");

  const currentStatus = await options.createStatus();
  const itemsById = new Map(currentStatus.items.map((item) => [item.id, item]));
  const invalidId = uniqueIds.find((id) => !itemsById.has(id));
  if (invalidId) throw new Error("Unknown cache item.");
  const readonlyId = uniqueIds.find((id) => itemsById.get(id)?.clearable === false);
  if (readonlyId) throw new Error("This cache item is read-only.");

  // 数据库分组只有逻辑行、没有独立文件路径：直接交给调用方按表删除，绝不按路径 rm，
  // 否则 path 指向 sqlite 文件本体时会把整库删掉。
  const databaseGroupIds = uniqueIds.filter((id) => itemsById.get(id)?.storage === "database");
  const fileItems = uniqueIds.filter((id) => !databaseGroupIds.includes(id)).map((id) => itemsById.get(id));

  for (const item of fileItems) {
    if (!item.path) throw new Error("Cache item has no path to clear.");
    assertCachePathIsSafe(options.dataRoot, item.path);
    await rm(item.path, { recursive: true, force: true });
  }

  options.clearCacheEntriesByKinds(uniqueIds.flatMap((id) => cacheKindsByStatusId[id] ?? []));
  if (databaseGroupIds.length) options.clearDatabaseCacheGroups?.(databaseGroupIds);

  return {
    cleared: uniqueIds,
    status: await options.createStatus(),
  };
}
