import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const browse = await importTsModule(new URL("../src/libraryBrowse.ts", import.meta.url));

const createVideo = (overrides = {}) => ({
  id: overrides.id ?? "root|v.mp4|1|1",
  name: overrides.name ?? "v.mp4",
  relativePath: overrides.relativePath ?? "系列A/v.mp4",
  url: "/video",
  size: overrides.size ?? 100,
  lastModified: overrides.lastModified ?? 1,
  mediaRootId: overrides.mediaRootId ?? "root-a",
  ...overrides,
});

const videos = [
  createVideo({ id: "a", name: "A-001.mp4", relativePath: "A/A-001.mp4", mediaRootId: "root-a" }),
  createVideo({
    id: "b",
    name: "B-002.mp4",
    relativePath: "B/B-002.mp4",
    mediaRootId: "root-b",
    nfoMetadata: { fileName: "B-002.nfo", status: "parsed", tags: [], genres: [], releaseDate: { value: "2024-05-01", sortKey: 20240501, precision: "day", source: "premiered" } },
  }),
  createVideo({
    id: "c",
    name: "C-003.mp4",
    relativePath: "C/C-003.mp4",
    mediaRootId: "root-a",
    nfoMetadata: { fileName: "C-003.nfo", status: "invalid", tags: [], genres: [] },
  }),
];

const context = {
  tagsByVideoId: {
    a: ["中文字幕", "剧情"],
    b: ["中文 字幕", "喜剧"],
    c: ["剧情"],
  },
  actorNamesByVideoId: {
    a: ["演员甲"],
    b: ["演员乙"],
    c: ["演员甲", "演员乙"],
  },
  progressStore: {
    a: { currentTime: 30, duration: 100, updatedAt: 1, completed: false },
    b: { currentTime: 100, duration: 100, updatedAt: 2, completed: true },
  },
  favoriteVideoIds: new Set(["a", "c"]),
  ratings: { a: 5, b: 2, c: 8 },
};

const baseFilters = browse.createDefaultLibraryFilters();

test("默认筛选返回全部影片", () => {
  const result = browse.filterLibraryVideos(videos, baseFilters, context);
  assert.deepEqual(result.map((video) => video.id), ["a", "b", "c"]);
});

test("按媒体库、收藏、观看状态分别筛选", () => {
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, mediaRootId: "root-b" }, context).map((video) => video.id),
    ["b"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, favoritesOnly: true }, context).map((video) => video.id),
    ["a", "c"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, watch: "unwatched" }, context).map((video) => video.id),
    ["c"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, watch: "inProgress" }, context).map((video) => video.id),
    ["a"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, watch: "completed" }, context).map((video) => video.id),
    ["b"],
  );
});

test("观看状态口径：没有进度是未看，completed 是看完，其余是在看", () => {
  assert.equal(browse.getLibraryWatchState(undefined), "unwatched");
  assert.equal(browse.getLibraryWatchState({ currentTime: 0, duration: 10, updatedAt: 1, completed: false }), "inProgress");
  assert.equal(browse.getLibraryWatchState({ currentTime: 10, duration: 10, updatedAt: 1, completed: true }), "completed");
});

test("刮削状态区分已刮削、未刮削和 NFO 异常", () => {
  assert.equal(browse.getLibraryScrapeState(videos[0]), "unscraped");
  assert.equal(browse.getLibraryScrapeState(videos[1]), "scraped");
  assert.equal(browse.getLibraryScrapeState(videos[2]), "invalid");
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, scrape: "scraped" }, context).map((video) => video.id),
    ["b"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, scrape: "invalid" }, context).map((video) => video.id),
    ["c"],
  );
});

test("评分筛选包含仅已评分与阈值", () => {
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, rating: "rated" }, context).map((video) => video.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, rating: "atLeast4" }, context).map((video) => video.id),
    ["a", "c"],
  );
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, rating: "atLeast5" }, context).map((video) => video.id),
    ["a", "c"],
  );
});

test("标签筛选按归一化 key 同时满足（空格/全角不造成重复身份）", () => {
  const tag = { key: browse.createLibraryTagOptions(videos, context.tagsByVideoId).find((item) => item.label === "中文字幕").key, label: "中文字幕" };
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, tags: [tag] }, context).map((video) => video.id),
    ["a", "b"],
  );
  const comedy = browse.createLibraryTagOptions(videos, context.tagsByVideoId).find((item) => item.label === "喜剧");
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, tags: [tag, comedy] }, context).map((video) => video.id),
    ["b"],
  );
});

test("演员筛选按归一化姓名命中，支持多演员影片", () => {
  const actor = browse.createLibraryActorOptions(videos, context.actorNamesByVideoId).find((item) => item.label === "演员乙");
  assert.deepEqual(
    browse.filterLibraryVideos(videos, { ...baseFilters, actor }, context).map((video) => video.id),
    ["b", "c"],
  );
});

test("标签/演员筛选项按出现次数排序并给出计数", () => {
  const tagOptions = browse.createLibraryTagOptions(videos, context.tagsByVideoId);
  assert.deepEqual(tagOptions.map((item) => [item.label, item.count]), [["剧情", 2], ["中文字幕", 2], ["喜剧", 1]]);
  const actorOptions = browse.createLibraryActorOptions(videos, context.actorNamesByVideoId);
  assert.deepEqual(actorOptions.map((item) => [item.label, item.count]), [["演员甲", 2], ["演员乙", 2]]);
});

test("排序复用播放列表口径：文件名、修改时间与发行日期", () => {
  const sortContext = {
    statsStore: {},
    primaryActorNameByVideoId: new Map(),
    ratings: context.ratings,
  };
  assert.deepEqual(
    browse.sortLibraryVideos(videos, "name", false, sortContext).map((video) => video.id),
    ["a", "b", "c"],
  );
  const newestFirst = [videos[0], { ...videos[1], lastModified: 999 }, videos[2]];
  assert.deepEqual(
    browse.sortLibraryVideos(newestFirst, "modified", false, sortContext).map((video) => video.id),
    ["b", "a", "c"],
  );
  assert.deepEqual(
    browse.sortLibraryVideos(videos, "releaseDate", false, sortContext).map((video) => video.id),
    ["b", "a", "c"],
  );
});

test("分页夹住页码并给出起止序号", () => {
  const page = browse.paginateLibraryVideos(videos, 2, 2);
  assert.deepEqual(page.items.map((video) => video.id), ["c"]);
  assert.equal(page.page, 2);
  assert.equal(page.pageCount, 2);
  assert.equal(page.startIndex, 2);
  assert.equal(page.endIndex, 3);
  assert.equal(page.total, 3);

  const clamped = browse.paginateLibraryVideos(videos, 99, 2);
  assert.equal(clamped.page, 2);
  assert.equal(browse.paginateLibraryVideos([], 5, 30).page, 1);
});

test("清除筛选按钮按维度计数", () => {
  assert.equal(browse.getActiveLibraryFilterCount(baseFilters), 0);
  assert.equal(
    browse.getActiveLibraryFilterCount({
      ...baseFilters,
      mediaRootId: "root-a",
      tags: [{ key: "tag", label: "标签" }],
      favoritesOnly: true,
      watch: "unwatched",
      rating: "rated",
    }),
    5,
  );
});
