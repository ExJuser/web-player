import {
  cancelFanartTimelineJob,
  fetchFanartTimelineJob,
  startFanartTimeline,
  type FanartTimelineJob,
} from "./fanartTimelineClient";

export type FanartTimelineBackgroundTask = {
  job: FanartTimelineJob;
  videoName: string;
  pollError: string;
  isCancelling: boolean;
};

const tasksByVideo = new Map<string, FanartTimelineBackgroundTask>();
const timersByJob = new Map<string, number>();
const subscribers = new Set<() => void>();
let snapshot: FanartTimelineBackgroundTask[] = [];

function videoKey(job: Pick<FanartTimelineJob, "rootId" | "relativePath">) {
  return `${job.rootId}\u0000${job.relativePath}`;
}

function publish() {
  snapshot = [...tasksByVideo.values()].sort((a, b) => b.job.startedAt - a.job.startedAt);
  subscribers.forEach((subscriber) => subscriber());
}

function setTask(task: FanartTimelineBackgroundTask, shouldPoll = true) {
  tasksByVideo.set(videoKey(task.job), task);
  publish();
  if (shouldPoll && (task.job.state === "queued" || task.job.state === "scanning" || task.job.state === "refining")) {
    schedulePoll(task.job.jobId);
  }
}

function schedulePoll(jobId: string, delay = 650) {
  const prior = timersByJob.get(jobId);
  if (prior !== undefined) window.clearTimeout(prior);
  const timer = window.setTimeout(() => {
    timersByJob.delete(jobId);
    void pollJob(jobId);
  }, delay);
  timersByJob.set(jobId, timer);
}

async function pollJob(jobId: string) {
  const task = snapshot.find((item) => item.job.jobId === jobId);
  if (!task) return;
  try {
    const response = await fetchFanartTimelineJob(jobId);
    setTask({ ...task, job: response.job, pollError: "" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "读取剧照扫描进度失败。";
    setTask({ ...task, pollError: message }, false);
    schedulePoll(jobId, 3000);
  }
}

export function getFanartTimelineTaskSnapshot() {
  return snapshot;
}

export function subscribeFanartTimelineTasks(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

export function trackFanartTimelineTask(job: FanartTimelineJob, videoName: string) {
  const existing = tasksByVideo.get(videoKey(job));
  setTask({ job, videoName: videoName || existing?.videoName || job.relativePath, pollError: "", isCancelling: false });
}

export async function cancelFanartTimelineBackgroundTask(jobId: string) {
  const task = snapshot.find((item) => item.job.jobId === jobId);
  if (!task) return;
  const timer = timersByJob.get(jobId);
  if (timer !== undefined) window.clearTimeout(timer);
  timersByJob.delete(jobId);
  setTask({ ...task, isCancelling: true, pollError: "" }, false);
  try {
    const response = await cancelFanartTimelineJob(jobId);
    setTask({ ...task, job: response.job, pollError: "", isCancelling: false }, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : "取消剧照扫描失败。";
    setTask({ ...task, pollError: message, isCancelling: false });
  }
}

export async function startFanartTimelineBackgroundTask(input: { rootId: string; relativePath: string; videoName: string; force?: boolean }) {
  const response = await startFanartTimeline({
    rootId: input.rootId,
    relativePath: input.relativePath,
    force: input.force,
  });
  if (response.status === "running") trackFanartTimelineTask(response.job, input.videoName);
  return response;
}

export async function retryFanartTimelineBackgroundTask(jobId: string) {
  const task = snapshot.find((item) => item.job.jobId === jobId);
  if (!task) return;
  try {
    const response = await startFanartTimelineBackgroundTask({
      rootId: task.job.rootId,
      relativePath: task.job.relativePath,
      videoName: task.videoName,
      force: true,
    });
    const oldTimer = timersByJob.get(jobId);
    if (oldTimer !== undefined) window.clearTimeout(oldTimer);
    timersByJob.delete(jobId);
    if (response.status === "running") trackFanartTimelineTask(response.job, task.videoName);
  } catch (error) {
    const message = error instanceof Error ? error.message : "重新定位剧照失败。";
    setTask({
      ...task,
      job: { ...task.job, state: "failed", phaseLabel: "重新定位失败", error: message, updatedAt: Date.now(), finishedAt: Date.now() },
      pollError: "",
      isCancelling: false,
    }, false);
  }
}

export function dismissFanartTimelineBackgroundTask(jobId: string) {
  const task = snapshot.find((item) => item.job.jobId === jobId);
  if (!task) return;
  const timer = timersByJob.get(jobId);
  if (timer !== undefined) window.clearTimeout(timer);
  timersByJob.delete(jobId);
  tasksByVideo.delete(videoKey(task.job));
  publish();
}
