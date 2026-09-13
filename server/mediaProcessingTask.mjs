import { randomUUID } from "node:crypto";

export function createMediaProcessingTaskManager({ createId = randomUUID } = {}) {
  let current = null;

  const snapshot = () => current ? {
    id: current.id,
    kind: current.kind,
    videoName: current.videoName,
    progress: current.progress,
    status: current.status,
    state: current.state,
    result: current.result,
    error: current.error,
  } : null;

  const launch = (task) => {
    const controller = new AbortController();
    task.controller = controller;
    task.activePromise = Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) throw new Error("媒体处理任务已取消。");
        return task.run({
          signal: controller.signal,
          onProgress: ({ percent, message }) => {
            if (current !== task || task.state !== "running" || task.pausedForEnhancement) return;
            task.progress = Math.max(0, Math.min(100, Number(percent) || 0));
            if (message) task.status = message;
          },
        });
      })
      .then((result) => {
        if (current !== task || task.pausedForEnhancement) return;
        task.progress = 100;
        task.state = "completed";
        task.result = result;
      })
      .catch((error) => {
        if (current !== task || task.pausedForEnhancement) return;
        task.state = controller.signal.aborted ? "cancelled" : "failed";
        task.error = error instanceof Error ? error.message : "媒体处理任务失败。";
      })
      .finally(() => {
        if (current === task && task.controller === controller) task.activePromise = null;
      });
  };

  const start = ({ kind, videoName, initialStatus, run }) => {
    if (current?.state === "running" || current?.state === "cancelling") {
      throw new Error("已有影片处理任务正在运行。");
    }

    const task = {
      id: createId(),
      kind,
      videoName,
      progress: 0,
      status: initialStatus,
      state: "running",
      result: null,
      error: null,
      controller: null,
      activePromise: null,
      pausedForEnhancement: false,
      run,
      resumeStatus: initialStatus,
    };
    current = task;
    launch(task);

    return snapshot();
  };

  return {
    start,
    get: snapshot,
    cancel(taskId) {
      if (!current || current.id !== taskId || (current.state !== "running" && current.state !== "cancelling")) {
        throw new Error("媒体处理任务不存在或已结束。");
      }
      current.state = "cancelling";
      current.status = "正在取消任务...";
      current.pausedForEnhancement = false;
      if (current.controller && !current.controller.signal.aborted) current.controller.abort();
      else current.state = "cancelled";
      return snapshot();
    },
    pauseForEnhancement() {
      if (!current || current.state !== "running" || current.pausedForEnhancement) return snapshot();
      current.pausedForEnhancement = true;
      current.resumeStatus = current.status;
      current.status = "投屏画质增强进行中，任务已暂停；关闭增强后自动继续。";
      current.controller?.abort();
      return snapshot();
    },
    resumeAfterEnhancement() {
      if (!current || current.state !== "running" || !current.pausedForEnhancement) return snapshot();
      const task = current;
      const previousRun = task.activePromise;
      task.pausedForEnhancement = false;
      task.status = "投屏画质增强已结束，正在恢复任务…";
      void Promise.resolve(previousRun).finally(() => {
        if (current !== task || task.state !== "running" || task.pausedForEnhancement) return;
        task.status = task.resumeStatus;
        launch(task);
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
