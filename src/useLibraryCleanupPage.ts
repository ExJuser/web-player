/**
 * 库外文件清理页的状态与请求编排。
 *
 * 分工：清单、类别聚合、可选择性、活动下载判定全部来自服务端；
 * 这里只负责"用户点了什么 → 请求什么 → 页面显示什么"，并把删除任务交给 App 级状态源
 * （src/libraryCleanupTaskStore.ts），离开页面不会丢任务。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchLocalJson, readLocalApiStream } from "./localApiClient";
import {
  appendCleanupPageSelection,
  applyCleanupDirectoryToggle,
  applyCleanupItemToggle,
  cleanupSelectPageDisabledReason,
  cleanupTriggerDisabledReason,
  cleanupBrowseNodeKey,
  createCleanupSelectionMatcher,
  createScopeCleanupSelection,
  createQueryCleanupSelection,
  createSuggestedCleanupSelection,
  defaultCleanupFilter,
  formatCleanupBytes,
  formatCleanupCount,
  getCleanupDirectorySelectionState,
  joinCleanupAbsolutePath,
  type CleanupFilter,
  type CleanupBrowseResponse,
  type CleanupDirectoryNode,
  type CleanupInventory,
  type CleanupItem,
  type CleanupItemIdentity,
  type CleanupPageActions,
  type CleanupPreparation,
  type CleanupSelectionState,
  type CleanupTaskPhase,
  type CleanupTaskProgress,
  type CleanupTaskResult,
} from "./libraryCleanup";
import {
  cleanupParentLocation,
  cleanupLocationKey,
  readCleanupLocation,
  writeCleanupLocation,
  type CleanupHistoryEntry,
  type CleanupLocation,
  type CleanupViewMode,
} from "./libraryCleanupLocation";
import {
  registerCleanupConsoleActions,
  resetCleanupTask,
  setCleanupInventoryState,
  updateCleanupTask,
} from "./libraryCleanupTaskStore";
import type { MediaScanTaskSnapshot } from "./mediaRootScanCache";
import { isDocumentVisible, resolvePollingDelayMs, type PollingBackoffStep } from "./pollingSchedule";

type CleanupInventoryResponse = CleanupInventory;
const cleanupLazyBatchSize = 50;
// 重扫进度：可见时 1.2 秒一跳；连续读不到就退避，连续失败到上限就如实报错并让按钮恢复可用。
const scanStatusPollingIntervalMs = 1_200;
const scanStatusPollingFailureLimit = 5;
const scanStatusPollingBackoff: PollingBackoffStep[] = [
  { minFailures: 2, delayMs: 4_000 },
  { minFailures: 3, delayMs: 10_000 },
];

function createInventoryQuery(filter: CleanupFilter, page: number, pageSize: number) {
  const params = new URLSearchParams();
  if (filter.category) params.set("category", filter.category);
  // 媒体库可多选：同名参数重复出现，服务端用 getAll 读。
  for (const rootId of filter.rootIds) params.append("rootId", rootId);
  if (filter.query) params.set("query", filter.query);
  params.set("sort", filter.sort);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return `/api/media-roots/cleanup-inventory?${params}`;
}

function createBrowseQuery(location: CleanupLocation, view: CleanupViewMode, filter: CleanupFilter, page: number, pageSize: number) {
  const params = new URLSearchParams({ view, sort: filter.sort, page: String(page), pageSize: String(pageSize) });
  if (location.kind === "directory") {
    params.set("rootId", location.rootId);
    if (location.directory) params.set("directory", location.directory);
  }
  for (const rootId of filter.rootIds) params.append("filterRootId", rootId);
  if (filter.category) params.set("category", filter.category);
  if (filter.query) params.set("query", filter.query);
  return `/api/media-roots/cleanup/browse?${params}`;
}

export type CleanupTaskStateResponse = {
  taskId?: string;
  status?: "idle" | "running" | "paused" | "cancelled" | "completed" | "failed";
  total?: number;
  done?: number;
  deletedBytes?: number;
  failedCount?: number;
  missingCount?: number;
  current?: string;
  error?: string | null;
  result?: {
    deleted: number;
    missing: number;
    failed: number;
    deletedBytes: number;
    aborted: boolean;
    failedItems: CleanupTaskResult["failedItems"];
  };
};

type CleanupStreamEvent = {
  type: string;
  status?: "running" | "paused";
  error?: string;
  taskId?: string;
  total?: number;
  done?: number;
  deletedBytes?: number;
  failedCount?: number;
  missingCount?: number;
  current?: string;
  deleted?: number;
  missing?: number;
  failed?: number;
  aborted?: boolean;
  failedItems?: CleanupTaskResult["failedItems"];
};

function cleanupProgressFrom(source: Partial<CleanupTaskProgress>): CleanupTaskProgress {
  return {
    done: source.done ?? 0,
    total: source.total ?? 0,
    deletedBytes: source.deletedBytes ?? 0,
    failedCount: source.failedCount ?? 0,
    missingCount: source.missingCount ?? 0,
    current: source.current ?? "",
  };
}

function cleanupResultFrom(source: CleanupTaskStateResponse["result"] | CleanupStreamEvent): CleanupTaskResult {
  return {
    deleted: source?.deleted ?? 0,
    missing: source?.missing ?? 0,
    failed: source?.failed ?? source?.failedItems?.length ?? 0,
    deletedBytes: source?.deletedBytes ?? 0,
    aborted: source?.aborted === true,
    failedItems: source?.failedItems ?? [],
  };
}

export type CleanupPageState = {
  phase: CleanupTaskPhase;
  inventory: CleanupInventory | null;
  browse: CleanupBrowseResponse | null;
  location: CleanupLocation;
  view: CleanupViewMode;
  canGoBack: boolean;
  canGoForward: boolean;
  filter: CleanupFilter;
  isLoading: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  hasMore: boolean;
  loadError: string | null;
  actionError: string | null;
  scanProgress: MediaScanTaskSnapshot | null;
  selection: CleanupSelectionState;
  selectedSummary: { count: number; bytes: number; loading: boolean };
  selectedSummaryError: string | null;
  preparation: CleanupPreparation | null;
  preparationError: string | null;
  isPreparing: boolean;
  progress: CleanupTaskProgress | null;
  result: CleanupTaskResult | null;
  isItemSelected: (item: CleanupItem) => boolean;
  isDirectorySelected: (node: CleanupDirectoryNode) => boolean;
  isDirectoryIndeterminate: (node: CleanupDirectoryNode) => boolean;
};

export type LibraryCleanupPageController = CleanupPageState & {
  canDelete: boolean;
  deleteDisabledReason: string | undefined;
  /** 「选择已加载内容」不可用的原因。 */
  selectPageDisabledReason: string | undefined;
  isScanning: boolean;
  previewItem: CleanupItem | null;
  actions: CleanupPageActions;
};

export function useLibraryCleanupPage(options: {
  onTaskFinished?: (result: CleanupTaskResult) => void;
  scanMediaRoots: () => Promise<void>;
  /** 右下角全局提示条：复制路径这类"做完就有结果"的反馈走它，不占页面布局。 */
  onNotice: (text: string, tone?: "info" | "warning" | "error") => void;
}): LibraryCleanupPageController {
  const { onTaskFinished, scanMediaRoots, onNotice } = options;
  const [inventory, setInventory] = useState<CleanupInventory | null>(null);
  const [browse, setBrowse] = useState<CleanupBrowseResponse | null>(null);
  const [location, setLocation] = useState<CleanupLocation>(() => readCleanupLocation(
    typeof window === "undefined" ? null : window.sessionStorage,
  ) ?? { kind: "roots", rootIds: [] });
  const [view, setViewState] = useState<CleanupViewMode>(() => (
    typeof window !== "undefined" && window.localStorage.getItem("library-cleanup-view") === "list" ? "list" : "folders"
  ));
  const [backHistory, setBackHistory] = useState<CleanupHistoryEntry[]>([]);
  const [forwardHistory, setForwardHistory] = useState<CleanupHistoryEntry[]>([]);
  const [filter, setFilterState] = useState<CleanupFilter>(defaultCleanupFilter);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<MediaScanTaskSnapshot | null>(null);
  const [selection, setSelection] = useState<CleanupSelectionState>(null);
  const [selectedSummary, setSelectedSummary] = useState<{ count: number; bytes: number; loading: boolean }>({
    count: 0,
    bytes: 0,
    loading: false,
  });
  const [selectedSummaryError, setSelectedSummaryError] = useState<string | null>(null);
  const [preparation, setPreparation] = useState<CleanupPreparation | null>(null);
  const [preparationError, setPreparationError] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [phase, setPhase] = useState<CleanupTaskPhase>("idle");
  const [progress, setProgress] = useState<CleanupTaskProgress | null>(null);
  const [result, setResult] = useState<CleanupTaskResult | null>(null);
  const [previewItem, setPreviewItem] = useState<CleanupItem | null>(null);
  const requestSeq = useRef(0);
  const browseRequestSeq = useRef(0);
  const browseAbortRef = useRef<AbortController | null>(null);
  const loadMorePendingRef = useRef(false);
  const selectionRevision = useRef(0);
  const inventoryRef = useRef<CleanupInventory | null>(null);
  const browseRef = useRef<CleanupBrowseResponse | null>(null);
  const preparationRef = useRef<CleanupPreparation | null>(null);
  const selectionRef = useRef<CleanupSelectionState>(null);

  useEffect(() => { preparationRef.current = preparation; }, [preparation]);
  useEffect(() => { selectionRef.current = selection; }, [selection]);
  useEffect(() => { inventoryRef.current = inventory; }, [inventory]);
  useEffect(() => { browseRef.current = browse; }, [browse]);

  const loadBrowse = useCallback(async (
    targetLocation: CleanupLocation,
    targetView: CleanupViewMode,
    targetFilter: CleanupFilter,
    targetPage: number,
    { append = false }: { append?: boolean } = {},
  ) => {
    browseAbortRef.current?.abort();
    const abortController = new AbortController();
    browseAbortRef.current = abortController;
    const seq = browseRequestSeq.current + 1;
    browseRequestSeq.current = seq;
    if (append) {
      loadMorePendingRef.current = true;
      setIsLoadingMore(true);
      setLoadMoreError(null);
    } else {
      loadMorePendingRef.current = false;
      setIsLoadingMore(false);
      setLoadMoreError(null);
      setIsLoading(true);
    }
    try {
      const response = await fetchLocalJson<CleanupBrowseResponse>(
        createBrowseQuery(targetLocation, targetView, targetFilter, targetPage, cleanupLazyBatchSize),
        { signal: abortController.signal },
      );
      if (browseRequestSeq.current !== seq) return null;
      setBrowse((previous) => {
        const isSameSnapshot = previous
          && previous.version.scanRevision === response.version.scanRevision
          && previous.version.contentRevision === response.version.contentRevision
          && previous.version.protectionRevision === response.version.protectionRevision;
        if (!append || !isSameSnapshot
          || cleanupLocationKey(previous.location) !== cleanupLocationKey(response.location)) return response;
        const nodeKeys = new Set(previous.nodes.map(cleanupBrowseNodeKey));
        const appendedNodes = response.nodes.filter((node) => {
          const key = cleanupBrowseNodeKey(node);
          if (nodeKeys.has(key)) return false;
          nodeKeys.add(key);
          return true;
        });
        return { ...response, nodes: [...previous.nodes, ...appendedNodes] };
      });
      setLocation((previous) => cleanupLocationKey(previous) === cleanupLocationKey(response.location) ? previous : response.location);
      setLoadError(null);
      setLoadMoreError(null);
      writeCleanupLocation(typeof window === "undefined" ? null : window.sessionStorage, response.location);
      return response;
    } catch (error) {
      if (browseRequestSeq.current !== seq) return null;
      const message = error instanceof Error ? error.message : "目录清单加载失败。";
      if (append) setLoadMoreError(message);
      else setLoadError(message);
      return null;
    } finally {
      if (browseRequestSeq.current === seq) {
        if (browseAbortRef.current === abortController) browseAbortRef.current = null;
        loadMorePendingRef.current = false;
        if (append) setIsLoadingMore(false);
        else setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => () => browseAbortRef.current?.abort(), []);

  // 清单是可见条目的兼容摘要：加载进度由 `loadBrowse` 的 isLoading 负责，
  // 所以这里不再自带"转圈"开关（以前那个 `silent` 分支的 5 个调用点全传 true，是死分支）。
  const loadInventory = useCallback(async (targetFilter: CleanupFilter, targetPage: number, targetPageSize: number) => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    try {
      const response = await fetchLocalJson<CleanupInventoryResponse>(
        createInventoryQuery(targetFilter, targetPage, targetPageSize),
      );
      if (requestSeq.current !== seq) return null;
      setInventory(response);
      setLoadError(null);
      return response;
    } catch (error) {
      if (requestSeq.current !== seq) return null;
      setLoadError(error instanceof Error ? error.message : "清单加载失败。");
      return null;
    }
  }, []);

  useEffect(() => {
    // 旧清单只保留作兼容摘要；可见条目由 browse 按固定批次渐进加载。
    void loadInventory(filter, 1, cleanupLazyBatchSize);
  }, [filter, loadInventory]);

  useEffect(() => {
    void loadBrowse(location, view, filter, 1);
  }, [filter, loadBrowse, location, view]);

  const loadNextPage = useCallback(() => {
    if (loadMorePendingRef.current || !browse || browse.page.page >= browse.page.pageCount) return;
    void loadBrowse(location, view, filter, browse.page.page + 1, { append: true });
  }, [browse, filter, loadBrowse, location, view]);

  // 服务端任务可能由别的入口（后台任务卡片、命令面板）启动或结束，进入页面时先认领一次，
  // 别把"任务还在跑"显示成"没有任务"。
  useEffect(() => {
    let cancelled = false;
    void fetchLocalJson<CleanupTaskStateResponse>("/api/media-roots/cleanup-task").then((state) => {
      if (cancelled || !state || state.status === "idle" || !state.status) return;
      if (state.status === "running" || state.status === "paused") {
        const claimed = cleanupProgressFrom(state);
        setPhase(state.status);
        setProgress(claimed);
        updateCleanupTask({
          phase: state.status,
          statusText: state.status === "paused" ? "清理已暂停" : "正在清理媒体库",
          taskId: state.taskId ?? null,
          progress: claimed,
        });
        return;
      }
      // 已完成/失败但页面重新挂载：把结果接回来，别让用户以为任务没跑过。
      const taskResult = state.result;
      if (!taskResult) return;
      const finished = cleanupResultFrom(taskResult);
      setResult(finished);
      setPhase("completed");
      updateCleanupTask({
        phase: "completed",
        statusText: finished.aborted ? "清理已取消" : "清理完成",
        result: finished,
        progress: null,
      });
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // 重新扫描走既有扫描接口 + 进度轮询：清理页不自己造第二套扫描进度。
  const isScanning = scanProgress?.status === "running";
  useEffect(() => {
    if (!isScanning) return undefined;
    let cancelled = false;
    let timerId: number | null = null;
    let consecutiveFailures = 0;
    function schedule() {
      const delay = resolvePollingDelayMs({
        visible: isDocumentVisible(),
        visibleMs: scanStatusPollingIntervalMs,
        consecutiveFailures,
        backoff: scanStatusPollingBackoff,
      });
      if (delay === null || cancelled) return;
      timerId = window.setTimeout(() => { void poll(); }, delay);
    }
    async function poll() {
      timerId = null;
      let snapshot: MediaScanTaskSnapshot;
      try {
        snapshot = await fetchLocalJson<MediaScanTaskSnapshot>("/api/media-roots/scan-status");
      } catch (error) {
        if (cancelled) return;
        consecutiveFailures += 1;
        // 读不到状态必须说出来并给出口：以前这里 catch 掉之后 isScanning 永远是 true，
        // 「重新扫描媒体库」按钮会永久停在"扫描中"且禁用，只能刷新页面。
        if (consecutiveFailures >= scanStatusPollingFailureLimit) {
          setScanProgress(null);
          setLoadError(error instanceof Error
            ? `读取扫描状态失败：${error.message}。请重试或刷新页面。`
            : "读取扫描状态失败，请重试或刷新页面。");
          return;
        }
        schedule();
        return;
      }
      if (cancelled) return;
      consecutiveFailures = 0;
      setScanProgress(snapshot);
      if (snapshot.status !== "running") {
        setScanProgress(null);
        // 新扫完一轮 → 旧选择与旧确认都作废，不能把旧路径静默套到新文件上。
        setSelection(null);
        setPreparation(null);
        setIsPreparing(true);
        void loadInventory(filter, 1, cleanupLazyBatchSize).finally(() => {
          setIsPreparing(false);
        });
        void loadBrowse(location, view, filter, 1);
        return;
      }
      schedule();
    }
    const onVisibilityChange = () => {
      if (isDocumentVisible() && timerId === null && !cancelled) void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [filter, isScanning, loadBrowse, loadInventory, location, view]);

  const rescan = useCallback(async () => {
    setActionError(null);
    setScanProgress({ status: "running", rootsTotal: 0, rootsCompleted: 0, visitedFiles: 0, reusedFiles: 0, changedFiles: 0 });
    try {
      // 先订阅进度再触发扫描，避免"扫描很快但状态还没写"时页面一片空白。
      setScanProgress(await fetchLocalJson<MediaScanTaskSnapshot>("/api/media-roots/scan-status").catch(() => null)
        ?? { status: "running", rootsTotal: 0, rootsCompleted: 0, visitedFiles: 0, reusedFiles: 0, changedFiles: 0 });
      await scanMediaRoots();
    } catch (error) {
      setScanProgress(null);
      setActionError(error instanceof Error ? error.message : "媒体库扫描失败。");
    }
  }, [scanMediaRoots]);

  const setFilter = useCallback((patch: Partial<CleanupFilter>) => {
    setFilterState((previous) => ({ ...previous, ...patch }));
    if ("category" in patch || "query" in patch || "rootIds" in patch) {
      setSelection(null);
      setPreparation(null);
    }
  }, []);

  const toggleItem = useCallback((item: CleanupItem, selected: boolean) => {
    setSelection((previous) => applyCleanupItemToggle(previous, item, selected));
  }, []);

  // 「选择已加载内容」：把渐进加载出来的可选条目追加进已选，不清空已有选择。
  const pendingSelectPageRef = useRef(false);
  const selectPage = useCallback(() => {
    const currentBrowse = browseRef.current;
    const pageItems = currentBrowse
      ? currentBrowse.nodes.filter((node): node is CleanupItem & { kind: "file" } => node.kind === "file")
      : inventoryRef.current?.items ?? [];
    if (!currentBrowse && !inventoryRef.current) {
      // 命令面板可以在"刚导航到清理页、清单还没到手"时调用它：这时没有任何条目可加，
      // 先记下来，清单到手后补一次，不能点了一个「全选」却毫无反应。
      pendingSelectPageRef.current = true;
      return;
    }
    pendingSelectPageRef.current = false;
    setSelection((previous) => appendCleanupPageSelection(previous, pageItems).selection);
  }, []);

  // 补上「清单还没到手时点下的选择」：只在首批清单到达后补一次。
  useEffect(() => {
    if (!pendingSelectPageRef.current || (!browse && !inventory)) return;
    pendingSelectPageRef.current = false;
    const items = browse
      ? browse.nodes.filter((node): node is CleanupItem & { kind: "file" } => node.kind === "file")
      : inventory?.items ?? [];
    setSelection((previous) => appendCleanupPageSelection(previous, items).selection);
  }, [browse, inventory]);

  const selectFiltered = useCallback(() => {
    setSelection(createQueryCleanupSelection(filter));
  }, [filter]);

  const selectSuggested = useCallback(() => {
    if (browse?.location.kind === "directory" && browse.locationStatus === "ready") {
      const rootIds = browse.breadcrumbs[0]?.location.kind === "roots" ? browse.breadcrumbs[0].location.rootIds : [browse.location.rootId];
      setSelection(createScopeCleanupSelection({
        version: browse.version,
        rootIds,
        category: "",
        query: filter.query,
        rootId: browse.location.rootId,
        directory: browse.location.directory,
        risk: "low",
      }));
      return;
    }
    setSelection(createSuggestedCleanupSelection(filter));
  }, [browse, filter]);

  const currentHistoryEntry = useCallback((): CleanupHistoryEntry => ({
    location,
    view,
    filter: { ...filter, rootIds: [...filter.rootIds] },
  }), [filter, location, view]);

  const navigate = useCallback((target: CleanupLocation) => {
    setBackHistory((previous) => [...previous, currentHistoryEntry()].slice(-50));
    setForwardHistory([]);
    setLocation(target);
  }, [currentHistoryEntry]);

  const restoreHistoryEntry = useCallback((entry: CleanupHistoryEntry) => {
    if (entry.filter.query !== filter.query || entry.filter.category !== filter.category
      || entry.filter.rootIds.join("\0") !== filter.rootIds.join("\0")) {
      setSelection(null);
      setPreparation(null);
    }
    setLocation(entry.location);
    setViewState(entry.view);
    setFilterState(entry.filter as CleanupFilter);
  }, [filter]);

  const goBack = useCallback(() => {
    const entry = backHistory.at(-1);
    if (!entry) return;
    setBackHistory(backHistory.slice(0, -1));
    setForwardHistory((previous) => [currentHistoryEntry(), ...previous].slice(0, 50));
    restoreHistoryEntry(entry);
  }, [backHistory, currentHistoryEntry, restoreHistoryEntry]);

  const goForward = useCallback(() => {
    const [entry, ...rest] = forwardHistory;
    if (!entry) return;
    setForwardHistory(rest);
    setBackHistory((previous) => [...previous, currentHistoryEntry()].slice(-50));
    restoreHistoryEntry(entry);
  }, [currentHistoryEntry, forwardHistory, restoreHistoryEntry]);

  const goUp = useCallback(() => {
    const allRootIds = browse?.breadcrumbs[0]?.location.kind === "roots" ? browse.breadcrumbs[0].location.rootIds : [];
    const parent = browse?.parent ?? cleanupParentLocation(location, allRootIds);
    if (parent) navigate(parent);
  }, [browse?.breadcrumbs, browse?.parent, location, navigate]);

  const setView = useCallback((nextView: CleanupViewMode) => {
    setViewState(nextView);
    if (typeof window !== "undefined") window.localStorage.setItem("library-cleanup-view", nextView);
  }, []);

  const toggleDirectory = useCallback((node: CleanupDirectoryNode, selected: boolean) => {
    if (!browse || browse.locationStatus !== "ready") return;
    const rootIds = browse.breadcrumbs[0]?.location.kind === "roots" ? browse.breadcrumbs[0].location.rootIds : [node.rootId];
    setSelection((previous) => applyCleanupDirectoryToggle(previous, {
      version: browse.version,
      rootIds,
      category: filter.category,
      query: filter.query,
      rootId: node.rootId,
      directory: node.directory,
      selected,
    }));
  }, [browse, filter.category, filter.query]);

  const selectCurrentDirectory = useCallback(() => {
    if (!browse || browse.location.kind !== "directory" || browse.locationStatus !== "ready") return;
    const rootIds = browse.breadcrumbs[0]?.location.kind === "roots" ? browse.breadcrumbs[0].location.rootIds : [browse.location.rootId];
    setSelection(createScopeCleanupSelection({
      version: browse.version,
      rootIds,
      category: filter.category,
      query: filter.query,
      rootId: browse.location.rootId,
      directory: browse.location.directory,
    }));
  }, [browse, filter.category, filter.query]);

  const openCurrentDirectory = useCallback(async () => {
    if (!browse || browse.location.kind !== "directory") return;
    try {
      const opened = await fetchLocalJson<{ directory: string }>("/api/media-roots/cleanup/open-directory", {
        method: "POST",
        body: JSON.stringify({ rootId: browse.location.rootId, directory: browse.location.directory }),
      });
      onNotice(`已打开文件夹：${opened.directory}`, "info");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "无法打开当前文件夹。", "error");
    }
  }, [browse, onNotice]);

  const clearSelection = useCallback(() => {
    setSelection(null);
  }, []);

  const describeSelection = useCallback((current: CleanupSelectionState) => {
    if (!current) return null;
    if (current.mode === "scopes") return current;
    if (current.mode === "query") {
      const describeIdentity = (item: CleanupItemIdentity) => ({
        rootId: item.rootId,
        relativePath: item.relativePath,
      });
      return {
        mode: "query" as const,
        filter: current.filter,
        excluded: current.excluded.map((item) => ({ rootId: item.rootId, relativePath: item.relativePath })),
        // 「全选（当前列表）」追加进来的条目：服务端把条件结果与它们取并集。
        included: current.included.map(describeIdentity),
      };
    }
    return {
      mode: "explicit" as const,
      items: current.items.map((item) => ({
        rootId: item.rootId,
        relativePath: item.relativePath,
        size: item.size,
        mtime: item.mtime,
      })),
    };
  }, []);

  // 已选统计走无副作用接口；只有用户点击删除时才创建 confirmationId。
  useEffect(() => {
    let cancelled = false;
    const revision = selectionRevision.current + 1;
    selectionRevision.current = revision;
    const current = selectionRef.current;
    if (!current || (!browse && !inventoryRef.current)) {
      setSelectedSummary({ count: 0, bytes: 0, loading: false });
      setSelectedSummaryError(null);
      return undefined;
    }
    setSelectedSummary((previous) => ({ ...previous, loading: true }));
    const timer = window.setTimeout(() => {
      void fetchLocalJson<{ selectionRevision: number; summary: CleanupPreparation["summary"] }>("/api/media-roots/cleanup/selection-summary", {
        method: "POST",
        body: JSON.stringify({
          inventoryId: browse?.inventoryId ?? inventoryRef.current?.inventoryId,
          selectionRevision: revision,
          selection: describeSelection(current),
        }),
      }).then((prepared) => {
        if (cancelled || prepared.selectionRevision !== selectionRevision.current) return;
        setSelectedSummary({ count: prepared.summary.count, bytes: prepared.summary.bytes, loading: false });
        setSelectedSummaryError(null);
      }).catch((error) => {
        if (cancelled) return;
        // 统计失败要说出来：静默显示「已选 0 个」等于骗人。
        setSelectedSummary({ count: 0, bytes: 0, loading: false });
        setSelectedSummaryError(error instanceof Error ? error.message : "无法统计已选文件。");
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [browse?.inventoryId, describeSelection, inventory?.inventoryId, selection]);

  // 任务终态以 `GET /api/media-roots/cleanup-task` 为准，不依赖 NDJSON 连接还活着：
  // 暂停/继续/取消可能由另一个入口（后台任务卡片、命令面板）触发，页面刷新后也需要接管。
  const resolveTaskResult = useCallback(async (): Promise<CleanupTaskResult | null> => {
    const state = await fetchLocalJson<CleanupTaskStateResponse>("/api/media-roots/cleanup-task");
    if (!state || state.status === "idle" || state.status === "running" || state.status === "paused") return null;
    return cleanupResultFrom(state.result);
  }, []);

  const runDeletion = useCallback(async (confirmationId: string) => {
    setPhase("running");
    setProgress(null);
    updateCleanupTask({ phase: "running", statusText: "正在清理媒体库", progress: null, result: null, error: null });
    let streamError: string | null = null;
    await new Promise<void>((resolve) => {
      void readLocalApiStream<CleanupStreamEvent>(
        "/api/media-roots/cleanup",
        { method: "POST", body: JSON.stringify({ confirmationId }) },
        (event) => {
          switch (event.type) {
            case "started": {
              const started = cleanupProgressFrom({ total: event.total });
              updateCleanupTask({ taskId: event.taskId ?? null, progress: started });
              setProgress(started);
              break;
            }
            case "progress": {
              const nextProgress = cleanupProgressFrom(event);
              const nextPhase = event.status === "paused" ? "paused" : "running";
              setProgress(nextProgress);
              setPhase(nextPhase);
              updateCleanupTask({ progress: nextProgress, phase: nextPhase });
              break;
            }
            case "paused":
              setPhase("paused");
              updateCleanupTask({ phase: "paused", statusText: "清理已暂停" });
              break;
            case "resumed":
              setPhase("running");
              updateCleanupTask({ phase: "running", statusText: "正在清理媒体库" });
              break;
            case "done":
              resolve();
              break;
            default:
              break;
          }
        },
      ).catch((error) => {
        streamError = error instanceof Error ? error.message : "清理任务连接中断。";
        resolve();
      });
    });
    // 连接结束（正常 done、暂停、或者被别处取消/断开）后统一问一次服务端任务状态。
    let finished = await resolveTaskResult().catch(() => null);
    if (!finished && streamError) {
      setActionError(streamError);
    }
    if (!finished) {
      const state = await fetchLocalJson<CleanupTaskStateResponse>("/api/media-roots/cleanup-task").catch(() => null);
      if (state?.status === "paused") {
        setPhase("paused");
        return null;
      }
      if (state?.status === "running") {
        // 只是订阅断了（页面切换、网络抖动）：任务还在跑，交给后台任务入口看，不报成失败。
        setPhase("running");
        updateCleanupTask({ phase: "running", statusText: "正在清理媒体库", error: null });
        return null;
      }
      setPhase("failed");
      updateCleanupTask({ phase: "failed", statusText: "清理任务失败", error: streamError ?? "任务中断，可在结果面板重试失败项。" });
      return null;
    }
    setResult(finished);
    setPhase("completed");
    updateCleanupTask({
      phase: "completed",
      statusText: finished.aborted ? "清理已取消" : "清理完成",
      result: finished,
      progress: null,
    });
    return finished;
  }, [resolveTaskResult]);

  const confirmDelete = useCallback(async () => {
    const prepared = preparationRef.current;
    if (!prepared) {
      setActionError("确认信息已失效，请重新勾选后再试。");
      return;
    }
    setPreparation(null);
    const finished = await runDeletion(prepared.confirmationId);
    if (!finished) return;
    // 删除后清单与首页统计同时收敛。「已清理 N 个」的提示由 App 侧的全局提示条负责，
    // 这里不再另存一份（那行 <p> 从来不会显示：有 deletedNotice 时 result 一定已经有值）。
    setSelection(null);
    await loadInventory(filter, 1, cleanupLazyBatchSize);
    await loadBrowse(location, view, filter, 1);
    onTaskFinished?.(finished);
  }, [filter, loadBrowse, loadInventory, location, onTaskFinished, runDeletion, view]);

  const retryFailed = useCallback(async () => {
    const failed = result?.failedItems ?? [];
    if (!failed.length) return;
    const currentInventory = inventoryRef.current;
    if (!currentInventory) return;
    try {
      const prepared = await fetchLocalJson<CleanupPreparation>("/api/media-roots/cleanup/prepare", {
        method: "POST",
        body: JSON.stringify({
          inventoryId: currentInventory.inventoryId,
          selection: {
            mode: "explicit",
            items: failed.map((item) => ({ rootId: item.rootId, relativePath: item.relativePath })),
          },
        }),
      });
      setActionError(null);
      const finished = await runDeletion(prepared.confirmationId);
      if (!finished) return;
      setResult(finished);
      await loadInventory(filter, 1, cleanupLazyBatchSize);
      onTaskFinished?.(finished);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "重试失败项失败，请先重新扫描媒体库。");
    }
  }, [filter, loadInventory, onTaskFinished, result, runDeletion]);

  const pause = useCallback(async () => {
    try {
      await fetchLocalJson("/api/media-roots/cleanup-task/pause", { method: "POST", body: JSON.stringify({}) });
      setPhase("paused");
      updateCleanupTask({ phase: "paused", statusText: "清理已暂停" });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "暂停失败。");
    }
  }, []);

  const resume = useCallback(async () => {
    try {
      await fetchLocalJson("/api/media-roots/cleanup-task/resume", { method: "POST", body: JSON.stringify({}) });
      setPhase("running");
      updateCleanupTask({ phase: "running", statusText: "正在清理媒体库" });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "继续失败。");
    }
  }, []);

  const cancel = useCallback(async () => {
    try {
      await fetchLocalJson("/api/media-roots/cleanup-task", { method: "DELETE" });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "取消失败。");
    }
  }, []);

  const dismissResult = useCallback(() => {
    setResult(null);
    setPhase("idle");
    resetCleanupTask();
  }, []);

  // 「复制路径」复制的是**磁盘完整路径**：相对路径贴进文件管理器根本定位不到文件。
  // 根目录从服务端给的本机路径来（browser 源媒体库的本机路径只有服务端知道）。
  // 结果无论成败都用右下角的全局提示条回话：复制是个"点完就该有反馈"的动作。
  const copyPath = useCallback(async (item: { rootId: string; relativePath: string }) => {
    const serverPath = (inventoryRef.current?.summary.byRoot ?? [])
      .find((root) => root.rootId === item.rootId)?.serverPath ?? "";
    const absolutePath = joinCleanupAbsolutePath(serverPath, item.relativePath);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(absolutePath || item.relativePath);
      } else {
        throw new Error("clipboard-unavailable");
      }
      setActionError(null);
      onNotice(
        absolutePath ? `已复制完整路径：${absolutePath}` : "这个媒体库没有配置本机路径，只能复制相对路径。",
        absolutePath ? "info" : "warning",
      );
    } catch {
      onNotice("浏览器不允许写入剪贴板，请手动复制。", "warning");
    }
  }, [onNotice]);

  // 「打开所在文件夹」：路径只有服务端拼得出来（browser 源媒体库的本机路径在服务端），
  // 所以由服务端拉起系统文件管理器（explorer / open / xdg-open），页面只负责回执。
  // 单条失败不打断批量，最后汇总一句；全成功也要回话——点完一片安静等于没反应。
  const revealInFolder = useCallback(async (item: { rootId: string; relativePath: string }) => {
    try {
      const payload = await fetchLocalJson<{ absolutePath?: string; directory?: string }>("/api/media-roots/cleanup/reveal", {
        method: "POST",
        body: JSON.stringify({ rootId: item.rootId, relativePath: item.relativePath }),
      });
      // 回执带上服务端实际打开的目录：文件管理器开的是"所在文件夹"而不是选中文件本身
      // （Windows 上 `/select,` 对长中文/方括号路径会跳到「文档」，见 server/fileManagerReveal.mjs），
      // 用文件路径冒充目录会让用户以为打开错了地方。
      const openedDirectory = payload?.directory || payload?.absolutePath || "";
      onNotice(openedDirectory ? `已在文件管理器中打开所在文件夹：${openedDirectory}` : "已打开所在文件夹。", "info");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "打开所在文件夹失败。", "warning");
    }
  }, [onNotice]);

  const openConfirm = useCallback(async () => {
    const current = selectionRef.current;
    const currentInventory = inventoryRef.current;
    const inventoryId = browse?.inventoryId ?? currentInventory?.inventoryId;
    if (!current || !inventoryId) {
      // 弹窗已经由点击打开：这里必须留下原因，不能给一个按钮全灰的空壳。
      setPreparation(null);
      setPreparationError("选择已经失效，请重新勾选后再试。");
      return;
    }
    setIsPreparing(true);
    setPreparationError(null);
    try {
      const prepared = await fetchLocalJson<CleanupPreparation>("/api/media-roots/cleanup/prepare", {
        method: "POST",
        body: JSON.stringify({
          inventoryId,
          selection: describeSelection(current),
        }),
      });
      setPreparation(prepared);
      setSelectedSummary({ count: prepared.summary.count, bytes: prepared.summary.bytes, loading: false });
    } catch (error) {
      setPreparation(null);
      setPreparationError(error instanceof Error ? error.message : "无法准备删除确认。");
    } finally {
      setIsPreparing(false);
    }
  }, [browse?.inventoryId, describeSelection]);

  const closeConfirm = useCallback(() => {
    setPreparation(null);
    setPreparationError(null);
  }, []);

  const hasLocalRoot = (inventory?.summary.byRoot ?? []).some((root) => root.hasLocalPath)
    || (inventory?.scan.missingLocalPathRoots.length ?? 0) === 0;
  const canDelete = selectedSummary.count > 0 && !isPreparing && phase !== "running" && phase !== "paused" && !isLoading;
  const deleteDisabledReason = cleanupTriggerDisabledReason({
    selectionCount: selectedSummary.count,
    isStale: browse ? browse.locationStatus !== "ready" : inventory?.isStale === true,
    hasLocalRoot,
    phase: isLoading ? "loading" : phase,
  });

  const hasMore = Boolean(browse && browse.page.page < browse.page.pageCount);

  // 已加载内容的选择预演：还有几条没进已选、点击后会不会真的新增。
  // 预演与真正执行共用同一个 appendCleanupPageSelection，数字不会两处各算一遍。
  const pageItems = useMemo(
    () => browse ? browse.nodes.filter((node): node is CleanupItem & { kind: "file" } => node.kind === "file") : inventory?.items ?? [],
    [browse, inventory?.items],
  );
  const pageSelectionAppend = useMemo(
    () => appendCleanupPageSelection(selection, pageItems),
    // pageItems 引用只在新批次到达时变化，避免每次渲染重复计算。
    [pageItems, selection],
  );
  const pageSelectableCount = useMemo(() => pageItems.filter((item) => item.selectable).length, [pageItems]);
  const selectPageDisabledReason = cleanupSelectPageDisabledReason({
    pageSelectableCount,
    pagePendingCount: pageSelectionAppend.added.length,
  });

  // 行的勾选状态统一走选择判定器：显式选择、条件覆盖、以及「全选（当前列表）」追加进来的
  // 条目都算选中，用户看到的就是真正会删的东西。
  const selectionMatcher = useMemo(() => createCleanupSelectionMatcher(selection), [selection]);
  const isItemSelected = useCallback((item: CleanupItem) => selectionMatcher(item), [selectionMatcher]);
  const isDirectorySelected = useCallback((node: CleanupDirectoryNode) => {
    return getCleanupDirectorySelectionState(selection, node).selected;
  }, [selection]);
  const isDirectoryIndeterminate = useCallback((node: CleanupDirectoryNode) => {
    return getCleanupDirectorySelectionState(selection, node).indeterminate;
  }, [selection]);

  // 把清单相关的计数挂到 App 级：命令面板/后台任务卡片在页面卸载后也要能给出 disabledReason。
  useEffect(() => {
    setCleanupInventoryState({
      isStale: browse ? browse.locationStatus !== "ready" : inventory?.isStale === true,
      suggestedCount: browse
        ? browse.facets.byCategory.reduce((sum, bucket) => sum + bucket.suggestedCount, 0)
        : inventory?.summary.suggested.count ?? 0,
      failedCount: result?.failedItems.length ?? 0,
      pageSelectableCount,
      pagePendingCount: pageSelectionAppend.added.length,
      canGoBack: backHistory.length > 0,
      canGoForward: forwardHistory.length > 0,
      canGoUp: Boolean(browse?.parent),
      canUseDirectory: browse?.location.kind === "directory" && browse.locationStatus === "ready",
      canOpenDirectory: browse?.capabilities.canOpenDirectory === true,
    });
  }, [
    browse,
    inventory?.isStale,
    inventory?.summary.suggested.count,
    pageSelectableCount,
    pageSelectionAppend.added.length,
    result?.failedItems.length,
    backHistory.length,
    browse?.capabilities.canOpenDirectory,
    browse?.location.kind,
    browse?.locationStatus,
    browse?.parent,
    forwardHistory.length,
  ]);

  useEffect(() => {
    registerCleanupConsoleActions({
      pause: () => { void pause(); },
      resume: () => { void resume(); },
      cancel: () => { void cancel(); },
      retryFailed: () => { void retryFailed(); },
      rescan: () => { void rescan(); },
      selectSuggested,
      selectPage,
      back: goBack,
      forward: goForward,
      up: goUp,
      showFolders: () => setView("folders"),
      showList: () => setView("list"),
      selectCurrentDirectory,
      openCurrentDirectory: () => { void openCurrentDirectory(); },
    });
    return () => registerCleanupConsoleActions(null);
  }, [cancel, goBack, goForward, goUp, openCurrentDirectory, pause, rescan, retryFailed, resume, selectCurrentDirectory, selectPage, selectSuggested, setView]);

  return {
    phase,
    inventory,
    browse,
    location,
    view,
    canGoBack: backHistory.length > 0,
    canGoForward: forwardHistory.length > 0,
    filter,
    isLoading,
    isLoadingMore,
    loadMoreError,
    hasMore,
    loadError,
    actionError,
    scanProgress,
    selection,
    selectedSummary,
    selectedSummaryError,
    preparation,
    preparationError,
    isPreparing,
    progress,
    result,
    canDelete,
    deleteDisabledReason,
    selectPageDisabledReason,
    isScanning,
    previewItem,
    isItemSelected,
    isDirectorySelected,
    isDirectoryIndeterminate,
    actions: {
      load: () => { void loadInventory(filter, 1, cleanupLazyBatchSize); void loadBrowse(location, view, filter, 1); },
      rescan,
      setFilter,
      loadNextPage,
      toggleItem,
      selectPage,
      selectFiltered,
      selectSuggested,
      clearSelection,
      setPreviewItem,
      openConfirm,
      closeConfirm,
      confirmDelete,
      pause,
      resume,
      cancel,
      retryFailed,
      dismissResult,
      copyPath,
      revealInFolder,
      navigate,
      goBack,
      goForward,
      goUp,
      setView,
      toggleDirectory,
      selectCurrentDirectory,
      openCurrentDirectory,
    },
  };
}
