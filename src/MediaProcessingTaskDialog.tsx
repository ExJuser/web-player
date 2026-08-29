import { Brain, Scissors, Sparkles } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import type { MediaProcessingTaskSnapshot } from "./appTypes";

export type MediaProcessingTaskState = MediaProcessingTaskSnapshot & {
  isDialogOpen: boolean;
};

type MediaProcessingTaskDialogProps = {
  task: MediaProcessingTaskState | null;
  onCancel: () => void;
  onRunInBackground: () => void;
};

export function MediaProcessingTaskDialog({ task, onCancel, onRunInBackground }: MediaProcessingTaskDialogProps) {
  if (!task?.isDialogOpen) {
    return <ModalDialog open={false} labelledBy="media-processing-task-title" onClose={onCancel}>{null}</ModalDialog>;
  }
  const isLada = task.kind === "lada";
  const isHighlightAnalysis = task.kind === "highlight-analysis";
  const title = isLada ? "正在修复马赛克" : isHighlightAnalysis ? "正在识别高能片段" : "正在生成剪辑版";
  const progressLabel = isLada ? "马赛克修复进度" : isHighlightAnalysis ? "高能识别进度" : "剪辑进度";
  const Icon = isLada ? Sparkles : isHighlightAnalysis ? Brain : Scissors;

  return (
    <ModalDialog
      open
      labelledBy="media-processing-task-title"
      describedBy="media-processing-task-description"
      onClose={onCancel}
      closeOnBackdrop={false}
      busy={task.state === "cancelling"}
      className="compatible-media-dialog highlight-montage-dialog"
    >
        <div className="dialog-icon"><Icon size={28} className="spin-icon" /></div>
        <div className="dialog-copy">
          <h2 id="media-processing-task-title">{title}</h2>
          <p id="media-processing-task-description">可以收起到后台继续使用播放器；刷新或关闭页面不会取消任务。</p>
        </div>
        <div className="compatible-media-dialog-file"><strong>{task.videoName}</strong><span>{task.status}</span></div>
        <div className="compatible-media-progress" aria-label={`${progressLabel} ${Math.round(task.progress)}%`}>
          <div className="compatible-media-progress-track"><span style={{ width: `${task.progress}%` }} /></div>
          <small>{Math.round(task.progress)}%</small>
        </div>
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onCancel} disabled={task.state === "cancelling"} data-dialog-initial-focus>
            {task.state === "cancelling" ? "正在取消" : "取消任务"}
          </button>
          <button className="primary-button" type="button" onClick={onRunInBackground}>后台运行</button>
        </div>
    </ModalDialog>
  );
}
