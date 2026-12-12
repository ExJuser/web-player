import assert from "node:assert/strict";
import test from "node:test";

import { parseVideoNfoBytes } from "../src/actorNfoCore.mjs";
import { importTsModule } from "./importTsModule.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));
const uiState = await importTsModule(new URL("../src/playerUiState.ts", import.meta.url));
const studioDirector = await importTsModule(new URL("../src/videoStudioDirector.ts", import.meta.url));
const libraryBrowse = await importTsModule(new URL("../src/libraryBrowse.ts", import.meta.url));
const appRoute = await importTsModule(new URL("../src/appRoute.ts", import.meta.url));
const playlistSearch = await importTsModule(new URL("../src/playerPlaylistSearch.ts", import.meta.url));
const searchRecords = await importTsModule(new URL("../src/playlistSearchRecords.ts", import.meta.url));

test("parseVideoNfoBytes 提取 set/series、label、plot/outline 与 votes", () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<movie>
  <title>SONE-100</title>
  <studio>S1 NO.1 STYLE</studio>
  <label>S1 Premium</label>
  <set><name>时间停止企划</name></set>
  <plot>一段测试剧情简介。</plot>
  <votes>1,280</votes>
  <rating>4.6</rating>
</movie>`;
  const { metadata } = parseVideoNfoBytes(Buffer.from(xml, "utf8"), "SONE-100.nfo");
  assert.equal(metadata.status, "parsed");
  assert.equal(metadata.series, "时间停止企划");
  assert.equal(metadata.label, "S1 Premium");
  assert.equal(metadata.plot, "一段测试剧情简介。");
  assert.equal(metadata.votes, 1280);

  const fallbackXml = `<movie>
    <series>经典系列</series>
    <outline>概要兜底文案</outline>
    <votes>0</votes>
  </movie>`;
  const fallback = parseVideoNfoBytes(Buffer.from(fallbackXml, "utf8"), "fallback.nfo").metadata;
  assert.equal(fallback.series, "经典系列");
  assert.equal(fallback.plot, "概要兜底文案");
  assert.equal(fallback.votes, undefined);
});

test("parseVideoNfoMetadata 缓存校验保留 series/label/plot/votes", () => {
  const parsed = storage.parseVideoNfoMetadata({
    fileName: "SONE-100.nfo",
    status: "parsed",
    tags: ["中字"],
    genres: [],
    series: "时间停止企划",
    label: "S1 Premium",
    plot: "简介内容",
    votes: 326,
  });
  assert.deepEqual(parsed, {
    fileName: "SONE-100.nfo",
    status: "parsed",
    tags: ["中字"],
    genres: [],
    series: "时间停止企划",
    label: "S1 Premium",
    plot: "简介内容",
    votes: 326,
  });
});

test("createSeriesTitleByVideoId 优先使用 NFO 企划系列，缺失时回落目录名推断", () => {
  const titles = uiState.createSeriesTitleByVideoId([
    {
      id: "v1",
      name: "SONE-100.mp4",
      relativePath: "S1/SONE-100.mp4",
      nfoMetadata: { series: "时间停止企划" },
    },
    {
      id: "v2",
      name: "IPX-177.mp4",
      relativePath: "IdeaPocket/IPX-177.mp4",
    },
  ]);
  assert.equal(titles.get("v1"), "时间停止企划");
  assert.equal(titles.get("v2"), "IdeaPocket");
});

test("片库支持按子品牌单选筛选与统计，并支持按 NFO 系列聚合", () => {
  const videos = [
    {
      id: "v1",
      name: "SONE-100.mp4",
      relativePath: "A/SONE-100.mp4",
      mediaRootId: "r1",
      url: "/v1",
      size: 100,
      lastModified: 1,
      nfoMetadata: { fileName: "SONE-100.nfo", status: "parsed", tags: [], genres: [], label: "S1 Premium", series: "时间停止企划" },
    },
    {
      id: "v2",
      name: "IPX-177.mp4",
      relativePath: "B/IPX-177.mp4",
      mediaRootId: "r1",
      url: "/v2",
      size: 100,
      lastModified: 2,
      nfoMetadata: { fileName: "IPX-177.nfo", status: "parsed", tags: [], genres: [], label: "Tissue", series: "时间停止企划" },
    },
  ];
  const labelStore = studioDirector.buildVideoLabelStore(videos);
  const labelOptions = libraryBrowse.createLibraryLabelOptions(videos, labelStore);
  assert.equal(labelOptions.length, 2);

  const filters = {
    ...libraryBrowse.createDefaultLibraryFilters(),
    label: { key: studioDirector.normalizeLabelKey("S1 Premium"), label: "S1 Premium" },
  };
  const filtered = libraryBrowse.filterLibraryVideos(videos, filters, {
    tagsByVideoId: {},
    actorNamesByVideoId: {},
    studioByVideoId: {},
    labelByVideoId: labelStore,
    directorsByVideoId: {},
    progressStore: {},
    favoriteVideoIds: new Set(),
    ratings: {},
  });
  assert.deepEqual(filtered.map((v) => v.id), ["v1"]);
  assert.equal(libraryBrowse.getActiveLibraryFilterCount(filters), 1);
});

test("appRoute 支持 #/library?series= 解析与序列化", () => {
  const parsed = appRoute.parseAppRoute("#/library?series=%E6%97%B6%E9%97%B4%E5%81%9C%E6%AD%A2");
  assert.deepEqual(parsed, { kind: "library", seriesKey: "时间停止" });

  const serialized = appRoute.serializeAppRoute({ kind: "library", seriesKey: "时间停止", directorKey: "肉尊" });
  assert.equal(
    serialized,
    "#/library?director=%E8%82%89%E5%B0%8A&series=%E6%97%B6%E9%97%B4%E5%81%9C%E6%AD%A2",
  );
});

test("播放列表/片库搜索索引支持按子品牌命中", () => {
  const inputs = searchRecords.createPlaylistSearchRecordInputs({
    videos: [{ id: "v1", name: "SONE-100.mp4", relativePath: "S1/SONE-100.mp4" }],
    labelByVideoId: { v1: "S1 Premium" },
  });
  const cache = searchRecords.createStablePlaylistSearchRecords(inputs, { records: [], signature: "" });
  const docs = playlistSearch.createPlaylistSearchDocuments(cache.records);
  const result = playlistSearch.searchPlaylistVideos([{ id: "v1" }], docs, "Premium");
  assert.equal(result.videos.length, 1);
  assert.equal(result.matchesByVideoId.get("v1").reasons[0].field, "label");
  assert.equal(result.matchesByVideoId.get("v1").reasons[0].label, "子品牌");
});
