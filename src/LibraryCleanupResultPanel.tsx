import { CheckCircle2, FolderOpen, RotateCcw, X } from "lucide-react";

import { cleanupRevealDisabledReason, canRevealCleanupItem, formatCleanupBytes, formatCleanupCount, type CleanupRootSummary, type CleanupTaskResult } from "./libraryCleanup";

type LibraryCleanupResultPanelProps = {
  result: CleanupTaskResult;
  /** 媒体库根的本机路径信息：决定失败项能不能「打开所在文件夹」。 */
  byRoot: Pick<CleanupRootSummary, "rootId" | "hasLocalPath">[];
  onRetryFailed: () => void;
  onCopyPath: (item: { rootId: string; relativePath: string }) => void;
  onRevealInFolder: (item: { rootId: string; relativePath: string }) => void;
  onDismiss: () => void;
};

/** 结果面板：成功 / 已消失 / 失败分开显示，失败项留痕、可重试、可定位、可复制路径。 */
export function LibraryCleanupResultPanel({
  result,
  byRoot,
  onRetryFailed,
  onCopyPath,
  onRevealInFolder,
  onDismiss,
}: LibraryCleanupResultPanelProps) {
  return (
    <section className="library-cleanup-result" aria-label="清理结果">
      <header className="library-cleanup-result-head">
        <CheckCircle2 size={18} aria-hidden="true" />
        <strong>{result.aborted ? "清理已取消" : "清理完成"}</strong>
        <span>
          已删除 {formatCleanupCount(result.deleted)} 个 · 已消失 {formatCleanupCount(result.missing)} 个 ·
          失败 {formatCleanupCount(result.failed)} 个 · 释放 {formatCleanupBytes(result.deletedBytes)}
        </span>
        <button className="icon-button" type="button" aria-label="关闭结果面板" onClick={onDismiss}>
          <X size={16} />
        </button>
      </header>

      {result.missing > 0 ? (
        <p className="library-cleanup-result-note">
          「已消失」表示扫描之后文件已经不在磁盘上（比如你自己删过），这类按已清理计，不是失败。
        </p>
      ) : null}

      {result.failedItems.length ? (
        <div className="library-cleanup-result-failures">
          <div className="library-cleanup-result-failure-head">
            <span>失败 {formatCleanupCount(result.failedItems.length)} 项</span>
            <button className="secondary-button" type="button" onClick={onRetryFailed}>
              <RotateCcw size={16} />
              重试失败项
            </button>
          </div>
          <ul>
            {result.failedItems.map((item) => (
              <li key={`${item.rootId}|${item.relativePath}`}>
                <span className="library-cleanup-result-failure-name" title={item.relativePath}>{item.name}</span>
                <span className="library-cleanup-result-failure-reason">{item.reason} · {item.message}</span>
                {/* 删除失败最常见的原因就是"文件被别的程序占着"，用户需要去文件管理器里看是谁占着，
                    所以这里直接给定位入口，复制路径只作兜底。 */}
                <button
                  className="text-button library-cleanup-reveal-button"
                  type="button"
                  disabled={!canRevealCleanupItem(byRoot, item)}
                  title={cleanupRevealDisabledReason(byRoot, item) ?? "在文件管理器中打开这个文件的所在文件夹"}
                  onClick={() => onRevealInFolder({ rootId: item.rootId, relativePath: item.relativePath })}
                >
                  <FolderOpen size={15} />
                  打开所在文件夹
                </button>
                <button
                  className="text-button library-cleanup-copy-button"
                  type="button"
                  onClick={() => onCopyPath({ rootId: item.rootId, relativePath: item.relativePath })}
                >
                  复制路径
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
