import { availableParallelism, freemem } from "node:os";

/**
 * 影片处理任务的排队与并发策略。
 *
 * 背景：这些任务可能跑几十分钟到几小时。以前只有一个任务槽，第二个任务只能被
 * "已有影片处理任务正在运行。" 顶回去——用户得守着前一个跑完再点一次。
 * 现在未完成的任务进等待队列，前一个跑完自动接着开，资源确实够时还可以同时跑两个。
 *
 * 当前只有高能识别使用这条队列（纯 CPU 短分析，随时可以开始）；重任务的排队口径仍保留在
 * `resolveMediaProcessingQueuePlan` 里，供以后接入新的重任务时复用。
 *
 * 这里只做纯计算（不改状态、不拉进程），口径集中在一处：
 * 前端要解释"它为什么还在排队"，服务端要决定"这一轮到底能放行哪几个"，
 * 两边各写一份就会出现"界面说在等资源、实际是被 CPU 核数卡住"。
 */

/**
 * 排队中的任务为什么要等。
 * 不能合并成一句"排队中"：用户看到"前面还有 2 个"和"等资源空出来"该做的事不一样
 * （前者等一会就好，后者要等几十分钟）。
 */
export const mediaProcessingWaitReasons = {
  none: "",
  queueOrder: "queue-order",
  concurrencyLimit: "concurrency-limit",
  cpuBusy: "cpu-busy",
  lowMemory: "low-memory",
};

/** 高能识别是纯 CPU 的短分析：不占重任务的并发额度，否则它会把重任务挤到队列后面。 */
export function isLightweightMediaProcessingTaskKind(kind) {
  return kind === "highlight-analysis";
}

export function isHeavyMediaProcessingTaskKind(kind) {
  return !isLightweightMediaProcessingTaskKind(kind);
}

/** 默认并发上限：两台重任务同时跑。 */
export const defaultMediaProcessingConcurrency = 2;
/**
 * 并发上限的硬顶。
 * 真放 4 个 ffmpeg 重编码，机器会开始换页、播放器跟着卡；宁可让用户看到"排队中"。
 */
export const maxMediaProcessingConcurrency = 3;
/** 少于这么多逻辑核就不做并发：2 核机器上并行只会让两个任务都变慢。 */
export const minParallelMediaProcessingCores = 4;
/** 每个重任务的显存/内存余量估计：低于这条线不再放行新的并发任务。 */
export const mediaProcessingMemoryReserveBytes = 1.5 * 1024 * 1024 * 1024;

export function normalizeMediaProcessingConcurrency(value) {
  const numeric = Math.floor(Number(value));
  if (!Number.isFinite(numeric) || numeric < 1) return 1;
  return Math.min(maxMediaProcessingConcurrency, numeric);
}

/** 读取当前系统资源；测试与"资源探测"注入都从这里替换。 */
export function readMediaProcessingSystemResources() {
  return {
    cpuCount: Number(availableParallelism?.()) || 0,
    freeMemoryBytes: Number(freemem?.()) || 0,
  };
}

export function createMediaProcessingResourceProbe({
  readResources = readMediaProcessingSystemResources,
  fallbackCpuCount = 4,
  memoryReserveBytes = mediaProcessingMemoryReserveBytes,
} = {}) {
  return () => {
    const raw = readResources() ?? {};
    const cpuCount = Math.max(1, Math.floor(Number(raw.cpuCount)) || fallbackCpuCount);
    const freeMemoryBytes = Math.max(0, Number(raw.freeMemoryBytes) || 0);
    return {
      cpuCount,
      freeMemoryBytes,
      // 读不到内存（0）时不当成"内存不足"：宁可照旧串行跑，也不要因为探测失败永远不并发。
      hasMemoryHeadroom: freeMemoryBytes <= 0 ? true : freeMemoryBytes >= memoryReserveBytes,
    };
  };
}

/** 任务快照里参与调度判断的最小字段（其余字段不影响放行）。 */
function toTaskFacts(task) {
  return {
    id: typeof task?.id === "string" ? task.id : "",
    state: typeof task?.state === "string" ? task.state : "",
    kind: typeof task?.kind === "string" ? task.kind : "",
  };
}

export function isRunningMediaProcessingTask(task) {
  const state = toTaskFacts(task).state;
  return state === "running" || state === "cancelling";
}

export function isWaitingMediaProcessingTask(task) {
  return toTaskFacts(task).state === "queued";
}

/**
 * 这一轮能放行哪些等待中的任务。
 *
 * 返回值：
 * - `startableTaskIds`：可以立刻开跑的任务 id（按排队顺序，可能一个都没有）；
 * - `waitReasonById`：每个还在等待的任务为什么在等（界面直接用它回话）；
 * - `limit`：当前资源下允许同时跑几个重任务（已经在跑的不受它影响）。
 */
export function resolveMediaProcessingQueuePlan({
  tasks = [],
  concurrency = defaultMediaProcessingConcurrency,
  resources = {},
} = {}) {
  const facts = tasks.map(toTaskFacts);
  const waiting = facts.filter(isWaitingMediaProcessingTask);
  const running = facts.filter(isRunningMediaProcessingTask);
  const concurrencyLimit = normalizeMediaProcessingConcurrency(concurrency);
  const cpuCount = Math.max(1, Math.floor(Number(resources.cpuCount)) || 1);
  const hasMemoryHeadroom = resources.hasMemoryHeadroom !== false;

  // 并发开关：核数不够或用户把并发设为 1 时一律退回串行；
  // 已经在跑的任务不动——半路掐掉一个跑了半小时的任务比慢一点糟得多。
  const heavyLimit = cpuCount < minParallelMediaProcessingCores || concurrencyLimit < 2 ? 1 : concurrencyLimit;

  let heavyRunning = running.filter((task) => isHeavyMediaProcessingTaskKind(task.kind)).length;

  const startableTaskIds = [];
  const waitReasonById = {};

  for (const task of waiting) {
    const reasonFor = (reason) => {
      waitReasonById[task.id] = reason;
    };
    if (isLightweightMediaProcessingTaskKind(task.kind)) {
      // 轻量分析随时可以开始：它不占重任务额度。
      startableTaskIds.push(task.id);
      continue;
    }
    // 下面两条只拦"再来一个并发"，不能拦住第一个任务：机器再弱也得能跑起来，
    // 否则任务会永远停在"排队中"，而且用户没有任何办法让它开始。
    // 核数不足是硬约束（用户的机器就这么多核），优先于"额度被占"。
    if (heavyRunning > 0 && cpuCount < minParallelMediaProcessingCores) {
      reasonFor(mediaProcessingWaitReasons.cpuBusy);
      continue;
    }
    if (heavyRunning > 0 && !hasMemoryHeadroom) {
      reasonFor(mediaProcessingWaitReasons.lowMemory);
      continue;
    }
    if (heavyRunning >= heavyLimit) {
      reasonFor(mediaProcessingWaitReasons.concurrencyLimit);
      continue;
    }
    startableTaskIds.push(task.id);
    heavyRunning += 1;
  }

  const runningRevision = running.map((task) => task.kind).sort().join(",");
  return {
    limit: heavyLimit,
    startableTaskIds,
    waitReasonById,
    /** 让调用方（pump）有廉价的"这一轮和上一轮一样吗"比较依据。 */
    signature: [
      concurrencyLimit,
      cpuCount,
      hasMemoryHeadroom ? "mem" : "lowmem",
      runningRevision,
      waiting.length,
    ].join("|"),
  };
}

/**
 * 等待原因写成用户能读的一句话。
 * 出现在后台任务卡片和任务详情里，所以必须带上"接下来会怎样"，不能只说为什么。
 */
export function describeMediaProcessingWaitReason(reason, { aheadCount = 0 } = {}) {
  const ahead = Math.max(0, Math.floor(Number(aheadCount)) || 0);
  switch (reason) {
    case mediaProcessingWaitReasons.queueOrder:
      return ahead > 0 ? `排队中，前面还有 ${ahead} 个任务` : "排队中，等待开始";
    case mediaProcessingWaitReasons.concurrencyLimit:
      return "排队中，并发额度已被占用，前一个跑完就自动开始";
    case mediaProcessingWaitReasons.cpuBusy:
      return "排队中，CPU 核心数不够，避免两个任务互相拖慢";
    case mediaProcessingWaitReasons.lowMemory:
      return "排队中，内存余量不足，先不并发";
    default:
      return ahead > 0 ? `排队中，前面还有 ${ahead} 个任务` : "排队中，等待开始";
  }
}
