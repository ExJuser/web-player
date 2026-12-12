/**
 * 后台任务卡片"有多少行 / 要不要显示"的唯一口径。
 *
 * 统一首页后台任务卡片的行数与显示门槛，确保只有可管理的投屏、画中画会话或剧照定位任务时才占位。
 */
export type BackgroundTaskPresence = {
  castSession: unknown;
  detachedCastSessions: { length: number };
  /** 投屏清单读取失败的一句话说明：读不到会话时更需要卡片里的"重试"出口。 */
  castSessionsNotice: string;
  pictureInPicture: unknown;
  fanartTimelineTasks: { length: number };
};

/** 卡片里会渲染的行数（含钉在列表最前的投屏会话行与画中画行）。 */
export function countBackgroundTasks(tasks: BackgroundTaskPresence): number {
  return tasks.detachedCastSessions.length
    + (tasks.castSession ? 1 : 0)
    + (tasks.pictureInPicture ? 1 : 0)
    + tasks.fanartTimelineTasks.length;
}

/** 首页侧栏要不要出这张卡：没内容就不占位置。 */
export function hasBackgroundTasksCardContent(tasks: BackgroundTaskPresence): boolean {
  return Boolean(
    tasks.castSession
    || tasks.detachedCastSessions.length
    || tasks.castSessionsNotice
    || tasks.pictureInPicture
    || tasks.fanartTimelineTasks.length > 0
  );
}
