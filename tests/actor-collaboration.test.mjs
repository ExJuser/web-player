import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const collaboration = await importTsModule(new URL("../src/actorCollaboration.ts", import.meta.url));

const actor = (id, name, gender) => ({ id, name, gender, aliases: [], updatedAt: 1 });
const videoEntry = (id, lastModified, watched = "unwatched") => ({
  video: { id, name: `${id}.mp4`, relativePath: `${id}.mp4`, url: "", size: 1, lastModified },
  source: "nfo",
  watched,
  lastWatchedAt: null,
});
const insight = (id, name, gender, entries) => ({
  actor: actor(id, name, gender),
  videos: entries,
  latestModified: Math.max(...entries.map((entry) => entry.video.lastModified)),
  representativeVideo: entries[0].video,
  commonTags: [],
  stats: {},
});

test("records collaboration in both directions and never double-counts a repeated actor id", () => {
  const index = collaboration.createActorCollaborationIndex();
  collaboration.recordActorCollaboration(index, ["a", "a", "b", "b", "c"]);

  assert.equal(index.get("a").get("b"), 1);
  assert.equal(index.get("b").get("a"), 1);
  assert.equal(index.get("a").get("c"), 1);
  assert.equal(index.get("c").get("a"), 1);
  assert.equal(index.get("b").get("c"), 1);
  assert.equal(index.get("c").get("b"), 1);
  assert.equal(index.get("a").get("a"), undefined);

  collaboration.recordActorCollaboration(index, ["a"]);
  assert.equal(index.get("a").get("b"), 1);
});

test("summarizes shared films, unwatched counts, gender buckets and recency", () => {
  const index = collaboration.createActorCollaborationIndex();
  collaboration.recordActorCollaboration(index, ["a", "b", "c", "d", "e"]);

  const a = insight("a", "Actor A", "male", [
    videoEntry("v1", 10, "unwatched"),
    videoEntry("v2", 20, "inProgress"),
    videoEntry("v3", 30, "completed"),
  ]);
  const b = insight("b", "Actor B", "female", [videoEntry("v1", 10), videoEntry("v2", 20)]);
  const c = insight("c", "Actor C", "male", [videoEntry("v1", 10), videoEntry("v3", 30)]);
  const d = insight("d", "Actor D", "unknown", [videoEntry("v2", 20)]);
  const e = insight("e", "Actor E", "female", [videoEntry("v4", 40)]);
  const summary = collaboration.summarizeActorCollaborations({ actor: a, actors: [a, b, c, d, e], index });

  assert.ok(summary);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.femaleCount, 1);
  assert.equal(summary.maleCount, 1);
  assert.equal(summary.unknownCount, 1);
  assert.equal(summary.sharedVideoCount, 3);
  assert.deepEqual(summary.collaborators.map((entry) => entry.actor.id), ["c", "b", "d"]);
  assert.deepEqual(summary.collaborators.map((entry) => entry.sharedVideoIds.length), [2, 2, 1]);
  assert.equal(summary.collaborators[0].lastSharedModified, 30);
  assert.equal(summary.collaborators[0].sharedUnwatchedCount, 1);
  assert.equal(summary.collaborators[1].sharedUnwatchedCount, 1);
  assert.equal(summary.collaborators[2].sharedUnwatchedCount, 0);
  assert.equal(summary.collaborators[2].gender, "unknown");
});

test("normalizes legacy gender casing and empty profiles into the right bucket", () => {
  const index = collaboration.createActorCollaborationIndex();
  collaboration.recordActorCollaboration(index, ["a", "b"]);
  const a = insight("a", "A", undefined, [videoEntry("v1", 10)]);
  const b = insight("b", "B", "MALE", [videoEntry("v1", 10)]);
  const summary = collaboration.summarizeActorCollaborations({ actor: a, actors: [a, b], index });

  assert.ok(summary);
  assert.equal(summary.femaleCount, 0);
  assert.equal(summary.maleCount, 1);
  assert.equal(summary.unknownCount, 0);
});

test("returns null when an actor has no shared films and supports all three sorts", () => {
  const index = collaboration.createActorCollaborationIndex();
  collaboration.recordActorCollaboration(index, ["a", "b"]);
  const a = insight("a", "Zed", "female", [videoEntry("v1", 10)]);
  const b = insight("b", "Alpha", "male", [videoEntry("v1", 10)]);
  const solo = insight("solo", "Solo", "female", [videoEntry("v9", 10)]);
  assert.equal(collaboration.summarizeActorCollaborations({ actor: solo, actors: [a, b, solo], index }), null);

  const summary = collaboration.summarizeActorCollaborations({ actor: a, actors: [a, b], index });
  assert.ok(summary);
  assert.deepEqual(collaboration.sortActorCollaborators(summary.collaborators, "name").map((entry) => entry.actor.name), ["Alpha"]);
  assert.deepEqual(collaboration.sortActorCollaborators(summary.collaborators, "recent").map((entry) => entry.actor.name), ["Alpha"]);
  assert.deepEqual(collaboration.sortActorCollaborators(summary.collaborators, "count").map((entry) => entry.actor.name), ["Alpha"]);
});

test("summarizes director collaborations by normalized key, sorted by film count", () => {
  const a = insight("a", "Actor A", "female", [
    videoEntry("v1", 10, "unwatched"),
    videoEntry("v2", 20, "inProgress"),
    videoEntry("v3", 30, "unwatched"),
    videoEntry("v4", 40, "completed"),
  ]);
  const directorsByVideoId = {
    v1: ["肉尊(にくそん)"],
    v2: ["肉尊"],
    v3: ["キョウセイ"],
    // 同一部片重复写同一个导演（写法不同）只算一次合作。
    v4: ["キョウセイ", "キョウセイ(kyousei)"],
  };

  const summary = collaboration.summarizeActorDirectorCollaborations({ actor: a, directorsByVideoId });
  assert.ok(summary);
  assert.equal(summary.totalCount, 2);
  assert.equal(summary.sharedVideoCount, 4);
  // 部数相同时按最近同片降序：キョウセイ 的最后一部更新，所以排在前面。
  assert.deepEqual(summary.directors.map((director) => director.name), ["キョウセイ", "肉尊"]);
  assert.deepEqual(summary.directors.map((director) => director.sharedVideoIds.length), [2, 2]);
  assert.equal(summary.directors[0].key, "キョウセイ");
  assert.equal(summary.directors[0].lastSharedModified, 40);
  assert.equal(summary.directors[0].sharedUnwatchedCount, 1);
  assert.equal(summary.directors[1].sharedUnwatchedCount, 1);
});

test("prefers the most frequent director name and returns null without directors", () => {
  const a = insight("a", "Actor A", "female", [
    videoEntry("v1", 10),
    videoEntry("v2", 20),
    videoEntry("v3", 30),
  ]);
  const summary = collaboration.summarizeActorDirectorCollaborations({
    actor: a,
    directorsByVideoId: { v1: ["肉尊(にくそん)"], v2: ["肉尊"], v3: [] },
  });
  assert.ok(summary);
  assert.equal(summary.directors.length, 1);
  assert.equal(summary.directors[0].name, "肉尊");
  assert.equal(collaboration.summarizeActorDirectorCollaborations({ actor: a, directorsByVideoId: {} }), null);
  assert.equal(
    collaboration.summarizeActorDirectorCollaborations({ actor: a, directorsByVideoId: { v1: ["  "] } }),
    null,
  );
});
