import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const migration = await importTsModule(new URL("../src/legacyStoreMigration.ts", import.meta.url));
const { mergeLegacyPlayerDataStore, legacyMergedStoreKinds } = migration;

// 审计文档 E-5：这段迁移原先写了两套。importLegacyStoreForScannedRoot 迁 8 类，
// loadDirectoryMedia 里那份只迁 progress/videoRatings/videoComments 却在同一段代码里删掉旧文件
// ——收藏、标签、统计、观看记录、内嵌字幕是直接丢。现在两处共用这份表驱动实现。

const createBaseStore = (overrides = {}) => ({
  version: 6,
  progress: {},
  favorites: [],
  videoRatings: {},
  videoComments: {},
  videoTags: {},
  videoStats: {},
  watchActivity: {},
  embeddedSubtitles: [],
  tagMergeDecisions: {},
  ...overrides,
});

const legacyStore = {
  progress: { "old-a": { time: 10 }, "old-b": { time: 20 } },
  favorites: ["old-a", "old-b"],
  videoRatings: { "old-a": 0, "old-b": 8 },
  videoComments: { "old-a": "好看" },
  videoTags: { "old-a": ["标签"] },
  videoStats: { "旧统计键": { plays: 3 } },
  watchActivity: { "2026-10-01::old-a": { date: "2026-10-01", videoId: "old-a", plays: 3 } },
  embeddedSubtitles: [{ videoId: "old-a", embeddedTrack: { streamIndex: 2 } }],
  tagMergeDecisions: { 旧标签: "ignore" },
};
const idMap = new Map([["old-a", "root::a"], ["old-b", "root::b"]]);

test("九类 store 全部迁移，且旧 id 换成了全局 id", () => {
  const { store, didImport } = mergeLegacyPlayerDataStore({
    baseStore: createBaseStore(),
    legacyStore,
    legacyToGlobalId: idMap,
  });
  assert.equal(didImport, true);
  assert.deepEqual(Object.keys(store.progress).sort(), ["root::a", "root::b"]);
  assert.deepEqual(store.favorites.sort(), ["root::a", "root::b"]);
  assert.equal(store.videoRatings["root::a"], 0);
  assert.equal(store.videoComments["root::a"], "好看");
  assert.deepEqual(store.videoTags["root::a"], ["标签"]);
  assert.equal(store.videoStats["旧统计键"].plays, 3);
  assert.deepEqual(store.watchActivity["2026-10-01::root::a"], { date: "2026-10-01", videoId: "root::a", plays: 3 });
  assert.deepEqual(store.embeddedSubtitles, [{ videoId: "root::a", embeddedTrack: { streamIndex: 2 } }]);
  assert.equal(store.tagMergeDecisions["旧标签"], "ignore");
  // 清单与实际迁移的类别一一对应：新增一类 store 时要同步补规则
  assert.deepEqual(
    [...legacyMergedStoreKinds].sort(),
    ["progress", "videoTags", "videoRatings", "videoComments", "favorites", "videoStats", "watchActivity", "embeddedSubtitles", "tagMergeDecisions"].sort(),
  );
});

test("已有的值优先：旧数据不覆盖当前进度/收藏/评分", () => {
  const baseStore = createBaseStore({
    progress: { "root::a": { time: 999 } },
    favorites: ["root::a"],
    videoRatings: { "root::a": 5, "root::b": 0 },
    videoComments: { "root::a": "新评论" },
    videoTags: { "root::a": ["新标签"] },
  });
  const { store } = mergeLegacyPlayerDataStore({ baseStore, legacyStore, legacyToGlobalId: idMap });
  assert.deepEqual(store.progress["root::a"], { time: 999 });
  // 已有的收藏保留，旧数据里新的那条照常补进来（"优先"指的是不覆盖，不是不合并）
  assert.deepEqual(store.favorites, ["root::a", "root::b"]);
  assert.equal(store.videoRatings["root::a"], 5);
  // 0 分是合法值：不能被"旧数据为空"的判断当成没有而被覆盖
  assert.equal(store.videoRatings["root::b"], 0);
  assert.equal(store.videoComments["root::a"], "新评论");
  assert.deepEqual(store.videoTags["root::a"], ["新标签"]);
});

test("映射不到全局 id 的旧条目被跳过，不会写进库里", () => {
  const partialMap = new Map([["old-b", "root::b"]]);
  const { store } = mergeLegacyPlayerDataStore({
    baseStore: createBaseStore(),
    legacyStore,
    legacyToGlobalId: partialMap,
  });
  assert.deepEqual(Object.keys(store.progress), ["root::b"]);
  assert.deepEqual(store.favorites, ["root::b"]);
  assert.deepEqual(store.embeddedSubtitles, []);
  assert.deepEqual(store.watchActivity, {});
});

test("没有旧数据可迁时返回原对象且 didImport 为假", () => {
  const baseStore = createBaseStore();
  const empty = mergeLegacyPlayerDataStore({
    baseStore,
    legacyStore: createBaseStore(),
    legacyToGlobalId: idMap,
  });
  assert.equal(empty.didImport, false);
  assert.equal(empty.store, baseStore, "没有变化就不要换引用（避免无意义写库）");

  const noMap = mergeLegacyPlayerDataStore({ baseStore, legacyStore, legacyToGlobalId: new Map() });
  assert.equal(noMap.didImport, false);
  assert.equal(noMap.store, baseStore);
});

test("内嵌字幕按（全局 id + 轨道号）去重", () => {
  const baseStore = createBaseStore({
    embeddedSubtitles: [{ videoId: "root::a", embeddedTrack: { streamIndex: 2 } }],
  });
  const { store } = mergeLegacyPlayerDataStore({ baseStore, legacyStore, legacyToGlobalId: idMap });
  assert.equal(store.embeddedSubtitles.length, 1);
  assert.equal(store.embeddedSubtitles[0].videoId, "root::a");
});

test("原输入对象不被修改", () => {
  const baseStore = createBaseStore();
  const baseSnapshot = JSON.stringify(baseStore);
  const legacySnapshot = JSON.stringify(legacyStore);
  mergeLegacyPlayerDataStore({ baseStore, legacyStore, legacyToGlobalId: idMap });
  assert.equal(JSON.stringify(baseStore), baseSnapshot);
  assert.equal(JSON.stringify(legacyStore), legacySnapshot);
});
