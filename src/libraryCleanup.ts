/**
 * 库外文件清理的客户端纯逻辑层：类型、选择集、聚合口径、分页换算。
 *
 * 服务端是唯一事实来源——清单行、可选择性、活动下载判定都来自
 * `GET /api/media-roots/cleanup-inventory`；这里只做「客户端怎么描述选择」和
 * 「怎么把服务端数字讲清楚」，不自己重算受保护/可删除结论。
 */
import { CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES, getOutOfLibraryCategory } from "./libraryCleanupCore.mjs";

export type CleanupCategoryId =
  | "metadata-material"
  | "ephemeral-download"
  | "small-unknown"
  | "anime-extras"
  | "unsupported-video"
  | "archive"
  | "subtitle-unsupported"
  | "audio"
  | "font"
  | "image-extra"
  | "disc-misc"
  | "other";

export type CleanupSortMode = "size-desc" | "size-asc" | "mtime-desc" | "path";

export type CleanupItem = {
  rootId: string;
  relativePath: string;
  name: string;
  size: number;
  lastModified: number;
  category: CleanupCategoryId;
  selectionRisk: "low" | "medium" | "blocked";
  selectable: boolean;
  blockedReason: string | null;
  activeDownload: boolean;
  previewable: boolean;
};

export type CleanupCategorySummary = {
  id: CleanupCategoryId;
  label: string;
  note: string;
  riskNote: string;
  selectionRisk: "low" | "medium" | "blocked";
  count: number;
  bytes: number;
  suggestedCount: number;
  suggestedBytes: number;
};

export type CleanupRootSummary = {
  rootId: string;
  label: string;
  count: number;
  bytes: number;
  hasLocalPath: boolean;
  /** 媒体库根目录的本机绝对路径（服务端给）；没配置本机路径时为空串。 */
  serverPath?: string;
};

export type CleanupScanIssue = {
  rootId: string;
  relativePath: string;
  relativeDirectory?: string;
  phase: string;
  code: string;
  message: string;
};

export type CleanupInventory = {
  inventoryId: string;
  scannedAt: number | null;
  isStale: boolean;
  scan: {
    status: string;
    rootsTotal: number;
    rootsCompleted: number;
    pendingRoots: Array<{ rootId: string; label: string }>;
    missingLocalPathRoots: Array<{ rootId: string; label: string }>;
  };
  summary: {
    count: number;
    bytes: number;
    suggested: { count: number; bytes: number };
    byCategory: CleanupCategorySummary[];
    byRoot: CleanupRootSummary[];
    issueCount: number;
  };
  page: { page: number; pageSize: number; total: number; pageCount: number };
  items: CleanupItem[];
  scanIssues: CleanupScanIssue[];
  filter: { category: string; rootIds: string[]; query: string; sort: CleanupSortMode };
};

export type CleanupFilter = {
  category: string;
  /** 选中的媒体库；多选，空数组 = 全部媒体库。 */
  rootIds: string[];
  query: string;
  sort: CleanupSortMode;
};

export type CleanupItemIdentity = {
  rootId: string;
  relativePath: string;
  size: number;
  mtime: number;
};

export type CleanupSelection =
  | { mode: "explicit"; items: CleanupItemIdentity[] }
  | { mode: "query"; filter: CleanupFilter; excluded: CleanupItemIdentity[] };

/** 页面里的选择状态：null = 还没建立任何选择（首次加载不自动勾选）。 */
export type CleanupSelectionState = CleanupSelection | null;

export type CleanupPreparation = {
  confirmationId: string;
  summary: {
    count: number;
    bytes: number;
    byCategory: Array<{ id: string; count: number; bytes: number }>;
    samples: Array<{ rootId: string; relativePath: string; name: string }>;
    blockedCount: number;
    riskyCategories: string[];
  };
};

export type CleanupTaskProgress = {
  done: number;
  total: number;
  deletedBytes: number;
  failedCount: number;
  missingCount: number;
  current: string;
};

export type CleanupTaskResult = {
  deleted: number;
  missing: number;
  failed: number;
  deletedBytes: number;
  aborted: boolean;
  failedItems: Array<{ rootId: string; relativePath: string; name: string; reason: string; message: string }>;
};

export const cleanupPageSizeOptions = [
  { value: 25, label: "25" },
  { value: 50, label: "50" },
  { value: 100, label: "100" },
  { value: 200, label: "200" },
];

export const cleanupSortOptions: Array<{ value: CleanupSortMode; label: string }> = [
  { value: "size-desc", label: "体积从大到小" },
  { value: "size-asc", label: "体积从小到大" },
  { value: "mtime-desc", label: "修改时间从新到旧" },
  { value: "path", label: "按路径" },
];

export const defaultCleanupFilter: CleanupFilter = {
  category: "",
  rootIds: [],
  query: "",
  sort: "size-desc",
};

/** 媒体库筛选是多选：同一个库再点一次就取消，空数组回到「全部媒体库」。 */
export function toggleCleanupRootFilter(rootIds: readonly string[], rootId: string): string[] {
  if (!rootId) return [];
  return rootIds.includes(rootId) ? rootIds.filter((id) => id !== rootId) : [...rootIds, rootId];
}

/** 显式选择项的身份键：根 + 相对路径 + 大小 + mtime，四者一致才算同一个文件。 */
export function cleanupItemKey(item: { rootId: string; relativePath: string }): string {
  return `${item.rootId}|${item.relativePath}`;
}

/**
 * 把媒体库根目录与服务端的相对路径拼成**完整路径**：复制出来能直接贴进文件管理器。
 *
 * 清单里的相对路径一律是正斜杠，根目录则由用户配置（`D:\media`、`/mnt/media`、`\\nas\share`），
 * 所以按根目录的斜杠风格统一成品，且不折叠开头的双反斜杠（UNC 路径要留着）。
 * 根目录为空（媒体库没配置本机路径）时返回空串，调用方据此说明只能给相对路径。
 */
export function joinCleanupAbsolutePath(rootPath: string | null | undefined, relativePath: string): string {
  const root = String(rootPath ?? "").trim();
  if (!root) return "";
  const separator = /^[a-zA-Z]:[\\/]/u.test(root) || root.includes("\\") ? "\\" : "/";
  const trimmedRoot = root.replace(/[\\/]+$/u, "");
  const base = separator === "\\" ? trimmedRoot.replace(/\//gu, "\\") : trimmedRoot.replace(/\\/gu, "/");
  const segments = String(relativePath ?? "").split(/[\\/]+/u).filter((segment) => segment && segment !== ".");
  if (!segments.length) return base || separator;
  // 根是 "/"（POSIX 根）时 base 会被裁成空串：此时分隔符本身就是前缀。
  return `${base ? `${base}${separator}` : separator}${segments.join(separator)}`;
}

/**
 * 「打开所在文件夹」最多一次开几个窗口。
 *
 * 每个条目会拉起一个文件管理器窗口/选中动作，几百个一起开会把桌面淹掉，
 * 所以批量入口只处理前若干个，其余由提示条说清"还有多少没打开、请逐条点"。
 */
export const revealCleanupBatchLimit = 8;

/**
 * 这个条目能不能「打开所在文件夹」：只有服务端知道媒体库根的本机路径
 * （browser 源媒体库在 `localPath` 上），没有本机路径时只能退回「复制路径」。
 * 旧缓存/旧接口没有 `hasLocalPath` 时不拦着——服务端才是权威，失败会给出人话原因。
 */
export function canRevealCleanupItem(
  byRoot: Pick<CleanupRootSummary, "rootId" | "hasLocalPath">[] | undefined,
  item: { rootId: string },
): boolean {
  const root = (byRoot ?? []).find((entry) => entry.rootId === item.rootId);
  if (!root) return true;
  return root.hasLocalPath !== false;
}

/** 「打开所在文件夹」不可用时的原因（给 disabled 按钮的 title，不能只是灰掉不说为什么）。 */
export function cleanupRevealDisabledReason(
  byRoot: Pick<CleanupRootSummary, "rootId" | "hasLocalPath">[] | undefined,
  item: { rootId: string },
): string | undefined {
  return canRevealCleanupItem(byRoot, item)
    ? undefined
    : "这个媒体库没有配置本机路径，无法打开所在文件夹；可以改用「复制路径」。";
}

export function cleanupIdentityKey(item: CleanupItemIdentity | CleanupItem): string {
  return `${item.rootId}|${item.relativePath}|${item.size}|${"mtime" in item ? item.mtime : item.lastModified}`;
}

export function createCleanupIdentity(item: CleanupItem): CleanupItemIdentity {
  return {
    rootId: item.rootId,
    relativePath: item.relativePath,
    size: item.size,
    mtime: item.lastModified,
  };
}

/** 显式选择：当前页勾选与取消勾选。不可选项（进行中下载等）一律拒绝进入选择集。 */
export function toggleExplicitCleanupSelection(
  items: CleanupItemIdentity[],
  item: CleanupItem,
  selected: boolean,
): CleanupItemIdentity[] {
  const key = cleanupItemKey(item);
  const remaining = items.filter((entry) => cleanupItemKey(entry) !== key);
  if (!selected || !item.selectable) return remaining;
  return [...remaining, createCleanupIdentity(item)];
}

export function isCleanupItemSelected(items: CleanupItemIdentity[], item: CleanupItem): boolean {
  const key = cleanupItemKey(item);
  return items.some((entry) => cleanupItemKey(entry) === key);
}

/**
 * 勾选/取消勾选一格之后的选择状态。
 *
 * 取消最后一个勾选 = 回到「没有选择」（null）：空选择既不该发 `/cleanup/prepare`
 * （服务端会把它当成「选中的文件都不可删除」），也不该让动作条停在「已选 0 个」。
 */
export function applyExplicitCleanupToggle(
  previous: CleanupSelectionState,
  item: CleanupItem,
  selected: boolean,
): CleanupSelectionState {
  const explicitItems: CleanupItemIdentity[] = previous?.mode === "explicit" ? previous.items : [];
  const nextItems = toggleExplicitCleanupSelection(explicitItems, item, selected);
  return nextItems.length ? { mode: "explicit", items: nextItems } : null;
}

/**
 * 查询选择（跨页全选）：保存筛选条件与排除项。
 * 不能把当前页 50 条当成"全部"——这是分页页面最容易撒谎的地方。
 */
export function createQueryCleanupSelection(
  filter: CleanupFilter,
  excluded: CleanupItemIdentity[] = [],
): CleanupSelection {
  return {
    mode: "query",
    filter: { ...filter, category: filter.category, rootIds: [...filter.rootIds], query: filter.query },
    excluded,
  };
}

/** 「选择低风险项」= 当前筛选范围内所有 selectionRisk === "low" 且可选的条目。 */
export function createSuggestedCleanupSelection(filter: CleanupFilter): CleanupSelection {
  return createQueryCleanupSelection({
    category: "metadata-material",
    rootIds: filter.rootIds,
    query: filter.query,
    sort: filter.sort,
  });
}

export function cleanupSelectionCountLabel(count: number): string {
  return `已选 ${count} 个`;
}

export function cleanupTriggerDisabledReason(input: {
  selectionCount: number;
  isStale: boolean;
  hasLocalRoot: boolean;
  phase: string;
}): string | undefined {
  if (input.phase === "loading") return "清单正在加载";
  if (input.selectionCount <= 0) return "还没有选中任何文件";
  if (!input.hasLocalRoot) return "没有可用本机路径的媒体库";
  if (input.isStale) return "清单已过期，请先重新扫描媒体库";
  return undefined;
}

export function cleanupRescanDisabledReason(input: { isScanning: boolean; hasRoots: boolean }): string | undefined {
  if (!input.hasRoots) return "还没有可扫描的媒体库";
  if (input.isScanning) return "媒体库正在扫描";
  return undefined;
}

export function cleanupPauseDisabledReason(phase: string): string | undefined {
  return phase === "running" ? undefined : "清理任务没有在运行";
}

export function cleanupResumeDisabledReason(phase: string): string | undefined {
  return phase === "paused" ? undefined : "清理任务没有暂停";
}

export function cleanupCancelDisabledReason(phase: string): string | undefined {
  return phase === "running" || phase === "paused" ? undefined : "清理任务没有在运行";
}

export function cleanupRetryFailedDisabledReason(result: CleanupTaskResult | null): string | undefined {
  if (!result) return "还没有清理结果";
  return result.failedItems.length ? undefined : "没有失败项";
}

export function cleanupSelectSuggestedDisabledReason(input: {
  suggestedCount: number;
  isStale: boolean;
}): string | undefined {
  if (input.isStale) return "清单已过期，请先重新扫描媒体库";
  return input.suggestedCount > 0 ? undefined : "没有低风险项";
}

/** 分类徽标文案：直接用共享常量里的展示名。 */
export function cleanupCategoryLabel(categoryId: string): string {
  return getOutOfLibraryCategory(categoryId).label;
}

export function cleanupCategoryRiskNote(categoryId: string): string {
  return getOutOfLibraryCategory(categoryId).riskNote;
}

/** 小文件阈值文案集中在共享常量里，页面不自造数字。 */
export function cleanupSmallVideoThresholdLabel(): string {
  return `${Math.round(CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES / (1024 * 1024))} MiB`;
}

export function formatCleanupBytes(bytes: number): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let scaled = value;
  let unitIndex = 0;
  while (scaled >= 1024 && unitIndex < units.length - 1) {
    scaled /= 1024;
    unitIndex += 1;
  }
  const digits = scaled >= 100 || unitIndex === 0 ? 0 : scaled >= 10 ? 1 : 2;
  return `${scaled.toFixed(digits)} ${units[unitIndex]}`;
}

export function formatCleanupCount(count: number): string {
  return Number(count || 0).toLocaleString("zh-CN");
}

export function formatCleanupTimestamp(value: number | null): string {
  if (!value) return "还没有扫描过";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "还没有扫描过";
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 首页/动作条共用的一句话新鲜度说明。 */
export function describeCleanupFreshness(inventory: Pick<CleanupInventory, "scannedAt" | "isStale">): string {
  const scannedAt = formatCleanupTimestamp(inventory.scannedAt);
  if (inventory.isStale) return `清单可能不完整（上次扫描：${scannedAt}）`;
  return `清单来自 ${scannedAt} 的扫描`;
}

export type CleanupPageActions = {
  load: () => void;
  rescan: () => Promise<void>;
  setFilter: (patch: Partial<CleanupFilter>) => void;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  toggleItem: (item: CleanupItem, selected: boolean) => void;
  selectFiltered: () => void;
  selectSuggested: () => void;
  clearSelection: () => void;
  setPreviewItem: (item: CleanupItem | null) => void;
  openConfirm: () => Promise<void>;
  closeConfirm: () => void;
  confirmDelete: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  cancel: () => Promise<void>;
  retryFailed: () => Promise<void>;
  dismissResult: () => void;
  copyPath: (item: { rootId: string; relativePath: string }) => Promise<void>;
  /** 在系统文件管理器里定位这个文件（服务端拉起 explorer / open / xdg-open）。 */
  revealInFolder: (item: { rootId: string; relativePath: string }) => Promise<void>;
  /** 「打开所选文件的所在文件夹」：逐项定位，受 revealCleanupBatchLimit 限制。 */
  revealSelection: () => Promise<void>;
};

export type CleanupTaskPhase = "idle" | "preparing" | "running" | "paused" | "completed" | "failed";

/** 后台任务卡片要的说人话的状态行。 */
export function describeCleanupTaskRow(task: {
  phase: CleanupTaskPhase;
  progress: CleanupTaskProgress | null;
  result: CleanupTaskResult | null;
  error: string | null;
}): { statusText: string; meta: string; percent: number | null } | null {
  if (task.phase === "idle" || task.phase === "preparing") return null;
  const progress = task.progress;
  const total = progress?.total ?? 0;
  const done = progress?.done ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : null;
  if (task.phase === "running") {
    return {
      statusText: "正在删除库外文件",
      meta: `已完成 ${formatCleanupCount(done)}/${formatCleanupCount(total)} · 已释放 ${formatCleanupBytes(progress?.deletedBytes ?? 0)}${progress?.failedCount ? ` · 失败 ${progress.failedCount}` : ""}`,
      percent,
    };
  }
  if (task.phase === "paused") {
    return {
      statusText: "库外文件清理已暂停",
      meta: `已完成 ${formatCleanupCount(done)}/${formatCleanupCount(total)} · 暂停后不会再领新的一批`,
      percent,
    };
  }
  if (task.phase === "failed") {
    return {
      statusText: "库外文件清理失败",
      meta: task.error ?? "任务中断，可重新准备后重试",
      percent,
    };
  }
  const result = task.result;
  if (!result) return null;
  return {
    statusText: result.aborted ? "库外文件清理已取消" : "库外文件清理完成",
    meta: `已删除 ${formatCleanupCount(result.deleted)} 个 · 已消失 ${formatCleanupCount(result.missing)} 个 · 失败 ${formatCleanupCount(result.failed)} 个 · 释放 ${formatCleanupBytes(result.deletedBytes)}`,
    percent: 100,
  };
}

/** 每页数量与页码换算，分页交互与播放列表同规格。 */
export function cleanupPaginationBounds(page: number, pageSize: number, total: number) {
  const pageCount = Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
  const safePage = Math.min(pageCount, Math.max(1, page));
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  return { pageCount, page: safePage, start, end };
}
