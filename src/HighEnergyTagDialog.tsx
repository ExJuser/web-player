import { Minus, Plus, RotateCcw, Sparkles, X } from "lucide-react";

import { ModalDialog } from "./ModalDialog";

export type HighEnergyTagPrompt = {
  videoId: string;
  videoName: string;
  startTime: number;
  endTime: number;
  tagInput: string;
  highlightId?: string;
  source?: "manual" | "auto";
  detectedStartTime?: number;
};

type HighEnergyTagDialogProps = {
  prompt: HighEnergyTagPrompt | null;
  onClose: () => void;
  onSave: () => void;
  onPromptChange: (updater: (prompt: HighEnergyTagPrompt | null) => HighEnergyTagPrompt | null) => void;
  formatTime: (seconds: number) => string;
};

export function HighEnergyTagDialog({
  prompt,
  onClose,
  onSave,
  onPromptChange,
  formatTime,
}: HighEnergyTagDialogProps) {
  if (!prompt) {
    return <ModalDialog open={false} labelledBy="high-energy-tag-title" onClose={onClose}>{null}</ModalDialog>;
  }
  const canAdjustStart = Boolean(prompt.highlightId);
  const adjustStart = (delta: number) => {
    onPromptChange((previous) => {
      if (!previous) return previous;
      const nextStart = Math.min(Math.max(0, previous.startTime + delta), Math.max(0, previous.endTime - 0.2));
      return { ...previous, startTime: Math.round(nextStart * 10) / 10 };
    });
  };
  const restoreDetectedStart = () => {
    if (typeof prompt.detectedStartTime !== "number") return;
    onPromptChange((previous) => previous ? { ...previous, startTime: previous.detectedStartTime ?? previous.startTime } : previous);
  };

  return (
    <ModalDialog
      open
      as="form"
      labelledBy="high-energy-tag-title"
      describedBy="high-energy-tag-description"
      onClose={onClose}
      className="high-energy-tag-dialog"
      surfaceProps={{
        onSubmit: (event) => {
          event.preventDefault();
          onSave();
        },
      }}
    >
        <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose}>
          <X size={18} />
        </button>
        <div className="dialog-icon">
          <Sparkles size={28} />
        </div>
        <div className="dialog-copy">
          <h2 id="high-energy-tag-title">{prompt.highlightId ? "编辑高能片段" : "高能片段标签"}</h2>
          <p id="high-energy-tag-description">
            {formatTime(prompt.startTime)} - {formatTime(prompt.endTime)} · {prompt.videoName}
          </p>
        </div>
        {canAdjustStart ? (
          <div className="high-energy-start-adjust" aria-label="微调高能片段起点">
            <span>起点 {formatTime(prompt.startTime)}</span>
            <div>
              <button type="button" aria-label="起点提前 5 秒" title="提前 5 秒" onClick={() => adjustStart(-5)}><Minus size={14} />5s</button>
              <button type="button" aria-label="起点提前 1 秒" title="提前 1 秒" onClick={() => adjustStart(-1)}><Minus size={14} />1s</button>
              <button type="button" aria-label="起点提前 0.1 秒" title="提前 0.1 秒" onClick={() => adjustStart(-0.1)}><Minus size={14} />0.1s</button>
              <button type="button" aria-label="起点延后 0.1 秒" title="延后 0.1 秒" onClick={() => adjustStart(0.1)}><Plus size={14} />0.1s</button>
              <button type="button" aria-label="起点延后 1 秒" title="延后 1 秒" onClick={() => adjustStart(1)}><Plus size={14} />1s</button>
              <button type="button" aria-label="起点延后 5 秒" title="延后 5 秒" onClick={() => adjustStart(5)}><Plus size={14} />5s</button>
              {prompt.source === "auto" && typeof prompt.detectedStartTime === "number" ? (
                <button type="button" aria-label="恢复识别起点" title="恢复识别起点" onClick={restoreDetectedStart}><RotateCcw size={14} /></button>
              ) : null}
            </div>
          </div>
        ) : null}
        <label className="high-energy-tag-field">
          <span>标签</span>
          <input
            data-dialog-initial-focus
            maxLength={40}
            value={prompt.tagInput}
            onChange={(event) =>
              onPromptChange((previous) =>
                previous ? { ...previous, tagInput: event.target.value } : previous,
              )
            }
            placeholder="例如：名场面"
          />
        </label>
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" type="submit" disabled={!prompt.tagInput.trim() && prompt.source !== "auto"}>
            保存
          </button>
        </div>
    </ModalDialog>
  );
}
