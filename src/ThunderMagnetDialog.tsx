import { AlertTriangle, Magnet, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { ModalDialog } from "./ModalDialog";
import { formatFileSize, formatTime } from "./playerFormatUtils";
import { describeThunderMagnetDuplicate } from "./thunderMagnetDuplicateNotice";
import type { ThunderMagnetDialogView } from "./useThunderMagnetController";

type ThunderMagnetDialogProps = ThunderMagnetDialogView & {
  isPrivacyMode: boolean;
  onClose: () => void;
  onToggleCandidate: (link: string) => void;
  onToggleAllCandidates: () => void;
  onDraftChange: (value: string) => void;
  onLaunch: () => void;
  onSkipDuplicates: () => void;
};

/**
 * 磁力链接确认弹窗：多条链接时让用户勾选，剪贴板读不到时给手动粘贴框。
 * 单条链接由控制器直接拉起，不经过这里；拉起前查重命中时也走这里，
 * 把库内那份摆出来，用户再点一次"仍然拉起迅雷"才会真正下载。
 */
export function ThunderMagnetDialog({
  isOpen,
  mode,
  candidates,
  selectedLinks,
  manualCandidates,
  draft,
  message,
  duplicates,
  isLaunching,
  canLaunch,
  launchCount,
  isDuplicateWarning,
  duplicateLaunchCount,
  canSkipDuplicates,
  isPrivacyMode,
  onClose,
  onToggleCandidate,
  onToggleAllCandidates,
  onDraftChange,
  onLaunch,
  onSkipDuplicates,
}: ThunderMagnetDialogProps) {
  const isManual = mode === "manual";
  const allSelected = candidates.length > 0 && candidates.every((item) => selectedLinks.includes(item.magnetUrl));
  const nonDuplicateCount = Math.max(0, launchCount - duplicateLaunchCount);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);

  // 查重命中后按钮会从“拉起迅雷”变成“仍然拉起迅雷”；焦点必须离开主按钮，
  // 否则用户再按一次 Enter 就跳过了刚出现的确认。
  useEffect(() => {
    if (isDuplicateWarning) cancelButtonRef.current?.focus();
  }, [isDuplicateWarning]);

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
        {isDuplicateWarning ? <AlertTriangle size={28} /> : <Magnet size={28} />}
      </div>
      <div className="dialog-copy">
        <h2 id="thunder-magnet-title">
          {isDuplicateWarning ? "拉起迅雷前先查重" : "用迅雷下载磁力链接"}
        </h2>
        <p id="thunder-magnet-description">
          {isDuplicateWarning
            ? "以下任务在媒体库里疑似已有同名影片。继续会把它们再下一遍，确认后才会拉起迅雷。"
            : isManual
              ? "把 magnet:?xt=… 链接粘贴到下面，确认后一键交给迅雷。"
              : `识别到 ${candidates.length} 个磁力链接，选择要交给迅雷的任务。`}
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
      {isDuplicateWarning ? (
        <div className="thunder-magnet-duplicate" role="alert">
          <div className="thunder-magnet-duplicate-head">
            <AlertTriangle size={16} />
            <strong>库里疑似已有同名影片</strong>
          </div>
          <ul>
            {duplicates.map((duplicate) => (
              <li key={duplicate.infoHash}>
                <span className="thunder-magnet-duplicate-name">
                  {isPrivacyMode ? "已隐藏磁力任务名（隐私模式）" : duplicate.displayName || "未命名磁力任务"}
                </span>
                {isPrivacyMode ? null : (
                  <span className="thunder-magnet-duplicate-detail">
                    {describeThunderMagnetDuplicate(duplicate, formatFileSize, formatTime)}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p>还要下载的话再点一次「仍然拉起迅雷」；只想补别的版本可以先取消。</p>
        </div>
      ) : null}
      {message ? <div className="dialog-inline-error" role="alert">{message}</div> : null}
      <div className="dialog-actions">
        <button
          ref={cancelButtonRef}
          className="secondary-button"
          type="button"
          onClick={onClose}
          disabled={isLaunching}
          data-dialog-initial-focus={isDuplicateWarning ? true : undefined}
        >
          取消
        </button>
        {canSkipDuplicates ? (
          <button className="secondary-button" type="button" onClick={onSkipDuplicates} disabled={isLaunching}>
            只下载另外 {nonDuplicateCount} 个
          </button>
        ) : null}
        <button
          className="primary-button"
          type="button"
          onClick={onLaunch}
          disabled={isLaunching || !canLaunch}
          data-dialog-initial-focus={!isManual && !isDuplicateWarning ? true : undefined}
        >
          <Magnet size={18} />
          {isLaunching
            ? "正在拉起迅雷…"
            : isDuplicateWarning
              ? `仍然拉起迅雷${launchCount > 0 ? `（${launchCount}）` : ""}`
              : `拉起迅雷${launchCount > 0 ? `（${launchCount}）` : ""}`}
        </button>
      </div>
    </ModalDialog>
  );
}
