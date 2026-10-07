import { Brain, Scissors, Sparkles } from "lucide-react";

import { ModalDialog } from "./ModalDialog";
import type { MediaProcessingTaskSnapshot } from "./appTypes";

export type MediaProcessingTaskState = MediaProcessingTaskSnapshot & {
  isDialogOpen: boolean;
  /**
   * 轮询连续失败、已经读不到服务端状态。
   * 这是纯客户端事实（服务端不知道自己被读不到），所以只能标在这里；
   * 有它才能把"进度条卡住"和"后台进程还活着"分开说。
   */
  isConnectionLost?: boolean;
};

type MediaProcessingTaskDialogProps = {
  task: MediaProcessingTaskState | null;
  onCancel: () => void;
  onRunInBackground: () => void;
  onDismiss: () => void;
};

export function MediaProcessingTaskDialog({ task, onCancel, onRunInBackground, onDismiss }: MediaProcessingTaskDialogProps) {
  if (!task?.isDialogOpen) {
    return <ModalDialog open={false} labelledBy="media-processing-task-title" onClose={onCancel}>{null}</ModalDialog>;
  }
  const isLada = task.kind === "lada";
  const isHighlightAnalysis = task.kind === "highlight-analysis";
  const subject = isLada ? "马赛克修复" : isHighlightAnalysis ? "高能片段识别" : "剪辑拼接";
  // 结束态（失败/取消/中断/完成）不能在标题上继续写"正在…"：那是界面在替任务撒谎。
  const isFinished = task.state === "failed"
    || task.state === "cancelled"
    || task.state === "interrupted"
    || task.state === "completed";
  const title = isFinished ? `${subject}任务已结束` : `正在${isHighlightAnalysis ? "识别高能片段" : isLada ? "修复马赛克" : "生成剪辑版"}`;
  const progressLabel = `${subject}进度`;
  const Icon = isLada ? Sparkles : isHighlightAnalysis ? Brain : Scissors;
  const stateText = task.state === "failed"
    ? "处理失败"
    : task.state === "cancelled"
      ? "已取消"
      : task.state === "interrupted"
        ? "已中断"
        : task.state === "completed"
          ? "已完成"
          : task.status;
  const detail = isFinished ? (task.error || stateText) : task.status;
  // 读不到服务端状态时不能在弹窗里继续演"正在修复"：进度条会一直卡在最后一次的数字上。
  const isConnectionLost = !isFinished && task.isConnectionLost === true;

  return (
    <ModalDialog
      open
      labelledBy="media-processing-task-title"
      describedBy="media-processing-task-description"
      onClose={isFinished ? onDismiss : onCancel}
      closeOnBackdrop={false}
      busy={task.state === "cancelling"}
      className="compatible-media-dialog highlight-montage-dialog"
    >
        <div className="dialog-icon"><Icon size={28} className={isFinished || isConnectionLost ? undefined : "spin-icon"} /></div>
        <div className="dialog-copy">
          <h2 id="media-processing-task-title">{title}</h2>
          <p id="media-processing-task-description">
            {isFinished
              ? "这条记录会一直留到关掉为止；关掉后原因不再显示。"
              : isConnectionLost
                ? "读不到任务状态（后台服务可能已退出或正在重启），页面会继续重试；任务不会因为读不到就消失。"
                : "可以收起到后台继续使用播放器；刷新或关闭页面不会取消任务。"}
          </p>
        </div>
        <div className="compatible-media-dialog-file">
          <strong>{task.videoName}</strong>
          <span>{isConnectionLost ? `失去联系，最后一次上报的进度是 ${Math.round(task.progress)}%` : detail}</span>
        </div>
        {isFinished || isConnectionLost ? null : (
          <div className="compatible-media-progress" aria-label={`${progressLabel} ${Math.round(task.progress)}%`}>
            <div className="compatible-media-progress-track"><span style={{ width: `${task.progress}%` }} /></div>
            <small>{Math.round(task.progress)}%</small>
          </div>
        )}
        <div className="dialog-actions">
          {isFinished ? (
            <button className="primary-button" type="button" onClick={onDismiss} data-dialog-initial-focus>关闭</button>
          ) : (
            <>
              <button className="secondary-button" type="button" onClick={onCancel} disabled={task.state === "cancelling"} data-dialog-initial-focus>
                {task.state === "cancelling" ? "正在取消" : "取消任务"}
              </button>
              <button className="primary-button" type="button" onClick={onRunInBackground}>后台运行</button>
            </>
          )}
        </div>
    </ModalDialog>
  );
}
