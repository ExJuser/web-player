import assert from "node:assert/strict";
import test from "node:test";

import {
  avidCheckMaxEntries,
  checkAvidText,
  createAvidLibraryIndex,
  extractAvidEntriesFromText,
} from "../src/avidCheckCore.mjs";

function video(id, name, relativePath, overrides = {}) {
  return {
    id,
    name,
    relativePath,
    size: 100 * 1024 * 1024,
    mediaRootId: "root-a",
    ...overrides,
  };
}

test("从多行/一行多个/全角写法里提取番号并去重", () => {
  const parsed = extractAvidEntriesFromText(`
    ABP-123 作品标题
    SSIS-456, MIDE-789
    ＡＢＰ－１２３
    FC2 PPV 1234567
    ABP-123C
  `);
  assert.deepEqual(parsed.entries.map((entry) => entry.key), ["ABP-123", "SSIS-456", "MIDE-789", "FC2-1234567"]);
  assert.deepEqual(parsed.entries.map((entry) => entry.avid), ["ABP-123", "SSIS-456", "MIDE-789", "FC2-1234567"]);
  assert.equal(parsed.duplicateCount, 2);
  assert.deepEqual(parsed.unrecognized, []);
});

test("带方括号、站点前缀和扩展名的列表也能识别", () => {
  const parsed = extractAvidEntriesFromText("[Group] ABP-123 [1080p HEVC-10bit]\nABP-124.mp4\n【SSIS-456】");
  assert.deepEqual(parsed.entries.map((entry) => entry.key), ["ABP-123", "ABP-124", "SSIS-456"]);
});

test("普通文本/画质标记不冒充番号，疑似番号但没识别出来的行单独列出", () => {
  const parsed = extractAvidEntriesFromText(`
    1080p HEVC-10bit X264-10bit
    HD-1080 FHD-1080 HDR-10
    ABP 123 女优名
    这是一段普通说明
  `);
  assert.deepEqual(parsed.entries, []);
  assert.deepEqual(parsed.unrecognized, ["ABP 123 女优名"]);
});

test("画质数字标记不吞掉真正带 HD 前缀的番号", () => {
  const parsed = extractAvidEntriesFromText("HD-123\nHD-1080\nEP-01\nCD-02\nVOL-03");
  assert.deepEqual(parsed.entries.map((entry) => entry.avid), ["HD-123"]);
});

test("按文件名和目录名建立索引，同一部影片只出现一次", () => {
  const videos = [
    video("v1", "ABP-123.mp4", "A/ABP-123.mp4"),
    video("v2", "ABP-123-restored.mp4", "A/ABP-123-restored.mp4"),
    video("v3", "random.mp4", "SSIS-456/random.mp4", { mediaRootId: "root-b" }),
  ];
  const index = createAvidLibraryIndex(videos);
  assert.deepEqual(index.get("ABP-123")?.map((match) => match.videoId), ["v1", "v2"]);
  assert.equal(index.get("SSIS-456")?.[0].videoId, "v3");
  assert.equal(index.get("SSIS-456")?.[0].matchedFrom, "path");
  assert.equal(index.get("SSIS-456")?.[0].mediaRootId, "root-b");
});

test("核对结果按剪贴板顺序分为已在库/缺失，并保留重复计数", () => {
  const videos = [
    video("v1", "ABP-123.mp4", "A/ABP-123.mp4"),
    video("v2", "SSIS-456-cd1.mp4", "B/SSIS-456-cd1.mp4"),
  ];
  const result = checkAvidText({ text: "SSIS-456\nABP-123\nMIDE-999\nABP_123", videos });
  assert.deepEqual(result.found.map((entry) => entry.avid), ["SSIS-456", "ABP-123"]);
  assert.equal(result.found[0].matches[0].videoId, "v2");
  assert.equal(result.found[1].matches.length, 1);
  assert.deepEqual(result.missing.map((entry) => entry.avid), ["MIDE-999"]);
  assert.equal(result.duplicateCount, 1);
});

test("可以复用预建的索引，结果一致", () => {
  const videos = [video("v1", "ABP-123.mp4", "A/ABP-123.mp4")];
  const index = createAvidLibraryIndex(videos);
  const result = checkAvidText({ text: "ABP-123\nMIDE-999", index });
  assert.equal(result.found.length, 1);
  assert.equal(result.missing.length, 1);
});

test("超过上限时截断并明确标记", () => {
  const lines = Array.from({ length: avidCheckMaxEntries + 5 }, (_, index) => `ABP-${String(index + 1).padStart(3, "0")}`);
  const parsed = extractAvidEntriesFromText(lines.join("\n"));
  assert.equal(parsed.entries.length, avidCheckMaxEntries);
  assert.equal(parsed.truncated, true);
});
