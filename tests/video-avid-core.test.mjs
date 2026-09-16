import assert from "node:assert/strict";
import test from "node:test";

import {
  baseNameWithoutExtension,
  extractFilenameAvid,
  normalizeAvidKey,
} from "../src/videoAvidCore.mjs";

test("从文件名取基线名时同时去掉目录与扩展名", () => {
  assert.equal(baseNameWithoutExtension("folder/sub/ABP-123.mp4"), "ABP-123");
  assert.equal(baseNameWithoutExtension("folder\\sub\\ABP-123.mp4"), "ABP-123");
  assert.equal(baseNameWithoutExtension("ABP-123"), "ABP-123");
  assert.equal(baseNameWithoutExtension(""), "");
});

test("前后端共用同一份番号提取口径", () => {
  assert.equal(extractFilenameAvid("ABP-123.mp4"), "ABP-123");
  assert.equal(extractFilenameAvid("[Group] ABP-123 [1080p HEVC-10bit].mkv"), "ABP-123");
  assert.equal(extractFilenameAvid("FC2-PPV-1234567.mp4"), "FC2-1234567");
  assert.equal(extractFilenameAvid("heyzo_hd_0474_full.mp4"), "HEYZO-0474");
  // 编码/发布标记不算番号
  assert.equal(extractFilenameAvid("[DBD-Raws][Perfect Blue][1080P][BDRip][HEVC-10bit][FLAC].mkv"), null);
  assert.equal(extractFilenameAvid("Movie.2019.1080p.mkv"), null);
});

test("番号比较键把大小写与全角写法归一成同一个键", () => {
  const keys = [
    "ABP-123.mp4",
    "abp_123.mp4",
    "ABP123.mp4",
    "ＡＢＰ－１２３.mp4",
  ].map((name) => normalizeAvidKey(name));
  keys.forEach((key) => assert.equal(key, "ABP-123"));
  assert.equal(normalizeAvidKey("ABP-123C.mp4"), "ABP-123");
  assert.equal(normalizeAvidKey("MXGS-846UC.mp4"), "MXGS-846");
  // 同一个作品的不同写法必须归到同一个键，否则"库里已有"永远匹配不上
  assert.equal(normalizeAvidKey("FC2-PPV-1234567.mp4"), normalizeAvidKey("FC2PPV-1234567.mp4"));
});

test("认不出番号时返回 null，交给调用方退回别的口径", () => {
  assert.equal(normalizeAvidKey("Movie.2019.1080p.mkv"), null);
  assert.equal(normalizeAvidKey("HEVC-10bit.mkv"), null);
  assert.equal(normalizeAvidKey(""), null);
});
