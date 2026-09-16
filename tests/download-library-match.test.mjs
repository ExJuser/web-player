import assert from "node:assert/strict";
import test from "node:test";

import {
  buildLibraryVideoIndex,
  compareDownloadSize,
  createDownloadLibraryMatcher,
  createLibraryMatchKey,
  matchDownloadAgainstLibrary,
} from "../server/downloadLibraryMatch.mjs";

const MIB = 1024 * 1024;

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

test("比较键优先用番号，取不到番号时退回归一后的文件名", () => {
  assert.deepEqual(createLibraryMatchKey("ABP-123.mp4"), { key: "ABP-123", basis: "avid" });
  assert.deepEqual(createLibraryMatchKey("sub/ABP-123.mp4"), { key: "ABP-123", basis: "avid" });
  // 番号提取不认空格/点分隔的写法，但比较键把分隔符折成 `-`，同一个作品仍要落在同一个键上
  assert.deepEqual(createLibraryMatchKey("ABP 123.mp4"), { key: "ABP-123", basis: "name" });
  assert.deepEqual(createLibraryMatchKey("ABP.123.1080p.mp4"), { key: "ABP-123-1080P", basis: "name" });
  assert.deepEqual(createLibraryMatchKey("My Show S01E01.mkv"), { key: "MY-SHOW-S01E01", basis: "name" });
  assert.equal(createLibraryMatchKey(""), null);
});

test("体积比较只在两边都有可信体积时给结论", () => {
  assert.equal(compareDownloadSize(1000, 1000), "same");
  assert.equal(compareDownloadSize(100 * MIB, 100 * MIB + 100), "same");
  assert.equal(compareDownloadSize(100 * MIB, 300 * MIB), "different");
  assert.equal(compareDownloadSize(0, 100), null);
  assert.equal(compareDownloadSize(100, null), null);
  assert.equal(compareDownloadSize(null, null), null);
});

test("库内同名影片按番号命中并带上两边文件信息", () => {
  const index = buildLibraryVideoIndex(
    [createVideo(), createVideo({ id: "b", name: "ABP-123-4K.mp4", size: 400 * MIB, duration: null })],
    { libraryLabels: new Map([["library-a", "待整理"]]) },
  );
  const match = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: 100 * MIB }, index);
  assert.ok(match);
  assert.equal(match.basis, "avid");
  assert.equal(match.key, "ABP-123");
  assert.equal(match.downloadBytes, 100 * MIB);
  assert.equal(match.totalCount, 2);
  // 结论对"与这次下载最接近的那一份"：这次要下的正是 100 MiB，库里有一份 100 MiB
  assert.equal(match.sizeComparison, "same");
  // 展示按体积倒序，大版本在前
  assert.equal(match.videos[0].sizeBytes, 400 * MIB);
  assert.equal(match.videos[0].libraryLabel, "待整理");
  assert.equal(match.videos[1].durationSeconds, 5400);
});

test("库内只有体积明显不同的一份时如实说'不一样'", () => {
  const index = buildLibraryVideoIndex([createVideo({ size: 100 * MIB })]);
  const match = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: 400 * MIB }, index);
  assert.equal(match.sizeComparison, "different");
});

test("体积差异在 1% 以内算同一份，超出就是不同版本", () => {
  const index = buildLibraryVideoIndex([createVideo({ size: 100 * MIB })]);
  // 100 MiB 的 1% 恰好是 1 MiB：差 512 KiB 在同一份的范围内
  const same = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: 100.5 * MIB }, index);
  assert.equal(same.sizeComparison, "same");
  // 差 4 MiB 超出 1%，是不同版本
  const different = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: 104 * MIB }, index);
  assert.equal(different.sizeComparison, "different");
});

test("迅雷还没给出最终体积时仍然提示命中，只是不下体积结论", () => {
  const index = buildLibraryVideoIndex([createVideo()]);
  const match = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: 0 }, index);
  assert.ok(match);
  assert.equal(match.downloadBytes, null);
  assert.equal(match.sizeComparison, null);
});

test("没有番号的普通影片按同名文件命中，不同文件不会误命中", () => {
  const index = buildLibraryVideoIndex([
    createVideo({ id: "b", name: "My Show S01E01.mkv", relativePath: "剧集/My Show S01E01.mkv" }),
  ]);
  const hit = matchDownloadAgainstLibrary({ displayName: "My Show S01E01.mkv", downloadBytes: null }, index);
  assert.ok(hit);
  assert.equal(hit.basis, "name");
  assert.equal(matchDownloadAgainstLibrary({ displayName: "My Show S01E02.mkv", downloadBytes: null }, index), null);
});

test("库内有多份时只报前三条但要给出总份数", () => {
  const index = buildLibraryVideoIndex(
    [1, 2, 3, 4, 5].map((index) => createVideo({ id: `v${index}`, relativePath: `旧片/${index}/ABP-123.mp4` })),
  );
  const match = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4", downloadBytes: null }, index);
  assert.equal(match.videos.length, 3);
  assert.equal(match.totalCount, 5);
});

test("索引为空（读不到媒体库）时不判定，也不假装库里没有", () => {
  const matcher = createDownloadLibraryMatcher([]);
  assert.equal(matcher({ displayName: "ABP-123.mp4", downloadBytes: MIB }), null);
  assert.equal(matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4" }, null), null);
  assert.equal(matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4" }, new Map()), null);
});

test("忽略缺字段的扫描行，不让脏数据造出假命中", () => {
  const index = buildLibraryVideoIndex([
    { name: "", relativePath: "" },
    { relativePath: "旧片/ABP-123.mp4" },
    { name: "ABP-999.mp4", mediaRootId: "library-a" },
  ]);
  // 扫描行没有 name 时退回相对路径的文件名，所以这里确实会命中——命中的是同一路径解析结果
  const fallback = matchDownloadAgainstLibrary({ displayName: "ABP-123.mp4" }, index);
  assert.ok(fallback);
  assert.equal(fallback.videos[0].name, "ABP-123.mp4");
  // 真正的脏数据（既没有 name 也没有 relativePath）不进索引
  assert.equal(buildLibraryVideoIndex([{ name: "", relativePath: "" }]).size, 0);
  const hit = matchDownloadAgainstLibrary({ displayName: "ABP-999.mp4" }, index);
  assert.ok(hit);
  assert.equal(hit.videos[0].relativePath, "");
  assert.equal(hit.videos[0].sizeBytes, null);
});
