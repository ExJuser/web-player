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

test("keeps other series codes and still refuses to group names without an explicit prefix separator", () => {
  assert.equal(seriesUtils.extractFilenameSeriesCode("ABP-100.mp4"), "ABP");
  assert.equal(seriesUtils.extractFilenameSeriesCode("ROYD-110-cd3.mp4"), "ROYD");
  // 番号是从“字母紧跟数字”的兜底规则推出来的，文件名里并没有系列分隔符，不能据此分组。
  assert.equal(seriesUtils.extractFilenameSeriesCode("ABC123.mp4"), null);
  assert.equal(seriesUtils.extractFilenameSeriesCode("Movie.2019.1080p.mkv"), null);
});

test("creates stable series keys with optional media-root scope", () => {
  assert.equal(seriesUtils.seriesKeyFromTitle("  My Show  "), "my show");
  assert.equal(seriesUtils.scopedSeriesKeyForVideo({ relativePath: "My Show/E01.mkv" }, "My Show"), "my show");
  assert.equal(
    seriesUtils.scopedSeriesKeyForVideo({ mediaRootId: "root-anime", relativePath: "My Show/E01.mkv" }, "My Show"),
    "root-anime:my show",
  );
});
