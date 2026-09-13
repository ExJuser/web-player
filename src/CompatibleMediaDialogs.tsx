import { Pause, Play, RefreshCw, Trash2 } from "lucide-react";

import { ModalDialog } from "./ModalDialog";

export type CompatibleMediaConfirmState = {
  label: string;
  mode: "remux" | "transcode";
  rootId: string;
  relativePath: string;
  videoId: string;
  videoName: string;
};

export type CompatibleMediaDeleteConfirmState = {
  rootId: string;
  relativePath: string;
  videoId: string;
  videoName: string;
};

export type CompatibleMediaTaskState = {
  label: string;
  mode: "remux" | "transcode";
  rootId: string;
  relativePath: string;
  videoId: string;
  videoName: string;
  progress: number | null;
  status: string;
  state: "running" | "pausing" | "paused" | "cancelling" | "completed" | "failed" | "cancelled";
  isDialogOpen: boolean;
};

type CompatibleMediaDialogsProps = {
  confirm: CompatibleMediaConfirmState | null;
  task: CompatibleMediaTaskState | null;
  deleteConfirm: CompatibleMediaDeleteConfirmState | null;
  message: string;
  isDeleting: boolean;
  onCloseConfirm: () => void;
  onCreate: () => void;
  onPauseTask: () => void;
  onResumeTask: () => void;
  onCancelTask: () => void;
  onRunInBackground: () => void;
  onCloseDeleteConfirm: () => void;
  onDelete: () => void;
};

export function CompatibleMediaDialogs({
  confirm,
  task,
  deleteConfirm,
  message,
  isDeleting,
  onCloseConfirm,
  onCreate,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onRunInBackground,
  onCloseDeleteConfirm,
  onDelete,
}: CompatibleMediaDialogsProps) {
  return (
    <>
      <ModalDialog
        open={Boolean(confirm)}
        labelledBy="compatible-media-confirm-title"
        describedBy="compatible-media-confirm-description"
        onClose={onCloseConfirm}
        className="compatible-media-dialog"
      >
        {confirm ? <>
            <div className="dialog-icon">
              <RefreshCw size={28} />
            </div>
            <div className="dialog-copy">
              <h2 id="compatible-media-confirm-title">{confirm.label}？</h2>
              <p id="compatible-media-confirm-description">{confirm.mode === "transcode"
                ? "播放器会用 ffmpeg 将第一条视频轨转为 H.264 8-bit、第一条音轨转为 AAC，并写入 MP4；优先尝试硬件编码，失败时自动改用软件编码。转码会占用较长时间并产生轻微画质损失，但不会覆盖原文件。"
                : "播放器会用 ffmpeg 保留第一条视频轨和第一条音轨，重新写入 MP4 封装、索引和 faststart 信息，不会转码、不会降低画质，也不会覆盖原文件。"}</p>
            </div>
            <div className="compatible-media-dialog-file">
              <strong>{confirm.videoName}</strong>
              <span>输出会保存到项目本地缓存目录；多音轨、内封字幕和章节仍请使用原版。</span>
            </div>
            <div className="dialog-actions">
              <button className="secondary-button" type="button" onClick={onCloseConfirm} data-dialog-initial-focus>
                取消
              </button>
              <button className="primary-button" type="button" onClick={onCreate}>
                <RefreshCw size={18} />
                开始生成
              </button>
            </div>
        </> : null}
      </ModalDialog>
      <ModalDialog
        open={Boolean(task?.isDialogOpen)}
        labelledBy="compatible-media-title"
        describedBy="compatible-media-description"
        onClose={onCancelTask}
        closeOnBackdrop={false}
        className="compatible-media-dialog"
      >
        {task ? <>
            <div className="dialog-icon">
              {task.state === "paused" ? <Pause size={28} /> : <RefreshCw size={28} className="spin-icon" />}
            </div>
            <div className="dialog-copy">
              <h2 id="compatible-media-title">{task.label}</h2>
              <p id="compatible-media-description">{task.state === "paused"
                ? "任务已暂停。继续时会从头重新生成，原片和已完成的兼容缓存不受影响。"
                : "正在生成本地缓存文件，完成后播放器会自动优先使用兼容版本。"}</p>
            </div>
            <div className="compatible-media-dialog-file">
              <strong>{task.videoName}</strong>
              <span>{task.status}</span>
            </div>
            {task.progress === null ? (
              <div className="compatible-media-progress"><small>源文件时长未知，按已写入数据持续处理</small></div>
            ) : (
              <div className="compatible-media-progress" aria-label={`生成进度 ${Math.round(task.progress)}%`}>
                <div className="compatible-media-progress-track">
                  <span style={{ width: `${task.progress}%` }} />
                </div>
                <small>{Math.round(task.progress)}%</small>
              </div>
            )}
            <div className="dialog-actions">
              {task.state === "paused" ? (
                <button className="primary-button" type="button" onClick={onResumeTask} data-dialog-initial-focus>
                  <Play size={18} />继续（重新开始）
                </button>
              ) : (
                <button className="secondary-button" type="button" onClick={onPauseTask} disabled={task.state === "pausing" || task.state === "cancelling"} data-dialog-initial-focus>
                  <Pause size={18} />{task.state === "pausing" ? "正在暂停" : "暂停"}
                </button>
              )}
              <button className="secondary-button" type="button" onClick={onCancelTask} disabled={task.state === "pausing" || task.state === "cancelling"}>
                {task.state === "cancelling" ? "正在取消" : "取消生成"}
              </button>
              <button className="secondary-button" type="button" onClick={onRunInBackground}>后台运行</button>
            </div>
        </> : null}
      </ModalDialog>
      <ModalDialog
        open={Boolean(deleteConfirm)}
        labelledBy="compatible-media-delete-title"
        describedBy="compatible-media-delete-description"
        onClose={onCloseDeleteConfirm}
        busy={isDeleting}
        closeOnBackdrop={!isDeleting}
        className="delete-dialog"
      >
        {deleteConfirm ? <>
            <div className="dialog-icon danger">
              <Trash2 size={28} />
            </div>
            <div className="dialog-copy">
              <h2 id="compatible-media-delete-title">删除兼容版？</h2>
              <p id="compatible-media-delete-description">只会删除项目本地缓存目录里的兼容 MP4，不会删除原视频。删除后播放器会切回原版。</p>
            </div>
            <div className="delete-file-preview">
              <strong>{deleteConfirm.videoName}</strong>
              <span>{message || "兼容版可重新生成。"}</span>
            </div>
            <div className="dialog-actions">
              <button className="secondary-button" type="button" onClick={onCloseDeleteConfirm} disabled={isDeleting} data-dialog-initial-focus>
                取消
              </button>
              <button className="danger-button" type="button" onClick={onDelete} disabled={isDeleting}>
                <Trash2 size={18} />
                {isDeleting ? "删除中..." : "删除兼容版"}
              </button>
            </div>
        </> : null}
      </ModalDialog>
    </>
  );
}
