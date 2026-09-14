import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { RefreshCw } from "lucide-react";

import { LibraryCleanupActionBar } from "./LibraryCleanupActionBar";
import { LibraryCleanupBrowser } from "./LibraryCleanupBrowser";
import { LibraryCleanupCategoryNav } from "./LibraryCleanupCategoryNav";
import { LibraryCleanupConfirmDialog } from "./LibraryCleanupConfirmDialog";
import { LibraryCleanupList } from "./LibraryCleanupList";
import { LibraryCleanupLocationBar } from "./LibraryCleanupLocationBar";
import { LibraryCleanupPreview } from "./LibraryCleanupPreview";
import { LibraryCleanupResultPanel } from "./LibraryCleanupResultPanel";
import { ControlSelect } from "./ControlSelect";
import { ModalDialog } from "./ModalDialog";
import { fetchLocalJson } from "./localApiClient";
import {
  clampCleanupPreviewWidth,
  cleanupPreviewWidthDefault,
  cleanupPreviewWidthFromDrag,
  cleanupPreviewWidthLimit,
  readCleanupPreviewWidth,
  writeCleanupPreviewWidth,
} from "./cleanupPreviewWidth";
import { describeMediaScanProgress } from "./mediaRootScanCache";
import {
  canRevealCleanupItem,
  cleanupRevealDisabledReason,
  cleanupSortOptions,
  describeCleanupFreshness,
  formatCleanupBytes,
  formatCleanupCount,
  joinCleanupAbsolutePath,
  toggleCleanupRootFilter,
  type CleanupTaskResult,
} from "./libraryCleanup";
import { useLibraryCleanupPage } from "./useLibraryCleanupPage";

type LibraryCleanupSectionProps = {
  /** 触发一次「重新扫描媒体库」，并由 App 侧同步刷新全局媒体库（不用清理页自己再写一份）。 */
  onRescanMediaRoots: () => Promise<void>;
  onTaskFinished: (result: CleanupTaskResult) => void;
  /** 右下角全局提示条（App 的 .app-notice）：复制路径等即时反馈走它。 */
  onNotice: (text: string, tone?: "info" | "warning" | "error") => void;
};

export function LibraryCleanupSection({
  onRescanMediaRoots,
  onTaskFinished,
  onNotice,
}: LibraryCleanupSectionProps) {
  const controller = useLibraryCleanupPage({ onTaskFinished, scanMediaRoots: onRescanMediaRoots, onNotice });
  const {
    inventory,
    browse,
    location,
    view,
    filter,
    page,
    pageSize,
    pageSizeOptions,
    pagination,
    isLoading,
    loadError,
    actionError,
    scanProgress,
    selectedSummary,
    preparation,
    preparationError,
    isPreparing,
    phase,
    progress,
    result,
  } = controller;
  const { actions } = controller;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!event.altKey) return;
      if (event.key === "ArrowLeft" && controller.canGoBack) actions.goBack();
      else if (event.key === "ArrowRight" && controller.canGoForward) actions.goForward();
      else if (event.key === "ArrowUp" && browse?.parent) actions.goUp();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actions, browse?.parent, controller.canGoBack, controller.canGoForward]);

  const [pageInput, setPageInput] = useState(String(page));
  useEffect(() => { setPageInput(String(page)); }, [page]);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewZoomRequest, setPreviewZoomRequest] = useState(0);
  const previewItem = controller.previewItem;
  useEffect(() => {
    setPreviewKey(previewItem ? `${previewItem.rootId}|${previewItem.relativePath}` : null);
  }, [previewItem]);

  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSelectionOpen, setIsSelectionOpen] = useState(false);
  const [selectionItems, setSelectionItems] = useState<{
    items: Array<{ rootId: string; relativePath: string; name: string; size: number }>;
    page: { page: number; pageSize: number; total: number; pageCount: number };
  } | null>(null);
  const [selectionItemsLoading, setSelectionItemsLoading] = useState(false);
  const [selectionItemsError, setSelectionItemsError] = useState<string | null>(null);

  const loadSelectionItems = async (targetPage: number) => {
    const inventoryId = browse?.inventoryId ?? inventory?.inventoryId;
    if (!controller.selection || !inventoryId) return;
    setSelectionItemsLoading(true);
    setSelectionItemsError(null);
    try {
      const response = await fetchLocalJson<NonNullable<typeof selectionItems>>("/api/media-roots/cleanup/selection-items", {
        method: "POST",
        body: JSON.stringify({ inventoryId, selectionRevision: Date.now(), selection: controller.selection, page: targetPage, pageSize: 50 }),
      });
      setSelectionItems(response);
    } catch (error) {
      setSelectionItemsError(error instanceof Error ? error.message : "无法读取已选文件。");
    } finally {
      setSelectionItemsLoading(false);
    }
  };

  // 「清单 / 预览」的分栏宽度：拖中间那条分隔条，松手存 localStorage（纯 UI 便利数据）。
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [previewWidth, setPreviewWidth] = useState(
    () => readCleanupPreviewWidth(typeof window === "undefined" ? null : window.localStorage)
      ?? cleanupPreviewWidthDefault,
  );
  const previewWidthRef = useRef(previewWidth);
  useEffect(() => { previewWidthRef.current = previewWidth; }, [previewWidth]);
  const [isPreviewResizing, setIsPreviewResizing] = useState(false);

  const previewWidthLimit = () => cleanupPreviewWidthLimit(
    contentRef.current?.getBoundingClientRect().width ?? 0,
  );

  // 窗口变窄后旧宽度可能把清单挤没：按当前容器重新夹一次（不写回偏好，用户拖回去就行）。
  useEffect(() => {
    const handleResize = () => {
      const limit = previewWidthLimit();
      setPreviewWidth((previous) => Math.min(previous, limit));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const handlePreviewResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // 窄屏是上下堆叠，没有左右分栏可拖。
    if (event.button !== 0 || window.innerWidth <= 1080) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startWidth = previewWidthRef.current;
    const startX = event.clientX;
    const limit = previewWidthLimit();
    let current = startWidth;
    setIsPreviewResizing(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      current = cleanupPreviewWidthFromDrag(startWidth, moveEvent.clientX - startX, limit);
      setPreviewWidth(current);
    };
    const handlePointerUp = () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      setIsPreviewResizing(false);
      // 只在松手时落盘，拖动过程中不反复写 localStorage。
      writeCleanupPreviewWidth(typeof window === "undefined" ? null : window.localStorage, current);
    };

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp, { once: true });
  };

  const handlePreviewResizeKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    // 左方向键 = 把分隔条往左拖 = 预览变宽。
    const step = event.shiftKey ? 64 : 16;
    const delta = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
    if (!delta) return;
    event.preventDefault();
    const next = clampCleanupPreviewWidth(previewWidthRef.current + delta, previewWidthLimit());
    setPreviewWidth(next);
    writeCleanupPreviewWidth(typeof window === "undefined" ? null : window.localStorage, next);
  };

  const scanDescription = describeMediaScanProgress(scanProgress);
  const summary = inventory?.summary;
  const items = inventory?.items ?? [];
  const browserFileItems = browse?.nodes.filter((node) => node.kind === "file") ?? [];
  const scopedCategorySummary = browse?.facets.byCategory ?? summary?.byCategory ?? [];
  const scopedSuggested = scopedCategorySummary.reduce((acc, bucket) => ({
    count: acc.count + bucket.suggestedCount,
    bytes: acc.bytes + bucket.suggestedBytes,
  }), { count: 0, bytes: 0 });
  const scopedRootSummary = location.kind === "directory"
    ? (browse?.facets.byRoot ?? summary?.byRoot ?? []).filter((root) => root.rootId === location.rootId)
    : browse?.facets.byRoot ?? summary?.byRoot ?? [];

  const readinessNotice = useMemo(() => {
    if (!inventory) return null;
    if (inventory.scan.missingLocalPathRoots.length) {
      return `这些媒体库还没有配置本机路径，清理页无法读取它们的文件：${inventory.scan.missingLocalPathRoots.map((root) => root.label).join("、")}。请在首页媒体库里补上本机路径后再扫描。`;
    }
    if (inventory.scan.pendingRoots.length) {
      return `这些媒体库本轮还没有成功扫描过，清单里不包含它们的文件：${inventory.scan.pendingRoots.map((root) => root.label).join("、")}。点「重新扫描媒体库」即可。`;
    }
    return null;
  }, [inventory]);

  // 预览面板要显示"这个文件到底在磁盘哪儿"，口径与「复制路径」完全一致。
  const previewAbsolutePath = useMemo(() => {
    if (!previewItem) return "";
    const serverPath = (summary?.byRoot ?? [])
      .find((root) => root.rootId === previewItem.rootId)?.serverPath ?? "";
    return joinCleanupAbsolutePath(serverPath, previewItem.relativePath);
  }, [previewItem, summary?.byRoot]);

  const currentDirectoryPath = useMemo(() => {
    if (location.kind !== "directory") return "";
    if (browse?.capabilities.absolutePath) return browse.capabilities.absolutePath;
    const serverPath = (summary?.byRoot ?? []).find((root) => root.rootId === location.rootId)?.serverPath ?? "";
    return joinCleanupAbsolutePath(serverPath, location.directory);
  }, [browse?.capabilities.absolutePath, location, summary?.byRoot]);

  // 批量定位的禁用原因：清单页的条目就是「打开」的作用范围（选中集可能跨页，页面上看不到全貌），
  // 只在这些条目全都没有本机路径时才说"开不了"。0 选中不解释——按钮本来就是灰的。
  const selectionRevealDisabledReason = useMemo(() => {
    if (items.length && items.every((item) => !canRevealCleanupItem(summary?.byRoot ?? [], item))) {
      return "这些媒体库都没有配置本机路径，无法打开所在文件夹；可以改用「复制路径」。";
    }
    return undefined;
  }, [items, summary?.byRoot]);

  return (
    <section className={`library-cleanup${isConfirmOpen || preparation ? " confirm-open" : ""}`} aria-label="库外文件清理">
      <header className="library-cleanup-head">
        {/* 只留标题：这里不放「返回首页」（顶栏有全局入口），也不放那行解释文案
            （分类名、风险提示与确认弹窗已经把「会删什么、不会删什么」说清楚了）。 */}
        <h1>库外文件清理</h1>
        <div className="library-cleanup-head-actions">
          <button className="secondary-button" type="button" disabled={isLoading} onClick={actions.load}>
            <RefreshCw size={16} className={isLoading ? "spin-icon" : undefined} />
            刷新清单
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={controller.isScanning || !(inventory?.scan.rootsTotal ?? 0)}
            title={!(inventory?.scan.rootsTotal ?? 0) ? "还没有可扫描的媒体库" : "重新扫描全部媒体库"}
            onClick={() => { void actions.rescan(); }}
          >
            <RefreshCw size={16} className={controller.isScanning ? "spin-icon" : undefined} />
            {controller.isScanning ? "扫描中" : "重新扫描媒体库"}
          </button>
        </div>
      </header>

      <div className="library-cleanup-status">
        {/* 首屏还没有清单时状态条也得说人话，不能是一条空框。 */}
        {!inventory && isLoading ? (
          <span className="library-cleanup-status-item">正在加载清单…</span>
        ) : null}
        {scanDescription && controller.isScanning ? (
          <span className="library-cleanup-status-item">{scanDescription.statusText}：{scanDescription.meta}</span>
        ) : null}
        {inventory ? (
          <span className="library-cleanup-status-item">{describeCleanupFreshness(inventory)}</span>
        ) : null}
        {summary ? (
          <span className="library-cleanup-status-item">
            全部 {formatCleanupCount(summary.count)} 个 · {formatCleanupBytes(summary.bytes)} ·
            低风险 {formatCleanupCount(summary.suggested.count)} 个
          </span>
        ) : null}
        {summary && summary.issueCount > 0 ? (
          <span className="library-cleanup-status-item library-cleanup-status-warning">
            {formatCleanupCount(summary.issueCount)} 处读取问题（不可删除，可重新扫描重试）
          </span>
        ) : null}
        {/* 扫描范围不完整属于「状态」：放进这条常驻状态条里，出现/消失都不会推动页面。 */}
        {readinessNotice ? (
          <span className="library-cleanup-status-item library-cleanup-status-warning">{readinessNotice}</span>
        ) : null}
      </div>

      <LibraryCleanupLocationBar
        browse={browse}
        view={view}
        canGoBack={controller.canGoBack}
        canGoForward={controller.canGoForward}
        currentPath={currentDirectoryPath}
        onNavigate={actions.navigate}
        onBack={actions.goBack}
        onForward={actions.goForward}
        onUp={actions.goUp}
        onViewChange={actions.setView}
        onCopyPath={() => {
          if (!currentDirectoryPath) return;
          void navigator.clipboard.writeText(currentDirectoryPath)
            .then(() => onNotice(`已复制路径：${currentDirectoryPath}`, "info"))
            .catch(() => onNotice("复制路径失败，请检查剪贴板权限。", "error"));
        }}
        onOpenDirectory={() => { void actions.openCurrentDirectory(); }}
      />

      {/* 「出现又消失」的错误与结果一律走右下角固定浮层：放进布局流会把下面的清单推下去再弹回来。
          普通「全都删掉了」只由全局提示条播报，这里只在有失败项要重试、或有「已消失」要解释时才出面。 */}
      <div className="library-cleanup-alerts">
        {loadError ? <p className="library-cleanup-error">清单加载失败：{loadError}</p> : null}
        {actionError ? <p className="library-cleanup-error">{actionError}</p> : null}
        {result && (result.failed > 0 || result.missing > 0) ? (
          <LibraryCleanupResultPanel
            result={result}
            byRoot={summary?.byRoot ?? []}
            onRetryFailed={() => { void actions.retryFailed(); }}
            onCopyPath={(item) => { void actions.copyPath(item); }}
            onRevealInFolder={(item) => { void actions.revealInFolder(item); }}
            onDismiss={actions.dismissResult}
          />
        ) : null}
      </div>

      <div className="library-cleanup-body">
        {inventory ? (
          <LibraryCleanupCategoryNav
            byCategory={scopedCategorySummary}
            byRoot={scopedRootSummary}
            category={filter.category}
            rootIds={filter.rootIds}
            totalCount={browse?.scopeSummary.matchedCount ?? summary?.count ?? 0}
            totalBytes={browse?.scopeSummary.matchedBytes ?? summary?.bytes ?? 0}
            suggestedCount={browse ? scopedSuggested.count : summary?.suggested.count ?? 0}
            suggestedBytes={browse ? scopedSuggested.bytes : summary?.suggested.bytes ?? 0}
            onCategoryChange={(category) => actions.setFilter({ category })}
            onToggleRoot={(rootId) => actions.setFilter({
              rootIds: rootId ? toggleCleanupRootFilter(filter.rootIds, rootId) : [],
            })}
          />
        ) : null}

        <div className="library-cleanup-main">
          <div className="library-cleanup-toolbar">
            <label className="library-cleanup-search">
              <input
                type="search"
                value={filter.query}
                placeholder="在当前位置及子文件夹中搜索…"
                aria-label="在当前位置及子文件夹中搜索"
                onChange={(event) => actions.setFilter({ query: event.target.value })}
              />
            </label>
            {/* 排序作用于右侧清单，跟搜索框同一行；不要塞回左侧分类导航。 */}
            <ControlSelect
              label="排序"
              ariaLabel="库外文件排序方式"
              value={filter.sort}
              options={cleanupSortOptions}
              onChange={(sort) => actions.setFilter({ sort })}
              className="library-cleanup-sort-control"
              placement="down"
            />
            {isLoading ? <span className="library-cleanup-toolbar-note">正在加载清单…</span> : null}
            {selectedSummary.loading ? <span className="library-cleanup-toolbar-note">正在统计已选…</span> : null}
          </div>

          <div
            className="library-cleanup-content"
            ref={contentRef}
            // 预览列宽度走 CSS 变量：拖拽只改这一个值，不把宽度散到各处样式里。
            style={{ "--cleanup-preview-width": `${previewWidth}px` } as CSSProperties}
          >
            {browse && view === "folders" && !filter.query.trim() ? <LibraryCleanupBrowser
              nodes={browse.nodes}
              isLoading={isLoading}
              page={pagination.page}
              pageCount={pagination.pageCount}
              pageSize={pageSize}
              pageSizeOptions={pageSizeOptions}
              pageInput={pageInput}
              total={browse.page.totalNodes}
              start={pagination.start}
              end={pagination.end}
              previewKey={previewKey}
              isItemSelected={controller.isItemSelected}
              isDirectorySelected={controller.isDirectorySelected}
              isDirectoryIndeterminate={controller.isDirectoryIndeterminate}
              onNavigate={actions.navigate}
              onToggleDirectory={actions.toggleDirectory}
              onToggleItem={actions.toggleItem}
              onPreview={actions.setPreviewItem}
              onZoomPreview={(item) => {
                actions.setPreviewItem(item);
                setPreviewZoomRequest((previous) => previous + 1);
              }}
              onPageInputChange={setPageInput}
              onCommitPageInput={() => {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) actions.setPage(parsed);
                else setPageInput(String(page));
              }}
              onPageSizeChange={actions.setPageSize}
              onRequestPage={actions.setPage}
            /> : <LibraryCleanupList
              items={browse ? browserFileItems : items}
              byRoot={summary?.byRoot ?? []}
              isLoading={isLoading}
              pagination={pagination}
              pageSize={pageSize}
              pageSizeOptions={pageSizeOptions}
              pageInput={pageInput}
              total={browse?.page.totalNodes ?? inventory?.page.total ?? 0}
              previewKey={previewKey}
              isItemSelected={controller.isItemSelected}
              onPageInputChange={setPageInput}
              onCommitPageInput={() => {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) actions.setPage(parsed);
                else setPageInput(String(page));
              }}
              onPageSizeChange={actions.setPageSize}
              onRequestPage={actions.setPage}
              onToggleItem={actions.toggleItem}
              onPreview={actions.setPreviewItem}
              onZoomPreview={(item) => {
                actions.setPreviewItem(item);
                setPreviewZoomRequest((previous) => previous + 1);
              }}
              onCopyPath={(item) => { void actions.copyPath(item); }}
              onRevealInFolder={(item) => { void actions.revealInFolder(item); }}
            />}
            {/* 拖动改「清单 / 预览」宽度；窄屏上下堆叠时 CSS 会把它藏掉，键盘也能用方向键调。 */}
            <button
              className={`library-cleanup-preview-resizer${isPreviewResizing ? " is-dragging" : ""}`}
              type="button"
              aria-label="拖动调整预览宽度"
              title="拖动调整预览宽度（方向键也能调）"
              onPointerDown={handlePreviewResizePointerDown}
              onKeyDown={handlePreviewResizeKeyDown}
            />
            <LibraryCleanupPreview
              item={previewItem}
              zoomRequest={previewZoomRequest}
              absolutePath={previewAbsolutePath}
              onCopyPath={(item) => { void actions.copyPath(item); }}
              onRevealInFolder={(item) => { void actions.revealInFolder(item); }}
              canReveal={previewItem ? canRevealCleanupItem(summary?.byRoot ?? [], previewItem) : false}
              revealDisabledReason={previewItem ? cleanupRevealDisabledReason(summary?.byRoot ?? [], previewItem) : undefined}
            />
          </div>

          <LibraryCleanupActionBar
            selectedCount={selectedSummary.count}
            selectedBytes={selectedSummary.bytes}
            isSummaryLoading={selectedSummary.loading}
            summaryError={controller.selectedSummaryError}
            phase={phase}
            canDelete={controller.canDelete}
            deleteDisabledReason={controller.deleteDisabledReason}
            revealDisabledReason={selectionRevealDisabledReason}
            selectPageDisabledReason={controller.selectPageDisabledReason}
            progress={progress}
            onOpenConfirm={() => {
              // 只有用户主动点「删除选中文件」才弹确认框；勾选（含「选择低风险项」）只更新已选统计。
              setIsConfirmOpen(true);
              void actions.openConfirm();
            }}
            onSelectPage={actions.selectPage}
            onSelectFiltered={location.kind === "directory" ? actions.selectCurrentDirectory : actions.selectFiltered}
            onSelectSuggested={actions.selectSuggested}
            onClearSelection={actions.clearSelection}
            onViewSelection={() => {
              setIsSelectionOpen(true);
              void loadSelectionItems(1);
            }}
            onRevealSelection={() => { void actions.revealSelection(); }}
            onPause={() => { void actions.pause(); }}
            onResume={() => { void actions.resume(); }}
            onCancel={() => { void actions.cancel(); }}
          />
        </div>
      </div>

      <LibraryCleanupConfirmDialog
        open={isConfirmOpen}
        preparation={preparation}
        error={preparationError}
        isPreparing={isPreparing}
        isDeleting={phase === "running"}
        onCancel={() => {
          setIsConfirmOpen(false);
          actions.closeConfirm();
        }}
        onConfirm={() => {
          setIsConfirmOpen(false);
          void actions.confirmDelete();
        }}
      />

      <ModalDialog open={isSelectionOpen} onClose={() => setIsSelectionOpen(false)} ariaLabel="查看已选库外文件" className="library-cleanup-selection-dialog">
        <h2>已选文件</h2>
        {selectionItemsLoading ? <p>正在读取已选文件…</p> : null}
        {selectionItemsError ? <p className="library-cleanup-confirm-error">{selectionItemsError}</p> : null}
        {selectionItems ? (
          <>
            <p>共 {formatCleanupCount(selectionItems.page.total)} 个文件；这里展示冻结筛选规则当前覆盖的具体文件。</p>
            <ul className="library-cleanup-selection-items">
              {selectionItems.items.map((item) => (
                <li key={`${item.rootId}|${item.relativePath}`}>
                  <span title={item.relativePath}>{item.relativePath}</span>
                  <span>{formatCleanupBytes(item.size)}</span>
                </li>
              ))}
            </ul>
            <div className="library-cleanup-selection-pagination">
              <button className="secondary-button" type="button" disabled={selectionItems.page.page <= 1 || selectionItemsLoading} onClick={() => { void loadSelectionItems(selectionItems.page.page - 1); }}>上一页</button>
              <span>第 {selectionItems.page.page}/{selectionItems.page.pageCount} 页</span>
              <button className="secondary-button" type="button" disabled={selectionItems.page.page >= selectionItems.page.pageCount || selectionItemsLoading} onClick={() => { void loadSelectionItems(selectionItems.page.page + 1); }}>下一页</button>
            </div>
          </>
        ) : null}
      </ModalDialog>

      {inventory && inventory.scanIssues.length ? (
        <details className="library-cleanup-issues">
          <summary>读取问题 {formatCleanupCount(inventory.summary.issueCount)} 处</summary>
          <ul>
            {inventory.scanIssues.map((issue, index) => (
              <li key={`${issue.rootId}|${issue.relativePath}|${index}`}>
                <span title={issue.relativePath}>{issue.relativePath || "（媒体库根目录）"}</span>
                <span>{issue.phase} · {issue.code} · {issue.message}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
