/**
 * 后台任务卡片"有多少行 / 要不要显示"的唯一口径。
 *
 * 同一份 props 会被三处消费：卡片自己的标题、顶栏入口的括号数字、首页侧栏的显示门槛。
 * 三处各写一份时最容易出现两种谎报——"入口显示后台任务（0）、点开却有一行"，
 * 以及"只有画中画在跑，首页压根不出这张卡"。所以计数与门槛都收敛到这里。
 */
export type BackgroundTaskPresence = {
  castSession: unknown;
  detachedCastSessions: { length: number };
  /** 投屏清单读取失败的一句话说明：读不到会话时更需要卡片里的"重试"出口。 */
  castSessionsNotice: string;
  /**
   * 影片处理任务队列（高能识别）。
   * 队列里每一行都占一行：等待中的任务也要能看见，否则用户不知道后面还压着什么。
   */
  tasks: { length: number };
  compatibleMediaTask: unknown;
  mediaScan: unknown;
  recommendationAnalysis: unknown;
  pictureInPicture: unknown;
  /** 库外文件清理：运行中/已暂停各占一行；没有任务或已结束都不占位（结果留在清理页里）。 */
  libraryCleanup: { statusText: string } | null;
  /**
   * 缩略图生成队列：**只在有失败项时出行**。
   * 正常生成中列表里每张卡片自己有 loading 态，那已经是就地进度；需要出口的是"失败了"——
   * 它只表现为一张空占位，用户既不知道为什么，也无法重来（审计文档 T-1）。
   */
  thumbnailQueue: { failed: { length: number } } | null;
  downloads: { length: number };
  downloadMonitorStatus: string;
  /**
   * Amane 元数据刮削队列（含待整理与失败）。只统计还需要人管的活：
   * 已完成的历史记录不进这张卡，否则刮过几十部后它会永远占着一行。
   */
  metadataScrape?: { active: number; failed: number; deferred: number } | null;
};

function metadataScrapeRowCount(metadataScrape: BackgroundTaskPresence["metadataScrape"]) {
  if (!metadataScrape) return 0;
  return metadataScrape.active + metadataScrape.failed + metadataScrape.deferred > 0 ? 1 : 0;
}

/** 卡片里会渲染的行数（含钉在列表最前的投屏会话行与画中画行）。 */
export function countBackgroundTasks(tasks: BackgroundTaskPresence): number {
  return tasks.downloads.length
    + tasks.detachedCastSessions.length
    + (tasks.castSession ? 1 : 0)
    + tasks.tasks.length
    + (tasks.compatibleMediaTask ? 1 : 0)
    + (tasks.mediaScan ? 1 : 0)
    + (tasks.recommendationAnalysis ? 1 : 0)
    + (tasks.pictureInPicture ? 1 : 0)
    + (tasks.libraryCleanup ? 1 : 0)
    + (tasks.thumbnailQueue ? 1 : 0)
    + metadataScrapeRowCount(tasks.metadataScrape);
}

/** 首页侧栏要不要出这张卡：没内容就不占位置，但下载检测不可用/出错时必须有出口。 */
export function hasBackgroundTasksCardContent(tasks: BackgroundTaskPresence): boolean {
  return Boolean(
    tasks.castSession
    || tasks.detachedCastSessions.length
    || tasks.castSessionsNotice
    || tasks.tasks.length
    || tasks.compatibleMediaTask
    || tasks.mediaScan
    || tasks.recommendationAnalysis
    || tasks.pictureInPicture
    || tasks.libraryCleanup
    || tasks.thumbnailQueue
    || metadataScrapeRowCount(tasks.metadataScrape) > 0
    || tasks.downloads.length
    || tasks.downloadMonitorStatus === "unavailable"
    || tasks.downloadMonitorStatus === "error",
  );
}
