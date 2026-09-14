// 「库外文件清理」服务端业务实现。
//
// 路由在 server/playerDataApiPlugin.mjs 里保持薄；分类口径来自 src/libraryCleanupCore.mjs。
// 清单建立在 media_scan_entries 的逐文件行上（entry_type = 'out-of-library'），
// 不读目录级计数——那套计数曾经把子目录算进父目录，数字本身就是假的。
import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import {
  canPreviewCleanupEntry,
  classifyOutOfLibraryEntry,
  isOutOfLibraryCategoryId,
  isProtectedLibraryFile,
  OUT_OF_LIBRARY_CATEGORIES,
} from "../src/libraryCleanupCore.mjs";
import { normalizeMediaRoots } from "./mediaRoots.mjs";
import { revealMediaPathInFileManager } from "./fileManagerReveal.mjs";

export const cleanupInventoryTtlMs = 10 * 60 * 1000;
export const cleanupConfirmationTtlMs = 10 * 60 * 1000;
export const cleanupPageSizeMax = 200;
export const cleanupDownloadStateTtlMs = 5000;

const defaultSortOptions = ["size-desc", "size-asc", "mtime-desc", "path"];

function serverPathForRoot(root) {
  return root.source === "browser" ? root.localPath || "" : root.path;
}

function normalizePathForComparison(value) {
  const resolved = path.resolve(value);
  const root = path.parse(resolved).root;
  const normalized = resolved.length > root.length ? resolved.replace(/[\\/]+$/u, "") : root;
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function parsePositiveInt(value, fallback, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 1) return fallback;
  return max ? Math.min(max, Math.floor(numeric)) : Math.floor(numeric);
}

function normalizeCleanupQuery(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw.length > 200 ? raw.slice(0, 200) : raw;
}

/**
 * 库外文件的路径 → 是否属于「正在下载的任务」。
 *
 * Thunder 的临时文件是 `<最终路径>.bt.xltd`，所以按「最终路径 + 临时后缀」前缀匹配。
 * 关键在 fail closed：读不到任务库（notReadable / notInstalled / unsupportedSchema）时，
 * 下载器特有的临时后缀全部算作活动，不能把"没查到任务"当成"任务已结束"。
 */
export function createCleanupDownloadStateResolver({
  listActiveTaskPaths,
  normalizeMediaRoots: normalize = normalizeMediaRoots,
  now = () => Date.now(),
  ttlMs = cleanupDownloadStateTtlMs,
} = {}) {
  let cached = null;
  return async function resolveDownloadState(config) {
    if (cached && now() - cached.sampledAt < ttlMs) return cached;
    const roots = normalize(config);
    let result = { readable: false, reason: "notReadable", paths: [] };
    try {
      result = await listActiveTaskPaths({ roots, sampledAt: now() }) ?? result;
    } catch {
      result = { readable: false, reason: "notReadable", paths: [] };
    }
    const rootPathById = new Map(roots.map((root) => [root.id, serverPathForRoot(root)]));
    cached = {
      readable: result.readable === true,
      reason: result.readable === true ? null : result.reason || "notReadable",
      sampledAt: now(),
      rootPathById,
      activePaths: (Array.isArray(result.paths) ? result.paths : [])
        .map((value) => String(value ?? "").replace(/\\/g, "/").toLowerCase())
        .filter(Boolean),
    };
    return cached;
  };
}

/**
 * 「媒体库根 + 相对路径」→ 磁盘路径的统一入口（只做静态校验，不碰文件系统）。
 *
 * 删除校验与「打开所在文件夹」共用这一份：相对路径不得为空/绝对/含 `..`，解析结果必须
 * 落在根目录之内。所有拒绝都带上人话文案，页面直接展示，不用再翻译错误码。
 */
export function resolveCleanupEntryPath(root, relativePath) {
  const rootPath = serverPathForRoot(root);
  if (!rootPath || !path.isAbsolute(rootPath)) {
    return { ok: false, code: "NO_LOCAL_PATH", message: "这个媒体库还没有配置本机路径。" };
  }
  const normalizedRelativePath = String(relativePath ?? "").replace(/\\/g, "/");
  if (!normalizedRelativePath || path.isAbsolute(normalizedRelativePath)
    || normalizedRelativePath.split("/").some((segment) => segment === ".." || segment === ".")) {
    return { ok: false, code: "INVALID_PATH", message: "路径不合法。" };
  }
  const resolvedRoot = path.resolve(rootPath);
  const target = path.resolve(resolvedRoot, normalizedRelativePath);
  const rootWithSeparator = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (target === resolvedRoot || !target.startsWith(rootWithSeparator)) {
    return { ok: false, code: "OUTSIDE_ROOT", message: "路径落在媒体库之外。" };
  }
  return { ok: true, resolvedRoot, target, normalizedRelativePath };
}

export function isEntryInActiveDownload(downloadState, rootId, relativePath) {
  if (!downloadState) return false;
  const rootPath = downloadState.rootPathById.get(rootId);
  if (!rootPath) return false;
  const normalizedRelative = String(relativePath ?? "").replace(/\\/g, "/").toLowerCase();
  const absolute = `${rootPath.replace(/\\/g, "/").replace(/\/+$/u, "")}/${normalizedRelative}`.toLowerCase();
  return downloadState.activePaths.some((active) => absolute.startsWith(`${active}.bt.`) || absolute === active);
}

/**
 * 组装一页清单。分页、聚合、排序都在 SQL 里做（见 sqliteStorage.listOutOfLibraryEntries）。
 */
export async function buildCleanupInventory({
  config,
  store,
  downloadState,
  category = "",
  rootIds = [],
  query = "",
  sort = "size-desc",
  page = 1,
  pageSize = 50,
  isScanRunning = false,
} = {}) {
  const roots = normalizeMediaRoots(config);
  const configuredRootIds = roots.map((root) => root.id);
  const commits = store.loadMediaScanRootCommits();
  const localRoots = roots.filter((root) => {
    const rootPath = serverPathForRoot(root);
    return Boolean(rootPath) && path.isAbsolute(rootPath);
  });
  const localRootIds = localRoots.map((root) => root.id);
  const localRootIdSet = new Set(localRootIds);
  const normalizedCategory = isOutOfLibraryCategoryId(category) ? category : "";
  // 媒体库筛选是多选：只保留真实的本地媒体库，去重后空数组就是「全部媒体库」。
  const normalizedRootIds = [...new Set(
    (Array.isArray(rootIds) ? rootIds : []).filter((rootId) => localRootIdSet.has(rootId)),
  )];
  const normalizedSort = defaultSortOptions.includes(sort) ? sort : "size-desc";
  const normalizedPageSize = parsePositiveInt(pageSize, 50, cleanupPageSizeMax);
  const normalizedQuery = normalizeCleanupQuery(query);

  const result = store.listOutOfLibraryEntries({
    rootIds: localRootIds,
    commits,
    filterRootIds: normalizedRootIds,
    category: normalizedCategory,
    query: normalizedQuery,
    sort: normalizedSort,
    page: parsePositiveInt(page, 1, Number.MAX_SAFE_INTEGER),
    pageSize: normalizedPageSize,
  });

  const items = (result.items ?? []).map((item) => {
    const activeDownload = item.category === "ephemeral-download"
      && (!downloadState?.readable
        ? true
        : isEntryInActiveDownload(downloadState, item.rootId, item.relativePath));
    const blockedReason = activeDownload
      ? (downloadState?.readable ? "这个文件属于正在下载的任务" : "读不到下载任务状态，先不动下载临时文件")
      : null;
    return {
      ...item,
      selectable: blockedReason === null,
      blockedReason,
      activeDownload,
      previewable: canPreviewCleanupEntry({ name: item.name }),
    };
  });

  const byCategoryMap = new Map((result.byCategory ?? []).map((bucket) => [bucket.id, bucket]));
  const byCategory = OUT_OF_LIBRARY_CATEGORIES.map((category) => {
    const bucket = byCategoryMap.get(category.id) ?? { count: 0, bytes: 0, suggestedCount: 0, suggestedBytes: 0 };
    return {
      id: category.id,
      label: category.label,
      note: category.note,
      riskNote: category.riskNote,
      selectionRisk: category.selectionRisk,
      count: bucket.count,
      bytes: bucket.bytes,
      suggestedCount: bucket.suggestedCount,
      suggestedBytes: bucket.suggestedBytes,
    };
  });

  // byCategory 来自分面聚合（忽略 category 筛选），所以这里的合计是「当前媒体库 + 关键字范围内
  // 的全部文件」，正好等于分类导航「全部」那一行，也等于「选择低风险项」真正会选中的范围；
  // 选中某个分类后不会塌成该分类自己的数字。被筛掉的条数由 page.total 单独表达。
  const totalBytes = byCategory.reduce((sum, bucket) => sum + (Number(bucket.bytes) || 0), 0);
  const totalCount = byCategory.reduce((sum, bucket) => sum + (Number(bucket.count) || 0), 0);
  // 低风险建议量直接来自 SQL 的 selectionRisk = 'low' 聚合；
  // 活动下载属于 ephemeral-download（blocked），本来就不在 low 里，不用再减一遍。
  const suggested = byCategory.reduce((acc, bucket) => ({
    count: acc.count + (Number(bucket.suggestedCount) || 0),
    bytes: acc.bytes + (Number(bucket.suggestedBytes) || 0),
  }), { count: 0, bytes: 0 });

  const rootLabels = new Map(roots.map((root) => [root.id, root.label]));
  // 「复制路径」要能直接贴进文件管理器：只有服务端知道 browser 源媒体库的本机路径，
  // 所以由这里给客户端一份「根 → 本机绝对路径」，客户端负责拼接。
  const rootServerPaths = new Map(localRoots.map((root) => [root.id, serverPathForRoot(root)]));
  const byRoot = (result.byRoot ?? []).map((bucket) => ({
    rootId: bucket.rootId,
    label: rootLabels.get(bucket.rootId) ?? bucket.rootId,
    count: bucket.count,
    bytes: bucket.bytes,
    hasLocalPath: localRootIdSet.has(bucket.rootId),
    serverPath: rootServerPaths.get(bucket.rootId) ?? "",
  }));
  const missingLocalPathRoots = roots
    .filter((root) => !localRootIdSet.has(root.id))
    .map((root) => ({ rootId: root.id, label: root.label }));
  const pendingRoots = localRoots
    .filter((root) => !commits.get(root.id)?.runId)
    .map((root) => ({ rootId: root.id, label: root.label }));

  const scannedAt = localRoots.reduce((latest, root) => Math.max(latest, commits.get(root.id)?.committedAt ?? 0), 0);
  const scanIssues = store.listMediaScanIssues({ rootIds: localRootIds, commits });
  // 「陈旧」= 最近一次扫描没覆盖全部已配置媒体库（还没扫过、或某库上一轮失败/失权）。
  const isStale = pendingRoots.length > 0 || missingLocalPathRoots.length > 0;

  return {
    inventoryId: createInventoryId(localRootIds, commits),
    scannedAt: scannedAt || null,
    isStale,
    scan: {
      status: isScanRunning ? "running" : (isStale ? "partial" : "completed"),
      rootsTotal: configuredRootIds.length,
      rootsCompleted: localRootIds.length - pendingRoots.length,
      pendingRoots,
      missingLocalPathRoots,
    },
    summary: {
      count: totalCount,
      bytes: totalBytes,
      suggested,
      byCategory,
      byRoot,
      issueCount: scanIssues.length,
    },
    page: {
      page: result.page ?? 1,
      pageSize: result.pageSize ?? normalizedPageSize,
      total: result.total ?? 0,
      pageCount: result.pageCount ?? 1,
    },
    items,
    scanIssues: scanIssues.slice(0, 50),
    filter: {
      category: normalizedCategory,
      rootIds: normalizedRootIds,
      query: normalizedQuery,
      sort: normalizedSort,
    },
  };
}

function createInventoryId(rootIds, commits) {
  const parts = [...rootIds].sort().map((rootId) => `${rootId}:${commits.get(rootId)?.runId ?? ""}`);
  return `cleanup-inventory-${randomUUID()}|${parts.join(";")}`;
}

/** inventoryId 里绑定的「当前配置根集合 + 每个根的成功 runId」，用于判断快照是否还有效。 */
export function parseInventoryId(inventoryId) {
  const raw = typeof inventoryId === "string" ? inventoryId : "";
  const separator = raw.indexOf("|");
  if (!raw.startsWith("cleanup-inventory-") || separator === -1) return null;
  const scopes = new Map();
  for (const part of raw.slice(separator + 1).split(";").filter(Boolean)) {
    const [rootId, runId] = part.split(":");
    if (rootId) scopes.set(rootId, runId ?? "");
  }
  return scopes;
}

export function matchesInventoryId(inventoryId, { rootIds, commits }) {
  const scopes = parseInventoryId(inventoryId);
  if (!scopes) return false;
  const expected = [...rootIds].sort();
  if (expected.length !== scopes.size) return false;
  return expected.every((rootId) => scopes.get(rootId) === (commits.get(rootId)?.runId ?? ""));
}

/** 二次确认快照：绑定规范化后的条目身份集合，短期有效。 */
export function createCleanupConfirmationStore({ now = () => Date.now(), ttlMs = cleanupConfirmationTtlMs } = {}) {
  const confirmations = new Map();
  const prune = () => {
    const deadline = now() - ttlMs;
    confirmations.forEach((entry, id) => {
      if (entry.createdAt < deadline) confirmations.delete(id);
    });
  };
  return {
    create(confirmation) {
      prune();
      const confirmationId = `cleanup-confirmation-${randomUUID()}`;
      confirmations.set(confirmationId, { ...confirmation, confirmationId, createdAt: now(), consumed: false });
      return confirmationId;
    },
    read(confirmationId) {
      prune();
      return confirmations.get(confirmationId) ?? null;
    },
    consume(confirmationId) {
      const entry = confirmations.get(confirmationId);
      if (!entry || entry.consumed) return null;
      entry.consumed = true;
      return entry;
    },
    release(confirmationId) {
      const entry = confirmations.get(confirmationId);
      if (entry) entry.consumed = false;
    },
    size() {
      return confirmations.size;
    },
  };
}

/**
 * 把一个选择协议解析成具体的条目集合。
 *
 * 选择协议两种形态（都绑定 inventoryId）：
 *   - explicit：逐行勾选 / 「全选（当前列表）」累积出来的身份列表
 *   - query：跨页全选，客户端给筛选条件 + 排除项 + 追加项，服务端在 SQL 里解析
 * 两种情况都要重新套用 selectable / activeDownload 保护，服务端说了算。
 */
export function resolveCleanupSelection({
  store,
  commits,
  rootIds,
  selection,
  downloadState,
} = {}) {
  const mode = selection?.mode === "query" ? "query" : "explicit";
  const items = [];
  const seen = new Set();

  /** 按身份取一行：只认「当前配置根 + 该根最近一次成功 run」里的行，找不到就当它不存在。 */
  const pushByKey = (rootId, relativePath) => {
    if (!rootId || !relativePath) return;
    const key = `${rootId}|${relativePath}`;
    if (seen.has(key)) return;
    seen.add(key);
    const found = store.getOutOfLibraryEntry?.({ rootIds, commits, rootId, relativePath });
    if (!found) return;
    items.push(found);
  };

  if (mode === "explicit") {
    const requested = Array.isArray(selection?.items) ? selection.items : [];
    for (const requestedItem of requested) {
      if (!requestedItem || typeof requestedItem !== "object") continue;
      pushByKey(
        typeof requestedItem.rootId === "string" ? requestedItem.rootId : "",
        typeof requestedItem.relativePath === "string" ? requestedItem.relativePath : "",
      );
    }
  } else {
    const filter = selection?.filter ?? {};
    const excluded = new Set(
      (Array.isArray(selection?.excluded) ? selection.excluded : [])
        .map((item) => `${item?.rootId ?? ""}|${item?.relativePath ?? ""}`),
    );
    const pageSize = cleanupPageSizeMax;
    let page = 1;
    const filterRootIds = [...new Set(
      (Array.isArray(filter.rootIds) ? filter.rootIds : []).filter((rootId) => rootIds.includes(rootId)),
    )];
    const scopedRootIds = filterRootIds.length ? filterRootIds : rootIds;
    for (;;) {
      const result = store.listOutOfLibraryEntries({
        rootIds: scopedRootIds,
        commits,
        filterRootIds,
        category: isOutOfLibraryCategoryId(filter.category) ? filter.category : "",
        query: normalizeCleanupQuery(filter.query),
        sort: defaultSortOptions.includes(filter.sort) ? filter.sort : "size-desc",
        page,
        pageSize,
        // 这里只按页遍历，不要附带分面聚合：几千页 × 两次 GROUP BY 会白跑一遍全库。
        includeFacets: false,
      });
      for (const item of result.items ?? []) {
        const key = `${item.rootId}|${item.relativePath}`;
        if (excluded.has(key) || seen.has(key)) continue;
        seen.add(key);
        items.push(item);
      }
      if (page >= (result.pageCount ?? 1)) break;
      page += 1;
      if (page > 5000) break;
    }
    // 「全选（当前列表）」追加进 query 选择的条目：它们在筛选条件覆盖面之外（条件覆盖到的
    // 本来就已经在上面的遍历里了），按身份逐条取行——同样要过排除项与去重。
    for (const requestedItem of Array.isArray(selection?.included) ? selection.included : []) {
      if (!requestedItem || typeof requestedItem !== "object") continue;
      const rootId = typeof requestedItem.rootId === "string" ? requestedItem.rootId : "";
      const relativePath = typeof requestedItem.relativePath === "string" ? requestedItem.relativePath : "";
      if (excluded.has(`${rootId}|${relativePath}`)) continue;
      pushByKey(rootId, relativePath);
    }
  }

  return items.map((item) => {
    const activeDownload = item.category === "ephemeral-download"
      && (!downloadState?.readable ? true : isEntryInActiveDownload(downloadState, item.rootId, item.relativePath));
    return {
      rootId: item.rootId,
      relativePath: item.relativePath,
      name: item.name,
      size: item.size,
      lastModified: item.lastModified,
      category: item.category,
      selectionRisk: item.selectionRisk,
      selectable: !activeDownload,
      blockedReason: activeDownload ? "这个文件属于正在下载的任务" : null,
      activeDownload,
      previewable: canPreviewCleanupEntry({ name: item.name }),
    };
  });
}

/**
 * 选择解析结果是否要按「一个都删不了」报错。
 *
 * 空选择（取消最后一个勾选、「当前筛选」一条都没匹配到）不是错误：统计已选会照常请求
 * prepare，拿一份 0 的汇总就行。只有「确实选到了文件、但全都不可删除」（正在下载、
 * 清单已过期）才值得报错。
 */
export function shouldRejectCleanupSelection(items) {
  const list = Array.isArray(items) ? items : [];
  return list.length > 0 && !list.some((item) => item.selectable);
}

export function summarizeCleanupSelection(items) {
  const byCategory = new Map();
  let bytes = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const bucket = byCategory.get(item.category) ?? { id: item.category, count: 0, bytes: 0 };
    bucket.count += 1;
    bucket.bytes += Number(item.size) || 0;
    byCategory.set(item.category, bucket);
    bytes += Number(item.size) || 0;
  }
  const samples = (Array.isArray(items) ? items : []).slice(0, 5).map((item) => ({
    rootId: item.rootId,
    relativePath: item.relativePath,
    name: item.name,
  }));
  return {
    count: Array.isArray(items) ? items.length : 0,
    bytes,
    byCategory: [...byCategory.values()].sort((left, right) => right.bytes - left.bytes),
    samples,
    blockedCount: (Array.isArray(items) ? items : []).filter((item) => !item.selectable).length,
    riskyCategories: [...new Set(
      (Array.isArray(items) ? items : [])
        .filter((item) => ["subtitle-unsupported", "unsupported-video", "anime-extras"].includes(item.category))
        .map((item) => item.category),
    )],
  };
}

/**
 * 删除前的逐项校验（**不信任客户端**）：
 *   root 配置 → 路径约束 → lstat（普通文件、非链接）→ realpath 仍在根内
 *   → size+mtime 与扫描身份一致 → 重新分类且不受保护 → 下载状态复核
 * 返回 { ok: true, absolutePath } 或 { ok: false, status, reason, message }。
 */
export async function verifyCleanupEntry({
  config,
  root,
  entry,
  downloadState,
  // 默认取真实的 fs 实现：调用方（路由）本来就会传，但单测/内部调用漏传时
  // 不该拿到 `lstat is not a function` 这种把参数名当错误的失败。
  realpath: realpathImpl = realpath,
  lstat: lstatImpl = lstat,
} = {}) {
  const resolved = resolveCleanupEntryPath(root, entry?.relativePath);
  if (!resolved.ok) return { ok: false, status: "failed", reason: resolved.code, message: resolved.message };
  const { resolvedRoot, target, normalizedRelativePath } = resolved;

  let linkStat;
  try {
    linkStat = await lstatImpl(target);
  } catch (error) {
    if (error?.code === "ENOENT") return { ok: false, status: "missing", reason: "ENOENT", message: "文件已经不存在。" };
    return { ok: false, status: "failed", reason: error?.code || "EUNKNOWN", message: error instanceof Error ? error.message : "无法读取文件状态。" };
  }
  if (linkStat.isSymbolicLink()) {
    return { ok: false, status: "failed", reason: "SYMLINK", message: "这是一个符号链接，清理不会删除链接本身。" };
  }
  if (!linkStat.isFile()) {
    return { ok: false, status: "failed", reason: "NOT_A_FILE", message: "这不是普通文件，已跳过。" };
  }

  let realTarget;
  let realRootPath;
  try {
    realTarget = await realpathImpl(target);
    realRootPath = await realpathImpl(resolvedRoot);
  } catch (error) {
    if (error?.code === "ENOENT") return { ok: false, status: "missing", reason: "ENOENT", message: "文件已经不存在。" };
    return { ok: false, status: "failed", reason: error?.code || "EUNKNOWN", message: error instanceof Error ? error.message : "无法解析真实路径。" };
  }
  const realRootComparison = normalizePathForComparison(realRootPath);
  const realTargetComparison = normalizePathForComparison(realTarget);
  if (realTargetComparison !== realRootComparison && !realTargetComparison.startsWith(`${realRootComparison}${path.sep}`)) {
    return { ok: false, status: "failed", reason: "OUTSIDE_ROOT", message: "路径的真实位置在媒体库之外。" };
  }

  const size = Number(linkStat.size) || 0;
  const mtime = Math.round(linkStat.mtimeMs);
  if (Number(entry.size) !== size || Number(entry.lastModified) !== mtime) {
    return { ok: false, status: "changed", reason: "IDENTITY_CHANGED", message: "文件在扫描之后发生了变化，请重新扫描后再确认。" };
  }

  const protection = isProtectedLibraryFile({ name: path.basename(target), relativePath: normalizedRelativePath, size });
  if (protection) {
    return { ok: false, status: "failed", reason: "PROTECTED", message: `这个文件受保护（${protection.label}），不能删除。` };
  }
  const classified = classifyOutOfLibraryEntry({ name: path.basename(target), relativePath: normalizedRelativePath, size });
  if (classified.selectionRisk === "blocked" || entry.category === "ephemeral-download" || classified.category === "ephemeral-download") {
    const active = !downloadState?.readable
      || isEntryInActiveDownload(downloadState, root.id, normalizedRelativePath);
    if (active) {
      return {
        ok: false,
        status: "failed",
        reason: "ACTIVE_DOWNLOAD",
        message: downloadState?.readable ? "这个文件属于正在下载的任务。" : "读不到下载任务状态，先不动下载临时文件。",
      };
    }
  }

  return { ok: true, absolutePath: target, realPath: realTarget, size, mtime, category: classified.category };
}

/**
 * 「打开所在文件夹」：把「媒体库根 + 相对路径」交给系统文件管理器定位。
 *
 * 与删除校验共用同一份路径约束（`resolveCleanupEntryPath`），但**不**校验 size/mtime：
 * 用户就是要去看这个文件现在什么样，文件被改过不该拦着他打开。文件真的不在了由
 * `revealMediaPathInFileManager` 报错（Windows 上不先 stat 会跳到「文档」目录）。
 *
 * 返回 { ok: true, absolutePath } 或 { ok: false, code, message }——不抛错，
 * 路由直接按 code 给状态码，页面直接展示 message。
 */
export async function revealCleanupEntry({ root, relativePath, ...options } = {}) {
  const resolved = resolveCleanupEntryPath(root, relativePath);
  if (!resolved.ok) return resolved;
  try {
    const revealed = await revealMediaPathInFileManager({
      rootPath: resolved.resolvedRoot,
      relativePath: resolved.normalizedRelativePath,
      ...options,
    });
    return { ok: true, absolutePath: revealed.absolutePath, directory: revealed.directory };
  } catch (error) {
    // 已知的路径级失败（文件没了）单独成一类，其余（拉不起文件管理器、权限）统一 REVEAL_FAILED：
    // 不把底层 `EACCES`/`EPERM` 当成给用户看的分类码，消息里已经说了人能看懂的原因。
    const code = error?.code === "TARGET_MISSING" || error?.code === "ENOENT" || error?.code === "ENOTDIR"
      ? "TARGET_MISSING"
      : "REVEAL_FAILED";
    return {
      ok: false,
      code,
      message: error instanceof Error ? error.message : "无法打开所在文件夹。",
    };
  }
}

export { serverPathForRoot as cleanupServerPathForRoot };
