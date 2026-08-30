import { useState } from "react";
import { RefreshCw, RotateCcw, Star, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";

type RatingDialogProps = {
  isOpen: boolean;
  isSaving: boolean;
  isDirty: boolean;
  videoName: string;
  ratingInput: string;
  ratingCommentInput: string;
  ratingHoverValue: number | null;
  ratingMessage: string;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  onClear: () => void;
  onReset: () => void;
  onRatingInputChange: (value: string) => void;
  onRatingCommentInputChange: (value: string) => void;
  onRatingHoverValueChange: (value: number | null) => void;
  onRatingMessageChange: (value: string) => void;
};

function getRatingLabel(rating: number) {
  if (rating >= 9) return "强烈推荐";
  if (rating >= 7) return "值得推荐";
  if (rating >= 5) return "可以一看";
  if (rating > 0) return "不太推荐";
  return "不推荐";
}

function getSelectedRating(ratingInput: string) {
  const rating = Number(ratingInput);
  return Number.isFinite(rating) ? Math.min(10, Math.max(0, rating)) : 0;
}

export function RatingDialog({
  isOpen,
  isSaving,
  isDirty,
  videoName,
  ratingInput,
  ratingCommentInput,
  ratingHoverValue,
  ratingMessage,
  onClose,
  onSave,
  onClear,
  onReset,
  onRatingInputChange,
  onRatingCommentInputChange,
  onRatingHoverValueChange,
  onRatingMessageChange,
}: RatingDialogProps) {
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const selectedRating = getSelectedRating(ratingInput);
  const previewRating = ratingHoverValue ?? selectedRating;
  const draftHasValue = Boolean(ratingInput.trim() || ratingCommentInput.trim());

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
        labelledBy="rating-dialog-title"
        describedBy="rating-dialog-description"
        onClose={requestClose}
        backdropClassName="rating-dialog-backdrop"
        className="rating-dialog-surface"
      >
        <button aria-label="关闭" className="dialog-close" type="button" onClick={requestClose} disabled={isSaving}>
          <X size={18} aria-hidden="true" />
        </button>

        <header className="rating-dialog-header">
          <div className="dialog-icon">
            <Star size={24} aria-hidden="true" />
          </div>
          <div className="dialog-copy">
            <span className="rating-dialog-kicker">我的观感</span>
            <h2 id="rating-dialog-title">影片评分</h2>
            <p id="rating-dialog-description">{videoName || "未选择视频"}</p>
          </div>
        </header>

        <form
          className="rating-editor-form"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave();
          }}
        >
          <fieldset className="rating-control-group">
            <legend>评分</legend>
            <div className="rating-score-row">
              <div
                className="rating-star-picker"
                role="group"
                aria-label="快捷选择评分"
                onMouseLeave={() => onRatingHoverValueChange(null)}
              >
                {Array.from({ length: 10 }, (_, index) => {
                  const value = index + 1;
                  const isFull = value <= previewRating;
                  const isHalf = !isFull && value - 0.5 <= previewRating;
                  return (
                    <button
                      data-dialog-initial-focus={value === Math.max(1, Math.min(10, Math.round(previewRating || 1))) ? "true" : undefined}
                      className={isFull ? "active" : isHalf ? "partial" : ""}
                      key={value}
                      type="button"
                      aria-label={`快捷评分 ${value} 分`}
                      title={`${value} 分`}
                      onClick={() => {
                        onRatingInputChange(String(value));
                        onRatingMessageChange("");
                      }}
                      onBlur={() => onRatingHoverValueChange(null)}
                      onMouseEnter={() => onRatingHoverValueChange(value)}
                    >
                      <span className="rating-star-visual" aria-hidden="true">
                        <Star size={23} fill={isFull ? "currentColor" : "none"} />
                        {isHalf ? (
                          <span className="rating-star-half">
                            <Star size={23} fill="currentColor" />
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              <label className="rating-number-field">
                <span>精确分数</span>
                <input
                  aria-label="精确评分"
                  inputMode="decimal"
                  max="10"
                  min="0"
                  name="rating"
                  placeholder="—"
                  step="0.5"
                  type="number"
                  value={ratingInput}
                  onChange={(event) => {
                    onRatingInputChange(event.currentTarget.value);
                    onRatingMessageChange("");
                  }}
                />
                <small>/ 10</small>
              </label>
            </div>
            <div className="rating-editor-status" aria-live="polite">
              {ratingInput.trim()
                ? `当前 ${ratingInput} / 10 · ${getRatingLabel(selectedRating)}`
                : "尚未评分，可只保存评价。"}
            </div>
          </fieldset>

          <label className="rating-comment-field">
            <span className="rating-field-heading">
              <strong>评价</strong>
              <small>写下以后还记得的理由</small>
            </span>
            <textarea
              aria-label="影片评价"
              aria-describedby="rating-comment-count"
              className="rating-comment-input"
              maxLength={1000}
              rows={4}
              value={ratingCommentInput}
              placeholder="这部影片最打动你的地方是……"
              onChange={(event) => {
                onRatingCommentInputChange(event.currentTarget.value);
                onRatingMessageChange("");
              }}
            />
            <span className="rating-comment-count" id="rating-comment-count">
              {ratingCommentInput.length} / 1000
            </span>
          </label>

          <div className={`rating-draft-status${isDirty ? " dirty" : ""}`}>
            <span>{isDirty ? "有未保存修改" : "与当前保存内容一致"}</span>
            <button type="button" onClick={onReset} disabled={!isDirty || isSaving}>
              <RotateCcw size={14} aria-hidden="true" />
              恢复原值
            </button>
          </div>

          {ratingMessage ? <div className="rating-dialog-message" role="alert">{ratingMessage}</div> : null}

          <div className="rating-editor-actions">
            <button className="secondary-button rating-clear-button" type="button" onClick={onClear} disabled={!draftHasValue || isSaving}>
              清除评分与评价
            </button>
            <button className="primary-button rating-save-button" type="submit" disabled={!isDirty || isSaving}>
              {isSaving ? <RefreshCw size={15} aria-hidden="true" /> : null}
              {isSaving ? "保存中" : "保存更改"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={showDiscardDialog}
        nested
        labelledBy="rating-discard-title"
        describedBy="rating-discard-description"
        onClose={() => setShowDiscardDialog(false)}
        className="rating-discard-dialog"
      >
        <div className="rating-discard-content">
          <div className="dialog-icon warning">
            <X size={17} aria-hidden="true" />
          </div>
          <div>
            <h2 id="rating-discard-title">放弃未保存修改？</h2>
            <p id="rating-discard-description">关闭后，当前评分和评价草稿会丢失。</p>
          </div>
        </div>
        <div className="rating-discard-actions">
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
