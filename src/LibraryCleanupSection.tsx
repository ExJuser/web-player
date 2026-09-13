import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";

import { LibraryCleanupActionBar } from "./LibraryCleanupActionBar";
import { LibraryCleanupCategoryNav } from "./LibraryCleanupCategoryNav";
import { LibraryCleanupConfirmDialog } from "./LibraryCleanupConfirmDialog";
import { LibraryCleanupList } from "./LibraryCleanupList";
import { LibraryCleanupPreview } from "./LibraryCleanupPreview";
import { LibraryCleanupResultPanel } from "./LibraryCleanupResultPanel";
import { ControlSelect } from "./ControlSelect";
import { describeMediaScanProgress } from "./mediaRootScanCache";
import {
  cleanupSortOptions,
  describeCleanupFreshness,
  formatCleanupBytes,
  formatCleanupCount,
  type CleanupTaskResult,
} from "./libraryCleanup";
import { useLibraryCleanupPage } from "./useLibraryCleanupPage";

type LibraryCleanupSectionProps = {
  /** 触发一次「重新扫描媒体库」，并由 App 侧同步刷新全局媒体库（不用清理页自己再写一份）。 */
  onRescanMediaRoots: () => Promise<void>;
  onTaskFinished: (result: CleanupTaskResult) => void;
  onGoHome: () => void;
};

export function LibraryCleanupSection({
  onRescanMediaRoots,
  onTaskFinished,
  onGoHome,
}: LibraryCleanupSectionProps) {
  const controller = useLibraryCleanupPage({ onTaskFinished, scanMediaRoots: onRescanMediaRoots });
  const {
    inventory,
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
    deletedNotice,
  } = controller;
  const { actions } = controller;

  const [pageInput, setPageInput] = useState(String(page));
  useEffect(() => { setPageInput(String(page)); }, [page]);

  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const previewItem = controller.previewItem;
  useEffect(() => {
    setPreviewKey(previewItem ? `${previewItem.rootId}|${previewItem.relativePath}` : null);
  }, [previewItem]);

  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  const scanDescription = describeMediaScanProgress(scanProgress);
  const summary = inventory?.summary;
  const items = inventory?.items ?? [];

  const selectedKeys = useMemo(() => {
    if (controller.selection?.mode !== "explicit") return new Set<string>();
    return new Set(controller.selection.items.map((item) => `${item.rootId}|${item.relativePath}`));
  }, [controller.selection]);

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

  return (
    <section className={`library-cleanup${isConfirmOpen || preparation ? " confirm-open" : ""}`} aria-label="库外文件清理">
      <header className="library-cleanup-head">
        <div className="library-cleanup-head-main">
          <button className="secondary-button library-cleanup-back" type="button" onClick={onGoHome}>
            <ArrowLeft size={16} />
            返回首页
          </button>
          <div>
            <h1>库外文件清理</h1>
            <p>
              媒体库目录里「库看不见」的文件：小视频、素材、压缩包、外挂字幕、下载残留等。
              清理只删除这些文件，不动库内影片，也不动应用自己生成的缓存。
            </p>
          </div>
        </div>
        <div className="library-cleanup-head-actions">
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
      </div>

      {readinessNotice ? <p className="library-cleanup-notice">{readinessNotice}</p> : null}
      {loadError ? <p className="library-cleanup-error">清单加载失败：{loadError}</p> : null}
      {actionError ? <p className="library-cleanup-error">{actionError}</p> : null}
      {deletedNotice && !result ? <p className="library-cleanup-success">{deletedNotice}</p> : null}

      {result ? (
        <LibraryCleanupResultPanel
          result={result}
          onRetryFailed={() => { void actions.retryFailed(); }}
          onCopyPath={(item) => { void actions.copyPath(item); }}
          onDismiss={actions.dismissResult}
        />
      ) : null}

      <div className="library-cleanup-body">
        {inventory ? (
          <LibraryCleanupCategoryNav
            byCategory={summary?.byCategory ?? []}
            byRoot={summary?.byRoot ?? []}
            category={filter.category}
            rootId={filter.rootId}
            totalCount={summary?.count ?? 0}
            totalBytes={summary?.bytes ?? 0}
            suggestedCount={summary?.suggested.count ?? 0}
            suggestedBytes={summary?.suggested.bytes ?? 0}
            onCategoryChange={(category) => actions.setFilter({ category })}
            onRootChange={(rootId) => actions.setFilter({ rootId })}
          />
        ) : null}

        <div className="library-cleanup-main">
          <div className="library-cleanup-toolbar">
            <label className="library-cleanup-search">
              <input
                type="search"
                value={filter.query}
                placeholder="搜索文件名或路径…"
                aria-label="搜索文件名或路径"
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
            />
            {isLoading ? <span className="library-cleanup-toolbar-note">正在加载清单…</span> : null}
            {selectedSummary.loading ? <span className="library-cleanup-toolbar-note">正在统计已选…</span> : null}
          </div>

          <div className="library-cleanup-content">
            <LibraryCleanupList
              items={items}
              byRoot={summary?.byRoot ?? []}
              pagination={pagination}
              pageSize={pageSize}
              pageSizeOptions={pageSizeOptions}
              pageInput={pageInput}
              total={inventory?.page.total ?? 0}
              selectedKeys={selectedKeys}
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
              onCopyPath={(item) => { void actions.copyPath(item); }}
            />
            <LibraryCleanupPreview item={previewItem} onCopyPath={(item) => { void actions.copyPath(item); }} />
          </div>

          <LibraryCleanupActionBar
            selectedCount={selectedSummary.count}
            selectedBytes={selectedSummary.bytes}
            isSummaryLoading={selectedSummary.loading}
            summaryError={controller.selectedSummaryError}
            phase={phase}
            canDelete={controller.canDelete}
            deleteDisabledReason={controller.deleteDisabledReason}
            progress={progress}
            onOpenConfirm={() => {
              // 只有用户主动点「删除选中文件」才弹确认框；勾选（含「选择低风险项」）只更新已选统计。
              setIsConfirmOpen(true);
              void actions.openConfirm();
            }}
            onSelectFiltered={actions.selectFiltered}
            onSelectSuggested={actions.selectSuggested}
            onClearSelection={actions.clearSelection}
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
