import { Magnet, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import type { ThunderMagnetCandidate } from "./thunderMagnetCore.mjs";
import type { ThunderMagnetDialogView } from "./useThunderMagnetController";

type ThunderMagnetDialogProps = ThunderMagnetDialogView & {
  isPrivacyMode: boolean;
  onClose: () => void;
  onToggleCandidate: (link: string) => void;
  onToggleAllCandidates: () => void;
  onDraftChange: (value: string) => void;
  onLaunch: () => void;
};

/**
 * 磁力链接确认弹窗：多条链接时让用户勾选，剪贴板读不到时给手动粘贴框。
 * 单条链接由控制器直接拉起，不经过这里。
 */
export function ThunderMagnetDialog({
  isOpen,
  mode,
  candidates,
  selectedLinks,
  manualCandidates,
  draft,
  message,
  isLaunching,
  canLaunch,
  launchCount,
  isPrivacyMode,
  onClose,
  onToggleCandidate,
  onToggleAllCandidates,
  onDraftChange,
  onLaunch,
}: ThunderMagnetDialogProps) {
  const isManual = mode === "manual";
  const allSelected = candidates.length > 0 && candidates.every((item) => selectedLinks.includes(item.magnetUrl));

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="thunder-magnet-title"
      describedBy="thunder-magnet-description"
      onClose={onClose}
      busy={isLaunching}
      closeOnBackdrop={!isLaunching}
      className="thunder-magnet-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose} disabled={isLaunching}>
        <X size={18} />
      </button>
      <div className="dialog-icon">
        <Magnet size={28} />
      </div>
      <div className="dialog-copy">
        <h2 id="thunder-magnet-title">用迅雷下载磁力链接</h2>
        <p id="thunder-magnet-description">
          {isManual
            ? "把 magnet:?xt=… 链接粘贴到下面，确认后一键交给迅雷。"
            : `从剪贴板读到 ${candidates.length} 个磁力链接，选择要交给迅雷的任务。`}
        </p>
      </div>
      {isManual ? (
        <>
          <label className="thunder-magnet-field">
            <span>磁力链接</span>
            <textarea
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              placeholder="magnet:?xt=urn:btih:..."
              rows={4}
              spellCheck={false}
              disabled={isLaunching}
              data-dialog-initial-focus
            />
          </label>
          <p className="thunder-magnet-hint">
            {manualCandidates.length
              ? `已识别到 ${manualCandidates.length} 个磁力链接。`
              : "还没有识别到磁力链接，支持一次粘贴多条。"}
          </p>
        </>
      ) : (
        <>
          {candidates.length > 1 ? (
            <div className="thunder-magnet-list-toolbar">
              <span>已选 {selectedLinks.length}/{candidates.length}</span>
              <button className="text-button" type="button" onClick={onToggleAllCandidates} disabled={isLaunching}>
                {allSelected ? "全不选" : "全选"}
              </button>
            </div>
          ) : null}
          <ul className="thunder-magnet-list">
            {candidates.map((candidate) => {
              const isSelected = selectedLinks.includes(candidate.magnetUrl);
              return (
                <li key={candidate.infoHash}>
                  <label className={`thunder-magnet-option${isSelected ? " is-selected" : ""}`}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleCandidate(candidate.magnetUrl)}
                      disabled={isLaunching}
                    />
                    <span className="thunder-magnet-option-copy">
                      <strong>{isPrivacyMode ? "已隐藏磁力任务名（隐私模式）" : candidate.displayName || "未命名磁力任务"}</strong>
                      <code>{candidate.infoHash}</code>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {message ? <div className="dialog-inline-error" role="alert">{message}</div> : null}
      <div className="dialog-actions">
        <button
          className="secondary-button"
          type="button"
          onClick={onClose}
          disabled={isLaunching}
          data-dialog-initial-focus={isManual ? undefined : true}
        >
          取消
        </button>
        <button className="primary-button" type="button" onClick={onLaunch} disabled={isLaunching || !canLaunch}>
          <Magnet size={18} />
          {isLaunching ? "正在拉起迅雷…" : `拉起迅雷${launchCount > 0 ? `（${launchCount}）` : ""}`}
        </button>
      </div>
    </ModalDialog>
  );
}
