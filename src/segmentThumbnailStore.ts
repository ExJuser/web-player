import { revokeObjectUrl } from "./appResourceCleanup";
import { createSegmentThumbnailVideoId } from "./segmentThumbnailUtils";
import type { VideoItem } from "./playerTypes";
import { waitForThumbnailImage } from "./thumbnailImageUtils";
import { generateResumeVideoThumbnail } from "./videoThumbnail";

type SegmentThumbnailState = {
  status: "idle" | "loading" | "ready" | "failed";
  url?: string;
};

type ThumbnailJob = {
  controller: AbortController;
  key: string;
  libraryId: string | null;
  seekTime: number;
  segmentId: string;
  video: VideoItem;
};

const emptyState: SegmentThumbnailState = { status: "idle" };
const maxCacheEntries = 120;
const maxConcurrentLoads = 2;

export function createSegmentThumbnailStore() {
  const controllers = new Map<string, AbortController>();
  const entries = new Map<string, { state: SegmentThumbnailState; usedAt: number }>();
  const listeners = new Map<string, Set<() => void>>();
  const queue: ThumbnailJob[] = [];
  let activeLoads = 0;

  const notify = (key: string) => listeners.get(key)?.forEach((listener) => listener());
  const setState = (key: string, state: SegmentThumbnailState) => {
    const previousUrl = entries.get(key)?.state.url;
    if (previousUrl && previousUrl !== state.url) revokeObjectUrl(previousUrl);
    entries.set(key, { state, usedAt: Date.now() });
    notify(key);
  };
  const prune = () => {
    if (entries.size <= maxCacheEntries) return;
    const removable = [...entries.entries()]
      .filter(([key, entry]) => !listeners.get(key)?.size && entry.state.status !== "loading")
      .sort((a, b) => a[1].usedAt - b[1].usedAt);
    while (entries.size > maxCacheEntries && removable.length) {
      const [key, entry] = removable.shift()!;
      revokeObjectUrl(entry.state.url);
      entries.delete(key);
    }
  };

  const runQueue = () => {
    while (activeLoads < maxConcurrentLoads && queue.length) {
      const job = queue.shift()!;
      if (job.controller.signal.aborted || controllers.get(job.key) !== job.controller) continue;
      activeLoads += 1;
      const thumbnailVideo = {
        ...job.video,
        id: createSegmentThumbnailVideoId(job.segmentId, job.seekTime),
      };
      let generatedUrl: string | undefined;
      void generateResumeVideoThumbnail(job.libraryId, thumbnailVideo, job.seekTime, job.controller.signal)
        .then(async (url) => {
          generatedUrl = url;
          if (controllers.get(job.key) !== job.controller || job.controller.signal.aborted) {
            revokeObjectUrl(url);
            generatedUrl = undefined;
            return;
          }
          await waitForThumbnailImage(url, job.controller.signal);
          if (controllers.get(job.key) !== job.controller || job.controller.signal.aborted) {
            revokeObjectUrl(url);
            generatedUrl = undefined;
            return;
          }
          setState(job.key, { status: "ready", url });
          generatedUrl = undefined;
        })
        .catch(() => {
          revokeObjectUrl(generatedUrl);
          if (controllers.get(job.key) === job.controller && !job.controller.signal.aborted) {
            setState(job.key, { status: "failed" });
          }
        })
        .finally(() => {
          activeLoads -= 1;
          if (controllers.get(job.key) === job.controller) controllers.delete(job.key);
          prune();
          runQueue();
        });
    }
  };

  return {
    get(key: string) {
      const entry = entries.get(key);
      if (entry) entry.usedAt = Date.now();
      return entry?.state ?? emptyState;
    },
    load(key: string, libraryId: string | null, segmentId: string, seekTime: number, video: VideoItem) {
      const current = entries.get(key)?.state;
      if (current?.status === "loading" || current?.status === "ready") return;
      const controller = new AbortController();
      controllers.set(key, controller);
      setState(key, { status: "loading" });
      queue.push({ controller, key, libraryId, seekTime, segmentId, video });
      runQueue();
    },
    markFailed(key: string) {
      controllers.get(key)?.abort();
      controllers.delete(key);
      setState(key, { status: "failed" });
    },
    subscribe(key: string, listener: () => void) {
      const keyListeners = listeners.get(key) ?? new Set();
      keyListeners.add(listener);
      listeners.set(key, keyListeners);
      return () => {
        keyListeners.delete(listener);
        if (keyListeners.size) return;
        listeners.delete(key);
        if (entries.get(key)?.state.status === "loading") {
          controllers.get(key)?.abort();
          controllers.delete(key);
          entries.delete(key);
        }
      };
    },
  };
}

export const segmentThumbnailStore = createSegmentThumbnailStore();
