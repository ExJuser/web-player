import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const manager = await importTsModule(new URL("../src/fanartTimelineTaskManager.ts", import.meta.url));

function makeJob(state = "scanning") {
  return {
    jobId: "job-a",
    rootId: "root-a",
    relativePath: "movie/video.mp4",
    state,
    phase: state,
    phaseLabel: "扫描正片画面",
    done: 10,
    total: 100,
    matchedCount: 0,
    error: null,
    startedAt: 1,
    updatedAt: 1,
    finishedAt: null,
    result: null,
  };
}

test("fanart timeline task polling remains owned after the gallery unsubscribes", async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ job: { ...makeJob("done"), finishedAt: 2 } }),
  });
  try {
    manager.trackFanartTimelineTask(makeJob(), "Example Movie.mp4");
    const unsubscribe = manager.subscribeFanartTimelineTasks(() => {});
    unsubscribe();
    await new Promise((resolve) => setTimeout(resolve, 750));
    const [task] = manager.getFanartTimelineTaskSnapshot();
    assert.equal(task.job.state, "done");
    assert.equal(task.videoName, "Example Movie.mp4");
  } finally {
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});
