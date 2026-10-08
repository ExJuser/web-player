/**
 * 轮询节奏的统一口径（审计文档 D-5 / D-4）。
 *
 * 本地接口跑在本机上，但这不代表可以全速打：页面不可见时轮询应当停下
 * （回到可见时立刻补一次），连续读不到状态时应当退避，而不是保持原节奏一直重试。
 * `src/useMediaDownloadMonitor.ts` 最早做对了这件事，这里把它的口径抽成纯函数，
 * 让扫描进度 / 刷片分析状态 / 清理页重扫共用一份，不再各写一套。
 */

export type PollingBackoffStep = {
  /** 连续失败达到这个次数后改用 delayMs。 */
  minFailures: number;
  delayMs: number;
};

export type PollingScheduleOptions = {
  /** 页面当前是否可见。 */
  visible: boolean;
  /** 可见且没有失败时的心跳间隔。 */
  visibleMs: number;
  /** 不可见时的间隔；`null`（默认）表示不可见就不轮询。 */
  hiddenMs?: number | null;
  consecutiveFailures?: number;
  backoff?: readonly PollingBackoffStep[];
};

export function isDocumentVisible(doc: Pick<Document, "visibilityState"> | null | undefined = typeof document === "undefined" ? null : document) {
  return doc?.visibilityState !== "hidden";
}

/**
 * 下一次轮询的延迟；返回 `null` 表示这一次不该再排。
 * 退避表按 minFailures 排序后取"最后一个生效档位"，所以调用方传什么顺序都一样。
 */
export function resolvePollingDelayMs({
  visible,
  visibleMs,
  hiddenMs = null,
  consecutiveFailures = 0,
  backoff = [],
}: PollingScheduleOptions): number | null {
  if (!visible) return hiddenMs;
  if (consecutiveFailures > 0) {
    let delay: number | null = null;
    for (const step of [...backoff].sort((a, b) => a.minFailures - b.minFailures)) {
      if (consecutiveFailures >= step.minFailures) delay = step.delayMs;
    }
    if (delay !== null) return delay;
  }
  return visibleMs;
}
