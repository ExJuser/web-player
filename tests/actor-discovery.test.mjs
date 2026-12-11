import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const discovery = await importTsModule(new URL("../src/actorDiscovery.ts", import.meta.url));

function createVideo(id) {
  return { id, name: `${id}.mp4`, relativePath: `${id}.mp4`, url: "", size: 1, lastModified: 1 };
}

function createActor(id, name, aliases, videoCount, latestModified, stats = {}, profile = {}, commonTags = []) {
  const videos = Array.from({ length: videoCount }, (_, index) => ({ video: createVideo(`${id}-${index}`) }));
  return {
    actor: {
      id,
      name,
      aliases: aliases.map((label) => ({ key: label.toLowerCase(), label })),
      ...profile,
    },
    videos,
    representativeVideo: videos[0]?.video ?? createVideo(`${id}-fallback`),
    latestModified,
    commonTags,
    stats: {
      playCount: stats.playCount ?? 0,
      totalPlayedSeconds: stats.totalPlayedSeconds ?? 0,
      emissionCount: stats.emissionCount ?? 0,
      lastWatchedAt: 0,
      unwatchedCount: stats.unwatchedCount ?? 0,
      completedCount: stats.completedCount ?? 0,
    },
  };
}

const fixedNow = new Date(2026, 11, 11);

const actors = [
  createActor("alice", "Alice", ["Alpha"], 1, 100, { playCount: 2, totalPlayedSeconds: 20, emissionCount: 3, unwatchedCount: 1 }, {
    cup: "E",
    height: 162,
    bust: 88,
    waist: 58,
    hip: 86,
    birthday: "2002-05-10",
    birthplace: "东京都",
  }, ["单体作品", "美腿"]),
  createActor("bob", "Bob", ["Bravo"], 5, 300, { playCount: 1, totalPlayedSeconds: 40, emissionCount: 2, unwatchedCount: 3 }, {
    cup: "G",
    height: 156,
    bust: 94,
    waist: 59,
    hip: 90,
    birthday: "1998-01-20",
  }, ["美腿", "巨乳"]),
  createActor("cara", "Cara", ["Charlie"], 3, 200, { playCount: 4, totalPlayedSeconds: 10, emissionCount: 1, unwatchedCount: 0, completedCount: 3 }, {
    cup: "C",
    height: 171,
    bust: 82,
    waist: 55,
    hip: 84,
    birthday: "1993-08-15",
  }, ["高挑"]),
  createActor("dora", "Dora", [], 2, 150, { playCount: 0, totalPlayedSeconds: 0, emissionCount: 0, unwatchedCount: 2 }, {}, ["单体作品"]),
];

function filterAndSort(overrides = {}) {
  return discovery.filterAndSortActors({
    actors,
    query: "",
    filters: discovery.defaultActorFilters,
    sort: "name",
    sortDirection: "asc",
    now: fixedNow,
    ...overrides,
  });
}

test("normalizes actor queries and matches aliases, birthplace, and common tags", () => {
  assert.deepEqual(filterAndSort({ query: " ＡＬＰＨＡ " }).map((entry) => entry.actor.id), ["alice"]);
  assert.deepEqual(filterAndSort({ query: "bob" }).map((entry) => entry.actor.id), ["bob"]);
  assert.deepEqual(filterAndSort({ query: "东京" }).map((entry) => entry.actor.id), ["alice"]);
  assert.deepEqual(filterAndSort({ query: "巨乳" }).map((entry) => entry.actor.id), ["bob"]);
});

test("sorts actor metrics in the requested direction without mutating the source array", () => {
  const originalOrder = actors.map((entry) => entry.actor.id);
  assert.deepEqual(filterAndSort({ sort: "count", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "cara", "dora", "alice"]);
  assert.deepEqual(filterAndSort({ sort: "unwatched", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "dora", "alice", "cara"]);
  assert.deepEqual(filterAndSort({ sort: "recent", sortDirection: "asc" }).map((entry) => entry.actor.id), ["alice", "dora", "cara", "bob"]);
  assert.deepEqual(filterAndSort({ sort: "playCount", sortDirection: "desc" }).map((entry) => entry.actor.id), ["cara", "alice", "bob", "dora"]);
  assert.deepEqual(filterAndSort({ sort: "duration", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "alice", "cara", "dora"]);
  assert.deepEqual(filterAndSort({ sort: "emissionCount", sortDirection: "desc" }).map((entry) => entry.actor.id), ["alice", "bob", "cara", "dora"]);
  assert.deepEqual(actors.map((entry) => entry.actor.id), originalOrder);
});

test("sorts by cup, height, and age while keeping missing profiles at the end in both directions", () => {
  assert.deepEqual(filterAndSort({ sort: "cup", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "alice", "cara", "dora"]);
  assert.deepEqual(filterAndSort({ sort: "cup", sortDirection: "asc" }).map((entry) => entry.actor.id), ["cara", "alice", "bob", "dora"]);

  assert.deepEqual(filterAndSort({ sort: "height", sortDirection: "desc" }).map((entry) => entry.actor.id), ["cara", "alice", "bob", "dora"]);
  assert.deepEqual(filterAndSort({ sort: "height", sortDirection: "asc" }).map((entry) => entry.actor.id), ["bob", "alice", "cara", "dora"]);

  assert.deepEqual(filterAndSort({ sort: "age", sortDirection: "asc" }).map((entry) => entry.actor.id), ["alice", "bob", "cara", "dora"]);
  assert.deepEqual(filterAndSort({ sort: "age", sortDirection: "desc" }).map((entry) => entry.actor.id), ["cara", "bob", "alice", "dora"]);
});

test("filters actors by cup, height, age, measurements, watch state, tags, minVideos, and profile presence", () => {
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, cups: ["E", "G"] } }).map((entry) => entry.actor.id),
    ["alice", "bob"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, heightRange: "160-165" } }).map((entry) => entry.actor.id),
    ["alice"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, ageRange: "23-26" } }).map((entry) => entry.actor.id),
    ["alice"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, bustRange: "90-94", waistRange: "57-60", hipRange: "90-94" } }).map((entry) => entry.actor.id),
    ["bob"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, watchState: "neverWatched" } }).map((entry) => entry.actor.id),
    ["dora"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, watchState: "allCompleted" } }).map((entry) => entry.actor.id),
    ["cara"],
  );
  assert.deepEqual(
    filterAndSort({
      filters: { ...discovery.defaultActorFilters, watchState: "hasFavorites" },
      favoriteVideoIds: new Set(["alice-0"]),
    }).map((entry) => entry.actor.id),
    ["alice"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, tags: ["美腿", "巨乳"] } }).map((entry) => entry.actor.id),
    ["bob"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, minVideos: 3 } }).map((entry) => entry.actor.id),
    ["bob", "cara"],
  );
  assert.deepEqual(
    filterAndSort({ filters: { ...discovery.defaultActorFilters, onlyWithProfile: true } }).map((entry) => entry.actor.id),
    ["alice", "bob", "cara"],
  );
});

test("builds actor facet counts and card body summaries", () => {
  const counts = discovery.buildActorFacetCounts(actors, {
    favoriteVideoIds: new Set(["alice-0"]),
    now: fixedNow,
  });
  assert.deepEqual(counts.cups.map((item) => [item.value, item.count]), [["C", 1], ["E", 1], ["G", 1]]);
  assert.equal(counts.withProfileCount, 3);
  assert.equal(counts.watchStates.hasUnwatched, 3);
  assert.equal(counts.watchStates.neverWatched, 1);
  assert.equal(counts.watchStates.allCompleted, 1);
  assert.equal(counts.watchStates.hasFavorites, 1);
  assert.equal(counts.minVideos[3], 2);
  assert.equal(counts.minVideos[5], 1);

  const summary = discovery.buildActorCardBodySummary(actors[0].actor, fixedNow);
  assert.equal(summary.cup, "E");
  assert.equal(summary.age, 24);
  assert.equal(summary.height, 162);
  assert.equal(summary.measurementsText, "B88 · W58 · H86");
  assert.equal(summary.birthplace, "东京都");
});

test("sorts actor videos for the detail picker and keeps unrated entries last", () => {
  const entries = [
    { video: { id: "a", name: "a.mp4", lastModified: 1, duration: 100 }, watched: "unwatched" },
    { video: { id: "b", name: "b.mp4", lastModified: 3, duration: 300 }, watched: "completed" },
    { video: { id: "c", name: "c.mp4", lastModified: 2, duration: 200 }, watched: "inProgress" },
  ];
  const ids = (sort, videoScores) => discovery.sortActorVideos(entries, sort, videoScores).map((entry) => entry.video.id);

  assert.deepEqual(ids("recent"), ["b", "c", "a"]);
  assert.deepEqual(ids("duration"), ["b", "c", "a"]);
  assert.deepEqual(ids("name"), ["a", "b", "c"]);
  assert.deepEqual(ids("rating", { a: 7.2, b: 9.5 }), ["b", "a", "c"]);
  assert.deepEqual(entries.map((entry) => entry.video.id), ["a", "b", "c"]);
});

test("finds an actor for the search shortcut by match strength before film count", () => {
  const pool = [
    createActor("many", "Alice Cooper", ["Ali"], 9, 100),
    createActor("exact", "Alice", [], 2, 100),
    createActor("partial", "Malice", [], 30, 100),
  ];
  assert.equal(discovery.findActorSearchMatch(pool, "alice")?.actorId, "exact");
  assert.equal(discovery.findActorSearchMatch(pool, "ali")?.actorId, "many");
  assert.equal(discovery.findActorSearchMatch(pool, "malice")?.actorId, "partial");
  assert.equal(discovery.findActorSearchMatch(pool, "不存在"), null);
  assert.equal(discovery.findActorSearchMatch(pool, "   ")?.actorId ?? null, null);
});
