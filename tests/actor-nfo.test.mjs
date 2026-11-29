import assert from "node:assert/strict";
import test from "node:test";

import { findMatchingNfoName, parseVideoNfoBytes, parseVideoNfoReleaseDate } from "../src/actorNfoCore.mjs";

const encode = (value) => new TextEncoder().encode(value);

test("matches only same-basename nfo files without case sensitivity", () => {
  assert.equal(findMatchingNfoName("Movie.MKV", ["movie.NFO", "other.nfo"]), "movie.NFO");
  assert.equal(findMatchingNfoName("Movie.MKV", ["other.nfo"]), null);
});

test("parses nfo tags, genres, and prioritized release dates in one projection", () => {
  const result = parseVideoNfoBytes(encode(`<movie>
    <tag>Action</tag><tag>Ａｃｔｉｏｎ</tag><genre>剧情/爱情</genre>
    <actor><name>Actor A</name><tag>演员内部标签</tag></actor>
    <releasedate>2025-02-29</releasedate><release>2025/12</release><year>2024</year>
  </movie>`), "movie.nfo");

  assert.deepEqual(result.actorHints, { fileName: "movie.nfo", names: ["Actor A"], status: "parsed" });
  assert.deepEqual(result.metadata, {
    fileName: "movie.nfo",
    status: "parsed",
    tags: ["Action"],
    genres: ["剧情/爱情"],
    releaseDate: { value: "2025-12", sortKey: 20251201, precision: "month", source: "release" },
  });
});

test("keeps the scraped site rating and critic rating as raw values", () => {
  const parsed = parseVideoNfoBytes(encode(`<movie>
    <rating>4.42</rating><criticrating>44</criticrating>
  </movie>`), "movie.nfo");

  assert.equal(parsed.metadata.rating, 4.42);
  assert.equal(parsed.metadata.criticRating, 44);

  // 只有 criticrating 时 rating 不凭空出现，换算成 10 分制由 src/videoScore.ts 负责。
  const onlyCritic = parseVideoNfoBytes(encode(`<movie><criticrating>44</criticrating></movie>`), "movie.nfo");
  assert.equal("rating" in onlyCritic.metadata, false);
  assert.equal(onlyCritic.metadata.criticRating, 44);

  // 非数字按缺失处理，整条 metadata 不因此变 null。
  const invalid = parseVideoNfoBytes(encode(`<movie><rating>abc</rating><tag>剧情</tag></movie>`), "movie.nfo");
  assert.equal("rating" in invalid.metadata, false);
  assert.deepEqual(invalid.metadata.tags, ["剧情"]);
});

test("keeps studio, maker fallback and directors as raw values", () => {
  const withStudio = parseVideoNfoBytes(encode(`<movie>
    <studio>MOODYZ</studio><maker>マドンナ</maker>
    <director>肉尊</director><director>キョウセイ</director>
  </movie>`), "movie.nfo");
  // studio 优先，maker 只在 studio 缺失时兜底。
  assert.equal(withStudio.metadata.studio, "MOODYZ");
  assert.deepEqual(withStudio.metadata.directors, ["肉尊", "キョウセイ"]);

  const makerOnly = parseVideoNfoBytes(encode(`<movie><maker>カリビアンコム</maker></movie>`), "movie.nfo");
  assert.equal(makerOnly.metadata.studio, "カリビアンコム");

  // 都没有时不写这两个字段，界面靠缺失判断"没刮到"。
  const none = parseVideoNfoBytes(encode(`<movie><tag>剧情</tag></movie>`), "movie.nfo");
  assert.equal("studio" in none.metadata, false);
  assert.equal("directors" in none.metadata, false);
});

test("strictly validates release dates without Date.parse", () => {
  assert.equal(parseVideoNfoReleaseDate("2025-02-29", "releasedate"), undefined);
  assert.deepEqual(parseVideoNfoReleaseDate("2024/2/29", "releasedate"), {
    value: "2024-02-29",
    sortKey: 20240229,
    precision: "day",
    source: "releasedate",
  });
  assert.deepEqual(parseVideoNfoReleaseDate("2026-08-30T00:00:00", "premiered"), {
    value: "2026-08-30",
    sortKey: 20260830,
    precision: "day",
    source: "premiered",
  });
});
