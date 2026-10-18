import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const batch = await importTsModule(new URL("../src/actorBatchAssign.ts", import.meta.url));

const starProfile = { "actor:star": { id: "actor:star", name: "Star", aliases: [{ key: "star", label: "Star" }], updatedAt: 1 } };

test("assigns one actor to every selected video and preserves unrelated overrides", () => {
  const result = batch.buildBatchActorAssignment({
    videoIds: ["one", "two", "one"],
    profiles: starProfile,
    overrides: { other: { actorIds: ["actor:other"], updatedAt: 1 } },
    actorIds: ["actor:star"],
    now: 50,
  });

  assert.deepEqual(result.assignedVideoIds, ["one", "two"]);
  assert.deepEqual(result.overrides.one, { actorIds: ["actor:star"], updatedAt: 50 });
  assert.deepEqual(result.overrides.two, { actorIds: ["actor:star"], updatedAt: 50 });
  assert.deepEqual(result.overrides.other, { actorIds: ["actor:other"], updatedAt: 1 });
  assert.equal(result.profiles, starProfile);
});

test("creates a new actor profile and assigns it in the same write", () => {
  const result = batch.buildBatchActorAssignment({
    videoIds: ["one"],
    profiles: starProfile,
    overrides: {},
    actorIds: [],
    newActorName: "  New Face  ",
    now: 60,
  });

  assert.equal(result.assignedVideoIds.length, 1);
  const newActorId = result.actorIds[0];
  assert.equal(result.profiles[newActorId].name, "New Face");
  assert.deepEqual(result.overrides.one.actorIds, [newActorId]);
});

test("drops unknown actor ids and refuses to write an empty manual list", () => {
  const result = batch.buildBatchActorAssignment({
    videoIds: ["one"],
    profiles: starProfile,
    overrides: { kept: { actorIds: ["actor:star"], updatedAt: 1 } },
    actorIds: ["actor:missing"],
    now: 70,
  });

  assert.deepEqual(result.assignedVideoIds, []);
  assert.deepEqual(result.overrides.kept, { actorIds: ["actor:star"], updatedAt: 1 });
  assert.equal(result.overrides.one, undefined);
});

test("does not mutate the input stores", () => {
  const overrides = {};
  const profiles = { ...starProfile };
  batch.buildBatchActorAssignment({
    videoIds: ["one"],
    profiles,
    overrides,
    actorIds: ["actor:star"],
    now: 80,
  });
  assert.deepEqual(overrides, {});
  assert.equal(profiles["actor:star"].name, "Star");
});
