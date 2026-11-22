import assert from "node:assert/strict";
import test from "node:test";

import { analyzeClipboardInput, clipboardPathFileName } from "../src/clipboardIntentCore.mjs";

const videos = [
  {
    id: "root-a|ABP-123.mp4|100|1",
    name: "ABP-123.mp4",
    relativePath: "旧片/ABP-123.mp4",
    mediaRootId: "root-a",
    size: 100,
  },
  {
    id: "root-a|SSIS-456.mp4|100|2",
    name: "SSIS-456.mp4",
    relativePath: "旧片/SSIS-456.mp4",
    mediaRootId: "root-a",
    size: 100,
  },
];

const mediaRoots = [
  { id: "root-a", label: "学习资料", localPath: "D:\\Videos" },
  { id: "root-b", label: "另一个库", localPath: "D:\\Videos2" },
];

test("空内容识别为 empty", () => {
  const result = analyzeClipboardInput({ text: "   \n " });
  assert.equal(result.primaryKind, "empty");
});

test("纯番号列表直接进入番号核对，并命中库内影片", () => {
  const result = analyzeClipboardInput({ text: "ABP-123\nSSIS-456", videos, mediaRoots });
  assert.equal(result.primaryKind, "avid");
  assert.equal(result.avid?.confidence, "exact");
  assert.equal(result.avid?.found.length, 2);
  assert.equal(result.avid?.missing.length, 0);
});

test("带标题/字幕标签的番号仍走关键词搜索，只给建议", () => {
  const result = analyzeClipboardInput({
    text: "[某某字幕组] ABP-123 中文字幕 4K 无码",
    videos,
    mediaRoots,
  });
  assert.equal(result.primaryKind, "keyword");
  assert.equal(result.avid?.confidence, "partial");
  assert.match(result.secondary?.label ?? "", /ABP-123/);
});

test("纯中文表头不算番号列表的残留文字", () => {
  const result = analyzeClipboardInput({ text: "以下番号：\nABP-123\nSSIS-456", videos, mediaRoots });
  assert.equal(result.primaryKind, "avid");
  assert.equal(result.avid?.confidence, "exact");
});

test("番号数字后紧贴的 1~2 个字母后缀仍算精确番号", () => {
  const result = analyzeClipboardInput({ text: "ABP-123C\nMXGS-846UC", videos, mediaRoots });
  assert.equal(result.primaryKind, "avid");
  assert.equal(result.avid?.confidence, "exact");
});

test("带版本分隔后缀的文件名仍算精确番号", () => {
  for (const text of ["ABP-123-C.mp4", "ABP-123-C 1080p", "ABP-123 UC"]) {
    const result = analyzeClipboardInput({ text, videos, mediaRoots });
    assert.equal(result.primaryKind, "avid", text);
    assert.equal(result.avid?.confidence, "exact", text);
  }
});

test("常见站点前缀不把精确番号降级成关键词", () => {
  for (const text of ["[javdb]ABP-123", "【javdb】ABP-123", "hhd800.com@ABP-123", "ABP-123 [C]"]) {
    const result = analyzeClipboardInput({ text, videos, mediaRoots });
    assert.equal(result.primaryKind, "avid", text);
    assert.equal(result.avid?.confidence, "exact", text);
  }
});

test("纯中文表头即使带“字幕组”也不把番号列表降级", () => {
  const result = analyzeClipboardInput({ text: "[某某字幕组]\nABP-123", videos, mediaRoots });
  assert.equal(result.primaryKind, "avid");
  assert.equal(result.avid?.confidence, "exact");
});

test("库内没有的番号进入 missing", () => {
  const result = analyzeClipboardInput({ text: "MIDE-789", videos, mediaRoots });
  assert.equal(result.primaryKind, "avid");
  assert.equal(result.avid?.found.length, 0);
  assert.equal(result.avid?.missing.length, 1);
});

test("Windows 路径映射到最长前缀的媒体库，并找到库内影片", () => {
  const result = analyzeClipboardInput({
    text: "D:\\Videos\\旧片\\ABP-123.mp4",
    videos,
    mediaRoots,
  });
  assert.equal(result.primaryKind, "path");
  assert.equal(result.path?.rootId, "root-a");
  assert.equal(result.path?.relativePath, "旧片/ABP-123.mp4");
  assert.equal(result.path?.videoId, "root-a|ABP-123.mp4|100|1");
  assert.equal(result.path?.inLibraryRoot, true);
});

test("路径前缀按分隔符边界匹配，不能把 Videos2 当成 Videos", () => {
  const result = analyzeClipboardInput({
    text: "D:\\Videos2\\ABP-123.mp4",
    videos,
    mediaRoots,
  });
  assert.equal(result.path?.rootId, "root-b");
});

test("根外路径仍识别为路径，但不允许直接定位", () => {
  const result = analyzeClipboardInput({
    text: "E:\\Downloads\\ABP-123.mp4",
    videos,
    mediaRoots,
  });
  assert.equal(result.primaryKind, "path");
  assert.equal(result.path?.inLibraryRoot, false);
  assert.equal(result.path?.rootId, null);
});

test("file:// 路径能解码并去掉开头的斜杠", () => {
  const result = analyzeClipboardInput({
    text: "file:///D:/Videos/%E6%97%A7%E7%89%87/ABP-123.mp4",
    videos,
    mediaRoots,
  });
  assert.equal(result.primaryKind, "path");
  assert.equal(result.path?.rootId, "root-a");
  assert.equal(result.path?.relativePath, "旧片/ABP-123.mp4");
});

test("http URL 识别为网址，并保留 hash 路由", () => {
  const result = analyzeClipboardInput({ text: "https://example.com/watch/123#/player?video=x" });
  assert.equal(result.primaryKind, "url");
  assert.equal(result.url?.host, "example.com");
  assert.equal(result.url?.hashRoute, "#/player?video=x");
});

test("裸 hash 路由识别为网址", () => {
  const result = analyzeClipboardInput({ text: "#/player?video=abc" });
  assert.equal(result.primaryKind, "url");
  assert.equal(result.url?.hashRoute, "#/player?video=abc");
});

test("forceKeyword 把番号列表改回关键词搜索", () => {
  const result = analyzeClipboardInput({ text: "ABP-123", videos, mediaRoots, forceKeyword: true });
  assert.equal(result.primaryKind, "keyword");
  assert.equal(result.avid?.confidence, "exact");
});

test("超长文本截断识别并给出警告", () => {
  const result = analyzeClipboardInput({ text: "x".repeat(100_001) });
  assert.equal(result.isTruncated, true);
  assert.match(result.warnings.join("\n"), /只识别了前半部分/);
});

test("路径文件名去掉扩展名前的尾部标点", () => {
  assert.equal(clipboardPathFileName("D:\\Videos\\ABP-123.mp4"), "ABP-123.mp4");
  assert.equal(clipboardPathFileName("D:\\Videos\\ABP-123.mp4)"), "ABP-123.mp4");
});
