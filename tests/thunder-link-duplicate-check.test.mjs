import assert from "node:assert/strict";
import test from "node:test";

import { matchThunderLinksAgainstLibrary } from "../server/thunderLinkDuplicateCheck.mjs";
import { buildLibraryVideoIndex } from "../server/downloadLibraryMatch.mjs";

const MIB = 1024 * 1024;
const hashA = "0e211bd77975063677b872a89755dd98b793ae3d";
const hashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ed2kHash = "5285c12b24139bcb89b45ff3acc46aff";

function magnet(hash, displayName) {
  const name = displayName === undefined ? "" : `&dn=${encodeURIComponent(displayName)}`;
  return `magnet:?xt=urn:btih:${hash}${name}`;
}

function ed2k(fileName, fileSize, hash = ed2kHash) {
  return `ed2k://|file|${fileName}|${fileSize}|${hash}|/`;
}

function createVideo(overrides = {}) {
  return {
    id: "library-a|ABP-123.mp4|100|1",
    name: "ABP-123.mp4",
    relativePath: "旧片/ABP-123.mp4",
    mediaRootId: "library-a",
    size: 100 * MIB,
    duration: 5400,
    lastModified: 1_700_000_000_000,
    ...overrides,
  };
}

test("从磁力链接的 dn 提取番号并命中库内影片", () => {
  const index = buildLibraryVideoIndex([createVideo()], { libraryLabels: new Map([["library-a", "待整理"]]) });
  const duplicates = matchThunderLinksAgainstLibrary([magnet(hashA, "ABP-123.mp4")], index);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].kind, "magnet");
  assert.equal(duplicates[0].id, hashA);
  assert.equal(duplicates[0].displayName, "ABP-123.mp4");
  assert.equal(duplicates[0].avid, "ABP-123");
  assert.equal(duplicates[0].libraryMatch.basis, "avid");
  assert.equal(duplicates[0].libraryMatch.totalCount, 1);
  // 磁力在拉起前拿不到最终体积，不能编一个体积结论出来
  assert.equal(duplicates[0].libraryMatch.downloadBytes, null);
  assert.equal(duplicates[0].libraryMatch.sizeComparison, null);
  assert.equal(duplicates[0].libraryMatch.videos[0].libraryLabel, "待整理");
});

test("ed2k 用文件名查重，并用链接自带的体积给出真实体积结论", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  const duplicates = matchThunderLinksAgainstLibrary([ed2k("ABP-123.mp4", 100 * MIB)], index);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].kind, "ed2k");
  assert.equal(duplicates[0].id, ed2kHash);
  assert.equal(duplicates[0].avid, "ABP-123");
  assert.equal(duplicates[0].sizeBytes, 100 * MIB);
  assert.equal(duplicates[0].libraryMatch.downloadBytes, 100 * MIB);
  assert.equal(duplicates[0].libraryMatch.sizeComparison, "same");
});

test("ed2k 文件名里的站点前缀与全角番号走同一套口径", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  const prefixed = matchThunderLinksAgainstLibrary([ed2k("www.98T.la@ABP-123-C.mp4", 100 * MIB)], index);
  assert.equal(prefixed.length, 1);
  assert.equal(prefixed[0].avid, "ABP-123");
  const fullWidth = matchThunderLinksAgainstLibrary([ed2k("ＡＢＰ－１２３.mp4", 100 * MIB)], index);
  assert.equal(fullWidth[0].avid, "ABP-123");
});

test("认不出番号时退回到同名文件，不谎报番号", () => {
  const index = buildLibraryVideoIndex([
    createVideo({ id: "b", name: "My Show S01E01.mkv", relativePath: "剧集/My Show S01E01.mkv" }),
  ]);
  const duplicates = matchThunderLinksAgainstLibrary([magnet(hashA, "My Show S01E01.mkv")], index);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].avid, "");
  assert.equal(duplicates[0].libraryMatch.basis, "name");
});

test("同一条磁力链接按 infoHash 去重，与拉起迅雷的口径一致", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  const duplicates = matchThunderLinksAgainstLibrary([
    magnet(hashA, "ABP-123.mp4"),
    `${magnet(hashA, "ABP-123.mp4")}&tr=udp%3A%2F%2Ftracker.example`,
  ], index);
  assert.equal(duplicates.length, 1);
});

test("同一份文件用 ed2k 与磁力各写一次算两个任务，不串协议去重", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  const duplicates = matchThunderLinksAgainstLibrary([
    magnet(hashA, "ABP-123.mp4"),
    ed2k("ABP-123.mp4", 100 * MIB),
  ], index);
  assert.deepEqual(duplicates.map((item) => item.kind), ["magnet", "ed2k"]);
});

test("没有展示名、不是可识别链接、或库里没有同名影片时不命中", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  assert.deepEqual(matchThunderLinksAgainstLibrary([magnet(hashA)], index), []);
  assert.deepEqual(matchThunderLinksAgainstLibrary(["not a magnet"], index), []);
  assert.deepEqual(matchThunderLinksAgainstLibrary([magnet(hashB, "ABP-999.mp4")], index), []);
  assert.deepEqual(matchThunderLinksAgainstLibrary([], index), []);
});

test("索引读不到（null）或为空时不判定，也不假装库里没有", () => {
  assert.deepEqual(matchThunderLinksAgainstLibrary([magnet(hashA, "ABP-123.mp4")], null), []);
  assert.deepEqual(matchThunderLinksAgainstLibrary([magnet(hashA, "ABP-123.mp4")], new Map()), []);
});

test("库内有多份同名影片时全数报出，交给界面说明有几份", () => {
  const index = buildLibraryVideoIndex([
    createVideo(),
    createVideo({ id: "b", name: "ABP-123-4K.mp4", size: 400 * MIB }),
    createVideo({ id: "c", name: "ABP-123-CD1.mp4" }),
    createVideo({ id: "d", name: "ABP-123-CD2.mp4" }),
  ]);
  const duplicates = matchThunderLinksAgainstLibrary([magnet(hashA, "ABP-123.mp4")], index);
  assert.equal(duplicates[0].libraryMatch.totalCount, 4);
  // 展示只取前三条，和下载监测的卡片口径一致
  assert.equal(duplicates[0].libraryMatch.videos.length, 3);
});
