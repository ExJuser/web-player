import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const insights = await importTsModule(new URL("../src/watchActivityInsights.ts", import.meta.url));
const actions = await importTsModule(new URL("../src/exploreActions.ts", import.meta.url));

function createVideo(id) {
  return {
    id,
    name: `${id}.mp4`,
    relativePath: `${id}.mp4`,
    url: "",
    size: 100,
    lastModified: 1,
    mediaRootId: "root-a",
  };
}

function createActivity(date, videoId, overrides = {}) {
  return {
    date,
    videoId,
    watchedSeconds: 0,
    playCount: 0,
    completedCount: 0,
    emissionCount: 0,
    updatedAt: 1,
    ...overrides,
  };
}

test("builds this-week momentum against the previous week and a streak", () => {
  const videos = [createVideo("a")];
  const store = {
    "2026-06-29::a": createActivity("2026-06-29", "a", { watchedSeconds: 600, playCount: 1, completedCount: 1 }),
    "2026-06-28::a": createActivity("2026-06-28", "a", { watchedSeconds: 300, playCount: 1 }),
    "2026-06-22::a": createActivity("2026-06-22", "a", { watchedSeconds: 300, playCount: 1 }),
    "2026-06-21::a": createActivity("2026-06-21", "a", { watchedSeconds: 150 }),
    "2026-06-01::a": createActivity("2026-06-01", "a", { watchedSeconds: 999 }),
    "2026-06-29::ghost": createActivity("2026-06-29", "ghost", { watchedSeconds: 999 }),
  };

  const momentum = insights.buildExploreWeekMomentum(store, videos, { today: "2026-06-29" });

  assert.equal(momentum.current.watchedSeconds, 900);
  assert.equal(momentum.current.playCount, 2);
  assert.equal(momentum.current.completedCount, 1);
  assert.equal(momentum.current.completedVideoCount, 1);
  assert.equal(momentum.current.activeDays, 2);
  assert.equal(momentum.previous.watchedSeconds, 450);
  assert.equal(momentum.previous.activeDays, 2);
  assert.equal(momentum.watchedSecondsDeltaRatio, 1);
  assert.equal(momentum.streakDays, 2);
  assert.equal(momentum.hasActivity, true);
});

test("keeps the streak alive when today has no record yet", () => {
  const momentum = insights.buildExploreWeekMomentum(
    {
      "2026-06-28::a": createActivity("2026-06-28", "a", { watchedSeconds: 60 }),
      "2026-06-27::a": createActivity("2026-06-27", "a", { watchedSeconds: 60 }),
    },
    [createVideo("a")],
    { today: "2026-06-29" },
  );

  assert.equal(momentum.streakDays, 2);
  assert.equal(momentum.current.activeDays, 2);
});

test("reports an empty archive and no comparison when there is no history", () => {
  const momentum = insights.buildExploreWeekMomentum(
    { "2026-06-29::ghost": createActivity("2026-06-29", "ghost", { watchedSeconds: 60 }) },
    [createVideo("a")],
    { today: "2026-06-29" },
  );

  assert.equal(momentum.current.watchedSeconds, 0);
  assert.equal(momentum.watchedSecondsDeltaRatio, null);
  assert.equal(momentum.streakDays, 0);
  assert.equal(momentum.hasActivity, false);
});

test("counts a day once even when multiple videos were watched", () => {
  const momentum = insights.buildExploreWeekMomentum(
    {
      "2026-06-29::a": createActivity("2026-06-29", "a", { watchedSeconds: 60, playCount: 1 }),
      "2026-06-29::b": createActivity("2026-06-29", "b", { watchedSeconds: 120, playCount: 1 }),
    },
    [createVideo("a"), createVideo("b")],
    { today: "2026-06-29" },
  );

  assert.equal(momentum.current.activeDays, 1);
  assert.equal(momentum.current.watchedSeconds, 180);
});

test("counts distinct completed videos inside a period", () => {
  const momentum = insights.buildExploreWeekMomentum(
    {
      "2026-06-29::a": createActivity("2026-06-29", "a", { completedCount: 1 }),
      "2026-06-28::a": createActivity("2026-06-28", "a", { completedCount: 1 }),
      "2026-06-27::b": createActivity("2026-06-27", "b", { completedCount: 1 }),
    },
    [createVideo("a"), createVideo("b")],
    { today: "2026-06-29" },
  );

  assert.equal(momentum.current.completedCount, 3);
  assert.equal(momentum.current.completedVideoCount, 2);
});

function createProgress(overrides) {
  return {
    currentTime: 0,
    duration: 100,
    updatedAt: 1,
    completed: false,
    ...overrides,
  };
}

test("picks the most recent unfinished video, an old favorite, and counts unwatched videos", () => {
  const now = 1_700_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  const videos = ["a", "b", "c", "d", "e", "f", "g"].map(createVideo);
  const candidates = actions.buildExploreActionCandidates({
    videos,
    now,
    progressStore: {
      a: createProgress({ currentTime: 50, updatedAt: now - 1000 }),
      b: createProgress({ currentTime: 40, updatedAt: now - 500 }),
      c: createProgress({ currentTime: 100, updatedAt: now - 40 * day, completed: true }),
      d: createProgress({ currentTime: 100, updatedAt: now - 40 * day, completed: true }),
      e: createProgress({ currentTime: 100, updatedAt: now - 40 * day, completed: true }),
      g: createProgress({ currentTime: 100, updatedAt: now - 10 * day, completed: true }),
    },
    // 重温候选的口径是「无评分 或 站点评分 >= 6（10 分制）」：
    // d 只拿 4 分被排除，e 正好 6 分卡在边界上仍然进候选。
    ratings: { c: 8.5, d: 4, e: 6 },
  });

  assert.equal(candidates.continueCount, 2);
  assert.equal(candidates.continueVideo.id, "b");
  assert.equal(candidates.continueProgress.currentTime, 40);
  assert.equal(candidates.rewatchCount, 2);
  assert.equal(candidates.rewatchVideo.id, "c");
  assert.equal(candidates.unwatchedCount, 1);
});

test("lists every unfinished and rewatch candidate for the full-list dialog", () => {
  const now = 1_700_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  const videos = ["a", "b", "c", "d", "e", "g"].map(createVideo);
  const progressStore = {
    a: createProgress({ currentTime: 50, updatedAt: now - 3000 }),
    b: createProgress({ currentTime: 40, updatedAt: now - 1000 }),
    c: createProgress({ currentTime: 100, updatedAt: now - 40 * day, completed: true }),
    d: createProgress({ currentTime: 100, updatedAt: now - 40 * day, completed: true }),
    e: createProgress({ currentTime: 100, updatedAt: now - 50 * day, completed: true }),
    g: createProgress({ currentTime: 100, updatedAt: now - 10 * day, completed: true }),
  };

  assert.deepEqual(
    actions.listExploreContinueVideos({ videos, progressStore }).map((entry) => entry.video.id),
    ["b", "a"],
  );
  assert.deepEqual(
    actions.listExploreRewatchVideos({
      videos,
      progressStore,
      ratings: { c: 8.5, d: 4 },
      now,
    }).map((entry) => entry.video.id),
    ["c", "e"],
  );
  assert.equal(actions.listExploreContinueVideos({ videos, progressStore, limit: 1 }).length, 1);
});

test("draws an unwatched video without building a second library array", () => {
  const videos = ["a", "b", "c"].map(createVideo);
  const progressStore = { a: createProgress({ currentTime: 10 }) };

  assert.equal(actions.pickRandomUnwatchedVideo(videos, progressStore, () => 0).id, "c");
  assert.equal(actions.pickRandomUnwatchedVideo(videos, progressStore, () => 0.99).id, "b");
  assert.equal(actions.pickRandomUnwatchedVideo(videos, progressStore, () => 0, "c").id, "b");
  // 只剩唯一一部未看影片时，即使传 excludeVideoId 也回退到它本身。
  assert.equal(
    actions.pickRandomUnwatchedVideo(videos, { a: progressStore.a, b: progressStore.a }, () => 0, "c").id,
    "c",
  );
  assert.equal(actions.pickRandomUnwatchedVideo(videos, { a: progressStore.a, b: progressStore.a, c: progressStore.a }), null);
});
