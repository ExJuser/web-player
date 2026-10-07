import { randomUUID } from "node:crypto";

/** "还在跑"的任务状态：取消中的任务也还没结束，不能被当成终态。 */
export function isUnfinishedMediaProcessingTaskState(state) {
  return state === "running" || state === "cancelling";
}

/**
 * 影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的唯一状态源。
 *
 * 这些任务动辄跑几十分钟到几小时，状态只放进程内存的话有两条必丢路径：
 * 页面刷新看不出它在跑（甚至看不到它在跑），服务重启后任务直接消失——
 * 而残留的 ffmpeg/lada 还在源片目录里写临时文件。
 *
 * 所以这里做两件事：
 * 1. 快照从一开始就带 `startedAt/updatedAt/finishedAt/attempt` 与来源文件路径，
 *    让"它还在动吗"有依据，重启后也认得出这条任务属于哪个视频、残留产物在哪。
 * 2. 每次状态变化都通过 `persist` 回写（进度按 `persistIntervalMs` 节流），
 *    重启时由 `restore` + `interrupt` 认领成"已中断"，而不是当成没发生过。
 *
 * 进程内仍然是单槽：同一时刻只允许一个视频处理任务，终态快照保留到下一个任务开始。
 */
export function createMediaProcessingTaskManager({
  createId = randomUUID,
  now = Date.now,
  persist = null,
  persistIntervalMs = 2000,
} = {}) {
  let current = null;
  let lastPersistedAt = 0;

  const snapshot = () => current ? {
    id: current.id,
    kind: current.kind,
    videoName: current.videoName,
    sourcePath: current.sourcePath,
    progress: current.progress,
    status: current.status,
    state: current.state,
    result: current.result,
    error: current.error,
    startedAt: current.startedAt,
    updatedAt: current.updatedAt,
    finishedAt: current.finishedAt,
    attempt: current.attempt,
    pausedForEnhancement: current.pausedForEnhancement,
  } : null;

  /**
   * 任务快照落库。落库失败（磁盘/数据库异常）不能让任务本身失败，
   * 但也不能静默：调用方传进来的 persist 负责记录。
   */
  const persistTask = (task, { force = false } = {}) => {
    if (!persist || !task || current !== task) return;
    const at = now();
    if (!force && at - lastPersistedAt < persistIntervalMs) return;
    lastPersistedAt = at;
    persist(snapshot());
  };

  const launch = (task) => {
    const controller = new AbortController();
    task.controller = controller;
    // 一次任务可能因为投屏画质增强让路而被重新拉起：attempt 让"这是第几次尝试"有账可查。
    task.attempt = (Number(task.attempt) || 0) + 1;
    task.updatedAt = now();
    task.activePromise = Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) throw new Error("媒体处理任务已取消。");
        return task.run({
          signal: controller.signal,
          onProgress: ({ percent, message }) => {
            if (current !== task || task.state !== "running" || task.pausedForEnhancement) return;
            task.progress = Math.max(0, Math.min(100, Number(percent) || 0));
            if (message) task.status = message;
            task.updatedAt = now();
            persistTask(task);
          },
        });
      })
      .then((result) => {
        if (current !== task || task.pausedForEnhancement) return;
        task.progress = 100;
        task.state = "completed";
        task.result = result;
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistTask(task, { force: true });
      })
      .catch((error) => {
        if (current !== task || task.pausedForEnhancement) return;
        task.state = controller.signal.aborted ? "cancelled" : "failed";
        task.error = error instanceof Error ? error.message : "媒体处理任务失败。";
        task.finishedAt = now();
        task.updatedAt = task.finishedAt;
        persistTask(task, { force: true });
      })
      .finally(() => {
        if (current === task && task.controller === controller) task.activePromise = null;
      });
  };

  const start = ({ kind, videoName, sourcePath = "", initialStatus, run }) => {
    if (isUnfinishedMediaProcessingTaskState(current?.state)) {
      throw new Error("已有影片处理任务正在运行。");
    }

    const startedAt = now();
    const task = {
      id: createId(),
      kind,
      videoName,
      // 残留临时产物就写在源片目录里，重启后的清扫只能靠这个路径找回现场。
      sourcePath: typeof sourcePath === "string" ? sourcePath : "",
      progress: 0,
      status: initialStatus,
      state: "running",
      result: null,
      error: null,
      startedAt,
      updatedAt: startedAt,
      finishedAt: null,
      attempt: 0,
      controller: null,
      activePromise: null,
      pausedForEnhancement: false,
      run,
      resumeStatus: initialStatus,
    };
    current = task;
    launch(task);
    persistTask(task, { force: true });

    return snapshot();
  };

  return {
    start,
    get: snapshot,
    /** 服务重启后认领一条持久化的任务快照；已经有一条任务在跑时不抢。 */
    restore(persisted) {
      if (!persisted?.id || current) return snapshot();
      current = {
        id: persisted.id,
        kind: persisted.kind,
        videoName: persisted.videoName,
        sourcePath: typeof persisted.sourcePath === "string" ? persisted.sourcePath : "",
        progress: Number(persisted.progress) || 0,
        status: typeof persisted.status === "string" ? persisted.status : "",
        state: persisted.state,
        result: persisted.result ?? null,
        error: persisted.error ?? null,
        startedAt: Number(persisted.startedAt) || now(),
        updatedAt: Number(persisted.updatedAt) || now(),
        finishedAt: Number(persisted.finishedAt) || null,
        attempt: Number(persisted.attempt) || 0,
        pausedForEnhancement: false,
        controller: null,
        activePromise: null,
        run: null,
        resumeStatus: typeof persisted.status === "string" ? persisted.status : "",
      };
      return snapshot();
    },
    /**
     * 把认领回来的未完成任务标记成"已中断"。
     * 中断不是失败也不是完成：用户要能看见"上次那次没跑完"，而不是下次开机像没发生过。
     */
    interrupt({ id = "", reason = "服务重启，上次任务已中断。" } = {}) {
      if (!current || !isUnfinishedMediaProcessingTaskState(current.state)) return snapshot();
      if (id && current.id !== id) return snapshot();
      current.state = "interrupted";
      current.error = reason;
      current.status = reason;
      current.pausedForEnhancement = false;
      current.finishedAt = now();
      current.updatedAt = current.finishedAt;
      persistTask(current, { force: true });
      return snapshot();
    },
    cancel(taskId) {
      if (!current || current.id !== taskId || !isUnfinishedMediaProcessingTaskState(current.state)) {
        throw new Error("媒体处理任务不存在或已结束。");
      }
      current.state = "cancelling";
      current.status = "正在取消任务...";
      current.pausedForEnhancement = false;
      current.updatedAt = now();
      persistTask(current, { force: true });
      if (current.controller && !current.controller.signal.aborted) current.controller.abort();
      else {
        // 已经没有可中断的运行体（例如启动前就被取消）：自己把终态补齐。
        current.state = "cancelled";
        current.finishedAt = now();
        current.updatedAt = current.finishedAt;
        persistTask(current, { force: true });
      }
      return snapshot();
    },
    pauseForEnhancement() {
      if (!current || current.state !== "running" || current.pausedForEnhancement) return snapshot();
      current.pausedForEnhancement = true;
      current.resumeStatus = current.status;
      // 说清"从头重跑"：ffmpeg/lada-cli 没有真正的暂停，让路是中断后重新执行，
      // 写成"已暂停…自动继续"会让用户以为会接着上次的进度，实际进度会归零。
      current.status = "投屏画质增强正在进行，任务已让路；关闭增强后会从头重新执行。";
      current.updatedAt = now();
      persistTask(current, { force: true });
      current.controller?.abort();
      return snapshot();
    },
    resumeAfterEnhancement() {
      if (!current || current.state !== "running" || !current.pausedForEnhancement) return snapshot();
      const task = current;
      const previousRun = task.activePromise;
      task.pausedForEnhancement = false;
      task.status = "投屏画质增强已结束，正在从头重新执行任务…";
      task.updatedAt = now();
      persistTask(task, { force: true });
      void Promise.resolve(previousRun).finally(() => {
        if (current !== task || task.state !== "running" || task.pausedForEnhancement) return;
        task.status = task.resumeStatus;
        launch(task);
        persistTask(task, { force: true });
      });
      return snapshot();
    },
  };
}

export function createMediaProcessingTaskApi(manager) {
  return {
    start(input) {
      return { task: manager.start(input) };
    },
    get() {
      return { task: manager.get() };
    },
    cancel(payload) {
      return { task: manager.cancel(payload?.id) };
    },
  };
}
