import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const actors = await importTsModule(new URL("../src/actorUtils.ts", import.meta.url));
const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));

const video = (id, overrides = {}) => ({ id, name: `${id}.mp4`, relativePath: `${id}.mp4`, url: "", size: 1, lastModified: 1, ...overrides });

test("resolves manual over nfo over actor tags and keeps manual empty lists", () => {
  const videos = [
    video("nfo", { actorHints: { fileName: "nfo.nfo", names: ["NFO Actor"], status: "parsed" } }),
    video("tag"),
    video("empty", { actorHints: { fileName: "empty.nfo", names: ["NFO Actor"], status: "parsed" } }),
  ];
  const actorTagDefinitions = { tagactor: { key: "tagactor", label: "Tag Actor", updatedAt: 1 } };
  const videoTags = { nfo: ["Tag Actor"], tag: ["Tag Actor"] };
  const profiles = actors.reconcileActorProfiles({ profiles: {}, videos, videoTags, actorTagDefinitions, now: 1 });
  const nfo = actors.resolveVideoActors({ video: videos[0], profiles, videoTags, actorTagDefinitions, videoActorOverrides: {} });
  const tag = actors.resolveVideoActors({ video: videos[1], profiles, videoTags, actorTagDefinitions, videoActorOverrides: {} });
  const empty = actors.resolveVideoActors({ video: videos[2], profiles, videoTags, actorTagDefinitions, videoActorOverrides: { empty: { actorIds: [], updatedAt: 2 } } });

  assert.equal(nfo.source, "nfo");
  assert.equal(profiles[nfo.actorIds[0]].name, "NFO Actor");
  assert.equal(tag.source, "tag");
  assert.equal(profiles[tag.actorIds[0]].name, "Tag Actor");
  assert.deepEqual(empty, { actorIds: [], source: "manual" });
});

test("ignores unknown actor placeholders from nfo data and existing profiles", () => {
  const videos = [video("unknown", { actorHints: { fileName: "unknown.nfo", names: ["未知演员"], status: "parsed" } })];
  const profiles = actors.reconcileActorProfiles({
    profiles: { "actor:未知演员": { id: "actor:未知演员", name: "未知演员", aliases: [{ key: "未知演员", label: "未知演员" }], updatedAt: 1 } },
    videos,
    videoTags: {},
    actorTagDefinitions: {},
    now: 2,
  });

  assert.deepEqual(profiles, {});
  assert.deepEqual(actors.resolveVideoActors({ video: videos[0], profiles, videoTags: {}, actorTagDefinitions: {}, videoActorOverrides: {} }), { actorIds: [], source: null });
});

test("adds actor names to an existing selection and deduplicates names and aliases", () => {
  const profiles = {
    "actor:existing": {
      id: "actor:existing",
      name: "Existing Actor",
      aliases: [{ key: "existing actor", label: "Existing Actor" }, { key: "existing", label: "Existing" }],
      updatedAt: 1,
    },
  };

  const merged = actors.addActorNamesToSelection({
    profiles,
    actorIds: ["actor:existing"],
    names: ["Existing", "New Actor", "New Actor"],
    now: 2,
  });
  assert.deepEqual(merged.actorIds, ["actor:existing", "actor:new actor"]);
  assert.equal(merged.profiles["actor:new actor"].name, "New Actor");

  const fromEmpty = actors.addActorNamesToSelection({ profiles, actorIds: [], names: ["New Actor"], now: 3 });
  assert.deepEqual(fromEmpty.actorIds, ["actor:new actor"]);
});

test("builds cached actor card tags and playback summaries", () => {
  const videos = [video("one", { name: "one.mp4", size: 10, lastModified: 10 }), video("two", { name: "two.mp4", size: 20, lastModified: 20 })];
  const profiles = {
    "actor:star": { id: "actor:star", name: "Star", aliases: [{ key: "star", label: "Star" }], updatedAt: 1 },
  };
  const insight = actors.buildActorInsights({
    videos,
    profiles,
    videoTags: { one: ["Star", "剧情", "高清", "无码", "长发", "黑丝", "室内"], two: ["剧情", "字幕"] },
    actorTagDefinitions: {},
    videoActorOverrides: {
      one: { actorIds: ["actor:star"], updatedAt: 1 },
      two: { actorIds: ["actor:star"], updatedAt: 1 },
    },
    videoStats: {
      "one.mp4|10|10": { totalPlayedSeconds: 120, playCount: 2, durationSeconds: 60, emissionCount: 1, updatedAt: 10 },
      "two.mp4|20|20": { totalPlayedSeconds: 180, playCount: 3, durationSeconds: 90, emissionCount: 2, updatedAt: 20 },
    },
    progressStore: {
      one: { currentTime: 60, duration: 60, completed: true, updatedAt: 10 },
      two: { currentTime: 30, duration: 90, completed: false, updatedAt: 20 },
    },
    watchActivity: {
      recent: { date: "2026-07-19", videoId: "two", watchedSeconds: 1, playCount: 1, completedCount: 0, emissionCount: 0, updatedAt: 200 },
      emissionOnly: { date: "2026-07-20", videoId: "two", watchedSeconds: 0, playCount: 0, completedCount: 0, emissionCount: 1, updatedAt: 300 },
    },
  }).actors[0];

  assert.equal(insight.commonTags.length, 5);
  assert.equal(insight.commonTags[0], "剧情");
  assert.equal(insight.videos.find((entry) => entry.video.id === "two").lastWatchedAt, 200);
  assert.equal(insight.videos.find((entry) => entry.video.id === "one").watched, "completed");
  assert.equal(insight.videos.find((entry) => entry.video.id === "two").watched, "inProgress");
  assert.deepEqual(insight.stats, {
    emissionCount: 3,
    playCount: 5,
    totalPlayedSeconds: 300,
    lastWatchedAt: 200,
    unwatchedCount: 0,
    completedCount: 1,
  });
});

test("counts unwatched films from the progress store and treats a missing store as all unwatched", () => {
  const videos = [video("seen"), video("new")];
  const overrides = {
    seen: { actorIds: ["actor:star"], updatedAt: 1 },
    new: { actorIds: ["actor:star"], updatedAt: 1 },
  };
  const base = {
    videos,
    profiles: { "actor:star": { id: "actor:star", name: "Star", aliases: [], updatedAt: 1 } },
    videoTags: {},
    actorTagDefinitions: {},
    videoActorOverrides: overrides,
  };

  const withProgress = actors.buildActorInsights({
    ...base,
    progressStore: { seen: { currentTime: 10, duration: 100, completed: false, updatedAt: 1 } },
  }).actors[0];
  assert.equal(withProgress.stats.unwatchedCount, 1);
  assert.equal(withProgress.stats.completedCount, 0);

  // 不传进度库的旧调用点：全部按未看计，但不会凭空算成"看完"。
  const withoutProgress = actors.buildActorInsights(base).actors[0];
  assert.equal(withoutProgress.stats.unwatchedCount, 2);
  assert.equal(withoutProgress.stats.completedCount, 0);
});

test("records co-actor counts once per shared film and keeps the index symmetrical", () => {
  const videos = [video("one"), video("two"), video("solo")];
  const profiles = {
    "actor:a": { id: "actor:a", name: "A", aliases: [], updatedAt: 1 },
    "actor:b": { id: "actor:b", name: "B", aliases: [], updatedAt: 1 },
  };
  const result = actors.buildActorInsights({
    videos,
    profiles,
    videoTags: {},
    actorTagDefinitions: {},
    videoActorOverrides: {
      one: { actorIds: ["actor:a", "actor:b"], updatedAt: 1 },
      two: { actorIds: ["actor:a", "actor:b"], updatedAt: 1 },
      solo: { actorIds: ["actor:a"], updatedAt: 1 },
    },
  });

  assert.equal(result.collaborationByActor.get("actor:a").get("actor:b"), 2);
  assert.equal(result.collaborationByActor.get("actor:b").get("actor:a"), 2);
  assert.equal(result.collaborationByActor.get("actor:a").size, 1);
});

test("parses and preserves external actor profile metadata", () => {
  const parsed = storage.parseActorProfiles({
    "actor:julia": {
      id: "actor:julia",
      name: "JULIA",
      aliases: [],
      updatedAt: 1,
      gender: "female",
      height: 159,
      bust: 101,
      waist: 55,
      hip: 84,
      cup: "j",
      birthday: "1987-05-25",
      birthplace: "東京都",
      amaneActorId: 507,
      amaneHasImage: true,
    },
    "actor:bad": {
      id: "actor:bad",
      name: "Bad",
      aliases: [],
      updatedAt: 2,
      gender: "robot",
      height: -1,
      bust: "abc",
      cup: "X".repeat(20),
    },
  });

  assert.equal(parsed["actor:julia"].gender, "female");
  assert.equal(parsed["actor:julia"].height, 159);
  assert.equal(parsed["actor:julia"].cup, "J");
  assert.equal(parsed["actor:julia"].amaneActorId, 507);
  assert.equal(parsed["actor:julia"].amaneHasImage, true);
  assert.equal(parsed["actor:bad"].gender, undefined);
  assert.equal(parsed["actor:bad"].height, undefined);
  assert.equal(parsed["actor:bad"].bust, undefined);
  assert.equal(parsed["actor:bad"].cup, undefined);
});

test("hides only explicitly male profiles and formats available vitals", () => {
  assert.equal(actors.isActorBrowsable({ gender: "male" }), false);
  assert.equal(actors.isActorBrowsable({ gender: "female" }), true);
  assert.equal(actors.isActorBrowsable({}), true);

  assert.deepEqual(actors.buildActorProfileVitals({}), []);
  assert.deepEqual(actors.buildActorProfileVitals({
    height: 156,
    bust: 116,
    cup: "Q",
    waist: 59,
    hip: 84,
    birthday: "1986-07-18",
    birthplace: "東京都",
  }), [
    { key: "height", label: "身高", value: "156 cm" },
    { key: "bust", label: "胸围", value: "116 cm" },
    { key: "cup", label: "罩杯", value: "Q" },
    { key: "waist", label: "腰围", value: "59 cm" },
    { key: "hip", label: "臀围", value: "84 cm" },
    { key: "birthday", label: "生日", value: "1986-07-18" },
    { key: "birthplace", label: "出生地", value: "東京都" },
  ]);
});

test("calculates exact age and keeps the Amane vitals in one eight-cell fact row", () => {
  const now = new Date(2026, 9, 18);
  assert.equal(actors.calculateActorAge("1998-05-04", now), 28);
  assert.equal(actors.calculateActorAge("1998-10-19", now), 27);
  assert.equal(actors.calculateActorAge("1998-10-18", now), 28);
  assert.equal(actors.calculateActorAge("1998-02-30", now), null);
  assert.equal(actors.calculateActorAge("1998/05/04", now), null);
  assert.equal(actors.calculateActorAge("", now), null);

  assert.deepEqual(actors.buildActorProfileFacts({
    birthday: "1998-05-04",
    height: 150,
    bust: 89,
    cup: "G",
    waist: 54,
    hip: 83,
    birthplace: "東京都",
  }, now), [
    { key: "age", label: "年龄", value: "28 岁" },
    { key: "height", label: "身高", value: "150 cm" },
    { key: "bust", label: "胸围", value: "89 cm" },
    { key: "cup", label: "罩杯", value: "G" },
    { key: "waist", label: "腰围", value: "54 cm" },
    { key: "hip", label: "臀围", value: "83 cm" },
    { key: "birthday", label: "生日", value: "1998-05-04" },
    { key: "birthplace", label: "出生地", value: "東京都" },
  ]);
});

test("media scan cache preserves optional nfo actor hints and accepts old videos without them", () => {
  const base = {
    version: storage.mediaRootScanCacheVersion,
    videos: [{ id: "root|movie.mp4|1|1", name: "movie.mp4", relativePath: "movie.mp4", url: "/movie", size: 1, lastModified: 1, mediaRootId: "root", actorHints: { fileName: "movie.nfo", names: ["Actor"], status: "parsed" } }],
    subtitles: [],
    scannedFiles: 1,
    filteredSmallVideos: 0,
    metadata: { id: "global", name: "全局媒体库", videoCount: 1, scannedFiles: 1, updatedAt: 1, mediaRoots: [] },
    updatedAt: 1,
  };
  assert.deepEqual(storage.parseCachedMediaRootScan(JSON.stringify(base)).videos[0].actorHints.names, ["Actor"]);
  base.videos[0].actorHints.names = ["未知演员"];
  assert.deepEqual(storage.parseCachedMediaRootScan(JSON.stringify(base)).videos[0].actorHints, { fileName: "movie.nfo", names: [], status: "noActors" });
  delete base.videos[0].actorHints;
  assert.equal(storage.parseCachedMediaRootScan(JSON.stringify(base)).videos[0].actorHints, undefined);
});

test("video actor metadata resolver caches per identity and recomputes when a source changes", () => {
  const profiles = { actor1: { id: "actor1", name: "演员甲", aliases: [], updatedAt: 1 } };
  const tagDefinitions = { "演员甲": { key: "演员甲", label: "演员甲", updatedAt: 1 } };
  const overrides = {};
  const resolver = actors.createVideoActorMetadataResolver();
  const target = video("v1", { size: 1, lastModified: 1 });
  const identity = [profiles, tagDefinitions, overrides];

  const first = resolver({
    video: target,
    profiles,
    tagDefinitions,
    overrides,
    tags: ["演员甲"],
    identity,
  });
  assert.deepEqual(first.names, ["演员甲"]);

  // 同一份数据源与标签：命中缓存，返回同一对象引用
  const second = resolver({
    video: target,
    profiles,
    tagDefinitions,
    overrides,
    tags: ["演员甲"],
    identity,
  });
  assert.equal(second, first);

  // 标签不变、只有数据源换了引用：必须重算。
  // （这条断言紧跟在缓存命中之后：中间夹一次标签变化的话，标签键已经失效，
  //   即使身份比较写坏也能"碰巧"通过——drift check 就是这么发现漏测的。）
  const renamedProfiles = { "演员甲": { id: "演员甲", name: "演员乙", aliases: [{ key: "演员甲", label: "演员甲" }], updatedAt: 2 } };
  const withRenamedProfiles = resolver({
    video: target,
    profiles: renamedProfiles,
    tagDefinitions,
    overrides,
    tags: ["演员甲"],
    identity: [renamedProfiles, tagDefinitions, overrides],
  });
  assert.deepEqual(withRenamedProfiles.names, ["演员乙"]);
  assert.notEqual(withRenamedProfiles, second);

  // 标签变化：重新解析
  const withTagChange = resolver({
    video: target,
    profiles,
    tagDefinitions,
    overrides,
    tags: [],
    identity,
  });
  assert.deepEqual(withTagChange.names, []);
  assert.notEqual(withTagChange, first);

  // 数据源长度不同也不能误判成"同一份"（调用方少传一个数据源时必须重算）
  const shorterIdentity = resolver({
    video: target,
    profiles,
    tagDefinitions,
    overrides,
    tags: [],
    identity: [profiles],
  });
  assert.deepEqual(shorterIdentity.names, []);
  assert.notEqual(shorterIdentity, withTagChange);

  // 换回原数据源与原标签：缓存里存的是最后一次的身份，必须重新解析回原结果
  const backToOriginal = resolver({
    video: target,
    profiles,
    tagDefinitions,
    overrides,
    tags: ["演员甲"],
    identity,
  });
  assert.deepEqual(backToOriginal.names, ["演员甲"]);
  assert.notEqual(backToOriginal, withTagChange);
});
