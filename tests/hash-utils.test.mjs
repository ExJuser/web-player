import assert from "node:assert/strict";
import test from "node:test";

import { hashValue } from "../server/hashUtils.mjs";
import {
  fnv1aBase36,
  fnv1aNumber,
  fnv1aNumberOverCodePoints,
  fnv1aNumberSeeded,
} from "../shared/hashUtils.mjs";

test("hashValue returns stable sha256 hex values", () => {
  assert.equal(hashValue("web-player"), hashValue("web-player"));
  assert.notEqual(hashValue("web-player"), hashValue("Web-Player"));
  assert.match(hashValue("web-player"), /^[a-f0-9]{64}$/);
});

// 下面这一组是 shared/hashUtils.mjs 的「冻结输出」测试（审计文档 C-1 / D-B5）。
// FNV-1a 算出来的值是**持久化身份**的一部分——媒体库 id、看图库 id、版本关系分组 id、
// 缩略图缓存文件名都用它——所以这里刻意写死期望值：任何改动都必须是一次有意识的迁移，
// 而不是"看起来只是把两份实现合并了"。

test("fnv1aNumber matches the frozen FNV-1a output", () => {
  assert.equal(fnv1aNumber(""), 2166136261);
  assert.equal(fnv1aNumber("a"), 3826002220);
  assert.equal(fnv1aNumber("local-web-player"), 2104521407);
  assert.equal(fnv1aNumber("影片-01.mkv"), 3663989543);
});

test("fnv1aBase36 is the unsigned base36 form used for media ids", () => {
  assert.equal(fnv1aBase36(""), "ztntfp");
  assert.equal(fnv1aBase36("a"), "1r9wi7g");
  assert.equal(fnv1aBase36("local-web-player"), "ysz73z");
  assert.equal(fnv1aBase36("影片-01.mkv"), "1olg0fb");
  assert.equal(fnv1aBase36("movies|Movie.mkv|1|1"), fnv1aNumber("movies|Movie.mkv|1|1").toString(36));
});

test("fnv1aNumberSeeded only differs by the initial xor", () => {
  assert.equal(fnv1aNumberSeeded("value", 0), fnv1aNumber("value"));
  assert.equal(fnv1aNumberSeeded("value", 3), 1260590311);
  assert.equal(fnv1aNumberSeeded("value", 3), fnv1aNumberSeeded("value", 3));
});

test("the code-point variant keeps the feed's own口径 for astral characters", () => {
  // BMP 之内两者一致。
  assert.equal(fnv1aNumberOverCodePoints("abc"), fnv1aNumber("abc"));
  assert.equal(fnv1aNumberOverCodePoints("影片-01.mkv"), fnv1aNumber("影片-01.mkv"));
  // BMP 之外（代理对）刻意不同：合并成一份会静默改变刷片流的排序/轮换，所以差异被测试锁住。
  assert.notEqual(fnv1aNumberOverCodePoints("🎬"), fnv1aNumber("🎬"));
  assert.equal(fnv1aNumberOverCodePoints("🎬"), fnv1aNumber("\ud83c"));
});
