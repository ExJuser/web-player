import assert from "node:assert/strict";
import test from "node:test";

import {
  createGlobalVideoId,
  globalVideoIdPattern,
  isGlobalVideoId,
  normalizeTagKey,
  parseGlobalVideoId,
} from "../shared/mediaIdentity.mjs";

// 这一组断言锁的是"跨端身份口径"（审计文档 C-2 / D-B1 / D-B3 / D-B4）：
// 归一化键与全局视频 id 决定"两个东西是不是同一个"，两侧算不出同一个值就是静默的数据不匹配。
// 测试 import 的是缓存包装之外的纯函数本体。

test("normalizeTagKey folds case, width, punctuation and whitespace", () => {
  assert.equal(normalizeTagKey("  中-文字幕 "), "中文字幕");
  assert.equal(normalizeTagKey("中文字幕"), "中文字幕");
  assert.equal(normalizeTagKey("AI 字幕"), "ai字幕");
  assert.equal(normalizeTagKey("ＡＩ字幕"), "ai字幕");
  assert.equal(normalizeTagKey("ＨＥＨＥ"), "hehe");
  assert.equal(normalizeTagKey(""), "");
  assert.equal(normalizeTagKey(null), "");
  assert.equal(normalizeTagKey(undefined), "");
});

test("createGlobalVideoId keeps the mediaRootId so same-named files never collide", () => {
  assert.equal(createGlobalVideoId("root", "dir/视频A.mp4", 10, 20), "root|dir/视频A.mp4|10|20");
  assert.notEqual(createGlobalVideoId("F", "学习资料/a.mp4", 1, 2), createGlobalVideoId("G", "学习资料/a.mp4", 1, 2));
});

test("parseGlobalVideoId round trips paths that contain the separator", () => {
  const id = createGlobalVideoId("root", "dir|odd|name.mp4", 10, 20);
  assert.deepEqual(parseGlobalVideoId(id), {
    mediaRootId: "root",
    relativePath: "dir|odd|name.mp4",
    size: 10,
    lastModified: 20,
  });
});

test("parseGlobalVideoId rejects ids that are not of the global form", () => {
  for (const value of ["", "only-path", "root|path", "root|path|abc|def", "|path|1|2", "root||1|2", null, 42]) {
    assert.equal(parseGlobalVideoId(value), null, String(value));
  }
});

test("isGlobalVideoId matches the server-side validator", () => {
  assert.equal(isGlobalVideoId("root|dir/a.mp4|10|20"), true);
  assert.equal(isGlobalVideoId("root|dir/a.mp4|-1|1700000000000.5"), true);
  assert.equal(isGlobalVideoId("root|dir/a.mp4|abc|20"), false);
  assert.equal(isGlobalVideoId("no-separators"), false);
  assert.equal(isGlobalVideoId(null), false);
  assert.equal(globalVideoIdPattern.test("root|dir/a.mp4|10|20"), true);
});
