import assert from "node:assert/strict";
import test from "node:test";

import { findMatchingNfoName, parseActorNfoBytes, parseVideoNfoBytes, parseVideoNfoReleaseDate } from "../src/actorNfoCore.mjs";

const encode = (value) => new TextEncoder().encode(value);

test("parses repeated actor names, filters non-actors, decodes entities, and deduplicates", () => {
  const result = parseActorNfoBytes(encode(`<?xml version="1.0"?>
    <movie>
      <actor><name>はやのうた</name><type>Actor</type></actor>
      <actor><name> Alice &amp; Bob </name></actor>
      <actor><name>はやのうた</name><type>actor</type></actor>
      <actor><name>未知演员</name></actor>
      <actor><name>导演</name><type>Director</type></actor>
    </movie>`), "movie.nfo");

  assert.deepEqual(result, { fileName: "movie.nfo", names: ["はやのうた", "Alice & Bob"], status: "parsed" });
});

test("rejects doctypes and reports malformed actor blocks", () => {
  assert.equal(parseActorNfoBytes(encode("<!DOCTYPE movie><movie />")).status, "invalid");
  assert.equal(parseActorNfoBytes(encode("<movie><actor><name>A</name></movie>")).status, "invalid");
});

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
