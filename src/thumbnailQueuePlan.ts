/**
 * 缩略图生成队列的进度与失败清单（审计文档 T-1）。
 *
 * 队列以前对外只有一个"把结果写回影片状态"的回调：既没有分子分母，失败也只留一个
 * `status: "failed"`——没有原因、没有清单、没有重试入口，用户只能看到空占位
 * （AGENTS「长任务与状态自检」里 ①看不到它在动、②没有退出通道、④失败没有出口 三条同时不成立）。
 *
 * 这里把"记什么、什么时候出行、行上写什么"收敛成纯函数，控制器与卡片只做搬运。
 */

export type ThumbnailQueueFailure = {
  videoId: string;
  /** 显示用的文件名（失败清单是给人看的，只有 id 帮不上忙）。 */
  name: string;
  /** 失败原因（服务端/浏览器的原始信息，便于判断是"文件没了"还是"解码失败"）。 */
  message: string;
};

export type ThumbnailQueueProgress = {
  /** 这一轮队列是否还在跑。 */
  isRunning: boolean;
  /** 本轮需要产出的缩略图数量（已经 ready 的不计入：分母要覆盖"确实没做过的"）。 */
  total: number;
  /** 本轮已经有结论（成功或失败）的数量。 */
  done: number;
  failed: ThumbnailQueueFailure[];
};

export const emptyThumbnailQueueProgress: ThumbnailQueueProgress = {
  isRunning: false,
  total: 0,
  done: 0,
  failed: [],
};

/** 失败清单最多留多少条：只用于展示与重试，不需要无限增长。 */
export const thumbnailQueueFailureLimit = 50;
/** 行上最多列几个失败文件名的原因，其余用计数概括（文件名可能很长）。 */
const failurePreviewLimit = 2;
const failureNameMaxLength = 18;
/** 没有原因时也要说清"这里本来是给什么用的"，不能留空。 */
const fallbackFailureMessage = "未给出原因";

/** 同一个 videoId 只留最新一条（重试后又失败不该出现两行）。 */
export function mergeThumbnailQueueFailures(
  current: readonly ThumbnailQueueFailure[],
  incoming: readonly ThumbnailQueueFailure[],
): ThumbnailQueueFailure[] {
  if (!incoming.length) return current.slice(0, thumbnailQueueFailureLimit);
  const byVideoId = new Map(current.map((item) => [item.videoId, item]));
  for (const item of incoming) {
    if (!item?.videoId) continue;
    byVideoId.set(item.videoId, item);
  }
  return [...byVideoId.values()].slice(0, thumbnailQueueFailureLimit);
}

export function truncateThumbnailQueueName(name: string) {
  const text = String(name ?? "").trim();
  if (text.length <= failureNameMaxLength) return text;
  return `${text.slice(0, failureNameMaxLength - 1)}…`;
}

/**
 * 后台任务卡片里那一行的文案；**没有失败项时不出行**。
 *
 * 正常生成过程中不必占一行：列表里每张卡片自己有 loading 态，那已经是就地的进度显示；
 * 真正需要出口的是"生成了但失败"——它只会表现为一张空占位，用户既不知道为什么，也无法重来。
 */
export function describeThumbnailQueueRow(progress: ThumbnailQueueProgress) {
  const failed = progress.failed ?? [];
  if (!failed.length) return null;
  const total = Math.max(0, Math.floor(Number(progress.total) || 0));
  const done = Math.max(0, Math.floor(Number(progress.done) || 0));
  const preview = failed.slice(0, failurePreviewLimit).map((item) => {
    const name = truncateThumbnailQueueName(item.name) || "未命名";
    const message = String(item.message ?? "").trim() || fallbackFailureMessage;
    return `${name}（${message}）`;
  }).join("、");
  const rest = failed.length > failurePreviewLimit ? ` 等 ${failed.length} 张` : "";
  return {
    statusText: progress.isRunning ? "正在重试失败的缩略图" : `${failed.length} 张缩略图生成失败`,
    meta: [
      total > 0 ? `已完成 ${Math.min(done, total)}/${total}` : "",
      `失败 ${failed.length} 张`,
      `${preview}${rest}`,
    ].filter(Boolean).join(" · "),
    percent: progress.isRunning && total > 0 ? Math.min(100, Math.round((Math.min(done, total) / total) * 100)) : null,
  };
}
