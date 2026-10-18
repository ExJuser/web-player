import assert from "node:assert/strict";
import test from "node:test";

import {
  isRetryableThumbnailJobError,
  maxThumbnailQueryItems,
  parseThumbnailQueryItems,
  summarizeThumbnailJobError,
} from "../server/thumbnailQueryPolicy.mjs";

test("批量查询保留顺序，并逐条指出缺什么字段", () => {
  const items = parseThumbnailQueryItems({
    items: [
      { thumbnailId: "slot-a", rootId: "root", relativePath: "a.mp4", variant: "playlist" },
      { thumbnailId: "", rootId: "root", relativePath: "b.mp4" },
      { thumbnailId: "slot-c", rootId: "", relativePath: "c.mp4" },
      { thumbnailId: "slot-d", rootId: "root", relativePath: "" },
      { thumbnailId: "slot-e", rootId: "root", relativePath: "e.mp4", variant: "resume", seekTime: -3 },
    ],
  });

  assert.equal(items.length, 5);
  assert.equal(items[0].variant, "playlist");
  assert.equal(items[0].error, null);
  assert.match(items[1].error, /缩略图 id/u);
  assert.match(items[2].error, /媒体库 id/u);
  assert.match(items[3].error, /相对路径/u);
  assert.equal(items[4].variant, "resume");
  assert.equal(items[4].seekTime, 0);
});

test("批量查询最多接受 200 条，未知 variant 按 standard", () => {
  const items = parseThumbnailQueryItems({
    items: Array.from({ length: maxThumbnailQueryItems + 10 }, (_, index) => ({
      thumbnailId: `slot-${index}`,
      rootId: "root",
      relativePath: `${index}.mp4`,
      variant: "unknown",
    })),
  });
  assert.equal(items.length, maxThumbnailQueryItems);
  assert.equal(items[0].variant, "standard");
});

test("错误摘要只留第一行并截断", () => {
  assert.equal(summarizeThumbnailJobError(new Error("第一行\n第二行")), "第一行");
  const long = summarizeThumbnailJobError(new Error("x".repeat(300)), 20);
  assert.equal(long.length, 20);
  assert.match(long, /…$/u);
});

test("环境类错误不自动重试，超时和偶发 ffmpeg 失败仍重试", () => {
  assert.equal(isRetryableThumbnailJobError("源文件不存在或当前媒体库不可读。"), false);
  assert.equal(isRetryableThumbnailJobError("浏览器媒体库需要先配置本机路径。"), false);
  assert.equal(isRetryableThumbnailJobError("未检测到 ffmpeg，无法由服务端生成缩略图。"), false);
  assert.equal(isRetryableThumbnailJobError("生成视频缩略图超时。"), true);
  assert.equal(isRetryableThumbnailJobError("ffmpeg 未生成有效的视频缩略图。"), true);
});
