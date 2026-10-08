import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const removal = await importTsModule(new URL("../src/videoStoreRemoval.ts", import.meta.url));
const { removeVideoFromPlayerStores, videoScopedStoreKinds } = removal;

// 审计文档 F-2：这段"删一部影片后从 14 个 store 里摘掉它"的逻辑原先直接写在
// removeDeletedVideoFromState 里。抽出来的价值是"哪些 store 带影片维度"变成一份可测清单——
// 漏一个只会在数据里留下孤儿行，在两百行命令式代码里看不出来。

const baseInput = () => ({
  videoId: "v1",
  statsKey: "统计键-v1",
  videos: [{ id: "v1" }, { id: "v2" }],
  progress: { v1: { time: 5 }, v2: { time: 9 } },
  videoTags: { v1: ["a"], v2: ["b"] },
  videoActorOverrides: { v1: { actorIds: ["x"] }, v2: { actorIds: ["y"] } },
  videoRatings: { v1: 8, v2: 6 },
  videoComments: { v1: "注释", v2: "另一条" },
  videoStats: { "统计键-v1": { plays: 1 }, "统计键-v2": { plays: 2 } },
  watchActivity: {
    "k1": { date: "2026-10-01", videoId: "v1", plays: 1 },
    "k2": { date: "2026-10-02", videoId: "v2", plays: 2 },
  },
  videoHighlights: { v1: [{ start: 1 }], v2: [{ start: 2 }] },
  videoEditSegments: { v1: [{ id: "s1" }], v2: [{ id: "s2" }] },
  favoriteVideoIds: new Set(["v1", "v2"]),
  subtitles: [{ videoId: "v1" }, { videoId: "v2" }],
  videoVersionRelationGroups: [{ id: "g1", members: [{ videoId: "v1" }, { videoId: "v2" }] }],
});

test("十四类数据里都摘掉了目标影片，其余条目原样保留", () => {
  const result = removeVideoFromPlayerStores(baseInput());
  assert.deepEqual(result.videos.map((video) => video.id), ["v2"]);
  assert.deepEqual(Object.keys(result.progress), ["v2"]);
  assert.deepEqual(Object.keys(result.videoTags), ["v2"]);
  assert.deepEqual(Object.keys(result.videoActorOverrides), ["v2"]);
  assert.deepEqual(Object.keys(result.videoRatings), ["v2"]);
  assert.deepEqual(Object.keys(result.videoComments), ["v2"]);
  assert.deepEqual(Object.keys(result.videoStats), ["统计键-v2"]);
  assert.deepEqual(Object.keys(result.watchActivity), ["k2"]);
  assert.deepEqual(Object.keys(result.videoHighlights), ["v2"]);
  assert.deepEqual(Object.keys(result.videoEditSegments), ["v2"]);
  assert.deepEqual([...result.favoriteVideoIds], ["v2"]);
  assert.deepEqual(result.subtitles.map((subtitle) => subtitle.videoId), ["v2"]);
  // 版本关系分组由 removeVideoVersionRelationVideoId 处理：目标影片不再出现在任何成员里
  assert.equal(
    result.videoVersionRelationGroups.some((group) => group.members.some((member) => member.videoId === "v1")),
    false,
  );
  // 清单与实现一一对应：新增一类"按影片存"的数据时要同步补规则
  assert.deepEqual(
    [...videoScopedStoreKinds].sort(),
    ["progress", "videoTags", "videoActorOverrides", "videoRatings", "videoComments", "videoStats", "watchActivity", "videoHighlights", "videoEditSegments", "favorites", "subtitles", "videoVersionRelationGroups"].sort(),
  );
});

test("统计表按传入的统计键删，不是按影片 id", () => {
  const input = baseInput();
  // 故意让统计键与影片 id 不同：按 id 删会留下孤儿行
  input.videoStats = { "统计键-v1": { plays: 1 }, v1: { plays: 99 } };
  const result = removeVideoFromPlayerStores(input);
  assert.equal("统计键-v1" in result.videoStats, false);
  assert.equal("v1" in result.videoStats, true, "统计键与影片 id 不是一回事，不能一起删");
});

test("不改动输入对象（纯函数）", () => {
  const input = baseInput();
  const snapshot = JSON.stringify({
    ...input,
    favoriteVideoIds: [...input.favoriteVideoIds],
  });
  removeVideoFromPlayerStores(input);
  assert.equal(
    JSON.stringify({ ...input, favoriteVideoIds: [...input.favoriteVideoIds] }),
    snapshot,
  );
  assert.equal(input.favoriteVideoIds.has("v1"), true, "传入的 Set 不能被就地修改");
});

test("目标影片不存在时结果与输入等价（只是换了引用）", () => {
  const input = baseInput();
  input.videoId = "missing";
  input.statsKey = "统计键-missing";
  const result = removeVideoFromPlayerStores(input);
  assert.deepEqual(result.videos.map((video) => video.id), ["v1", "v2"]);
  assert.deepEqual(Object.keys(result.progress).sort(), ["v1", "v2"]);
  assert.deepEqual([...result.favoriteVideoIds].sort(), ["v1", "v2"]);
});
