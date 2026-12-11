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

// 系列 / 子品牌 / 简介 / 评分人数：都是"有值才写进 metadata"，界面靠缺失判断没刮到。
test("parses series from set or series, plus label, plot and votes", () => {
  const standard = parseVideoNfoBytes(encode(`<movie>
    <set><name>奥様の午後</name></set>
    <label>MOODYZ</label>
    <plot>第一段&#10;第二段</plot>
    <votes>1,234</votes>
  </movie>`), "movie.nfo");
  assert.equal(standard.metadata.series, "奥様の午後");
  assert.equal(standard.metadata.label, "MOODYZ");
  assert.equal(standard.metadata.plot, "第一段\n第二段");
  assert.equal(standard.metadata.votes, 1234);

  // `<set>` 允许属性与纯文本写法；文本里的内联标签要被剥掉。
  const plainSet = parseVideoNfoBytes(encode(`<movie><set id="1"><name> <![CDATA[ 痴女 系列 ]]> </name></set></movie>`), "movie.nfo");
  assert.equal(plainSet.metadata.series, "痴女 系列");
  const textSet = parseVideoNfoBytes(encode(`<movie><set>  <b>系列</b>B </set></movie>`), "movie.nfo");
  assert.equal(textSet.metadata.series, "系列B");

  // 没有 `<set>` 时回落 `<series>`；两个都没有就不写这个字段。
  const seriesOnly = parseVideoNfoBytes(encode(`<movie><series>系列C</series></movie>`), "movie.nfo");
  assert.equal(seriesOnly.metadata.series, "系列C");
  const none = parseVideoNfoBytes(encode(`<movie><tag>剧情</tag></movie>`), "movie.nfo");
  assert.equal("series" in none.metadata, false);
  assert.equal("label" in none.metadata, false);
  assert.equal("plot" in none.metadata, false);
  assert.equal("votes" in none.metadata, false);
});

test("plot falls back to outline and truncates, votes rejects non-positive values", () => {
  const outlineOnly = parseVideoNfoBytes(encode(`<movie><outline>只有大纲</outline></movie>`), "movie.nfo");
  assert.equal(outlineOnly.metadata.plot, "只有大纲");

  // `<plot>` 优先于 `<outline>`。
  const both = parseVideoNfoBytes(encode(`<movie><plot>正文</plot><outline>大纲</outline></movie>`), "movie.nfo");
  assert.equal(both.metadata.plot, "正文");

  // 超长简介按上限截断，并以省略号结尾（避免整篇日志塞进扫描缓存）。
  const longPlot = "长".repeat(4100);
  const truncated = parseVideoNfoBytes(encode(`<movie><plot>${longPlot}</plot></movie>`), "movie.nfo");
  assert.equal(truncated.metadata.plot.length, 4000);
  assert.equal(truncated.metadata.plot.endsWith("…"), true);

  // 0 与非法值按缺失处理，不把"没人评分"显示成 0 人。
  assert.equal("votes" in parseVideoNfoBytes(encode(`<movie><votes>0</votes></movie>`), "movie.nfo").metadata, false);
  assert.equal("votes" in parseVideoNfoBytes(encode(`<movie><votes>abc</votes></movie>`), "movie.nfo").metadata, false);
  assert.equal(parseVideoNfoBytes(encode(`<movie><votes> 88 </votes></movie>`), "movie.nfo").metadata.votes, 88);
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
