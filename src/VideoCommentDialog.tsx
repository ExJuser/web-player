import { useState } from "react";
import { MessageSquare, RefreshCw, RotateCcw, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import { formatVideoScore } from "./videoScore";

type VideoCommentDialogProps = {
  isOpen: boolean;
  isSaving: boolean;
  isDirty: boolean;
  videoName: string;
  /** Amane 刮削来的站点评分（0–10 口径）；没有刮到评分时是 undefined。 */
  videoScore: number | undefined;
  commentInput: string;
  message: string;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  onClear: () => void;
  onReset: () => void;
  onCommentInputChange: (value: string) => void;
  onMessageChange: (value: string) => void;
};

/**
 * 影片备注弹窗。
 *
 * 评分只读展示：它来自 NFO 里的站点评分（Amane 刮削写入），用户能改的只有备注。
 */
export function VideoCommentDialog({
  isOpen,
  isSaving,
  isDirty,
  videoName,
  videoScore,
  commentInput,
  message,
  onClose,
  onSave,
  onClear,
  onReset,
  onCommentInputChange,
  onMessageChange,
}: VideoCommentDialogProps) {
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const scoreLabel = formatVideoScore(videoScore);
  const draftHasValue = Boolean(commentInput.trim());

  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) {
      setShowDiscardDialog(true);
      return;
    }
    onClose();
  };

  return (
    <>
      <ModalDialog
        open={isOpen}
        busy={isSaving}
        labelledBy="comment-dialog-title"
        describedBy="comment-dialog-description"
        onClose={requestClose}
        backdropClassName="comment-dialog-backdrop"
        className="comment-dialog-surface"
      >
        <button aria-label="关闭" className="dialog-close" type="button" onClick={requestClose} disabled={isSaving}>
          <X size={18} aria-hidden="true" />
        </button>

        <header className="comment-dialog-header">
          <div className="dialog-icon">
            <MessageSquare size={22} aria-hidden="true" />
          </div>
          <div className="dialog-copy">
            <span className="comment-dialog-kicker">影片备注</span>
            <h2 id="comment-dialog-title">{videoName || "未选择视频"}</h2>
            <p id="comment-dialog-description" className="comment-dialog-score">
              {scoreLabel ? `站点评分 ${scoreLabel} / 10` : "这部影片还没有刮到站点评分"}
            </p>
          </div>
        </header>

        <form
          className="comment-dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave();
          }}
        >
          <label className="comment-dialog-field">
            <span className="comment-dialog-field-heading">
              <strong>备注</strong>
              <small>写下以后还记得的理由</small>
            </span>
            <textarea
              aria-label="影片备注"
              aria-describedby="comment-dialog-count"
              className="comment-dialog-input"
              maxLength={1000}
              rows={5}
              value={commentInput}
              placeholder="这部影片最打动你的地方是……"
              data-dialog-initial-focus="true"
              onChange={(event) => {
                onCommentInputChange(event.currentTarget.value);
                onMessageChange("");
              }}
            />
            <span className="comment-dialog-count" id="comment-dialog-count">
              {commentInput.length} / 1000
            </span>
          </label>

          <div className={`comment-dialog-draft${isDirty ? " dirty" : ""}`}>
            <span>{isDirty ? "有未保存修改" : "与当前保存内容一致"}</span>
            <button type="button" onClick={onReset} disabled={!isDirty || isSaving}>
              <RotateCcw size={14} aria-hidden="true" />
              恢复原值
            </button>
          </div>

          {message ? <div className="comment-dialog-message" role="alert">{message}</div> : null}

          <div className="comment-dialog-actions">
            <button className="secondary-button comment-dialog-clear" type="button" onClick={onClear} disabled={!draftHasValue || isSaving}>
              清空备注
            </button>
            <button className="primary-button comment-dialog-save" type="submit" disabled={!isDirty || isSaving}>
              {isSaving ? <RefreshCw size={15} aria-hidden="true" /> : null}
              {isSaving ? "保存中" : "保存更改"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={showDiscardDialog}
        nested
        labelledBy="comment-discard-title"
        describedBy="comment-discard-description"
        onClose={() => setShowDiscardDialog(false)}
        className="comment-discard-dialog"
      >
        <div className="comment-discard-content">
          <div className="dialog-icon warning">
            <X size={17} aria-hidden="true" />
          </div>
          <div>
            <h2 id="comment-discard-title">放弃未保存修改？</h2>
            <p id="comment-discard-description">关闭后，当前备注草稿会丢失。</p>
          </div>
        </div>
        <div className="comment-discard-actions">
          <button className="secondary-button" type="button" onClick={() => setShowDiscardDialog(false)}>
            继续编辑
          </button>
          <button
            className="danger-button"
            type="button"
            onClick={() => {
              setShowDiscardDialog(false);
              onClose();
            }}
          >
            放弃修改
          </button>
        </div>
      </ModalDialog>
    </>
  );
}
