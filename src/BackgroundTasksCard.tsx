import { Cast, Pause, PictureInPicture2, Play, RotateCw, X } from "lucide-react";
import { useId } from "react";
import { describePictureInPictureTaskRow, type PictureInPictureTaskInfo } from "./backgroundPictureInPictureTask";
import { countBackgroundTasks } from "./backgroundTasksSummary";
import { describeCastSessionRow, castSessionStateText } from "./casting/castSessionSummary";
import type { CastSession } from "./casting/castTypes";
import { formatTime } from "./playerFormatUtils";
import { formatFanartTimelineProgress } from "./fanartGalleryCore";
import type { FanartTimelineBackgroundTask } from "./fanartTimelineTaskManager";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";

export type BackgroundTasksCardProps = {
  castSession: CastSession | null;
  castTitle: string;
  /**
   * 界面已不掌控、但服务端仍在进行的投屏会话（网页异常中断后电视还在播）。
   * 没有这一行，用户就只剩 deviceBusy 报错，没法手动断开。
   */
  detachedCastSessions: CastSession[];
  /** 正在断开中的会话 id：按钮显示"正在停止"并禁用，避免重复点。 */
  stoppingCastIds: string[];
  /** 投屏会话清单读取失败/断开失败的一句话说明。 */
  castSessionsNotice: string;
  /** 重新读取投屏会话清单：读不到要有出口，不能只留一句报错。 */
  onRetryCastSessions: () => void;
  /** 正在浏览器画中画小窗里播放的影片；没有小窗时为 null（那一行也就不存在）。 */
  pictureInPicture: PictureInPictureTaskInfo | null;
  /**
   * 画中画行的进度来源。订阅只发生在那一行内部：提到 App 或整张卡片上会让
   * 每次 timeupdate（约 4 次/秒）都重渲染整张后台任务清单。
   */
  playbackRuntime: PlaybackRuntimeApi;
  onOpenCast: () => void;
  onToggleCast: () => void;
  onStopCast: () => void;
  /** 断开界面已不掌控的投屏会话（按会话 id）。 */
  onStopDetachedCast: (sessionId: string) => void;
  /** 回到播放器视图（画中画小窗仍在同一个 <video> 上，回去就能接着看）。 */
  onOpenPictureInPicturePlayer: () => void;
  onTogglePictureInPicturePlayback: () => void;
  onExitPictureInPicture: () => void;
  fanartTimelineTasks: FanartTimelineBackgroundTask[];
  onCancelFanartTimelineTask: (jobId: string) => void;
  onRetryFanartTimelineTask: (jobId: string) => void;
  onDismissFanartTimelineTask: (jobId: string) => void;
};

/**
 * 画中画行：一条会跟着播放进度走的行，所以自己订阅播放快照，不把重渲染外溢给整张卡片。
 * 小窗关掉后这一行直接消失，不需要"关闭"按钮——它报告的是当前状态，不是一条待处理任务。
 */
function PictureInPictureTaskRow({
  info,
  playbackRuntime,
  onOpenPlayer,
  onTogglePlayback,
  onExit,
}: {
  info: PictureInPictureTaskInfo;
  playbackRuntime: PlaybackRuntimeApi;
  onOpenPlayer: () => void;
  onTogglePlayback: () => void;
  onExit: () => void;
}) {
  const { currentTime, duration, isPlaying } = usePlaybackSnapshot(playbackRuntime);
  const row = describePictureInPictureTaskRow({
    videoName: info.videoName,
    isPlaying,
    currentTime,
    duration,
    formatTime,
    mode: info.mode,
    isMinimized: info.isMinimized,
  });
  return (
    <div
      className={`media-download-row media-cast-row${isPlaying ? " is-casting" : " is-paused"}`}
      role="group"
      aria-label={`画中画，${row.title}，${row.statusText}`}
    >
      <div className="media-download-title-line">
        <strong className="media-download-title">{row.title}</strong>
        <span className="media-cast-status"><PictureInPicture2 size={12} aria-hidden="true" />{row.statusText}</span>
      </div>
      <div className="media-download-meta">{row.meta}</div>
      {row.percent === null ? null : (
        <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.percent} aria-label="画中画进度">
          <div className="media-download-progress-fill" style={{ width: `${row.percent}%` }} />
        </div>
      )}
      <div className="dialog-actions media-download-actions">
        {/* 画面本来就在眼前时不给"返回播放器"：点了不会有任何变化的入口比没有入口更糟。 */}
        {info.isPlayerViewVisible ? null : (
          <button className="secondary-button" type="button" onClick={onOpenPlayer}>返回播放器</button>
        )}
        <button className="secondary-button" type="button" onClick={onTogglePlayback}>
          {isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          {isPlaying ? "暂停播放" : "继续播放"}
        </button>
        <button className="secondary-button" type="button" onClick={onExit}>退出画中画</button>
      </div>
    </div>
  );
}

export function BackgroundTasksCard(props: BackgroundTasksCardProps) {
  const {
    castSession,
    castTitle,
    detachedCastSessions,
    stoppingCastIds,
    castSessionsNotice,
    onRetryCastSessions,
    pictureInPicture,
    playbackRuntime,
    onOpenCast,
    onToggleCast,
    onStopCast,
    onStopDetachedCast,
    onOpenPictureInPicturePlayer,
    onTogglePictureInPicturePlayback,
    onExitPictureInPicture,
    fanartTimelineTasks,
    onCancelFanartTimelineTask,
    onRetryFanartTimelineTask,
    onDismissFanartTimelineTask,
  } = props;
  const headingId = useId();
  const taskCount = countBackgroundTasks(props);
  const detachedCastRows = detachedCastSessions.map((session) => describeCastSessionRow(session, formatTime));
  const castStateText = castSession ? castSessionStateText(castSession.state) : "";
  const castPercent = castSession && castSession.duration > 0
    ? Math.min(100, Math.max(0, Math.round((castSession.currentTime / castSession.duration) * 100)))
    : null;
  const canToggleCast = Boolean(castSession && castSession.canPause && (castSession.state === "casting" || castSession.state === "paused"));

  return (
    <section className="home-section media-library-downloads" aria-labelledby={headingId}>
      <div className="media-library-downloads-heading">
        <h3 id={headingId}>后台任务{taskCount ? `（${taskCount}）` : ""}</h3>
      </div>
      {!taskCount && !castSessionsNotice ? <p className="media-download-state">暂无后台任务</p> : null}
      {castSessionsNotice ? (
        <p className="media-download-state media-cast-notice" aria-live="polite">
          <span>{castSessionsNotice}</span>
          <button className="secondary-button" type="button" onClick={onRetryCastSessions}>重试</button>
        </p>
      ) : null}
      {taskCount ? (
        <div className="media-download-list custom-scrollbar">
          {castSession ? (
            <div className={`media-download-row media-cast-row is-${castSession.state}`} role="group" aria-label={`投屏，${castTitle}，${castStateText}`}>
              <div className="media-download-title-line">
                <strong className="media-download-title">{castTitle}</strong>
                <span className="media-cast-status"><Cast size={12} aria-hidden="true" />{castStateText}</span>
              </div>
              <div className="media-download-meta">
                投屏 · {castSession.deviceName}
                {castSession.duration > 0 ? ` · ${formatTime(castSession.currentTime)} / ${formatTime(castSession.duration)}` : ""}
              </div>
              {castPercent === null ? null : (
                <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={castPercent} aria-label="投屏进度">
                  <div className="media-download-progress-fill" style={{ width: `${castPercent}%` }} />
                </div>
              )}
              <div className="dialog-actions media-download-actions">
                <button className="secondary-button" type="button" onClick={onOpenCast}>返回播放器</button>
                {canToggleCast ? (
                  <button className="secondary-button" type="button" onClick={onToggleCast}>
                    {castSession?.state === "paused" ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                    {castSession?.state === "paused" ? "继续投屏" : "暂停投屏"}
                  </button>
                ) : null}
                <button className="secondary-button" type="button" onClick={onStopCast} disabled={castSession.state === "stopping"}>
                  {castSession.state === "stopping" ? "正在停止" : "停止投屏"}
                </button>
              </div>
            </div>
          ) : null}
          {detachedCastRows.map((row) => {
            const isStopping = stoppingCastIds.includes(row.id);
            return (
              <div className={`media-download-row media-cast-row is-casting${isStopping ? " is-paused" : ""}`} key={row.id} role="group" aria-label={`投屏，${row.title}，${row.statusText}`}>
                <div className="media-download-title-line">
                  <strong className="media-download-title">{row.title}</strong>
                  <span className="media-cast-status"><Cast size={12} aria-hidden="true" />{isStopping ? "正在停止" : row.statusText}</span>
                </div>
                <div className="media-download-meta">{row.kindLabel} · {row.meta}</div>
                {row.percent === null ? null : (
                  <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.percent} aria-label="投屏进度">
                    <div className="media-download-progress-fill" style={{ width: `${row.percent}%` }} />
                  </div>
                )}
                <div className="dialog-actions media-download-actions">
                  {/* 这条会话的界面已经丢了（刷新/异常中断/服务重启）：唯一该给的出口就是手动断开。 */}
                  <button className="secondary-button" type="button" onClick={() => onStopDetachedCast(row.id)} disabled={isStopping}>
                    {isStopping ? "正在停止" : "停止投屏"}
                  </button>
                </div>
              </div>
            );
          })}
          {pictureInPicture ? (
            <PictureInPictureTaskRow
              info={pictureInPicture}
              playbackRuntime={playbackRuntime}
              onOpenPlayer={onOpenPictureInPicturePlayer}
              onTogglePlayback={onTogglePictureInPicturePlayback}
              onExit={onExitPictureInPicture}
            />
          ) : null}
          {fanartTimelineTasks.map(({ job, videoName, pollError, isCancelling }) => {
            const isRunning = job.state === "queued" || job.state === "scanning" || job.state === "refining";
            const percent = job.total > 0 && job.phase === "scanning"
              ? Math.min(100, Math.max(0, Math.round((job.done / job.total) * 100)))
              : null;
            return (
              <div className={`media-download-row is-${isRunning ? "downloading" : "failed"}`} key={job.jobId} role="group" aria-label={`剧照定位，${videoName}`}>
                <div className="media-download-title-line">
                  <strong className="media-download-title">剧照 · {videoName.replace(/\.[^.]+$/, "")}</strong>
                  {percent === null ? null : <span className="media-download-percent">{percent}%</span>}
                </div>
                <div className="media-download-meta">{pollError || job.error || formatFanartTimelineProgress(job)}</div>
                {percent === null ? null : (
                  <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="剧照定位进度">
                    <div className="media-download-progress-fill" style={{ width: `${percent}%` }} />
                  </div>
                )}
                <div className="dialog-actions media-download-actions">
                  {isRunning ? (
                    <button className="secondary-button" type="button" onClick={() => onCancelFanartTimelineTask(job.jobId)} disabled={isCancelling}>
                      <X size={14} aria-hidden="true" />{isCancelling ? "正在取消" : "取消扫描"}
                    </button>
                  ) : (
                    <>
                      <button className="secondary-button" type="button" onClick={() => onRetryFanartTimelineTask(job.jobId)}>
                        <RotateCw size={14} aria-hidden="true" />重新定位
                      </button>
                      <button className="secondary-button" type="button" onClick={() => onDismissFanartTimelineTask(job.jobId)} aria-label={`移除${videoName}的失败任务`}>
                        <X size={14} aria-hidden="true" />移除
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
