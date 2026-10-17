import { ChevronRight, ClipboardCheck, Copy, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import type { AvidCheckMatch } from "./avidCheckCore.mjs";
import { formatFileSize } from "./playerFormatUtils";
import type { AvidCheckDialogView } from "./useAvidCheckController";

type AvidCheckDialogProps = AvidCheckDialogView & {
  mediaRootLabels: Record<string, string>;
  onClose: () => void;
  onDraftChange: (value: string) => void;
  onCheckDraft: () => void;
  onReload: () => void;
  onEditAsText: () => void;
  onCopyMissing: () => void;
  onOpenVideo: (videoId: string) => void;
};

function rootLabel(match: AvidCheckMatch, labels: Record<string, string>) {
  if (!match.mediaRootId) return "未归属媒体库";
  return labels[match.mediaRootId] || match.mediaRootId;
}

/**
 * 番号核对结果弹窗：把"复制番号 → Everything 搜"换成一次库内索引查询。
 * 已在库的条目直接点开影片；缺失的可以一键复制成清单；识别不出的原文单独列出，
 * 避免用户以为"没显示就是库里没有"。
 */
export function AvidCheckDialog({
  isOpen,
  mode,
  draft,
  result,
  message,
  isChecking,
  manualEntries,
  manualUnrecognized,
  canCheckDraft,
  maxEntries,
  maxUnrecognized,
  mediaRootLabels,
  onClose,
  onDraftChange,
  onCheckDraft,
  onReload,
  onEditAsText,
  onCopyMissing,
  onOpenVideo,
}: AvidCheckDialogProps) {
  const isManual = mode === "manual";
  const foundCount = result?.found.length ?? 0;
  const missingCount = result?.missing.length ?? 0;
  const unrecognizedCount = result?.unrecognized.length ?? 0;
  const hasResultRows = foundCount + missingCount > 0;

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="avid-check-title"
      describedBy="avid-check-description"
      onClose={onClose}
      busy={isChecking}
      closeOnBackdrop={!isChecking}
      className="avid-check-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isChecking}>
        <X size={18} />
      </button>
      <div className="dialog-icon">
        <ClipboardCheck size={28} />
      </div>
      <div className="dialog-copy">
        <h2 id="avid-check-title">番号核对</h2>
        <p id="avid-check-description">
          {isManual
            ? "把番号粘贴到下面，一行一个或用逗号、空格分隔；支持 ABP-123 / ABP_123 / ABP123。"
            : hasResultRows
              ? `本次核对 ${result?.entries.length ?? 0} 个番号：已在库 ${foundCount}，缺失 ${missingCount}。`
              : "没有识别到可核对的番号。"}
        </p>
      </div>

      {isManual ? (
        <>
          <label className="avid-check-field">
            <span>番号列表</span>
            <textarea
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              placeholder={"ABP-123\nSSIS-456\nMIDE-789"}
              rows={5}
              spellCheck={false}
              disabled={isChecking}
              data-dialog-initial-focus
            />
          </label>
          <p className="avid-check-hint">
            {manualEntries.length
              ? `已识别 ${manualEntries.length} 个番号${manualUnrecognized.length ? `，另有 ${manualUnrecognized.length} 行未识别` : ""}。`
              : "还没有识别到番号。"}
          </p>
        </>
      ) : (
        <>
          <div className="avid-check-summary">
            <span className="avid-check-stat is-found"><strong>{foundCount}</strong> 已在库</span>
            <span className="avid-check-stat is-missing"><strong>{missingCount}</strong> 缺失</span>
            {unrecognizedCount ? <span className="avid-check-stat is-unrecognized"><strong>{unrecognizedCount}</strong> 未识别</span> : null}
            {result?.duplicateCount ? <span className="avid-check-stat is-muted">已忽略 {result.duplicateCount} 个重复</span> : null}
          </div>
          {result?.truncated ? (
            <p className="avid-check-warning">内容较多，只处理了前 {maxEntries} 个番号 / 前 {maxUnrecognized} 行未识别。</p>
          ) : null}

          {result?.found.length ? (
            <section className="avid-check-section">
              <h3>已在库（{foundCount}）</h3>
              <div className="avid-check-found-list">
                {result.found.map((entry) => (
                  <article className="avid-check-entry" key={entry.key}>
                    <header>
                      <strong>{entry.avid}</strong>
                      <span>{entry.matches.length} 个文件</span>
                    </header>
                    <div className="avid-check-match-list">
                      {entry.matches.map((match) => (
                        <button
                          className="avid-check-match"
                          key={match.videoId}
                          type="button"
                          onClick={() => onOpenVideo(match.videoId)}
                          title={`打开 ${match.name}`}
                        >
                          <span className="avid-check-match-copy">
                            <span className="avid-check-match-name">{match.name}</span>
                            <span className="avid-check-match-meta">
                              {rootLabel(match, mediaRootLabels)} · {formatFileSize(match.size)} · {match.relativePath}
                            </span>
                          </span>
                          <ChevronRight size={15} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          {result?.missing.length ? (
            <section className="avid-check-section">
              <h3>缺失（{missingCount}）</h3>
              <div className="avid-check-missing-list">
                {result.missing.map((entry) => <code key={entry.key} className="avid-check-chip">{entry.avid}</code>)}
              </div>
            </section>
          ) : null}

          {result?.unrecognized.length ? (
            <details className="avid-check-unrecognized">
              <summary>未识别（{unrecognizedCount} 行）</summary>
              <p>这些内容没有参与核对，可能是带标题的整行文本或非番号内容。</p>
              <div className="avid-check-unrecognized-list">
                {result.unrecognized.map((line, index) => <code key={`${index}-${line}`}>{line}</code>)}
              </div>
            </details>
          ) : null}

          {!hasResultRows && !unrecognizedCount ? (
            <p className="avid-check-empty">剪贴板里没有识别到番号。</p>
          ) : null}
        </>
      )}

      {message ? <div className="dialog-inline-error" role="alert">{message}</div> : null}

      <div className="avid-check-toolbar">
        {isManual ? (
          <button className="text-button" type="button" onClick={onReload} disabled={isChecking}>
            从剪贴板重新读取
          </button>
        ) : (
          <>
            <button className="text-button" type="button" onClick={onReload} disabled={isChecking}>
              重新读取剪贴板
            </button>
            <button className="text-button" type="button" onClick={onEditAsText} disabled={isChecking}>
              改用手动粘贴
            </button>
          </>
        )}
      </div>

      <div className="dialog-actions">
        <button
          className="secondary-button"
          type="button"
          onClick={onClose}
          disabled={isChecking}
          data-dialog-initial-focus={isManual ? undefined : true}
        >
          关闭
        </button>
        {isManual ? (
          <button className="primary-button" type="button" onClick={onCheckDraft} disabled={isChecking || !canCheckDraft}>
            <ClipboardCheck size={18} />
            {isChecking ? "核对中…" : `开始核对${manualEntries.length ? `（${manualEntries.length}）` : ""}`}
          </button>
        ) : (
          <button className="primary-button" type="button" onClick={onCopyMissing} disabled={isChecking || !missingCount}>
            <Copy size={18} />
            {`复制缺失番号${missingCount ? `（${missingCount}）` : ""}`}
          </button>
        )}
      </div>
    </ModalDialog>
  );
}
