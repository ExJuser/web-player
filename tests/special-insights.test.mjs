import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const specialInsights = await importTsModule(new URL("../src/specialInsights.ts", import.meta.url));
const uiState = await importTsModule(new URL("../src/playerUiState.ts", import.meta.url));

function createVideo(overrides = {}) {
  return {
    id: overrides.id ?? "root-a|actor/a.mp4|100|1",
    name: overrides.name ?? "a.mp4",
    relativePath: overrides.relativePath ?? "actor/a.mp4",
    url: "",
    size: overrides.size ?? 100,
    lastModified: overrides.lastModified ?? 1,
    mediaRootId: overrides.mediaRootId ?? "root-a",
    duration: overrides.duration,
  };
}

function statsFor(video, stats) {
  return {
    [uiState.createVideoStatsKey(video)]: {
      totalPlayedSeconds: 0,
      playCount: 0,
      durationSeconds: 0,
      emissionCount: 0,
      updatedAt: 0,
      ...stats,
    },
  };
}

test("builds special mode summary and video rankings from existing stats", () => {
  const first = createVideo({ id: "root-a|actor/b.mp4|100|1", name: "b.mp4", relativePath: "actor/b.mp4", duration: 100 });
  const second = createVideo({ id: "root-a|actor/a.mp4|100|2", name: "a.mp4", relativePath: "actor/a.mp4", lastModified: 2 });
  const third = createVideo({ id: "root-a|actor/c.mp4|100|3", name: "c.mp4", relativePath: "actor/c.mp4", lastModified: 3 });
  const videoStats = {
    ...statsFor(first, {
      totalPlayedSeconds: 250,
      playCount: 2,
      durationSeconds: 100,
      emissionCount: 1,
      lastEmissionAt: 1000,
      updatedAt: 900,
    }),
    ...statsFor(second, {
      totalPlayedSeconds: 250,
      playCount: 4,
      durationSeconds: 0,
      emissionCount: 3,
      lastEmissionAt: 1200,
      updatedAt: 1100,
    }),
  };

  const insights = specialInsights.buildSpecialModeInsights(
    [first, second, third],
    videoStats,
    {
      [first.id]: ["剧情", "劇情", "剧情"],
      [second.id]: ["美腿"],
    },
    {
      [third.id]: {
        currentTime: 12,
        duration: 100,
        updatedAt: 1300,
        completed: false,
      },
    },
  );

  assert.equal(insights.summary.totalVideos, 3);
  assert.equal(insights.summary.taggedVideos, 2);
  assert.equal(insights.summary.totalPlayedSeconds, 500);
  assert.equal(insights.summary.playCount, 6);
  assert.equal(insights.summary.emissionCount, 4);
  assert.equal(insights.summary.lastEmissionAt, 1200);
  assert.equal(insights.videosByPlayedDuration.map((insight) => insight.video.relativePath).join(","), "actor/a.mp4,actor/b.mp4");
  assert.equal(insights.videosByPlayCount[0].video.id, second.id);
  assert.equal(insights.videosByEmissionCount[0].video.id, second.id);
  assert.equal(insights.videosByRecentActivity[0].video.id, third.id);
  assert.equal(insights.videosByPlayedDuration[1].playIntensity, 2.5);
  assert.equal(insights.videosByPlayedDuration[0].playIntensity, null);
});
test("aggregates normalized tag stats by video count, played duration, and emission count", () => {
  const first = createVideo({ id: "root-a|one.mp4|100|1", name: "one.mp4", relativePath: "one.mp4" });
  const second = createVideo({ id: "root-b|two.mp4|100|2", name: "two.mp4", relativePath: "two.mp4", lastModified: 2, mediaRootId: "root-b" });
  const third = createVideo({ id: "root-b|three.mp4|100|3", name: "three.mp4", relativePath: "three.mp4", lastModified: 3, mediaRootId: "root-b" });
  const insights = specialInsights.buildSpecialModeInsights(
    [first, second, third],
    {
      ...statsFor(first, { totalPlayedSeconds: 120, emissionCount: 1 }),
      ...statsFor(second, { totalPlayedSeconds: 60, emissionCount: 4 }),
      ...statsFor(third, { totalPlayedSeconds: 300, emissionCount: 0 }),
    },
    {
      [first.id]: ["AI-字幕", "ＡＩ字幕"],
      [second.id]: ["AI字幕", "剧情"],
      [third.id]: ["剧情"],
    },
    {},
  );

  assert.deepEqual(
    insights.tagsByVideoCount.map((tag) => [tag.key, tag.videoCount]),
    [["剧情", 2], ["ai字幕", 2]],
  );
  assert.deepEqual(
    insights.tagsByPlayedDuration.map((tag) => [tag.key, tag.totalPlayedSeconds]),
    [["剧情", 360], ["ai字幕", 180]],
  );
  assert.deepEqual(
    insights.tagsByEmissionCount.map((tag) => [tag.key, tag.emissionCount]),
    [["ai字幕", 5], ["剧情", 4]],
  );
});

test("backfills existing playback stats when a video receives a tag later", () => {
  const video = createVideo({ id: "root-a|late-tag.mp4|100|1", name: "late-tag.mp4", relativePath: "late-tag.mp4" });
  const videoStats = statsFor(video, { totalPlayedSeconds: 7200, playCount: 12, emissionCount: 8 });

  const beforeTagging = specialInsights.buildSpecialModeInsights([video], videoStats, {}, {});
  assert.deepEqual(beforeTagging.tagsByPlayedDuration, []);
  assert.deepEqual(beforeTagging.tagsByEmissionCount, []);

  const afterTagging = specialInsights.buildSpecialModeInsights(
    [video],
    videoStats,
    { [video.id]: ["后补标签"] },
    {},
  );
  assert.equal(afterTagging.tagsByPlayedDuration[0].totalPlayedSeconds, 7200);
  assert.equal(afterTagging.tagsByEmissionCount[0].emissionCount, 8);
});

test("keeps ten default special insight entries", () => {  const videos = Array.from({ length: 12 }, (_, index) =>
    createVideo({
      id: `root-a|actor/${index + 1}.mp4|100|${index + 1}`,
      name: `${index + 1}.mp4`,
      relativePath: `actor/${index + 1}.mp4`,
      lastModified: index + 1,
    }),
  );
  const videoStats = Object.fromEntries(
    videos.map((video, index) => [
      uiState.createVideoStatsKey(video),
      {
        totalPlayedSeconds: 12 - index,
        playCount: 12 - index,
        durationSeconds: 100,
        emissionCount: 12 - index,
        updatedAt: 12 - index,
      },
    ]),
  );
  const videoTags = Object.fromEntries(videos.map((video, index) => [video.id, [`标签${index + 1}`]]));

  const insights = specialInsights.buildSpecialModeInsights(videos, videoStats, videoTags, {});

  assert.equal(insights.videosByPlayedDuration.length, 10);
  assert.equal(insights.videosByPlayCount.length, 10);
  assert.equal(insights.videosByEmissionCount.length, 10);
  assert.equal(insights.videosByRecentActivity.length, 10);
  assert.equal(insights.tagsByVideoCount.length, 10);
});

test("aggregates directors by normalized key with the same four metrics as actors", () => {
  const first = createVideo({ id: "root-a|d1.mp4|100|1", name: "d1.mp4", relativePath: "d1.mp4", lastModified: 1 });
  const second = createVideo({ id: "root-a|d2.mp4|100|2", name: "d2.mp4", relativePath: "d2.mp4", lastModified: 2 });
  const third = createVideo({ id: "root-a|d3.mp4|100|3", name: "d3.mp4", relativePath: "d3.mp4", lastModified: 3 });
  const videoStats = {
    ...statsFor(first, { totalPlayedSeconds: 120, playCount: 2, emissionCount: 1, updatedAt: 500 }),
    ...statsFor(second, { totalPlayedSeconds: 60, playCount: 1, emissionCount: 0, updatedAt: 600 }),
  };

  const insights = specialInsights.buildSpecialModeInsights(
    [first, second, third],
    videoStats,
    {},
    {},
    {
      directorsByVideoId: {
        [first.id]: ["肉尊(にくそん)"],
        [second.id]: ["肉尊", "キョウセイ"],
        [third.id]: [],
      },
    },
  );

  assert.deepEqual(
    insights.directorInsights.map((director) => [director.key, director.videoCount]).sort(),
    [["キョウセイ", 1], ["肉尊", 2]].sort(),
  );
  const murasou = insights.directorInsights.find((director) => director.key === "肉尊");
  assert.ok(murasou);
  // 展示名取出现次数最多的写法，与演员页 chip 同一口径。
  assert.equal(murasou.name, "肉尊");
  assert.equal(murasou.totalPlayedSeconds, 180);
  assert.equal(murasou.playCount, 3);
  assert.equal(murasou.emissionCount, 1);
  assert.equal(murasou.lastActiveAt, 600);
  assert.deepEqual(murasou.videoIds, [first.id, second.id]);
});

test("returns an empty director list when no directors are known", () => {
  const video = createVideo({ id: "root-a|none.mp4|100|1", name: "none.mp4", relativePath: "none.mp4" });
  const insights = specialInsights.buildSpecialModeInsights([video], {}, {}, {});
  assert.deepEqual(insights.directorInsights, []);
});
