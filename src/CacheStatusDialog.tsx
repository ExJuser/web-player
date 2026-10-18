import { ChevronLeft, ChevronRight, HardDrive, RefreshCw, Trash2, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { ModalDialog } from "./ModalDialog";
import {
  cacheStatusPageSize,
  getCacheCountKind,
  getCacheCountUnit,
  getCacheStorageKind,
  summarizeCacheStatusSources,
  type CacheStatus,
  type CacheStatusItem,
  type CacheStorageKind,
} from "./cacheStatusUtils";
import type { ThumbnailDiagnostics } from "./thumbnailDiagnostics";

type CacheStatusDialogProps = {
  isOpen: boolean;
  isClearConfirmOpen: boolean;
  cacheStatus: CacheStatus | null;
  cacheStatusItems: CacheStatusItem[];
  cacheStatusMessage: string;
  isCacheStatusLoading: boolean;
  isClearingCache: boolean;
  isAllCacheSelected: boolean;
  isThumbnailDiagnosticsLoading: boolean;
  thumbnailDiagnostics: ThumbnailDiagnostics | null;
  thumbnailDiagnosticsMessage: string;
  selectedCacheItemIds: Set<string>;
  selectedCacheItems: CacheStatusItem[];
  selectedCacheBytes: number;
  selectedCacheFiles: number;
  pagedCacheStatusItems: CacheStatusItem[];
  cacheStatusPageStart: number;
  cacheStatusPageEnd: number;
  visibleCacheStatusPage: number;
  cacheStatusPageCount: number;
  onClose: () => void;
  onCloseClearConfirm: () => void;
  onToggleAllCacheItems: () => void;
  onToggleCacheItemSelection: (id: string, checked: boolean) => void;
  onCacheStatusPageChange: Dispatch<SetStateAction<number>>;
  onLoadCacheStatus: () => void;
  onLoadThumbnailDiagnostics: () => void;
  onRequestClearSelectedCache: () => void;
  onConfirmClearSelectedCache: () => void;
  formatFileSize: (bytes: number) => string;
  formatModifiedTime: (time: number) => string;
  /** 缓存落点的中文名（磁盘 / 数据库 / 浏览器内存）。 */
  storageKindLabel: (kind: CacheStorageKind) => string;
};

export function CacheStatusDialog({
  isOpen,
  isClearConfirmOpen,
  cacheStatus,
  cacheStatusItems,
  cacheStatusMessage,
  isCacheStatusLoading,
  isClearingCache,
  isAllCacheSelected,
  isThumbnailDiagnosticsLoading,
  thumbnailDiagnostics,
  thumbnailDiagnosticsMessage,
  selectedCacheItemIds,
  selectedCacheItems,
  selectedCacheBytes,
  selectedCacheFiles,
  pagedCacheStatusItems,
  cacheStatusPageStart,
  cacheStatusPageEnd,
  visibleCacheStatusPage,
  cacheStatusPageCount,
  onClose,
  onCloseClearConfirm,
  onToggleAllCacheItems,
  onToggleCacheItemSelection,
  onCacheStatusPageChange,
  onLoadCacheStatus,
  onLoadThumbnailDiagnostics,
  onRequestClearSelectedCache,
  onConfirmClearSelectedCache,
  formatFileSize,
  formatModifiedTime,
  storageKindLabel,
}: CacheStatusDialogProps) {
  const sourceSummary = summarizeCacheStatusSources(cacheStatusItems);
  const sourceSummaryParts = (["disk", "database", "memory"] as CacheStorageKind[])
    .map((kind) => ({ kind, ...sourceSummary[kind] }))
    .filter((entry) => entry.bytes > 0 || entry.count > 0)
    .map((entry) => `${storageKindLabel(entry.kind)} ${formatFileSize(entry.bytes)} · ${entry.items} 项`);

  return (
    <>
      <ModalDialog open={isOpen} labelledBy="cache-status-title" onClose={onClose} className="cache-status-modal-shell">
        {isOpen ? <>
            <section className="cache-status-dialog">
              <div className="cache-status-dialog-header">
                <div className="dialog-icon">
                  <HardDrive size={22} />
                </div>
                <div className="cache-status-dialog-heading">
                  <h2 id="cache-status-title">本地缓存状态</h2>
                  <span>{cacheStatus?.rootPath || ".local-web-player-data"}</span>
                </div>
                <button className="dialog-close" type="button" aria-label="关闭" onClick={onClose}>
                  <X size={18} />
                </button>
              </div>

              <div className="cache-status-overview">
                <div className="cache-status-overview-primary">
                  <span>本地缓存总量</span>
                  <strong>{cacheStatus ? formatFileSize(cacheStatus.totalBytes) : "0 B"}</strong>
                </div>
                <div>
                  <span>文件数</span>
                  <strong>{cacheStatus?.totalFiles ?? 0}</strong>
                </div>
                <div>
                  <span>数据项目</span>
                  <strong>{cacheStatus?.items.length ?? 0}</strong>
                </div>
                <div>
                  <span>最近更新</span>
                  <strong>{cacheStatus?.updatedAt ? formatModifiedTime(cacheStatus.updatedAt) : "暂无缓存"}</strong>
                </div>
              </div>

              {sourceSummaryParts.length ? (
                <p className="cache-status-sources">
                  <span aria-hidden="true">分布</span>
                  {sourceSummaryParts.map((part) => <span key={part}>{part}</span>)}
                </p>
              ) : null}

              {cacheStatusMessage ? <div className="ai-empty-state">{cacheStatusMessage}</div> : null}
              {isCacheStatusLoading && !cacheStatus ? <div className="ai-loading">正在读取缓存状态...</div> : null}

              <div className="cache-status-toolbar">
                <button
                  className={`cache-select-all-button ${isAllCacheSelected ? "active" : ""}`}
                  type="button"
                  onClick={onToggleAllCacheItems}
                  disabled={!cacheStatusItems.length || isCacheStatusLoading || isClearingCache}
                >
                  {isAllCacheSelected ? "取消全选" : "全选"}
                </button>
                <span>
                  已选择 {selectedCacheItems.length} 项 · {formatFileSize(selectedCacheBytes)} · {selectedCacheFiles} 个文件
                </span>
              </div>

              <div className="cache-status-list" key={visibleCacheStatusPage}>
                {pagedCacheStatusItems.map((item) => {
                  const storageKind = getCacheStorageKind(item);
                  const countKind = getCacheCountKind(item);
                  const hasMemory = item.memoryBytes !== undefined;
                  return (
                    <label
                      className={`cache-status-row is-${storageKind} ${selectedCacheItemIds.has(item.id) ? "selected" : ""} ${item.clearable === false ? "disabled" : ""}`}
                      key={item.id}
                    >
                      <span className="cache-status-check">
                        <input
                          type="checkbox"
                          checked={selectedCacheItemIds.has(item.id)}
                          onChange={(event) => onToggleCacheItemSelection(item.id, event.target.checked)}
                          disabled={isClearingCache || item.clearable === false}
                        />
                      </span>
                      <span className="cache-status-row-main">
                        <span className="cache-status-row-title">
                          <strong>{item.label}</strong>
                          <span className={`cache-status-badge is-${storageKind}`}>{storageKindLabel(storageKind)}</span>
                          {item.clearable === false ? <span className="cache-status-badge is-readonly">只读</span> : null}
                        </span>
                        <span className="cache-status-path" title={item.path}>{item.path}</span>
                        {item.note ? <small className="cache-status-note">{item.note}</small> : null}
                        {item.clearable === false ? <small className="cache-status-warning">仅统计展示，不支持从这里清除。</small> : null}
                        {item.error ? <small className="cache-status-warning">{item.error}</small> : null}
                      </span>
                      <dl>
                        <div>
                          <dt>{hasMemory ? "磁盘 / 内存" : countKind === "rows" ? "体积" : "大小"}</dt>
                          <dd>
                            {countKind === "rows"
                              ? "见应用持久化数据"
                              : `${formatFileSize(item.bytes)}${hasMemory ? ` / ${formatFileSize(item.memoryBytes ?? 0)}` : ""}`}
                          </dd>
                        </div>
                        <div>
                          <dt>{hasMemory ? "文件 / 内存" : countKind === "rows" ? "记录数" : "数量"}</dt>
                          <dd title={`${item.files} ${getCacheCountUnit(countKind)}`}>
                            {item.files}
                            {hasMemory ? ` / ${item.memoryEntries ?? 0} 张` : countKind === "rows" ? " 条" : ""}
                          </dd>
                        </div>
                        <div>
                          <dt>更新</dt>
                          <dd>{item.updatedAt ? formatModifiedTime(item.updatedAt) : "暂无缓存"}</dd>
                        </div>
                      </dl>
                    </label>
                  );
                })}
                {!cacheStatus?.items.length && !isCacheStatusLoading ? (
                  <div className="ai-empty-state">暂无缓存状态。</div>
                ) : null}
              </div>

              <details className="thumbnail-diagnostics">
                <summary>
                  <span>缩略图诊断</span>
                  <span>
                    {thumbnailDiagnostics
                      ? `${thumbnailDiagnostics.coverage.both}/${thumbnailDiagnostics.coverage.videos} 双槽位 · 缺 ${thumbnailDiagnostics.coverage.missingBoth}`
                      : isThumbnailDiagnosticsLoading ? "正在读取…" : "点开查看"}
                  </span>
                </summary>
                <div className="thumbnail-diagnostics-body">
                  {thumbnailDiagnosticsMessage ? <p className="cache-status-warning">{thumbnailDiagnosticsMessage}</p> : null}
                  {thumbnailDiagnostics ? (
                    <>
                      <div className="thumbnail-diagnostics-grid">
                        <div><span>ffmpeg</span><strong>{thumbnailDiagnostics.ffmpeg ? "可用" : "未检测到"}</strong></div>
                        <div><span>队列</span><strong>{thumbnailDiagnostics.queue.queued} 排队 · {thumbnailDiagnostics.queue.rendering} 渲染 · 并发 {thumbnailDiagnostics.queue.concurrency}</strong></div>
                        <div><span>内存缓存</span><strong>{thumbnailDiagnostics.memory.entries} 张 · {formatFileSize(thumbnailDiagnostics.memory.bytes)}</strong></div>
                        <div><span>片库覆盖</span><strong>{thumbnailDiagnostics.coverage.both}/{thumbnailDiagnostics.coverage.videos} · 缺 {thumbnailDiagnostics.coverage.missingBoth}</strong></div>
                      </div>
                      <p className="thumbnail-diagnostics-note">
                        标准 {thumbnailDiagnostics.coverage.standard} 张 · 列表 {thumbnailDiagnostics.coverage.playlist} 张 · 内存命中 {thumbnailDiagnostics.memory.hits} / 未命中 {thumbnailDiagnostics.memory.misses}
                      </p>
                      {thumbnailDiagnostics.failures.length ? (
                        <ul className="thumbnail-diagnostics-failures">
                          {thumbnailDiagnostics.failures.slice(-10).reverse().map((failure) => (
                            <li key={`${failure.thumbnailId}-${failure.retryAt}`}>
                              <code>{failure.thumbnailId}</code>
                              <span>{failure.message}{failure.retryable ? "（可自动重试）" : "（需手动处理）"}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="thumbnail-diagnostics-note">最近没有生成失败。</p>
                      )}
                      <button className="secondary-button" type="button" onClick={onLoadThumbnailDiagnostics} disabled={isThumbnailDiagnosticsLoading}>
                        {isThumbnailDiagnosticsLoading ? "检查中…" : "重新检查"}
                      </button>
                    </>
                  ) : null}
                </div>
              </details>

              {cacheStatusItems.length > cacheStatusPageSize ? (
                <nav className="cache-status-pagination" aria-label="缓存状态分页">
                  <span>
                    {cacheStatusPageStart}-{cacheStatusPageEnd} / {cacheStatusItems.length}
                  </span>
                  <div>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => onCacheStatusPageChange((page) => Math.max(page - 1, 1))}
                      disabled={visibleCacheStatusPage <= 1}
                    >
                      <ChevronLeft size={16} />
                      上一页
                    </button>
                    <strong>{visibleCacheStatusPage} / {cacheStatusPageCount}</strong>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => onCacheStatusPageChange((page) => Math.min(page + 1, cacheStatusPageCount))}
                      disabled={visibleCacheStatusPage >= cacheStatusPageCount}
                    >
                      下一页
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </nav>
              ) : null}
            </section>

            <div className="cache-status-dialog-actions">
              <button className="secondary-button" type="button" onClick={onLoadCacheStatus} disabled={isCacheStatusLoading}>
                <RefreshCw size={17} />
                重新检查
              </button>
              <button
                className="danger-button"
                type="button"
                onClick={onRequestClearSelectedCache}
                disabled={!selectedCacheItems.length || isClearingCache}
              >
                <Trash2 size={17} />
                清除选中缓存
              </button>
            </div>
        </> : null}
      </ModalDialog>
      <ModalDialog
        open={isClearConfirmOpen}
        labelledBy="clear-cache-title"
        onClose={onCloseClearConfirm}
        nested
        busy={isClearingCache}
        closeOnBackdrop={!isClearingCache}
        className="delete-dialog"
      >
        {isClearConfirmOpen ? <>
            <button
              aria-label="关闭"
              className="dialog-close"
              type="button"
              onClick={onCloseClearConfirm}
              disabled={isClearingCache}
            >
              <X size={18} />
            </button>
            <div className="dialog-icon danger">
              <Trash2 size={28} />
            </div>
            <div className="dialog-copy">
              <h2 id="clear-cache-title">确认清除缓存？</h2>
              <p>将删除选中的可再生成缓存；播放进度、标签、评分、目录授权和已保存作品等持久化数据不会被清除。</p>
            </div>
            <div className="delete-file-preview">
              <strong>{selectedCacheItems.length} 项缓存 · {formatFileSize(selectedCacheBytes)}</strong>
              <span>{selectedCacheFiles} 个文件</span>
            </div>
            <div className="dialog-actions">
              <button className="secondary-button" type="button" onClick={onCloseClearConfirm} disabled={isClearingCache} data-dialog-initial-focus>
                取消
              </button>
              <button className="danger-button" type="button" onClick={onConfirmClearSelectedCache} disabled={isClearingCache}>
                <Trash2 size={18} />
                {isClearingCache ? "正在清除..." : "确认清除"}
              </button>
            </div>
        </> : null}
      </ModalDialog>
    </>
  );
}
