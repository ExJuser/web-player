import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const grouping = await importTsModule(new URL("../src/playlistGrouping.ts", import.meta.url));
const mediaUtils = await importTsModule(new URL("../src/playerMediaUtils.ts", import.meta.url));

function video(id, name, relativePath = name) {
  return { id, name, relativePath };
}

function duplicateMeta(groupIndex, groupSize = 2, severity = "duplicate") {
  return {
    groupIndex,
    groupSize,
    severity,
    reasons: ["fixture"],
    videoId: `v${groupIndex}`,
    key: `dup-${groupIndex}`,
  };
}

test("按文件名番号在整个播放列表范围内分组，不再逐页拆组", () => {
  const videos = [
    video("a1", "ABP-100.mp4"),
    video("a2", "ABP-101.mp4"),
    video("a3", "ABP-102.mp4"),
    video("b1", "XYZ-001.mp4"),
  ];

  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());

  assert.equal(groups.length, 2);
  assert.equal(groups[0].code, "ABP");
  assert.deepEqual(groups[0].videos.map((item) => item.id), ["a1", "a2", "a3"]);
  assert.equal(groups[1].code, "XYZ");
  assert.deepEqual(groups[1].videos.map((item) => item.id), ["b1"]);
});

test("FC2 影片按文件名排序时归入同一个 FC2 分组，写法差异不再拆组", () => {
  const videos = [
    video("f1", "[FC2-PPV-1234567] title.mp4"),
    video("f2", "FC2-PPV-987654.mp4"),
    video("f3", "FC2PPV 1234567 高清.mp4"),
    video("f4", "FC2-12345.mp4"),
    video("a1", "ABP-100.mp4"),
  ];

  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());
  const fc2Group = groups.find((group) => group.code === "FC2");
  assert.ok(fc2Group, "FC2 影片应形成分组");
  assert.deepEqual(fc2Group.videos.map((item) => item.id), ["f1", "f2", "f3", "f4"]);
  assert.equal(groups.filter((group) => group.code === "FC2").length, 1);

  // 只有 1 部时 list 组件不渲染系列标题，但组身份仍然是 FC2，便于跨页延续
  const single = grouping.createPlaylistVideoGroups([videos[2]], "name", false, new Map());
  assert.equal(single.length, 1);
  assert.equal(single[0].code, "FC2");
});

test("FC2 分组跨页时前一段提示续见下页，后一段标记（续）并保留整组数量", () => {
  const videos = [
    video("f1", "FC2-PPV-1234561.mp4"),
    video("f2", "FC2-PPV-1234562.mp4"),
    video("f3", "FC2-PPV-1234563.mp4"),
  ];
  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].code, "FC2");

  const firstPage = grouping.slicePlaylistGroupsForPage(groups, 0, 1);
  assert.equal(firstPage[0].continuesAfterPage, true);
  assert.equal(grouping.formatPlaylistGroupCountLabel(firstPage[0]), "共 3 部影片 · 本页 1 部，续见下页");

  const secondPage = grouping.slicePlaylistGroupsForPage(groups, 1, 3);
  assert.equal(secondPage[0].isContinuation, true);
  assert.equal(secondPage[0].group.key, firstPage[0].group.key);
  assert.equal(grouping.formatPlaylistGroupCountLabel(secondPage[0]), "共 3 部影片 · 本页 2 部");
});

test("带不同站点前缀的 FC2 影片在真实排序链路下只产生一个系列标题", () => {
  // 分组只合并相邻项，所以“同番号连续”是排序必须保证的契约：
  // 真机上 489155.com@FC2PPV-... 与 hhd800.com@FC2-PPV-... 的站点前缀不同，
  // 只按完整文件名排序会把 FC2 拆成两个分组标题。
  const videos = [
    video("h1", "hhd800.com@FC2-PPV-3111154.mp4"),
    video("s1", "489155.com@FC2PPV-4802496-C.mp4"),
    video("h2", "hhd800.com@FC2-PPV-3111155.mp4"),
    video("s2", "489155.com@FC2PPV-4828968-C.mp4"),
  ];

  const sorted = mediaUtils.getSortedVideos(videos, "name", false);
  const groups = grouping.createPlaylistVideoGroups(sorted, "name", false, new Map());

  assert.equal(groups.filter((group) => group.code === "FC2").length, 1);
  assert.equal(groups[0].code, "FC2");
  assert.deepEqual(groups[0].videos.map((item) => item.id), ["s1", "s2", "h1", "h2"]);
});

test("带站点前缀与官方命名混用的 HEYZO 影片在真实排序链路下只产生一个系列标题", () => {
  const videos = [
    video("h1", "hhd800.com@HEYZO-2833.mp4"),
    video("x1", "3xplanet-heyzo_0356.mp4"),
    video("o1", "heyzo_hd_0474_full.mp4"),
    video("p1", "HEYZO-0109.mp4"),
    video("h2", "hhd800.com@HEYZO-3754.mp4"),
  ];

  const sorted = mediaUtils.getSortedVideos(videos, "name", false);
  const groups = grouping.createPlaylistVideoGroups(sorted, "name", false, new Map());

  // 站点前缀、官方 heyzo_hd_XXXX_full、纯番号三种写法必须合成一组而不是各成一段
  assert.equal(groups.length, 1);
  assert.equal(groups[0].code, "HEYZO");
  assert.deepEqual([...groups[0].videos.map((item) => item.id)].sort(), ["h1", "h2", "o1", "p1", "x1"]);
});

test("非文件名排序不做系列分组，每个视频单独成组", () => {
  const videos = [
    video("a1", "ABP-100.mp4"),
    video("a2", "ABP-101.mp4"),
  ];

  const groups = grouping.createPlaylistVideoGroups(videos, "size", false, new Map());

  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.code), [null, null]);
});

test("系列模式强制按文件名口径分组，其余模式沿用用户排序偏好", () => {
  assert.equal(grouping.resolvePlaylistGroupingSortMode(true, "size"), "name");
  assert.equal(grouping.resolvePlaylistGroupingSortMode(true, "rating"), "name");
  assert.equal(grouping.resolvePlaylistGroupingSortMode(true, "name"), "name");
  assert.equal(grouping.resolvePlaylistGroupingSortMode(false, "size"), "size");
  assert.equal(grouping.resolvePlaylistGroupingSortMode(false, "name"), "name");
  assert.equal(grouping.resolvePlaylistGroupingSortMode(false, "actor"), "actor");
  // 系列模式忽略演员排序，分组必须跟着强制口径走
  assert.equal(grouping.resolvePlaylistGroupingSortMode(true, "actor"), "name");
});

test("系列模式下用户排序偏好不是文件名时仍能分组", () => {
  // 系列模式的实际列表顺序由 App 强制为文件名，分组必须跟随同一口径。
  const videos = [
    video("a1", "ABP-100.mp4"),
    video("a2", "ABP-101.mp4"),
    video("b1", "XYZ-001.mp4"),
  ];
  const sortMode = grouping.resolvePlaylistGroupingSortMode(true, "size");

  const groups = grouping.createPlaylistVideoGroups(videos, sortMode, false, new Map());

  assert.equal(groups.length, 2);
  assert.equal(groups[0].code, "ABP");
  assert.deepEqual(groups[0].videos.map((item) => item.id), ["a1", "a2"]);
});

test("重复模式按重复组序号合并，非重复模式忽略重复元数据", () => {
  const videos = [
    video("a1", "ABP-100.mp4"),
    video("a2", "ABP-101.mp4"),
    video("b1", "XYZ-001.mp4"),
  ];
  const meta = new Map([
    ["a1", duplicateMeta(1)],
    ["a2", duplicateMeta(1)],
    ["b1", duplicateMeta(2)],
  ]);

  const duplicateGroups = grouping.createPlaylistVideoGroups(videos, "name", true, meta);
  assert.equal(duplicateGroups.length, 2);
  assert.deepEqual(duplicateGroups[0].videos.map((item) => item.id), ["a1", "a2"]);
  assert.equal(duplicateGroups[0].duplicateMeta.groupIndex, 1);

  const plainGroups = grouping.createPlaylistVideoGroups(videos, "name", false, meta);
  assert.equal(plainGroups.length, 2);
  assert.deepEqual(plainGroups[0].videos.map((item) => item.id), ["a1", "a2"]);
  assert.equal(plainGroups[0].duplicateMeta, null);
});

test("跨页的系列分成片段：前一段提示续见下页，后一段标记（续）并保留整组数量", () => {
  const videos = [
    video("r1", "ROYD-100.mp4"),
    video("r2", "ROYD-110-cd3.mp4"),
    video("r3", "ROYD-195-cd3.mp4"),
    video("r4", "ROYD-200-破解-C.mp4"),
    video("r5", "ROYD-244-cd3.mp4"),
    video("r6", "ROYD-295-cd3.mp4"),
    video("r7", "ROYD-314.mp4"),
  ];
  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());
  assert.equal(groups.length, 1);

  const firstPage = grouping.slicePlaylistGroupsForPage(groups, 0, 2);
  assert.equal(firstPage.length, 1);
  assert.equal(firstPage[0].isContinuation, false);
  assert.equal(firstPage[0].continuesAfterPage, true);
  assert.deepEqual(firstPage[0].videos.map((item) => item.id), ["r1", "r2"]);
  assert.equal(grouping.formatPlaylistGroupCountLabel(firstPage[0]), "共 7 部影片 · 本页 2 部，续见下页");

  const secondPage = grouping.slicePlaylistGroupsForPage(groups, 2, 7);
  assert.equal(secondPage.length, 1);
  assert.equal(secondPage[0].isContinuation, true);
  assert.equal(secondPage[0].continuesAfterPage, false);
  assert.deepEqual(secondPage[0].videos.map((item) => item.id), ["r3", "r4", "r5", "r6", "r7"]);
  assert.equal(grouping.formatPlaylistGroupCountLabel(secondPage[0]), "共 7 部影片 · 本页 5 部");
  // 组身份跨页稳定，片段 key 区分不同页
  assert.equal(secondPage[0].group.key, firstPage[0].group.key);
  assert.notEqual(secondPage[0].key, firstPage[0].key);
});

test("复刻 ROYD-100 的翻页场景：页尾孤立的同系列影片不再被排除在系列外", () => {
  const videos = [
    video("roe1", "ROE-392.mp4"),
    video("roe2", "ROE-541.mp4"),
    video("royd100", "ROYD-100.mp4"),
    video("royd110", "ROYD-110-cd3.mp4"),
    video("royd195", "ROYD-195-cd3.mp4"),
    video("royd200", "ROYD-200-破解-C.mp4"),
    video("royd244", "ROYD-244-cd3.mp4"),
    video("royd295", "ROYD-295-cd3.mp4"),
    video("royd314", "ROYD-314.mp4"),
  ];
  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());

  const page30 = grouping.slicePlaylistGroupsForPage(groups, 0, 3);
  assert.deepEqual(page30.map((segment) => segment.group.code), ["ROE", "ROYD"]);
  assert.deepEqual(page30[1].videos.map((item) => item.id), ["royd100"]);
  assert.equal(page30[1].continuesAfterPage, true);

  const page31 = grouping.slicePlaylistGroupsForPage(groups, 3, 9);
  assert.equal(page31.length, 1);
  assert.equal(page31[0].group.code, "ROYD");
  assert.equal(page31[0].group.videos.length, 7);
  assert.equal(page31[0].isContinuation, true);
  assert.equal(grouping.formatPlaylistGroupCountLabel(page31[0]), "共 7 部影片 · 本页 6 部");
});

test("演员名称排序时同一演员的影片合并成一组，单个影片的演员也保留分组身份", () => {
  const videos = [
    video("m1", "AAA-001.mp4"),
    video("m2", "AAA-002.mp4"),
    video("c1", "BBB-001.mp4"),
    video("plain", "no-actor.mp4"),
  ];
  const actors = new Map([
    ["m1", "三上悠亚"],
    ["m2", "三上悠亚"],
    ["c1", "桥本有菜"],
  ]);

  const sorted = mediaUtils.getSortedVideos(videos, "actor", false, {}, actors);
  const groups = grouping.createPlaylistVideoGroups(sorted, "actor", false, new Map(), actors);

  assert.equal(groups.length, 3);
  const mizamiwa = groups.find((group) => group.actorName === "三上悠亚");
  const hashimoto = groups.find((group) => group.actorName === "桥本有菜");
  const unlabeled = groups.find((group) => group.actorName === null);
  assert.deepEqual(mizamiwa.videos.map((item) => item.id), ["m1", "m2"]);
  // 只有 1 部影片的演员仍然是独立分组（列表组件会渲染演员标题），不能并进相邻演员
  assert.deepEqual(hashimoto.videos.map((item) => item.id), ["c1"]);
  // 没有演员的影片彼此不并组，也不带演员身份
  assert.deepEqual(unlabeled.videos.map((item) => item.id), ["plain"]);
  assert.equal(unlabeled.code, null);
  assert.notEqual(mizamiwa.key, hashimoto.key);
  // 没有演员的影片排在最后
  assert.equal(groups.at(-1).actorName, null);
});

test("演员分组跨页时前一段提示续见下页，后一段标记（续）并保留整组数量", () => {
  const videos = [
    video("m1", "AAA-001.mp4"),
    video("m2", "AAA-002.mp4"),
    video("m3", "AAA-003.mp4"),
  ];
  const actors = new Map([
    ["m1", "三上悠亚"],
    ["m2", "三上悠亚"],
    ["m3", "三上悠亚"],
  ]);
  const groups = grouping.createPlaylistVideoGroups(videos, "actor", false, new Map(), actors);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].actorName, "三上悠亚");

  const firstPage = grouping.slicePlaylistGroupsForPage(groups, 0, 1);
  assert.equal(firstPage[0].continuesAfterPage, true);
  const secondPage = grouping.slicePlaylistGroupsForPage(groups, 1, 3);
  assert.equal(secondPage[0].isContinuation, true);
  assert.equal(secondPage[0].group.key, firstPage[0].group.key);
  assert.equal(grouping.formatPlaylistGroupCountLabel(secondPage[0]), "共 3 部影片 · 本页 2 部");
});

test("非演员排序不做演员分组", () => {
  const videos = [video("m1", "AAA-001.mp4"), video("m2", "AAA-002.mp4")];
  const actors = new Map([["m1", "三上悠亚"], ["m2", "三上悠亚"]]);

  const groups = grouping.createPlaylistVideoGroups(videos, "size", false, new Map(), actors);

  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.actorName), [null, null]);
});

test("跨页切片不丢项也不重复，覆盖整页区间", () => {
  const videos = Array.from({ length: 9 }, (_, index) => video(`v${index}`, `ABP-10${index}.mp4`));
  const groups = grouping.createPlaylistVideoGroups(videos, "name", false, new Map());
  assert.equal(groups.length, 1);

  const pageSize = 4;
  const seen = [];
  for (let start = 0; start < videos.length; start += pageSize) {
    const segments = grouping.slicePlaylistGroupsForPage(groups, start, Math.min(start + pageSize, videos.length));
    const pageVideos = segments.flatMap((segment) => segment.videos);
    assert.deepEqual(pageVideos.map((item) => item.id), videos.slice(start, start + pageSize).map((item) => item.id));
    seen.push(...pageVideos.map((item) => item.id));
  }
  assert.deepEqual(seen, videos.map((item) => item.id));
});
