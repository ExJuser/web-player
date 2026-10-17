import { AlertTriangle, Cast, Gauge, Pause, PictureInPicture2, Play, Sparkles } from "lucide-react";
import { useId, useState } from "react";
import { describePictureInPictureTaskRow, type PictureInPictureTaskInfo } from "./backgroundPictureInPictureTask";
import { countBackgroundTasks } from "./backgroundTasksSummary";
import { describeThumbnailQueueRow, type ThumbnailQueueProgress } from "./thumbnailQueuePlan";
import { describeMediaProcessingTaskRow } from "./mediaProcessingTaskSyncPlan";
import { describeCastSessionRow, castSessionStateText } from "./casting/castSessionSummary";
import type { CastSession } from "./casting/castTypes";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import type { CompatibleMediaTaskState } from "./CompatibleMediaDialogs";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { MediaDownloadItem } from "./mediaDownloadTypes";
import { describeDownloadFailure, describeDownloadLibraryMatch, describeDownloadNotice } from "./mediaDownloadNotice";
import type { MediaScanProgress } from "./mediaRootScanCache";
import { formatFileSize, formatRelativeTime, formatTime } from "./playerFormatUtils";
import { usePlaybackSnapshot, type PlaybackRuntimeApi } from "./playbackRuntime";
import type { RecommendationAnalysisState } from "./recommendationFeedClient";

export type BackgroundTasksCardProps = {
  castSession: CastSession | null;
  castTitle: string;
  /**
   * 界面已不掌控、但服务端仍在进行的投屏会话（挂机投屏最常见：网页异常中断后电视还在播）。
   * 没有这一行，用户就只剩 deviceBusy 报错，没法手动断开。
   */
  detachedCastSessions: CastSession[];
  /** 正在断开中的会话 id：按钮显示"正在停止"并禁用，避免重复点。 */
  stoppingCastIds: string[];
  /** 投屏会话清单读取失败/断开失败的一句话说明。 */
  castSessionsNotice: string;
  /** 重新读取投屏会话清单：读不到要有出口，不能只留一句报错。 */
  onRetryCastSessions: () => void;
  /** 影片处理任务队列（马赛克修复 / 剪辑拼接 / 高能识别）：等待中的任务也各占一行。 */
  tasks: MediaProcessingTaskState[];
  /** 队列摘要（几个在跑、几个在等）：只在真有队列时有内容。 */
  queueHint?: string;
  compatibleMediaTask: CompatibleMediaTaskState | null;
  duplicateDetection: { progress: number; status: string } | null;
  /** 媒体库扫描进度（服务端逐库快照的压缩结果）。 */
  mediaScan: MediaScanProgress | null;
  /**
   * 取消正在进行的媒体库扫描。
   * 大库一轮几十分钟，没有这个出口用户只能等到整轮跑完（审计文档 D-3）。
   */
  onCancelMediaScan: () => void;
  recommendationAnalysis: RecommendationAnalysisState | null;
  /** 正在浏览器画中画小窗里播放的影片；没有小窗时为 null（那一行也就不存在）。 */
  pictureInPicture: PictureInPictureTaskInfo | null;
  /**
   * 库外文件清理任务。状态来自 App 级状态源（服务端 taskId 持有任务），
   * 所以离开清理页之后这一行还在，暂停/继续/取消也就有落点。
   */
  libraryCleanup: {
    phase: "preparing" | "running" | "paused" | "completed" | "failed";
    statusText: string;
    meta: string;
    percent: number | null;
  } | null;
  onOpenCleanup: () => void;
  onPauseCleanup: () => void;
  onResumeCleanup: () => void;
  onCancelCleanup: () => void;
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
  onOpenTask: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  /** 关闭已结束（失败/取消/中断/完成）的任务行，按任务 id。 */
  onDismissTask: (taskId: string) => void;
  /** 把排队中的任务插到队首：队列只按顺序放行，没有它用户只能把前面的任务逐个取消。 */
  onMoveTaskToFront: (taskId: string) => void;
  /**
   * 按原参数重试失败/取消/中断的影片处理任务。
   * 只有"本次会话发起过那条任务"才给得出参数，给不出时传 undefined，按钮不出现。
   */
  onRetryTask?: () => void;
  /**
   * 缩略图生成队列的进度与失败清单。**只在有失败项时出行**（见 thumbnailQueuePlan）：
   * 正常生成中列表里每张卡片自己有 loading 态，需要出口的是"失败了却只有一张空占位"。
   */
  thumbnailQueue: ThumbnailQueueProgress | null;
  /** 重试失败的缩略图：未就绪的项本来就等于上次没成功的项。 */
  onRetryThumbnails: () => void;
  onOpenCompatibleMediaTask: () => void;
  onPauseCompatibleMediaTask: () => void;
  onResumeCompatibleMediaTask: () => void;
  onCancelCompatibleMediaTask: () => void;
  onRetryCompatibleMediaTask: () => void;
  onDismissCompatibleMediaTask: () => void;
  onCancelDuplicateDetection: () => void;
  onOpenDuplicateDetection: () => void;
  onOpenRecommendationAnalysis: () => void;
  onRetryRecommendationAnalysis: () => void;
  /** 显式发起全库片段升级（打开刷片页只分析当前页）。 */
  onStartRecommendationUpgrade: () => void;
  /** 暂停/继续片段分析，按当前状态切换。 */
  onToggleRecommendationAnalysisPause: () => void;
  onCancelRecommendationAnalysis: () => void;
  mediaRoots: LocalMediaRoot[];
  downloads: MediaDownloadItem[];
  downloadMonitorStatus: "idle" | "loading" | "ready" | "unavailable" | "error";
  downloadLastUpdatedAt: number | null;
  compactTaskLimit?: number;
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
    tasks,
    queueHint,
    compatibleMediaTask,
    duplicateDetection,
    mediaScan,
    onCancelMediaScan,
    recommendationAnalysis,
    pictureInPicture,
    libraryCleanup,
    playbackRuntime,
    onOpenCast,
    onToggleCast,
    onStopCast,
    onStopDetachedCast,
    onOpenPictureInPicturePlayer,
    onTogglePictureInPicturePlayback,
    onExitPictureInPicture,
    onOpenTask,
    onCancelTask,
    onDismissTask,
    onMoveTaskToFront,
    onRetryTask,
    onOpenCompatibleMediaTask,
    onPauseCompatibleMediaTask,
    onResumeCompatibleMediaTask,
    onCancelCompatibleMediaTask,
    onRetryCompatibleMediaTask,
    onDismissCompatibleMediaTask,
    onCancelDuplicateDetection,
    onOpenDuplicateDetection,
    onOpenRecommendationAnalysis,
    onRetryRecommendationAnalysis,
    onStartRecommendationUpgrade,
    onToggleRecommendationAnalysisPause,
    onCancelRecommendationAnalysis,
    onOpenCleanup,
    onPauseCleanup,
    onResumeCleanup,
    onCancelCleanup,
    thumbnailQueue,
    onRetryThumbnails,
    mediaRoots,
    downloads,
    downloadMonitorStatus,
    downloadLastUpdatedAt,
    compactTaskLimit,
  } = props;
  const headingId = useId();
  const [isExpanded, setIsExpanded] = useState(false);
  // 投屏行与画中画行永远钉在列表最前（不参与"展开其余任务"的折叠），
  // 否则异常中断后要展开才看得到断开/退出入口。
  const pinnedRowCount = (castSession ? 1 : 0) + detachedCastSessions.length + (pictureInPicture ? 1 : 0);
  const taskCount = countBackgroundTasks(props);
  const detachedCastRows = detachedCastSessions.map((session) => describeCastSessionRow(session, formatTime));
  const rootLabelById = new Map(mediaRoots.map((root) => [root.id, root.label]));
  const hasDownloadNotice = downloadMonitorStatus === "unavailable" || downloadMonitorStatus === "error";
  const downloadStatusText = downloadMonitorStatus === "error"
    ? "暂时无法读取迅雷下载状态"
    : "未检测到迅雷下载任务";
  const totalDownloadSpeed = downloads.reduce((total, item) => (
    item.state === "downloading" && Number.isFinite(item.speedBytesPerSecond) && item.speedBytesPerSecond !== null
      ? total + Math.max(0, item.speedBytesPerSecond)
      : total
  ), 0);
  const hasActiveDownloads = downloads.some((item) => item.state === "downloading");
  const castStateText = castSession ? castSessionStateText(castSession.state) : "";
  const castPercent = castSession && castSession.duration > 0
    ? Math.min(100, Math.max(0, Math.round((castSession.currentTime / castSession.duration) * 100)))
    : null;
  const canToggleCast = Boolean(castSession && castSession.canPause && (castSession.state === "casting" || castSession.state === "paused"));

  function formatDownloadEta(seconds: number | null) {
    if (!Number.isFinite(seconds) || seconds === null || seconds < 0) return null;
    const value = Math.max(1, Math.ceil(seconds));
    if (value < 60) return `约 ${value} 秒`;
    const minutes = Math.ceil(value / 60);
    if (minutes < 60) return `约 ${minutes} 分钟`;
    const hours = Math.ceil(minutes / 60);
    if (hours < 24) return `约 ${hours} 小时`;
    return `约 ${Math.ceil(hours / 24)} 天`;
  }

  function formatAnalysisElapsed(startedAt: number) {
    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    if (elapsedSeconds < 60) return "不足 1 分钟";
    const minutes = Math.floor(elapsedSeconds / 60);
    if (minutes < 60) return `${minutes} 分钟`;
    const hours = Math.floor(minutes / 60);
    return `${hours} 小时 ${minutes % 60} 分钟`;
  }

  function formatDownloadMeta(item: MediaDownloadItem) {
    const sizeText = item.totalBytes > 0
      ? `${formatFileSize(item.receivedBytes)} / ${formatFileSize(item.totalBytes)}`
      : `已下载 ${formatFileSize(item.receivedBytes)}`;
    const statusText = item.state === "queued"
      ? "等待下载"
      : item.state === "paused"
        ? "已暂停"
        : item.state === "finishing"
          ? "等待文件就绪"
          : item.state === "unconfirmed"
            ? "未能确认文件"
            : item.state === "failed"
              ? "下载失败"
              : null;
    const noticeText = item.notice ? describeDownloadNotice(item.notice, formatFileSize) : null;
    const failureText = item.state === "failed" ? describeDownloadFailure(item, formatFileSize) : null;
    const speedText = item.speedBytesPerSecond == null ? null : `${formatFileSize(item.speedBytesPerSecond)}/s`;
    const etaText = formatDownloadEta(item.etaSeconds);
    return [rootLabelById.get(item.mediaRootId) ?? "媒体库", sizeText, failureText ?? noticeText, statusText ?? speedText, statusText ? null : etaText]
      .filter(Boolean)
      .join(" · ");
  }

  const sortedDownloads = [...downloads].sort((a, b) =>
    (b.state === "finishing" ? 1 : b.progress ?? -1) - (a.state === "finishing" ? 1 : a.progress ?? -1),
  );
  const rows: Array<{
    id: string;
    title: string;
    kind: string;
    state: string;
    status: string;
    meta: string;
    percent: number | null;
    taskType: "processing" | "compatible" | "duplicate" | "recommendation" | "cleanup" | "thumbnail" | "scan" | null;
    /** 「库里已经有这部片」的提示行；只有下载行会带它。 */
    libraryMatchText?: string;
  }> = sortedDownloads.map((item) => {
    // 未能确认文件的条目不给进度条：一条满格进度会暗示"已成功"。
    const percent = item.progress === null || item.state === "unconfirmed"
      ? null
      : item.state === "finishing" ? 100 : Math.min(99, Math.floor(item.progress * 100));
    const stateText = item.state === "downloading"
      ? "正在下载"
      : item.state === "queued"
        ? "等待下载"
        : item.state === "paused"
          ? "已暂停"
          : item.state === "finishing"
            ? "等待文件就绪"
            : item.state === "unconfirmed"
              ? "未能确认文件"
              : "下载失败";
    return {
      id: `download:${item.id}`, title: item.displayName, kind: "下载",
      state: item.state, status: stateText, meta: formatDownloadMeta(item), percent, taskType: null,
      libraryMatchText: item.libraryMatch
        ? describeDownloadLibraryMatch(item.libraryMatch, formatFileSize, formatTime)
        : "",
    };
  });
  if (mediaScan) {
    rows.unshift({
      id: "media-scan", title: "媒体库扫描", kind: "扫描",
      state: mediaScan.statusText === "扫描失败" ? "failed" : mediaScan.isRunning ? "downloading" : "paused",
      status: mediaScan.statusText, meta: mediaScan.meta,
      percent: mediaScan.percent, taskType: "scan",
    });
  }
  if (libraryCleanup) {
    rows.unshift({
      id: "library-cleanup",
      title: "媒体库清理",
      kind: "待清理项",
      state: libraryCleanup.phase === "paused" ? "paused" : libraryCleanup.phase === "failed" ? "failed" : "downloading",
      status: libraryCleanup.statusText,
      meta: libraryCleanup.meta,
      percent: libraryCleanup.percent,
      taskType: "cleanup",
    });
  }
  if (recommendationAnalysis) {
    const activeCount = recommendationAnalysis.active.length;
    const waitingCount = Math.max(0, recommendationAnalysis.queued - activeCount);
    const outdated = recommendationAnalysis.outdated ?? 0;
    const failed = recommendationAnalysis.failed ?? 0;
    const unavailable = recommendationAnalysis.unavailable ?? 0;
    const paused = Boolean(recommendationAnalysis.paused);
    const yieldReason = recommendationAnalysis.yieldReason ?? "";
    // 全库升级是一条长尾（几百部），只报"N 部等待"看不出整体进度，把 done/total 一起说清。
    const upgradeProgress = recommendationAnalysis.upgrade
      ? `全库升级 ${recommendationAnalysis.upgrade.done}/${recommendationAnalysis.upgrade.total}`
      : "";
    // 让路只说"原因"，不说"暂停"：用户没点过暂停，但 CPU 确实闲着，界面必须讲清楚是谁在占。
    const statusText = paused
      ? "已暂停"
      : recommendationAnalysis.analyzing
        ? "深度分析中"
        : yieldReason
          ? "让路中"
          : recommendationAnalysis.queued
            ? "等待分析"
            : "待升级";
    rows.unshift({
      id: "recommendation-analysis", title: "刷片推荐深度分析", kind: "刷片推荐",
      state: recommendationAnalysis.analyzing ? "downloading" : paused ? "paused" : "queued",
      status: statusText,
      meta: [
        paused
          ? `${upgradeProgress ? `${upgradeProgress} · ` : ""}已暂停 · ${waitingCount} 部等待 · 点"继续分析"接着跑`
          : yieldReason === "cast-enhancement"
            ? "投屏画质增强进行中，全库升级自动让路；关闭增强后继续"
            : yieldReason === "playback"
              ? "正在播放，全库升级自动让路；停止播放后继续"
              : yieldReason === "other-task"
                ? "其他后台任务进行中，分析自动让路"
                : recommendationAnalysis.analyzing
                  ? `${upgradeProgress ? `${upgradeProgress} · ` : ""}正在提取画面、声音与字幕信号 · ${activeCount} 部并行处理 · ${waitingCount} 部等待`
                  : `${waitingCount} 部影片等待处理`,
        !recommendationAnalysis.upgrade && outdated ? `${outdated} 部还没拿到片段池，可升级全库片段` : "",
        failed ? `${failed} 部失败待重试` : "",
        unavailable ? `${unavailable} 部所在目录未绑定本机路径，无法分析` : "",
      ].filter(Boolean).join(" · "),
      percent: null, taskType: "recommendation",
    });
  }
  if (duplicateDetection) {
    rows.unshift({
      id: "duplicate-detection", title: "重复视频检测", kind: "重复检测",
      state: "downloading", status: duplicateDetection.status, meta: duplicateDetection.status,
      percent: Math.min(100, Math.max(0, Math.round(duplicateDetection.progress))), taskType: "duplicate",
    });
  }
  const thumbnailRow = thumbnailQueue ? describeThumbnailQueueRow(thumbnailQueue) : null;
  if (thumbnailRow) {
    rows.unshift({
      id: "thumbnail-queue", title: "缩略图生成", kind: "缩略图",
      // 失败项还在但队列没跑 = 有东西等着用户重试，用 paused 而不是 failed：
      // 这不是"任务失败"，而是"有 N 张图没能生成，可以重来"。
      state: thumbnailQueue?.isRunning ? "downloading" : "paused",
      status: thumbnailRow.statusText,
      meta: thumbnailRow.meta,
      percent: thumbnailRow.percent,
      taskType: "thumbnail",
    });
  }
  // 队列里每一条任务各占一行：等待中的也要看得见（含排队位置与等待原因），
  // 否则用户不知道后面压着什么，也就无从取消/置顶/取舍。
  for (const task of tasks) {
    const row = describeMediaProcessingTaskRow({
      task,
      isConnectionLost: task.isConnectionLost === true,
      formatRelativeTime,
      formatElapsed: formatAnalysisElapsed,
    });
    rows.unshift({
      id: `processing:${task.id}`,
      title: task.videoName,
      kind: task.kind === "lada" ? "马赛克修复" : task.kind === "highlight-analysis" ? "高能识别" : "剪辑拼接",
      state: row.kindState,
      status: row.statusText,
      meta: row.meta,
      percent: row.percent,
      taskType: "processing",
    });
  }
  if (compatibleMediaTask) {
    const isFinished = compatibleMediaTask.state === "completed" || compatibleMediaTask.state === "failed" || compatibleMediaTask.state === "cancelled";
    rows.unshift({
      id: `compatible:${compatibleMediaTask.videoName}`,
      title: compatibleMediaTask.videoName,
      kind: "兼容 MP4",
      state: compatibleMediaTask.state === "failed" ? "failed" : isFinished || compatibleMediaTask.state === "pausing" || compatibleMediaTask.state === "paused" || compatibleMediaTask.state === "cancelling" ? "paused" : "downloading",
      status: compatibleMediaTask.state === "completed"
        ? "已完成"
        : compatibleMediaTask.state === "failed"
          ? "生成失败"
          : compatibleMediaTask.state === "cancelled"
            ? "已取消"
            : compatibleMediaTask.state === "paused"
              ? "已暂停"
              : compatibleMediaTask.state === "pausing"
                ? "正在暂停"
                : compatibleMediaTask.state === "cancelling" ? "正在取消" : compatibleMediaTask.status,
      meta: compatibleMediaTask.status,
      percent: compatibleMediaTask.state === "completed"
        ? 100
        : isFinished || compatibleMediaTask.progress === null
          ? null
          : Math.min(100, Math.max(0, Math.round(compatibleMediaTask.progress))),
      taskType: "compatible",
    });
  }
  const visibleRowCount = compactTaskLimit === undefined || isExpanded
    ? rows.length
    : Math.max(0, compactTaskLimit - pinnedRowCount);
  const visibleRows = rows.slice(0, visibleRowCount);
  const hiddenTaskCount = Math.max(0, taskCount - pinnedRowCount - visibleRows.length);
  const canCollapse = compactTaskLimit !== undefined && taskCount > compactTaskLimit;

  return (
    <section className="home-section media-library-downloads" aria-labelledby={headingId}>
      <div className="media-library-downloads-heading">
        <h3 id={headingId}>后台任务{taskCount ? `（${taskCount}）` : ""}</h3>
        {downloads.length ? (
          <span aria-label={`${hasActiveDownloads ? `总下载速度 ${formatFileSize(totalDownloadSpeed)}/s，` : ""}更新于 ${formatRelativeTime(downloadLastUpdatedAt ?? Date.now())}`}>
            {hasActiveDownloads ? <Gauge size={13} aria-hidden="true" /> : null}
            <span className="media-library-downloads-summary-text">
              {hasActiveDownloads ? `${formatFileSize(totalDownloadSpeed)}/s · ` : ""}
              更新于 {formatRelativeTime(downloadLastUpdatedAt ?? Date.now())}
            </span>
          </span>
        ) : null}
      </div>
      {!taskCount && !hasDownloadNotice && !castSessionsNotice ? <p className="media-download-state">暂无后台任务</p> : null}
      {queueHint ? <p className="media-download-state media-processing-queue-hint">{queueHint}</p> : null}
      {hasDownloadNotice ? (
        <p className="media-download-state" aria-live="polite">{downloadStatusText}</p>
      ) : null}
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
          {visibleRows.map((row) => (
            <div className={`media-download-row is-${row.state}${row.taskType === "recommendation" ? " media-recommendation-row" : ""}`} key={row.id} role="group" aria-label={`${row.kind}，${row.title}，${row.status}`}>
              <div className="media-download-title-line">
                <strong className="media-download-title">{row.title}</strong>
                {row.taskType === "recommendation" ? (
                  <span className="media-recommendation-status"><Sparkles size={12} aria-hidden="true" />{row.status}</span>
                ) : row.state === "queued" ? (
                  // 排队中的行不打百分比：它还没开始跑，一个 0% 会被读成"卡住了"。
                  <span className="media-download-queued-badge">排队中</span>
                ) : row.percent === null ? null : <span className="media-download-percent">{row.percent}%</span>}
              </div>
              <div className="media-download-meta">{row.kind} · {row.meta}</div>
              {row.libraryMatchText ? (
                // 这一行不是"任务状态"，而是"你正在下一部库里已经有的片"的提醒。
                // 放在状态行下面单独一行，颜色用警示色，避免被挤进 meta 那句话里看不见。
                <p className="media-download-library-match">
                  <AlertTriangle size={12} aria-hidden="true" />
                  <span>{row.libraryMatchText}</span>
                </p>
              ) : null}
              {row.taskType === "recommendation" && recommendationAnalysis ? (
                <div className="media-recommendation-detail">
                  {recommendationAnalysis.active.length ? (
                    <div className="media-recommendation-current" title={recommendationAnalysis.active.map((item) => item.title).join("、")}>
                      <span>当前 · 已运行 {formatAnalysisElapsed(Math.min(...recommendationAnalysis.active.map((item) => item.startedAt)))}</span>
                      <strong>{recommendationAnalysis.active.map((item) => item.title).join("、")}</strong>
                    </div>
                  ) : null}
                  <div className="media-recommendation-stats" aria-label={`已完成 ${recommendationAnalysis.analyzed} 部，待升级 ${recommendationAnalysis.outdated} 部，处理中 ${recommendationAnalysis.active.length} 部，待处理 ${Math.max(0, recommendationAnalysis.queued - recommendationAnalysis.active.length)} 部${recommendationAnalysis.unavailable ? `，${recommendationAnalysis.unavailable} 部所在目录无法分析` : ""}`}>
                    <span><strong>{recommendationAnalysis.analyzed}</strong> 已完成</span>
                    <span><strong>{recommendationAnalysis.outdated}</strong> 待升级</span>
                    <span><strong>{recommendationAnalysis.active.length}</strong> 处理中</span>
                  </div>
                </div>
              ) : null}
              {row.percent === null ? null : (
                <div className="media-download-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.percent} aria-label={`${row.kind}进度`}>
                  <div className="media-download-progress-fill" style={{ width: `${row.percent}%` }} />
                </div>
              )}
              {row.taskType === "scan" ? (
                <div className="dialog-actions media-download-actions">
                  {/* 大库一轮几十分钟：跑到一半想停就必须有出口（结束态不给按钮，点了只会拿到 409）。 */}
                  {mediaScan?.isRunning ? (
                    <button className="secondary-button" type="button" onClick={onCancelMediaScan}>取消扫描</button>
                  ) : null}
                </div>
              ) : null}
              {row.taskType === "thumbnail" ? (
                <div className="dialog-actions media-download-actions">
                  <button className="secondary-button" type="button" onClick={onRetryThumbnails} disabled={thumbnailQueue?.isRunning === true}>
                    {thumbnailQueue?.isRunning ? "正在重试" : "重试失败项"}
                  </button>
                </div>
              ) : null}
              {row.taskType === "processing" ? (() => {
                const rowTask = tasks.find((candidate) => `processing:${candidate.id}` === row.id);
                if (!rowTask) return null;
                const isFinished = rowTask.state === "failed" || rowTask.state === "cancelled"
                  || rowTask.state === "interrupted" || rowTask.state === "completed";
                return (
                  <div className="dialog-actions media-download-actions">
                    {isFinished ? (
                      <>
                        {/* 失败/取消/中断要能就地按原参数重来一次；只有本次会话发起过的任务才有参数。 */}
                        {onRetryTask && rowTask.state !== "completed" ? (
                          <button className="secondary-button" type="button" onClick={onRetryTask}>重试</button>
                        ) : null}
                        <button className="secondary-button" type="button" onClick={() => onDismissTask(rowTask.id)}>关闭</button>
                      </>
                    ) : (
                      <>
                        <button className="secondary-button" type="button" onClick={() => onOpenTask(rowTask.id)}>查看详情</button>
                        {/* 排队中的任务也要能置顶：队列只按顺序放行，否则用户只能把前面的任务逐个取消。 */}
                        {rowTask.state === "queued" ? (
                          <button className="secondary-button" type="button" onClick={() => onMoveTaskToFront(rowTask.id)}>置顶</button>
                        ) : null}
                        <button className="secondary-button" type="button" onClick={() => onCancelTask(rowTask.id)} disabled={rowTask.state === "cancelling"}>
                          {rowTask.state === "cancelling" ? "正在取消" : "取消任务"}
                        </button>
                      </>
                    )}
                  </div>
                );
              })() : null}
              {row.taskType === "compatible" ? (
                <div className="dialog-actions media-download-actions">
                  {compatibleMediaTask?.state === "running" || compatibleMediaTask?.state === "pausing" || compatibleMediaTask?.state === "cancelling" ? (
                    <>
                      <button className="secondary-button" type="button" onClick={onOpenCompatibleMediaTask}>查看详情</button>
                      <button className="secondary-button" type="button" onClick={onPauseCompatibleMediaTask} disabled={compatibleMediaTask.state === "pausing" || compatibleMediaTask.state === "cancelling"}>
                        {compatibleMediaTask.state === "pausing" ? "正在暂停" : "暂停"}
                      </button>
                      <button className="secondary-button" type="button" onClick={onCancelCompatibleMediaTask} disabled={compatibleMediaTask.state === "cancelling"}>
                        {compatibleMediaTask.state === "cancelling" ? "正在取消" : "取消任务"}
                      </button>
                    </>
                  ) : (
                    <>
                      {compatibleMediaTask?.state === "paused" ? (
                        <button className="secondary-button" type="button" onClick={onResumeCompatibleMediaTask}>继续（重新开始）</button>
                      ) : null}
                      {compatibleMediaTask?.state === "failed" || compatibleMediaTask?.state === "cancelled" ? (
                        <button className="secondary-button" type="button" onClick={onRetryCompatibleMediaTask}>重试</button>
                      ) : null}
                      <button className="secondary-button" type="button" onClick={onDismissCompatibleMediaTask}>关闭</button>
                    </>
                  )}
                </div>
              ) : null}
              {row.taskType === "duplicate" ? (
                <div className="dialog-actions media-download-actions">
                  <button className="secondary-button" type="button" onClick={onOpenDuplicateDetection}>返回检测页</button>
                  <button className="secondary-button" type="button" onClick={onCancelDuplicateDetection}>取消任务</button>
                </div>
              ) : null}
              {row.taskType === "cleanup" ? (
                <div className="dialog-actions media-download-actions">
                  <button className="secondary-button" type="button" onClick={onOpenCleanup}>打开清理页</button>
                  {libraryCleanup?.phase === "running" ? (
                    <button className="secondary-button" type="button" onClick={onPauseCleanup}>暂停</button>
                  ) : null}
                  {libraryCleanup?.phase === "paused" ? (
                    <button className="secondary-button" type="button" onClick={onResumeCleanup}>继续</button>
                  ) : null}
                  <button className="secondary-button" type="button" onClick={onCancelCleanup}>取消剩余</button>
                </div>
              ) : null}
              {row.taskType === "recommendation" && recommendationAnalysis ? (
                <div className="dialog-actions media-download-actions">
                  {recommendationAnalysis.failed ? (
                    <button className="secondary-button" type="button" onClick={onRetryRecommendationAnalysis}>重试失败项</button>
                  ) : null}
                  {recommendationAnalysis.paused || recommendationAnalysis.analyzing || recommendationAnalysis.queued ? (
                    <button className="secondary-button" type="button" onClick={onToggleRecommendationAnalysisPause}>
                      {recommendationAnalysis.paused ? "继续分析" : "暂停分析"}
                    </button>
                  ) : null}
                  {recommendationAnalysis.analyzing || recommendationAnalysis.queued || recommendationAnalysis.upgrade ? (
                    <button className="secondary-button" type="button" onClick={onCancelRecommendationAnalysis}>取消分析</button>
                  ) : null}
                  {!recommendationAnalysis.upgrade && !recommendationAnalysis.paused && !recommendationAnalysis.analyzing && !recommendationAnalysis.queued && recommendationAnalysis.outdated > 0 ? (
                    <button className="secondary-button" type="button" onClick={onStartRecommendationUpgrade}>
                      升级全库片段（{recommendationAnalysis.outdated} 部）
                    </button>
                  ) : null}
                  <button className="secondary-button" type="button" onClick={onOpenRecommendationAnalysis}>进入刷片</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {canCollapse ? (
        <button className="media-download-expand-button" type="button" aria-expanded={isExpanded} onClick={() => setIsExpanded((expanded) => !expanded)}>
          {isExpanded ? "收起任务" : `展开其余 ${hiddenTaskCount} 项任务`}
        </button>
      ) : null}
    </section>
  );
}
