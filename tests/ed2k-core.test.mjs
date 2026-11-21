import assert from "node:assert/strict";
import test from "node:test";

import {
  describeEd2kLink,
  normalizeEd2kLink,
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

test("文件名带空格时按 `|` 结构识别，不在空格处截断成伪链接", () => {
  const withSpace = "ed2k://|file|www.98T.la@PRWF-017 小松空_restored.mp4|9355070413|BA99B963E17C29245E3017920A893AB1|/";
  assert.equal(normalizeEd2kLink(withSpace), withSpace);
  assert.deepEqual(describeEd2kLink(withSpace), {
    ed2kUrl: withSpace,
    fileHash: "ba99b963e17c29245e3017920a893ab1",
    fileName: "www.98T.la@PRWF-017 小松空_restored.mp4",
    fileSize: 9355070413,
  });
});

