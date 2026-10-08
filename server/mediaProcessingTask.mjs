import { randomUUID } from "node:crypto";

import {
  createMediaProcessingResourceProbe,
  defaultMediaProcessingConcurrency,
  describeMediaProcessingWaitReason,
  isRunningMediaProcessingTask,
  isWaitingMediaProcessingTask,
  normalizeMediaProcessingConcurrency,
  resolveMediaProcessingQueuePlan,
} from "./mediaProcessingQueuePolicy.mjs";

/** "还没结束"的任务状态：排队与取消中都还在队列里，不能被当成终态。 */
export function isUnfinishedMediaProcessingTaskState(state) {
  return state === "queued" || state === "running" || state === "cancelling";
}

/** 结束后要不要留在列表里给用户看：失败/取消/中断/完成都留到用户关闭。 */
export function isTerminalMediaProcessingTaskState(state) {
  return state === "completed" || state === "failed" || state === "cancelled" || state === "interrupted";
}

/** 内存里最多留多少条任务行；超出后只修剪已经结束的行，绝不丢队列里的任务。 */
const maxRetainedMediaProcessingTaskRows = 60;

/**
 * 影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的唯一状态源。
 *
 * 这些任务动辄跑几十分钟到几小时，状态只放进程内存的话有两条必丢路径：
 * 页面刷新看不出它在跑，服务重启后任务直接消失——而残留的 ffmpeg/lada 还在源片目录里写临时文件。
 *
 * 这里做三件事：
 * 1. 快照从一开始就带 `startedAt/updatedAt/finishedAt/attempt` 与来源文件路径，
 *    让"它还在动吗"有依据，重启后也认得出这条任务属于哪个视频、残留产物在哪。
 * 2. 每次状态变化都通过 `persist` 回写（进度按 `persistIntervalMs` 节流）。
 * 3. 未完成的任务进等待队列：前一个跑完（或让路、或被取消）后由 `pump` 自动放行下一个，
 *    放行数量由 `resolveMediaProcessingQueuePlan` 按 CPU 核数、内存余量与 GPU 独占口径决定。
 *
 * 注意：这里不再拒绝第二个任务。"已有影片处理任务正在运行"会让用户只能守着前一个跑完；
 * 现在改回答"已加入队列"，能不能马上跑交给调度策略。
 */
export function createMediaProcessingTaskManager({
  createId = randomUUID,
  now = Date.now,
  persist = null,
  persistIntervalMs = 2000,
  concurrency = defaultMediaProcessingConcurrency,
  probeResources = createMediaProcessingResourceProbe(),
  describeWaitReason = describeMediaProcessingWaitReason,
} = {}) {
  /** 队列顺序就是数组顺序：在跑的在前面，等待的在后面，结束的行留在原位供前端取结果。 */
  let tasks = [];
  let lastPersistedAt = 0;
  let pumpScheduled = false;
  let pumpRunning = false;
  let lastPlanSignature = "";
  /** 关停中：不再放行任务、不再回写快照（数据库要留在"上次没跑完"给下一个实例认领）。 */
  let shuttingDown = false;
  const settleWaiters = [];

  const findTask = (taskId) => tasks.find((task) => task.id === taskId) ?? null;
  const activeTasks = () => tasks.filter((task) => isRunningMediaProcessingTask(task));
  const hasActiveTask = () => tasks.some((task) => isRunningMediaProcessingTask(task));

  /** 用户看到的快照：状态之外补上"它在队列里的位置"和"为什么还在等"。 */
  const snapshotAt = (index, plan) => {
    const task = tasks[index];
    if (!task) return null;
    const aheadCount = tasks
      .slice(0, index)
      .filter((candidate) => isUnfinishedMediaProcessingTaskState(candidate.state)).length;
    const isWaiting = isWaitingMediaProcessingTask(task);
    return {
      id: task.id,
      kind: task.kind,
      videoName: task.videoName,
      sourcePath: task.sourcePath,
      progress: task.progress,
      status: isWaiting ? describeWaitReason(plan.waitReasonById?.[task.id], { aheadCount }) : task.status,
      state: task.state,
      result: task.result,
      error: task.error,
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      finishedAt: task.finishedAt,
      attempt: task.attempt,
      pausedForEnhancement: task.pausedForEnhancement,
      /** 由另一个进程执行：进度来自数据库，界面按"在跑"显示（取消要去那个进程）。 */
      externalOwner: Boolean(task.externalOwner),
      /** 排队位置（前面还有几个没结束的任务）：0 表示下一个就是它。 */
      queuePosition: isWaiting ? aheadCount : undefined,
      /** 等待原因码：界面按它给文案，不在渲染层猜。 */
      waitReason: isWaiting ? (plan.waitReasonById?.[task.id] ?? "") : undefined,
    };
  };

  const snapshotOf = (task, plan) => snapshotAt(tasks.indexOf(task), plan);

  const taskSnapshots = () => tasks.map((_, index) => snapshotAt(index, lastPlan));

  /**
   * 任务快照落库。落库失败（磁盘/数据库异常）不能让任务本身失败，
   * 但也不能静默：调用方传进来的 persist 负责记录。
   * 每次都写整份队列：只写"当前那条"的话，排队中的任务在重启后连身份都没了。
   *
   * 节流按"每条任务各自计时"：并发两个任务时共用一个时间戳的话，
   * 一个任务写完就会把另一个任务的进度挡掉，重启后它只剩很旧的百分比。
   */
  const persistTask = (task, { force = false } = {}) => {
    // 关停后一个字都不写：数据库必须停在"上次还没跑完"，下一个实例的恢复逻辑才认得出
    // 这条任务要标 interrupted、要清扫它留在源片目录里的半成品（见 `shutdown`）。
    if (!persist || shuttingDown) return;
    const at = now();
    if (!force && task && at - (Number(task.lastPersistedAt) || 0) < persistIntervalMs) return;
    if (task) task.lastPersistedAt = at;
    lastPersistedAt = at;
    persist(taskSnapshots());
  };

  const trimFinishedRows = () => {
    if (tasks.length <= maxRetainedMediaProcessingTaskRows) return;
    const removable = tasks.filter((task) => isTerminalMediaProcessingTaskState(task.state));
    // 只修剪已经结束的行；排队/在跑的任务一个都不能丢，否则用户发起的任务会凭空消失。
    while (tasks.length > maxRetainedMediaProcessingTaskRows && removable.length > 1) {
      const victim = removable.shift();
      tasks = tasks.filter((task) => task !== victim);
    }
  };

  let lastPlan = { waitReasonById: {}, startableTaskIds: [], limit: normalizeMediaProcessingConcurrency(concurrency) };

  const resolvePlan = () => resolveMediaProcessingQueuePlan({
    tasks,
    concurrency,
    resources: probeResources(),
  });

  /**
   * 按当前状态现算一份快照。
   * 直接返回响应（"已加入队列，前面还有 2 个"）时必须用它：`lastPlan` 可能还是上一轮队列泵算的，
   * 拿旧计划拼出来的等待原因会把"前面还有人"说成"等待开始"。
   */
  const freshSnapshotOf = (task) => {
    lastPlan = resolvePlan();
    return snapshotOf(task, lastPlan);
  };

  /** 有状态变化就落库：队列身份、位置、进度都要能在刷新与服务重启后读回来。 */
  const persistQueue = ({ force = true } = {}) => persistTask(null, { force });

  const settlePumpWaiters = () => {
    while (settleWaiters.length) settleWaiters.shift()();
  };

  const launch = (task) => {
    const controller = new AbortController();
    task.controller = controller;
    // 一次任务可能因为投屏画质增强让路而被重新拉起：attempt 让"这是第几次尝试"有账可查。
    task.attempt = (Number(task.attempt) || 0) + 1;
    task.state = "running";
    task.updatedAt = now();
    task.activePromise = Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) throw new Error("媒体处理任务已取消。");
        return task.run({
          signal: controller.signal,
          onProgress: ({ percent, message }) => {
            if (task.state !== "running" || task.pausedForEnhancement) return;
            task.progress = Math.max(0, Math.min(100, Number(percent) || 0));
            if (message) task.status = message;
            task.updatedAt = now();
            persistTask(task);
          },
        });
      })
      .then((result) => {
        if (task.pausedForEnhancement) return;
        task.progress = 100;
        task.state = "completed";
        task.result = result;
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistQueue();
      })
      .catch((error) => {
        // 让路重跑的中断不算失败：状态留给 `resumeAfterEnhancement` 重新拉起。
        if (task.pausedForEnhancement) return;
        task.state = controller.signal.aborted ? "cancelled" : "failed";
        task.error = error instanceof Error ? error.message : "媒体处理任务失败。";
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistQueue();
      })
      .finally(() => {
        if (task.controller === controller) task.activePromise = null;
        trimFinishedRows();
        maybePump({ force: true });
        if (!hasActiveTask() && !tasks.some((candidate) => isWaitingMediaProcessingTask(candidate) && candidate.run)) settlePumpWaiters();
      });
  };

  /**
   * 队列泵：按调度计划放行等待中的任务。
   *
   * 触发点是"状态变了"（新增、完成、取消、置顶、恢复），不是定时器轮询：
   * 定时器会让任务结束后白等一个间隔才开始，而这里必须立刻接上。
   */
  function maybePump({ force = false } = {}) {
    // 关停中不许再放行：新起的子进程没人收尾，正是"旧实例继续写盘"的来源。
    if (shuttingDown) return;
    const plan = resolvePlan();
    lastPlan = plan;
    const onlyWaitingPlaceholders = plan.startableTaskIds.every((taskId) => !findTask(taskId)?.run);
    if (!force && plan.signature === lastPlanSignature) {
      if (onlyWaitingPlaceholders) settlePumpWaiters();
      return;
    }
    lastPlanSignature = plan.signature;
    let started = false;
    for (const taskId of plan.startableTaskIds) {
      const task = findTask(taskId);
      // 认领回来的任务没有运行体（进程已经没了）：它只能等 `interrupt` 收尾，不能假装开跑。
      if (!task || task.state !== "queued" || typeof task.run !== "function") continue;
      launch(task);
      started = true;
    }
    if (started) persistQueue();
    if (onlyWaitingPlaceholders || (!hasActiveTask() && !plan.startableTaskIds.length)) settlePumpWaiters();
  }

  /** 在下一个微任务里跑一次队列泵：批量发起任务时只调度一轮，避免每加一个就跑一遍。 */
  const schedulePump = () => {
    if (pumpScheduled) return;
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      if (pumpRunning) return;
      pumpRunning = true;
      try {
        maybePump({ force: true });
      } finally {
        pumpRunning = false;
      }
    });
  };

  const createTask = ({ kind, videoName, sourcePath = "", initialStatus, run }) => ({
    id: createId(),
    kind,
    videoName,
    // 残留临时产物就写在源片目录里，重启后的清扫只能靠这个路径找回现场。
    sourcePath: typeof sourcePath === "string" ? sourcePath : "",
    progress: 0,
    // 排队中的文案由调度计划给出：这里存的是"开始跑之后的第一句"。
    status: initialStatus,
    state: "queued",
    result: null,
    error: null,
    startedAt: now(),
    updatedAt: now(),
    finishedAt: null,
    attempt: 0,
    controller: null,
    activePromise: null,
    pausedForEnhancement: false,
    /** 这条任务自己的落库节流时间戳（并发时不能共用一份）。 */
    lastPersistedAt: 0,
    run: typeof run === "function" ? run : null,
    resumeStatus: initialStatus,
  });

  const start = ({ kind, videoName, sourcePath = "", initialStatus, run }) => {
    const task = createTask({ kind, videoName, sourcePath, initialStatus, run });
    tasks = [...tasks, task];
    // 立刻回一份带排队位置的快照：调用方要拿它告诉用户"已加入队列（前面还有 N 个）/正在跑"。
    const snapshot = freshSnapshotOf(task);
    persistQueue();
    schedulePump();
    return snapshot;
  };

  /**
   * 服务重启后认领一条持久化的任务快照：原来的运行体已经没了，未完成的只能先落回队列。
   *
   * `externallyOwned` 是另一种情形：残留产物还被活着的进程占着，说明**另一个进程正在跑它**
   * （dev server 热重启留下的旧实例、或同一台机器上的第二个服务）。这种任务不能当"上次没跑完"
   * 收尾——那正是用户看到的假失败：界面显示"已中断"，两路 lada-cli 却还在写盘。它的进度只能
   * 从数据库读（`refreshExternallyOwnedTasks`），本进程不接管、也不放行。
   */
  const restoreOne = (persisted, { externallyOwned = false } = {}) => {
    if (!persisted?.id) return null;
    const unfinished = isUnfinishedMediaProcessingTaskState(persisted.state);
    const state = externallyOwned ? (unfinished ? "running" : persisted.state) : (unfinished ? "queued" : persisted.state);
    const task = {
      id: persisted.id,
      kind: persisted.kind,
      videoName: persisted.videoName,
      sourcePath: typeof persisted.sourcePath === "string" ? persisted.sourcePath : "",
      progress: Number(persisted.progress) || 0,
      status: typeof persisted.status === "string" ? persisted.status : "",
      state,
      result: persisted.result ?? null,
      error: persisted.error ?? null,
      startedAt: Number(persisted.startedAt) || now(),
      updatedAt: Number(persisted.updatedAt) || now(),
      finishedAt: Number(persisted.finishedAt) || null,
      attempt: Number(persisted.attempt) || 0,
      pausedForEnhancement: false,
      /** 由另一个进程执行：本进程没有它的运行体，进度只能从数据库刷新。 */
      externalOwner: externallyOwned,
      lastPersistedAt: 0,
      controller: null,
      activePromise: null,
      run: null,
      resumeStatus: typeof persisted.status === "string" ? persisted.status : "",
    };
    tasks = [...tasks, task];
    return task;
  };

  /** 当前"最主要的那条"任务（在跑优先，其次排队，最后是最近一条记录）。 */
  const getSnapshot = (taskId = "") => {
    lastPlan = resolvePlan();
    if (taskId) {
      const task = findTask(taskId);
      return task ? snapshotOf(task, lastPlan) : null;
    }
    const running = tasks.find((task) => isRunningMediaProcessingTask(task));
    const queued = running ? null : tasks.find((task) => isWaitingMediaProcessingTask(task));
    const fallback = running ?? queued ?? tasks.at(-1) ?? null;
    return fallback ? snapshotOf(fallback, lastPlan) : null;
  };

  return {
    start,
    get: getSnapshot,
    /** 完整队列：等待中的、在跑的、以及还没被用户关掉的结束记录。 */
    list() {
      lastPlan = resolvePlan();
      return taskSnapshots();
    },
    /** 有没有任务还在跑/排队（投屏增强让路、刷片分析让路都按它判断）。 */
    hasUnfinishedTasks() {
      return tasks.some((task) => isUnfinishedMediaProcessingTaskState(task.state));
    },
    /**
     * 服务重启后认领持久化的任务快照。
     * 传数组时整条队列一起恢复；已经有一套任务时不抢（用户重启后立刻又发起了新任务）。
     */
    restore(persisted) {
      if (Array.isArray(persisted)) return this.restoreQueue(persisted).at(-1) ?? null;
      if (tasks.length) return tasks.at(-1) ? snapshotOf(tasks.at(-1), lastPlan) : null;
      const restored = restoreOne(persisted);
      schedulePump();
      return restored ? freshSnapshotOf(restored) : null;
    },
    /** 整条队列一起认领：排队中的任务也要有自己的身份，否则重启后连它被发起过都不知道。 */
    restoreQueue(persisted, { externallyOwnedIds = null } = {}) {
      if (tasks.length || !Array.isArray(persisted)) {
        lastPlan = resolvePlan();
        return taskSnapshots();
      }
      const externallyOwned = externallyOwnedIds instanceof Set
        ? externallyOwnedIds
        : new Set(Array.isArray(externallyOwnedIds) ? externallyOwnedIds : []);
      for (const entry of persisted) restoreOne(entry, { externallyOwned: externallyOwned.has(entry?.id) });
      schedulePump();
      lastPlan = resolvePlan();
      return taskSnapshots();
    },
    /** 有没有"由别的进程执行、进度只能从数据库读"的任务（心跳轮询靠它决定要不要读库）。 */
    hasExternallyOwnedTasks() {
      return tasks.some((task) => task.externalOwner);
    },
    /**
     * 用数据库里的最新快照刷新外部任务的进度与状态。
     *
     * 这些任务不归本进程管，进度只有数据库这一个来源；读不到那条记录就保持上一次的值，
     * 不编造百分比，也不把它当成本进程的任务去收尾。对方跑完（终态）后标记摘掉，
     * 它就退化成一条普通的历史记录。
     */
    refreshExternallyOwnedTasks(snapshots) {
      const byId = new Map(
        (Array.isArray(snapshots) ? snapshots : [])
          .filter((snapshot) => snapshot?.id)
          .map((snapshot) => [snapshot.id, snapshot]),
      );
      let refreshed = 0;
      for (const task of tasks) {
        if (!task.externalOwner) continue;
        const persisted = byId.get(task.id);
        if (!persisted) continue;
        const updatedAt = Number(persisted.updatedAt) || 0;
        // 只认更新的快照：迟到的旧队列不能把进度倒回去。
        if (updatedAt < Number(task.updatedAt)) continue;
        task.progress = Math.max(0, Math.min(100, Number(persisted.progress) || 0));
        if (typeof persisted.status === "string" && persisted.status) task.status = persisted.status;
        if (typeof persisted.state === "string" && persisted.state) task.state = persisted.state;
        task.updatedAt = updatedAt || Number(task.updatedAt) || now();
        task.finishedAt = Number(persisted.finishedAt) || null;
        task.result = persisted.result ?? null;
        task.error = persisted.error ?? null;
        task.attempt = Number(persisted.attempt) || task.attempt;
        // 对方已经收尾：这行变成普通记录，本进程不再需要为它读库。
        if (isTerminalMediaProcessingTaskState(task.state)) task.externalOwner = false;
        refreshed += 1;
      }
      return refreshed;
    },
    /**
     * 把认领回来的未完成任务标记成"已中断"。
     * 中断不是失败也不是完成：用户要能看见"上次那次没跑完"，而不是下次开机像没发生过。
     *
     * 收尾范围必须能点到具体任务：恢复时用户可能已经重启后又发起了新任务，
     * 只按"所有未完成任务"收尾会把它也标成"上次中断"。
     */
    interrupt({ id = "", ids = null, reason = "服务重启，上次任务已中断。" } = {}) {
      const wanted = Array.isArray(ids) ? new Set(ids) : null;
      const targets = tasks
        .filter((task) => isUnfinishedMediaProcessingTaskState(task.state))
        // 有活运行体的任务一个都不能动：`interrupt` 的语义是"上次没跑完，这次开机收尾"，
        // 而手上有运行体的任务正在跑。把它标成已中断只会让界面显示失败、进度停更，
        // 子进程却继续往盘里写（实测就是这个假失败：显示已中断 0%，两路 lada-cli 写到 7.9GB）。
        .filter((task) => !task.activePromise)
        // 由别的进程执行的任务也一样：它不是"上次没跑完"，标成中断就是假失败。
        .filter((task) => !task.externalOwner)
        .filter((task) => !id || task.id === id)
        .filter((task) => !wanted || wanted.has(task.id))
        // 从新到旧收尾：只剩最老那条时，`get()` 拿到的正是它，恢复逻辑照旧读得到"上次那条"。
        .reverse();
      const primaryId = targets.at(-1)?.id ?? "";
      for (const task of targets) {
        task.state = "interrupted";
        task.error = reason;
        task.status = reason;
        task.pausedForEnhancement = false;
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistQueue();
      }
      if (targets.length) {
        trimFinishedRows();
        schedulePump();
      }
      return primaryId ? getSnapshot(primaryId) : getSnapshot();
    },
    /**
     * 取消一条任务：排队中的直接移出队列，在跑的走 abort。
     * 两种情形必须都能取消——排队等两小时的任务不给取消入口，等于队列变成了"发出去就收不回"。
     */
    cancel(taskId) {
      const task = findTask(taskId);
      if (!task || !isUnfinishedMediaProcessingTaskState(task.state)) {
        throw new Error("媒体处理任务不存在或已结束。");
      }
      // 这条任务由另一个进程执行：本进程 abort 不了它，标成已取消只会让界面撒谎、
      // 而那边照旧写盘。要说清去哪里取消，不能让用户以为点一下就好了。
      if (task.externalOwner) {
        throw new Error("该任务由另一个服务进程执行，请在那个进程里取消。");
      }
      if (task.state === "queued") {
        task.state = "cancelled";
        task.error = "任务在排队时被取消。";
        task.status = task.error;
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistQueue();
        schedulePump();
        return freshSnapshotOf(task);
      }
      task.state = "cancelling";
      task.status = "正在取消任务...";
      task.pausedForEnhancement = false;
      task.updatedAt = now();
      persistQueue();
      if (task.controller && !task.controller.signal.aborted) task.controller.abort();
      else {
        // 已经没有可中断的运行体（例如启动前就被取消）：自己把终态补齐。
        task.state = "cancelled";
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistQueue();
        schedulePump();
      }
      return freshSnapshotOf(task);
    },
    /**
     * 把排队中的任务插到等待队列最前面（在跑的任务不动）。
     * 队列只按顺序放行，没有这个入口用户只能把前面的任务全部取消掉。
     */
    moveToFront(taskId) {
      const task = findTask(taskId);
      if (!task || !isUnfinishedMediaProcessingTaskState(task.state)) {
        throw new Error("媒体处理任务不存在或已结束。");
      }
      if (task.state === "queued") {
        const insertAt = tasks.filter((candidate) => isRunningMediaProcessingTask(candidate)).length;
        tasks = [...tasks.filter((candidate) => candidate !== task)];
        tasks.splice(insertAt, 0, task);
        persistQueue();
        schedulePump();
      }
      return freshSnapshotOf(task);
    },
    pauseForEnhancement() {
      const targets = activeTasks().filter((task) => !task.pausedForEnhancement);
      if (!targets.length) return taskSnapshots();
      for (const task of targets) {
        task.pausedForEnhancement = true;
        task.resumeStatus = task.status;
        // 说清"从头重跑"：ffmpeg/lada-cli 没有真正的暂停，让路是中断后重新执行，
        // 写成"已暂停…自动继续"会让用户以为会接着上次的进度，实际进度会归零。
        task.status = "投屏画质增强正在进行，任务已让路；关闭增强后会从头重新执行。";
        task.updatedAt = now();
        persistQueue();
        task.controller?.abort();
      }
      return taskSnapshots();
    },
    resumeAfterEnhancement() {
      const targets = activeTasks().filter((task) => task.pausedForEnhancement);
      if (!targets.length) return taskSnapshots();
      for (const task of targets) {
        const previousRun = task.activePromise;
        task.pausedForEnhancement = false;
        task.status = "投屏画质增强已结束，正在从头重新执行任务…";
        task.updatedAt = now();
        persistQueue();
        void Promise.resolve(previousRun).finally(() => {
          if (task.state !== "running" || task.pausedForEnhancement) return;
          task.status = task.resumeStatus;
          launch(task);
          persistQueue();
        });
      }
      return taskSnapshots();
    },
    /**
     * 关停这个管理器：不再放行新任务、把在跑任务的运行体 abort 掉（run 实现收到 signal 会杀掉
     * 自己的 ffmpeg/lada-cli），并且**停掉所有回写**。
     *
     * 故意不写终态：数据库留着"上次还没跑完"（`running`/`queued`）才是真话——下一个实例的恢复
     * 逻辑正是按这个口径把任务标 `interrupted`，并清扫它留在源片目录里的半成品。这里要是写
     * `failed`/`cancelled`，残留产物就再也没人认领了（`loadUnfinishedMediaProcessingTaskSnapshots`
     * 只认 `queued`/`running`/`cancelling`），媒体库里会留下几 GB 的僵尸目录。
     *
     * 这就是"进程直接被杀"的那条路径，dev server 热重启时必须走它：否则旧实例会带着子进程
     * 继续写盘，新实例却把任务报成"上次已中断"（见 `mediaProcessingTaskOwnership.mjs`）。
     */
    shutdown() {
      if (shuttingDown) return taskSnapshots();
      shuttingDown = true;
      lastPlan = resolvePlan();
      const snapshots = taskSnapshots();
      for (const task of tasks) {
        if (!isUnfinishedMediaProcessingTaskState(task.state)) continue;
        task.pausedForEnhancement = false;
        if (task.controller && !task.controller.signal.aborted) task.controller.abort();
      }
      settlePumpWaiters();
      return snapshots;
    },
    /** 等队列彻底安静下来（服务重启/关停时用）：超时也返回，不能让退出流程挂死。 */
    async waitForIdle({ timeoutMs = 5000 } = {}) {
      const busy = () => hasActiveTask() || tasks.some((task) => isWaitingMediaProcessingTask(task) && task.run);
      if (!busy()) return taskSnapshots();
      await Promise.race([
        new Promise((resolve) => settleWaiters.push(resolve)),
        new Promise((resolve) => setTimeout(resolve, Math.max(0, timeoutMs))),
      ]);
      return taskSnapshots();
    },
  };
}

export function createMediaProcessingTaskApi(manager) {
  /** 让老客户端（只认 `task`）与新界面（要 `tasks`）用同一份响应，不在两处各拼一次。 */
  const payload = (task) => ({ task, tasks: manager.list() });
  return {
    start(input) {
      return payload(manager.start(input));
    },
    get() {
      return payload(manager.get());
    },
    cancel(input) {
      return payload(manager.cancel(input?.id));
    },
    moveToFront(input) {
      return payload(manager.moveToFront(input?.id));
    },
  };
}
