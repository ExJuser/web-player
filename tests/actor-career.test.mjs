import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const career = await importTsModule(new URL("../src/actorCareer.ts", import.meta.url));

const entry = (id, options = {}) => ({
  video: {
    id,
    name: `${id}.mp4`,
    relativePath: `${id}.mp4`,
    url: "",
    size: 1,
    lastModified: 1,
    ...(options.releaseDate
      ? { nfoMetadata: { fileName: `${id}.nfo`, status: "parsed", tags: [], genres: [], releaseDate: options.releaseDate } }
      : {}),
    ...(options.duration ? { duration: options.duration } : {}),
  },
  source: "nfo",
  watched: "unwatched",
  lastWatchedAt: null,
});
const release = (year, month = 6, day = 1) => ({ value: `${year}-06-01`, sortKey: year * 10000 + month * 100 + day, precision: "day", source: "releasedate" });

test("buckets release years, fills the gaps and reports date coverage", () => {
  const summary = career.buildActorCareer([
    entry("a", { releaseDate: release(2019) }),
    entry("b", { releaseDate: release(2019) }),
    entry("c", { releaseDate: release(2022) }),
    entry("d"),
  ]);
  assert.deepEqual(summary.years, [
    { year: 2019, count: 2 },
    { year: 2020, count: 0 },
    { year: 2021, count: 0 },
    { year: 2022, count: 1 },
  ]);
  assert.equal(summary.firstYear, 2019);
  assert.equal(summary.lastYear, 2022);
  assert.equal(summary.spanYears, 4);
  assert.equal(summary.datedCount, 3);
  assert.equal(summary.undatedCount, 1);
});

test("returns no year buckets when nothing has a release date", () => {
  const summary = career.buildActorCareer([entry("a"), entry("b")]);
  assert.deepEqual(summary.years, []);
  assert.equal(summary.firstYear, null);
  assert.equal(summary.spanYears, 0);
  assert.equal(summary.activeYearCount, 0);
  assert.equal(summary.peakYear, null);
  assert.equal(summary.peakCount, 0);
  assert.equal(summary.averageYearlyCount, null);
  assert.equal(summary.undatedCount, 2);
});

test("derives peak year, average yearly output and empty-year count from the buckets", () => {
  const summary = career.buildActorCareer([
    entry("a", { releaseDate: release(2024) }),
    entry("b", { releaseDate: release(2026) }),
    entry("c", { releaseDate: release(2026) }),
  ]);
  assert.equal(summary.activeYearCount, 2);
  assert.equal(summary.spanYears, 3);
  assert.equal(summary.peakYear, 2026);
  assert.equal(summary.peakCount, 2);
  assert.equal(summary.averageYearlyCount, 1);
  assert.equal(summary.totalDurationSeconds, null);
});

test("breaks peak ties toward the later year", () => {
  const summary = career.buildActorCareer([
    entry("a", { releaseDate: release(2020) }),
    entry("b", { releaseDate: release(2021) }),
  ]);
  assert.equal(summary.peakYear, 2021);
  assert.equal(summary.peakCount, 1);
  assert.equal(summary.averageYearlyCount, 1);
});

test("keeps the peak year answerable when the span is too wide to bucket", () => {
  const summary = career.buildActorCareer([
    entry("a", { releaseDate: release(1950) }),
    entry("b", { releaseDate: release(1950) }),
    entry("c", { releaseDate: release(2060) }),
  ]);
  assert.deepEqual(summary.years, []);
  assert.equal(summary.spanYears, 111);
  assert.equal(summary.activeYearCount, 2);
  assert.equal(summary.peakYear, 1950);
  assert.equal(summary.peakCount, 2);
});

test("sums only the durations it actually probed", () => {
  const summary = career.buildActorCareer([
    entry("a", { duration: 3600 }),
    entry("b", { duration: 5400 }),
    entry("c"),
  ]);
  assert.equal(summary.timedCount, 2);
  assert.equal(summary.totalDurationSeconds, 9000);
});

test("ranks studio and director preferences by film count with normalized keys", () => {
  const summary = career.buildActorCareer(
    [entry("a"), entry("b"), entry("c"), entry("d")],
    {
      studiosByVideoId: {
        a: "MOODYZ",
        b: "MOODYZ",
        c: "PRESTIGE,プレステージ",
        d: "PRESTIGE,プレステージ",
      },
      directorsByVideoId: {
        a: ["肉尊"],
        b: ["肉尊(にくそん)"],
        c: ["キョウセイ"],
        d: ["肉尊", "キョウセイ"],
      },
    },
  );
  // key 是归一化后的（小写、去标点），展示名另存在 label 上。
  assert.deepEqual(summary.topStudios.map((studio) => [studio.key, studio.label, studio.count]), [
    ["moodyz", "MOODYZ", 2],
    ["prestige", "PRESTIGE,プレステージ", 2],
  ]);
  assert.deepEqual(summary.topDirectors.map((director) => [director.label, director.count]), [
    ["肉尊", 3],
    ["キョウセイ", 2],
  ]);
});

test("caps preference lists and prefers the shorter label on ties", () => {
  const summary = career.buildActorCareer(
    [entry("a"), entry("b")],
    { directorsByVideoId: { a: ["肉尊(にくそん)"], b: ["肉尊"] } },
    { preferenceLimit: 1 },
  );
  assert.equal(summary.topDirectors.length, 1);
  assert.equal(summary.topDirectors[0].label, "肉尊");
  assert.equal(summary.topDirectors[0].count, 2);
});

test("averages scores and durations from the live stores, ignoring missing values", () => {
  const summary = career.buildActorCareer(
    [entry("a", { duration: 3600 }), entry("b", { duration: 5400 }), entry("c")],
    { scoreByVideoId: { a: 8.8, b: 7.2 } },
  );
  assert.equal(summary.scoredCount, 2);
  assert.equal(summary.averageScore, 8);
  assert.equal(summary.timedCount, 2);
  assert.equal(summary.averageDurationSeconds, 4500);
});

test("falls back to the nfo rating when no derived score exists", () => {
  const rated = entry("a");
  rated.video.nfoMetadata = { fileName: "a.nfo", status: "parsed", tags: [], genres: [], rating: 4.42 };
  const summary = career.buildActorCareer([rated]);
  assert.equal(summary.scoredCount, 1);
  assert.equal(summary.averageScore, 8.8);
});
