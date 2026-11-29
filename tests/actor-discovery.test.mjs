import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const discovery = await importTsModule(new URL("../src/actorDiscovery.ts", import.meta.url));

function createVideo(id) {
  return { id, name: `${id}.mp4`, relativePath: `${id}.mp4`, url: "", size: 1, lastModified: 1 };
}

function createActor(id, name, aliases, videoCount, latestModified, stats = {}) {
  const videos = Array.from({ length: videoCount }, (_, index) => ({ video: createVideo(`${id}-${index}`) }));
  return {
    actor: { id, name, aliases: aliases.map((label) => ({ key: label.toLowerCase(), label })) },
    videos,
    representativeVideo: videos[0]?.video ?? createVideo(`${id}-fallback`),
    latestModified,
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

const actors = [
  createActor("alice", "Alice", ["Alpha"], 1, 100, { playCount: 2, totalPlayedSeconds: 20, emissionCount: 3 }),
  createActor("bob", "Bob", ["Bravo"], 3, 300, { playCount: 1, totalPlayedSeconds: 40, emissionCount: 2 }),
  createActor("cara", "Cara", ["Charlie"], 2, 200, { playCount: 4, totalPlayedSeconds: 10, emissionCount: 1 }),
];

function filterAndSort(overrides = {}) {
  return discovery.filterAndSortActors({
    actors,
    discoveryBatch: 0,
    discoveryDateKey: "2026-08-09",
    discoveryScope: "all",
    query: "",
    recentActorIds: [],
    sort: "name",
    sortDirection: "asc",
    ...overrides,
  });
}

test("normalizes actor queries and matches aliases", () => {
  assert.deepEqual(filterAndSort({ query: " ＡＬＰＨＡ " }).map((entry) => entry.actor.id), ["alice"]);
  assert.deepEqual(filterAndSort({ query: "bob" }).map((entry) => entry.actor.id), ["bob"]);
});

test("sorts actor metrics in the requested direction without mutating the source array", () => {
  const originalOrder = actors.map((entry) => entry.actor.id);
  assert.deepEqual(filterAndSort({ sort: "count", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "cara", "alice"]);
  assert.deepEqual(filterAndSort({ sort: "recent", sortDirection: "asc" }).map((entry) => entry.actor.id), ["alice", "cara", "bob"]);
  assert.deepEqual(filterAndSort({ sort: "playCount", sortDirection: "desc" }).map((entry) => entry.actor.id), ["cara", "alice", "bob"]);
  assert.deepEqual(filterAndSort({ sort: "duration", sortDirection: "desc" }).map((entry) => entry.actor.id), ["bob", "alice", "cara"]);
  assert.deepEqual(filterAndSort({ sort: "emissionCount", sortDirection: "desc" }).map((entry) => entry.actor.id), ["alice", "bob", "cara"]);
  assert.deepEqual(actors.map((entry) => entry.actor.id), originalOrder);
});

test("explore sorting lowers otherwise equivalent recently shown actors", () => {
  const equalActors = [
    createActor("seen", "Seen", [], 1, 100),
    createActor("unseen", "Unseen", [], 1, 100),
  ];
  const result = filterAndSort({ actors: equalActors, recentActorIds: ["seen"], sort: "explore" });
  assert.deepEqual(result.map((entry) => entry.actor.id), ["unseen", "seen"]);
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
  // 评分为 10 分制站点评分；未评分排在已评分之后，而不是被当成 0 分混进低分片里。
  assert.deepEqual(ids("rating", { a: 7.2, b: 9.5 }), ["b", "a", "c"]);
  assert.deepEqual(entries.map((entry) => entry.video.id), ["a", "b", "c"]);
});

test("explore sorting keeps already shown actors behind unseen ones even when they have more films", () => {
  const pool = [
    createActor("seen-big", "Seen Big", [], 10, 100, { playCount: 5 }),
    createActor("unseen-small", "Unseen Small", [], 1, 100, { playCount: 0 }),
  ];
  const result = filterAndSort({ actors: pool, recentActorIds: ["seen-big"], sort: "explore" });
  assert.deepEqual(result.map((entry) => entry.actor.id), ["unseen-small", "seen-big"]);
});

test("explore sorting prefers actors with a higher share of unwatched films", () => {
  const pool = [
    createActor("all-watched", "All Watched", [], 5, 100, { playCount: 5, unwatchedCount: 0 }),
    createActor("has-unwatched", "Has Unwatched", [], 5, 100, { playCount: 5, unwatchedCount: 5 }),
  ];
  const result = filterAndSort({ actors: pool, sort: "explore" });
  assert.equal(result[0].actor.id, "has-unwatched");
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

test("cover selection avoids recently used videos when alternatives exist", () => {  const actor = createActor("star", "Star", [], 3, 100);
  const first = actor.videos[0].video;
  const selected = discovery.selectActorCoverVideo(actor, "seed", [first.id]);
  assert.notEqual(selected.id, first.id);

  const selectedAfterAllSeen = discovery.selectActorCoverVideo(actor, "seed", actor.videos.map(({ video }) => video.id));
  assert.notEqual(selectedAfterAllSeen.id, first.id);
});
