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
  /** 取消这一条任务：弹窗里的按钮要作用在"用户正在看的这条"上，队列里可能同时有好几条。 */
  onCancel: (taskId: string) => void;
  onRunInBackground: (taskId: string) => void;
  onDismiss: (taskId: string) => void;
  /**
   * 按上次的参数重试；只有"本次会话发起过、参数还在"时才给得出（undefined = 不给按钮）。
   * 结束态以前只有"关闭"：失败的行留在列表里，用户要么去后台任务卡片里找重试，要么重新发起。
   */
  onRetry?: () => void;
};

export function MediaProcessingTaskDialog({ task, onCancel, onRunInBackground, onDismiss, onRetry }: MediaProcessingTaskDialogProps) {
  if (!task?.isDialogOpen) {
    return <ModalDialog open={false} labelledBy="media-processing-task-title" onClose={() => onCancel(task?.id ?? "")}>{null}</ModalDialog>;
  }
  const isLada = task.kind === "lada";
  const isHighlightAnalysis = task.kind === "highlight-analysis";
  const subject = isLada ? "马赛克修复" : isHighlightAnalysis ? "高能片段识别" : "剪辑拼接";
  // 结束态（失败/取消/中断/完成）不能在标题上继续写"正在…"：那是界面在替任务撒谎。
  const isFinished = task.state === "failed"
    || task.state === "cancelled"
    || task.state === "interrupted"
    || task.state === "completed";
  // 排队中的任务还没开始跑：标题不能说"正在修复"，进度条也不能打出来。
  const isQueued = task.state === "queued";
  const title = isFinished
    ? `${subject}任务已结束`
    : isQueued
      ? `${subject}已加入队列`
      : `正在${isHighlightAnalysis ? "识别高能片段" : isLada ? "修复马赛克" : "生成剪辑版"}`;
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
  const queueAhead = Math.max(0, Math.floor(Number(task.queuePosition) || 0));

  return (
    <ModalDialog
      open
      labelledBy="media-processing-task-title"
      describedBy="media-processing-task-description"
      onClose={isFinished ? () => onDismiss(task.id) : () => onCancel(task.id)}
      closeOnBackdrop={false}
      busy={task.state === "cancelling"}
      className="compatible-media-dialog highlight-montage-dialog"
    >
        <div className="dialog-icon"><Icon size={28} className={isFinished || isConnectionLost || isQueued ? undefined : "spin-icon"} /></div>
        <div className="dialog-copy">
          <h2 id="media-processing-task-title">{title}</h2>
          <p id="media-processing-task-description">
            {isFinished
              ? "这条记录会一直留到关掉为止；关掉后原因不再显示。"
              : isConnectionLost
                ? "读不到任务状态（后台服务可能已退出或正在重启），页面会继续重试；任务不会因为读不到就消失。"
                : isQueued
                  ? `后台任务队列里排在它前面的还有 ${queueAhead} 个；前面的任务跑完会自动开始，不需要守着这一页。`
                  : "可以收起到后台继续使用播放器；刷新或关闭页面不会取消任务。"}
          </p>
        </div>
        <div className="compatible-media-dialog-file">
          <strong>{task.videoName}</strong>
          <span>{isConnectionLost ? `失去联系，最后一次上报的进度是 ${Math.round(task.progress)}%` : detail}</span>
        </div>
        {isFinished || isConnectionLost || isQueued ? null : (
          <div className="compatible-media-progress" aria-label={`${progressLabel} ${Math.round(task.progress)}%`}>
            <div className="compatible-media-progress-track"><span style={{ width: `${task.progress}%` }} /></div>
            <small>{Math.round(task.progress)}%</small>
          </div>
        )}
        <div className="dialog-actions">
          {isFinished ? (
            <>
              {onRetry ? <button className="secondary-button" type="button" onClick={onRetry}>重试</button> : null}
              <button className="primary-button" type="button" onClick={() => onDismiss(task.id)} data-dialog-initial-focus>关闭</button>
            </>
          ) : (
            <>
              <button className="secondary-button" type="button" onClick={() => onCancel(task.id)} disabled={task.state === "cancelling"} data-dialog-initial-focus>
                {task.state === "cancelling" ? "正在取消" : isQueued ? "取消排队" : "取消任务"}
              </button>
              <button className="primary-button" type="button" onClick={() => onRunInBackground(task.id)}>后台运行</button>
            </>
          )}
        </div>
    </ModalDialog>
  );
}
