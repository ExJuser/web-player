/**
 * 库外文件清理任务的 App 级状态源。
 *
 * 任务控制权**不在页面组件里**：删除任务由服务端 `taskId` 持有，这里只保存"当前这次清理"
 * 的进度、结果与取消句柄。页面离开、视图切换、组件卸载都不会丢任务——否则用户一离开
 * `#/cleanup`，后台任务卡片就再也看不到它，暂停/继续/取消也没有落点。
 *
 * 用 useSyncExternalStore 订阅，避免把任务状态塞进 App 的 useState 引起整页重渲染。
 */
import type { CleanupTaskPhase, CleanupTaskProgress, CleanupTaskResult } from "./libraryCleanup";

export type CleanupTaskSnapshot = {
  phase: CleanupTaskPhase;
  /** 客户端"正在准备/正在写入"这类本地阶段说明，服务端 phase 之外的原因也说清。 */
  statusText: string;
  taskId: string | null;
  inventoryId: string | null;
  progress: CleanupTaskProgress | null;
  result: CleanupTaskResult | null;
  error: string | null;
};

const idleSnapshot: CleanupTaskSnapshot = {
  phase: "idle",
  statusText: "",
  taskId: null,
  inventoryId: null,
  progress: null,
  result: null,
  error: null,
};

let snapshot: CleanupTaskSnapshot = idleSnapshot;
const listeners = new Set<() => void>();

function emit() {
  // 任务 phase 也在 console 快照里：通知前先把它对齐，否则订阅方拿到的是过期 phase。
  refreshConsoleState();
  listeners.forEach((listener) => listener());
}

export function subscribeCleanupTask(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCleanupTaskSnapshot(): CleanupTaskSnapshot {
  return snapshot;
}

export function updateCleanupTask(patch: Partial<CleanupTaskSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function resetCleanupTask() {
  snapshot = idleSnapshot;
  emit();
}

/** 任务结束（完成/失败）后保留结果，直到用户开始下一次清理或手动清空。 */
export function hasActiveCleanupTask(current: CleanupTaskSnapshot = snapshot): boolean {
  return current.phase === "preparing" || current.phase === "running" || current.phase === "paused";
}

export function hasCleanupTaskContent(current: CleanupTaskSnapshot = snapshot): boolean {
  return current.phase !== "idle";
}

/**
 * 清理页注册给 App 的"当前状态 + 动作"。
 *
 * 命令面板与后台任务卡片在**清理页没挂载**时也必须能操作（暂停/继续/取消/重试失败项），
 * 所以这里允许页面把动作挂上来；页面卸载时注册的 actions 失效，但服务端任务状态还在
 * （删除任务由服务端 taskId 持有），后台任务行至少能给出"打开清理页"。
 *
 * phase 以任务状态源为准：页面只是把清单相关的计数（低风险项、失败项）补进来。
 */
export type CleanupConsoleState = {
  phase: CleanupTaskPhase;
  isStale: boolean;
  suggestedCount: number;
  failedCount: number;
  /** 当前清单页里可勾选的条目数（「全选（当前列表）」的范围分母）。 */
  pageSelectableCount: number;
  /** 当前页里还没进已选的条目数：为 0 说明「全选（当前列表）」点了也没有新增。 */
  pagePendingCount: number;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoUp: boolean;
  canUseDirectory: boolean;
  canOpenDirectory: boolean;
};

const emptyInventoryState = {
  isStale: false,
  suggestedCount: 0,
  failedCount: 0,
  pageSelectableCount: 0,
  pagePendingCount: 0,
  canGoBack: false,
  canGoForward: false,
  canGoUp: false,
  canUseDirectory: false,
  canOpenDirectory: false,
};

let inventoryState = emptyInventoryState;
let consoleActions: CleanupConsoleActions | null = null;
const consoleListeners = new Set<() => void>();

// `getCleanupConsoleState` 是 useSyncExternalStore 的 getSnapshot：必须返回稳定引用，
// 每次调用新建对象会让 React 认为快照永远在变，进而在 passive effect 里无限强制重渲染。
// 这里缓存一份，只在任务状态或清单计数真正变化时重建。
let consoleState: CleanupConsoleState = {
  ...emptyInventoryState,
  phase: idleSnapshot.phase,
};

function refreshConsoleState() {
  const next = {
    phase: snapshot.phase,
    isStale: inventoryState.isStale,
    suggestedCount: inventoryState.suggestedCount,
    failedCount: inventoryState.failedCount,
    pageSelectableCount: inventoryState.pageSelectableCount,
    pagePendingCount: inventoryState.pagePendingCount,
    canGoBack: inventoryState.canGoBack,
    canGoForward: inventoryState.canGoForward,
    canGoUp: inventoryState.canGoUp,
    canUseDirectory: inventoryState.canUseDirectory,
    canOpenDirectory: inventoryState.canOpenDirectory,
  };
  if (
    next.phase === consoleState.phase
    && next.isStale === consoleState.isStale
    && next.suggestedCount === consoleState.suggestedCount
    && next.failedCount === consoleState.failedCount
    && next.pageSelectableCount === consoleState.pageSelectableCount
    && next.pagePendingCount === consoleState.pagePendingCount
    && next.canGoBack === consoleState.canGoBack
    && next.canGoForward === consoleState.canGoForward
    && next.canGoUp === consoleState.canGoUp
    && next.canUseDirectory === consoleState.canUseDirectory
    && next.canOpenDirectory === consoleState.canOpenDirectory
  ) {
    return false;
  }
  consoleState = next;
  return true;
}

export type CleanupConsoleActions = {
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  retryFailed: () => void;
  rescan: () => void;
  selectSuggested: () => void;
  /** 「全选（当前列表）」：追加当前页可选条目，不替换已有选择。 */
  selectPage: () => void;
  back: () => void;
  forward: () => void;
  up: () => void;
  showFolders: () => void;
  showList: () => void;
  selectCurrentDirectory: () => void;
  openCurrentDirectory: () => void;
};

export function subscribeCleanupConsole(listener: () => void) {
  consoleListeners.add(listener);
  const unsubscribeTask = subscribeCleanupTask(listener);
  return () => {
    consoleListeners.delete(listener);
    unsubscribeTask();
  };
}

export function getCleanupConsoleState(): CleanupConsoleState {
  // 删除任务的 phase 来自任务状态源（可能在别的视图里被推进），不是页面的局部 state。
  return consoleState;
}

export function setCleanupInventoryState(patch: Partial<typeof emptyInventoryState>) {
  const next = { ...inventoryState, ...patch };
  if (
    next.isStale === inventoryState.isStale
    && next.suggestedCount === inventoryState.suggestedCount
    && next.failedCount === inventoryState.failedCount
    && next.pageSelectableCount === inventoryState.pageSelectableCount
    && next.pagePendingCount === inventoryState.pagePendingCount
    && next.canGoBack === inventoryState.canGoBack
    && next.canGoForward === inventoryState.canGoForward
    && next.canGoUp === inventoryState.canGoUp
    && next.canUseDirectory === inventoryState.canUseDirectory
    && next.canOpenDirectory === inventoryState.canOpenDirectory
  ) {
    return;
  }
  inventoryState = next;
  refreshConsoleState();
  consoleListeners.forEach((listener) => listener());
}

export function registerCleanupConsoleActions(actions: CleanupConsoleActions | null) {
  consoleActions = actions;
}

export function getCleanupConsoleActions(): CleanupConsoleActions | null {
  return consoleActions;
}
