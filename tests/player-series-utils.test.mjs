import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const seriesUtils = await importTsModule(new URL("../src/playerSeriesUtils.ts", import.meta.url));

test("infers series title from the first relative path folder", () => {
  assert.equal(
    seriesUtils.inferSeriesTitle({
      name: "Episode 01.mkv",
      relativePath: "My Show/Season 1/Episode 01.mkv",
    }),
    "My Show",
  );
});

test("infers series title from a single file name by removing episode and codec noise", () => {
  assert.equal(
    seriesUtils.inferSeriesTitle({
      name: "[Fansub] Cool.Show.S01E02.1080p.x265.AAC.mkv",
      relativePath: "[Fansub] Cool.Show.S01E02.1080p.x265.AAC.mkv",
    }),
    "Cool Show",
  );
  assert.equal(
    seriesUtils.inferSeriesTitle({
      name: "Anime EP12 2160p WEB-DL.mp4",
      relativePath: "Anime EP12 2160p WEB-DL.mp4",
    }),
    "Anime",
  );
});

test("falls back to base file name when cleaning removes all content", () => {
  assert.equal(
    seriesUtils.inferSeriesTitle({
      name: "S01E02.1080p.x264.mkv",
      relativePath: "S01E02.1080p.x264.mkv",
    }),
    "S01E02.1080p.x264",
  );
});

test("extracts the FC2 series code from every common FC2 file name form", () => {
  const fc2Names = [
    "FC2-PPV-1234567.mp4",
    "FC2PPV-1234567.mp4",
    "FC2PPV 1234567 高清.mp4",
    "FC2-1234567.mp4",
    "FC2-12345.mp4",
    "FC2-987654.mp4",
    "[FC2-PPV-1234567] title.mp4",
    "FC2PPV-1234567-1.mp4",
  ];
  fc2Names.forEach((name) => assert.equal(seriesUtils.extractFilenameSeriesCode(name), "FC2", name));
  assert.equal(seriesUtils.extractFilenameAvid("FC2-PPV-1234567.mp4"), "FC2-1234567");
});

test("extracts the HEYZO series code from hyphen, underscore, space and glued forms", () => {
  const heyzoNames = [
    "HEYZO-1234.mp4",
    "heyzo-1234.mp4",
    "HEYZO_1234.mp4",
    "HEYZO 1234.mp4",
    "HEYZO1234.mp4",
    "3xplanet-heyzo_0356.mp4",
    "hhd800.com@HEYZO-2833.mp4",
    "HEYZO-1048-C.mp4",
  ];
  heyzoNames.forEach((name) => assert.equal(seriesUtils.extractFilenameSeriesCode(name), "HEYZO", name));
  // 官方 heyzo_hd_XXXX_full 命名：`_HD_` 会被当作画质 token 抹掉，番号仍必须能认出来
  assert.equal(seriesUtils.extractFilenameAvid("heyzo_hd_0474_full.mp4"), "HEYZO-0474");
  assert.equal(seriesUtils.extractFilenameSeriesCode("heyzo_hd_0474_full.mp4"), "HEYZO");
  // 没有番号本体的写法不要硬凑
  assert.equal(seriesUtils.extractFilenameAvid("HEYZO123456.mp4"), null);
  assert.equal(seriesUtils.extractFilenameSeriesCode("HEYZO COLLECTION.mp4"), null);
});

test("keeps other series codes and still refuses to group names without an explicit prefix separator", () => {
  assert.equal(seriesUtils.extractFilenameSeriesCode("ABP-100.mp4"), "ABP");
  assert.equal(seriesUtils.extractFilenameSeriesCode("ROYD-110-cd3.mp4"), "ROYD");
  // 番号是从“字母紧跟数字”的兜底规则推出来的，文件名里并没有系列分隔符，不能据此分组。
  assert.equal(seriesUtils.extractFilenameSeriesCode("ABC123.mp4"), null);
  assert.equal(seriesUtils.extractFilenameSeriesCode("Movie.2019.1080p.mkv"), null);
});

test("不把编码/发布标记当成番号，也不因此错过同一文件名里的真番号", () => {
  const releaseNames = [
    "[SAIO-Raws] Koyomimonogatari 10 [BD 1920x1080 HEVC-10bit OPUSx2 ASSx4].mkv",
    "[DBD-Raws][Perfect Blue][1080P][BDRip][HEVC-10bit][FLAC].mkv",
    "[YYDM-11FANS][Durarara!!][01][BDrip][720P][X264-10bit_AAC][84559C1E].mp4",
    "movie [HEVC-10] 4K.mkv",
  ];
  releaseNames.forEach((name) => {
    assert.equal(seriesUtils.extractFilenameAvid(name), null, name);
    assert.equal(seriesUtils.extractFilenameSeriesCode(name), null, name);
  });

  // 同一个发布命名里带真番号时必须照常识别
  assert.equal(seriesUtils.extractFilenameAvid("[Group] ABP-123 [1080p HEVC-10bit].mkv"), "ABP-123");
  assert.equal(seriesUtils.extractFilenameSeriesCode("[Group] ABP-123 [1080p HEVC-10bit].mkv"), "ABP");
});

test("番号数字后粘 1~2 个字母的字幕/无码标记仍算番号", () => {
  assert.equal(seriesUtils.extractFilenameAvid("ABP-123C.mp4"), "ABP-123");
  assert.equal(seriesUtils.extractFilenameAvid("ABP-123UC.mp4"), "ABP-123");
  assert.equal(seriesUtils.extractFilenameAvid("ABP-123cd3.mp4"), "ABP-123");
  assert.equal(seriesUtils.extractFilenameSeriesCode("ABP-123UC.mp4"), "ABP");
  assert.equal(seriesUtils.extractFilenameSeriesCode("MXGS-846-UC.mp4"), "MXGS");
});

test("creates stable series keys with optional media-root scope", () => {
  assert.equal(seriesUtils.seriesKeyFromTitle("  My Show  "), "my show");
  assert.equal(seriesUtils.scopedSeriesKeyForVideo({ relativePath: "My Show/E01.mkv" }, "My Show"), "my show");
  assert.equal(
    seriesUtils.scopedSeriesKeyForVideo({ mediaRootId: "root-anime", relativePath: "My Show/E01.mkv" }, "My Show"),
    "root-anime:my show",
  );
});
