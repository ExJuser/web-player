import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const usage = await importTsModule(new URL("../src/exploreUsage.ts", import.meta.url));

const day = (timestamp) => usage.createExploreUsageDateKey(timestamp);
const atNoon = (date) => new Date(`${date}T12:00:00`).getTime();

test("adds counters per day and keeps independent buckets", () => {
  const dayOne = atNoon("2026-10-01");
  const dayTwo = atNoon("2026-10-02");
  let store = usage.addExploreUsage({ version: 1, updatedAt: 0, days: {} }, "actorViewOpened", 1, dayOne);
  store = usage.addExploreUsage(store, "actorCardOpened", 2, dayOne);
  store = usage.addExploreUsage(store, "actorViewOpened", 1, dayTwo);

  assert.equal(store.days[day(dayOne)].counters.actorViewOpened, 1);
  assert.equal(store.days[day(dayOne)].counters.actorCardOpened, 2);
  assert.equal(store.days[day(dayTwo)].counters.actorViewOpened, 1);
  assert.equal(store.updatedAt, dayTwo);
});

test("ignores zero or negative amounts instead of creating empty days", () => {
  const store = usage.addExploreUsage({ version: 1, updatedAt: 0, days: {} }, "actorRandomOpened", 0, atNoon("2026-10-01"));
  assert.deepEqual(store.days, {});
});

test("trims history to the retention window", () => {
  let store = { version: 1, updatedAt: 0, days: {} };
  for (let index = 0; index < usage.exploreUsageRetentionDays + 5; index += 1) {
    const timestamp = new Date(2026, 0, 1 + index, 12).getTime();
    store = usage.addExploreUsage(store, "actorShuffle", 1, timestamp);
  }
  assert.equal(Object.keys(store.days).length, usage.exploreUsageRetentionDays);
  assert.ok(!(day(new Date(2026, 0, 1, 12).getTime()) in store.days));
});

test("summarizes only the requested window and counts active days truthfully", () => {
  const now = atNoon("2026-10-08");
  let store = { version: 1, updatedAt: 0, days: {} };
  store = usage.addExploreUsage(store, "actorViewOpened", 1, atNoon("2026-10-01"));
  store = usage.addExploreUsage(store, "actorCardOpened", 3, atNoon("2026-10-07"));
  store = usage.addExploreUsage(store, "actorVideoOpened", 2, atNoon("2026-10-07"));
  store = usage.addExploreUsage(store, "actorBatchAssignments", 1, atNoon("2026-10-08"));
  store = usage.addExploreUsage(store, "actorBatchVideos", 6, atNoon("2026-10-08"));
  store = usage.addExploreUsage(store, "actorShuffle", 9, atNoon("2026-09-20"));

  const week = usage.summarizeExploreUsage(store, now, 7);
  // 窗口是 10-02..10-08：10-01 与 09-20 都不算进来。
  assert.equal(week.activeDays, 2);
  assert.equal(week.viewOpened, 0);
  assert.equal(week.cardOpened, 3);
  assert.equal(week.videoOpened, 2);
  assert.equal(week.batchVideos, 6);
  assert.equal(week.shuffleCount, 0);

  const month = usage.summarizeExploreUsage(store, now, 30);
  assert.equal(month.viewOpened, 1);
  assert.equal(month.shuffleCount, 9);
});

test("rejects malformed stored data and unknown kinds", () => {
  const parsed = usage.parseExploreUsageStore({
    updatedAt: "bad",
    days: {
      "2026-10-01": { counters: { actorViewOpened: 2, notAKind: 5 } },
      "not-a-date": { counters: { actorViewOpened: 1 } },
      "2026-10-02": { counters: "oops" },
    },
  });
  assert.equal(parsed.updatedAt, 0);
  assert.deepEqual(Object.keys(parsed.days).sort(), ["2026-10-01", "2026-10-02"]);
  assert.equal(parsed.days["2026-10-01"].counters.actorViewOpened, 2);
  assert.equal(parsed.days["2026-10-01"].counters.actorCardOpened, 0);
  assert.equal(parsed.days["2026-10-02"].counters.actorViewOpened, 0);
});

test("reads, writes, and clears through a storage shim", () => {
  const memory = new Map();
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  };
  usage.writeExploreUsageStore(usage.addExploreUsage({ version: 1, updatedAt: 0, days: {} }, "actorViewOpened", 1, atNoon("2026-10-01")), storage);
  const read = usage.readExploreUsageStore(storage);
  assert.equal(read.days["2026-10-01"].counters.actorViewOpened, 1);
  assert.equal(usage.getExploreUsageCacheInfo(read).entries, 1);

  usage.clearExploreUsage(storage);
  assert.equal(usage.readExploreUsageStore(storage).days["2026-10-01"], undefined);
});
