import assert from "node:assert/strict";
import test from "node:test";

import {
  describeEd2kLink,
  extractEd2kLinksFromText,
  normalizeEd2kLink,
  parseEd2kLinks,
} from "../src/ed2kCore.mjs";

const hash = "5285c12b24139bcb89b45ff3acc46aff";
const fileLink = `ed2k://|file|www.98T.la@300MIUM-1457_restored.mp4|5080043638|${hash.toUpperCase()}|/`;

test("解析截图里的 ed2k 文件链接：文件名、体积、文件哈希", () => {
  const parsed = describeEd2kLink(fileLink);
  assert.deepEqual(parsed, {
    ed2kUrl: fileLink,
    fileHash: hash,
    fileName: "www.98T.la@300MIUM-1457_restored.mp4",
    fileSize: 5080043638,
  });
  assert.equal(normalizeEd2kLink(fileLink), fileLink);
});

test("AICH 参数与尾部 |/ 原样保留，不重写链接", () => {
  const withAich = `ed2k://|file|ABP-123.mp4|123456|${hash}|h=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567|/`;
  assert.equal(normalizeEd2kLink(withAich), withAich);
  assert.equal(describeEd2kLink(withAich)?.fileHash, hash);
});

test("拒绝服务器链接、缺文件名、非法体积与非法哈希", () => {
  assert.equal(normalizeEd2kLink("ed2k://|server|192.168.1.1|4662|/"), null);
  assert.equal(normalizeEd2kLink("ed2k://|serverlist|http://example.com/server.met|/"), null);
  assert.equal(normalizeEd2kLink(`ed2k://|file||123456|${hash}|/`), null);
  assert.equal(normalizeEd2kLink(`ed2k://|file|a.mp4|0|${hash}|/`), null);
  assert.equal(normalizeEd2kLink(`ed2k://|file|a.mp4|abc|${hash}|/`), null);
  assert.equal(normalizeEd2kLink("ed2k://|file|a.mp4|123456|NOT-A-HASH|/"), null);
});

test("兼容 HTML 实体、尾部括号与重复链接", () => {
  const source = `[下载](${fileLink}) ${fileLink.toUpperCase()}`;
  const links = extractEd2kLinksFromText(source);
  assert.equal(links.length, 1);
  assert.equal(links[0], fileLink);
});

test("富解析按文件哈希去重并保留展示名", () => {
  const second = `ed2k://|file|SSIS-456.mp4|123456|${"A".repeat(32)}|/`;
  const parsed = parseEd2kLinks(`${fileLink}\n${fileLink}\n${second}`);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed.map((item) => item.fileName), [
    "www.98T.la@300MIUM-1457_restored.mp4",
    "SSIS-456.mp4",
  ]);
  assert.equal(parsed[1].fileHash, "a".repeat(32));
});

test("文件名带空格时按 `|` 结构识别，不在空格处截断成伪链接", () => {
  const withSpace = "ed2k://|file|www.98T.la@PRWF-017 小松空_restored.mp4|9355070413|BA99B963E17C29245E3017920A893AB1|/";
  assert.equal(normalizeEd2kLink(withSpace), withSpace);
  assert.deepEqual(describeEd2kLink(withSpace), {
    ed2kUrl: withSpace,
    fileHash: "ba99b963e17c29245e3017920a893ab1",
    fileName: "www.98T.la@PRWF-017 小松空_restored.mp4",
    fileSize: 9355070413,
  });
  assert.deepEqual(extractEd2kLinksFromText(`下载：${withSpace} 提取码 abcd`), [withSpace]);
});

test("多行列表里带空格的文件名逐条识别", () => {
  const first = `ed2k://|file|ABP-123 中文字幕.mp4|123456|${"A".repeat(32)}|/`;
  const second = `ed2k://|file|SSIS 456.mp4|654321|${"B".repeat(32)}|/`;
  assert.deepEqual(extractEd2kLinksFromText(`${first}\n${second}`), [first, second]);
});
