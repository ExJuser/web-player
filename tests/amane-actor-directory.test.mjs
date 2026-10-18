import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const directory = await importTsModule(new URL("../src/amaneActorDirectory.ts", import.meta.url));

const profile = (id, name, { aliases = [], ...extra } = {}) => ({
  id,
  name,
  aliases: aliases.length
    ? aliases.map((label) => ({ key: label.normalize("NFKC").toLowerCase(), label }))
    : [{ key: name.normalize("NFKC").toLowerCase(), label: name }],
  updatedAt: 1,
  ...extra,
});

const record = (overrides = {}) => ({
  amaneId: 507,
  name: "JULIA",
  aliases: [],
  gender: "female",
  height: 159,
  bust: 101,
  waist: 55,
  hip: 84,
  cup: "J",
  birthday: "1987-05-25",
  birthplace: "東京都",
  hasImage: true,
  updatedAt: "2026-10-18T13:19:26.000Z",
  ...overrides,
});

test("fills gender, body measurements and Amane id when the name matches", () => {
  const profiles = { "actor:julia": profile("actor:julia", "JULIA") };
  const result = directory.mergeAmaneActorProfiles(profiles, [record()], { now: 100 });

  assert.equal(result.matchedCount, 1);
  assert.equal(result.updatedCount, 1);
  const merged = result.profiles["actor:julia"];
  assert.equal(merged.gender, "female");
  assert.equal(merged.height, 159);
  assert.equal(merged.bust, 101);
  assert.equal(merged.waist, 55);
  assert.equal(merged.hip, 84);
  assert.equal(merged.cup, "J");
  assert.equal(merged.birthday, "1987-05-25");
  assert.equal(merged.birthplace, "東京都");
  assert.equal(merged.amaneActorId, 507);
  assert.equal(merged.amaneHasImage, true);
  assert.equal(merged.updatedAt, 100);
  // 原对象不可变，调用方拿到的是一份新档案。
  assert.equal(profiles["actor:julia"].gender, undefined);
});

test("matches through an alias and appends new aliases without stealing another profile's key", () => {
  const profiles = {
    "actor:hitomi": profile("actor:hitomi", "田中瞳", { aliases: ["Hitomi"] }),
    "actor:other": profile("actor:other", "別人", { aliases: ["别人"] }),
  };
  const hitomi = record({
    amaneId: 583,
    name: "Hitomi",
    aliases: ["田中瞳", "別人", "Hitomi Tanaka"],
  });
  const result = directory.mergeAmaneActorProfiles(profiles, [hitomi], { now: 200 });
  const merged = result.profiles["actor:hitomi"];

  assert.equal(result.updatedCount, 1);
  assert.equal(merged.gender, "female");
  // Amane 的别名会补进本地档案，方便以后 NFO 换写法；但 "別人" 已被另一个档案占用，不能抢。
  assert.ok(merged.aliases.some((alias) => alias.label === "Hitomi Tanaka"));
  assert.ok(!merged.aliases.some((alias) => alias.label === "別人"));
  assert.deepEqual(result.profiles["actor:other"].aliases.map((alias) => alias.label), ["别人"]);
});

test("does not create profiles for Amane actors missing from the local library", () => {
  const profiles = { "actor:julia": profile("actor:julia", "JULIA") };
  const result = directory.mergeAmaneActorProfiles(profiles, [record({ amaneId: 1, name: "不认识的人" })], { now: 100 });

  assert.equal(result.matchedCount, 0);
  assert.equal(result.updatedCount, 0);
  assert.deepEqual(Object.keys(result.profiles), ["actor:julia"]);
});

test("skips ambiguous alias-only matches instead of merging two local profiles together", () => {
  const profiles = {
    "actor:a": profile("actor:a", "Alpha"),
    "actor:b": profile("actor:b", "Beta"),
  };
  const result = directory.mergeAmaneActorProfiles(
    profiles,
    [record({ name: "Gamma", aliases: ["Alpha", "Beta"] })],
    { now: 100 },
  );

  assert.equal(result.matchedCount, 0);
  assert.equal(result.updatedCount, 0);
  assert.deepEqual(result.profiles, profiles);
});

test("name match wins even when Amane lists a conflicting alias belonging to another actor", () => {
  const profiles = {
    "actor:a": profile("actor:a", "Alpha"),
    "actor:b": profile("actor:b", "Beta"),
  };
  const result = directory.mergeAmaneActorProfiles(
    profiles,
    [record({ name: "Alpha", aliases: ["Beta"] })],
    { now: 100 },
  );

  assert.equal(result.matchedCount, 1);
  assert.equal(result.profiles["actor:a"].gender, "female");
  assert.ok(!result.profiles["actor:a"].aliases.some((alias) => alias.label === "Beta"));
  assert.deepEqual(result.profiles["actor:b"].aliases.map((alias) => alias.label), ["Beta"]);
});

test("keeps existing values when Amane has no data and does not overwrite a known gender with unknown", () => {
  const profiles = {
    "actor:julia": profile("actor:julia", "JULIA", { gender: "female", height: 160 }),
  };
  const sparse = record({
    height: null,
    bust: null,
    waist: null,
    hip: null,
    cup: null,
    birthday: null,
    birthplace: null,
    gender: "unknown",
  });
  const result = directory.mergeAmaneActorProfiles(profiles, [sparse], { now: 300 });

  // 只有 amaneActorId 是新信息，其它字段保持本地值。
  assert.equal(result.updatedCount, 1);
  assert.equal(result.profiles["actor:julia"].gender, "female");
  assert.equal(result.profiles["actor:julia"].height, 160);
  assert.equal(result.profiles["actor:julia"].bust, undefined);
  assert.equal(result.profiles["actor:julia"].amaneActorId, 507);
});

test("tracks whether Amane has an avatar so the client only requests existing covers", () => {
  const profiles = { "actor:julia": profile("actor:julia", "JULIA") };
  const first = directory.mergeAmaneActorProfiles(profiles, [record({ hasImage: true })], { now: 100 });
  assert.equal(first.profiles["actor:julia"].amaneHasImage, true);

  const second = directory.mergeAmaneActorProfiles(first.profiles, [record({ hasImage: false })], { now: 200 });
  assert.equal(second.profiles["actor:julia"].amaneHasImage, false);
  assert.equal(second.profiles["actor:julia"].updatedAt, 200);
});

test("is idempotent: a second sync with the same data does not bump updatedAt", () => {
  const profiles = { "actor:julia": profile("actor:julia", "JULIA") };
  const first = directory.mergeAmaneActorProfiles(profiles, [record()], { now: 100 });
  const second = directory.mergeAmaneActorProfiles(first.profiles, [record()], { now: 200 });

  assert.equal(second.updatedCount, 0);
  assert.equal(second.profiles["actor:julia"].updatedAt, 100);
});

test("normalizes the server payload defensively", () => {
  const normalized = directory.normalizeAmaneActorRecord({
    amaneId: "12",
    name: "  Hitomi  ",
    aliases: ["Hitomi", "Hitomi", " "],
    gender: "female",
    height: "156",
    bust: 116,
    waist: 59,
    hip: 84,
    cup: "q",
    birthday: "1986-07-18",
    birthplace: "  ",
    updatedAt: "2026-10-18T00:00:00Z",
  });
  assert.equal(normalized.name, "Hitomi");
  assert.deepEqual(normalized.aliases, []);
  assert.equal(normalized.height, 156);
  assert.equal(normalized.cup, "Q");
  assert.equal(normalized.birthplace, null);
});
