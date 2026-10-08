import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const plan = await importTsModule(new URL("../src/thumbnailQueuePlan.ts", import.meta.url));

const failure = (videoId, name, message = "解码失败") => ({ videoId, name, message });

// 审计文档 T-1：缩略图队列以前只有一个"写回影片状态"的回调——没有分子分母、失败只留
// 一个 status: "failed"（没有原因、没有清单、没有重试入口）。这一组断言锁住新的口径。

test("失败清单按 videoId 去重，重试后又失败只留最新一条", () => {
  const merged = plan.mergeThumbnailQueueFailures(
    [failure("a", "A.mkv", "旧原因")],
    [failure("a", "A.mkv", "新原因"), failure("b", "B.mkv")],
  );
  assert.deepEqual(merged.map((item) => [item.videoId, item.message]), [["a", "新原因"], ["b", "解码失败"]]);
});

test("失败清单有上限，不会随浏览无限增长", () => {
  const many = Array.from({ length: plan.thumbnailQueueFailureLimit + 20 }, (_, index) => failure(`v${index}`, `V${index}.mkv`));
  assert.equal(plan.mergeThumbnailQueueFailures([], many).length, plan.thumbnailQueueFailureLimit);
});

test("没有失败项就不出行：正常生成中每张卡片自己有 loading 态", () => {
  assert.equal(plan.describeThumbnailQueueRow(plan.emptyThumbnailQueueProgress), null);
  assert.equal(plan.describeThumbnailQueueRow({ isRunning: true, total: 20, done: 5, failed: [] }), null);
});

test("有失败项时给出分子分母、失败条数与原因", () => {
  const row = plan.describeThumbnailQueueRow({
    isRunning: false,
    total: 20,
    done: 18,
    failed: [failure("a", "A.mkv", "文件已被删除"), failure("b", "B.mkv")],
  });
  assert.equal(row.statusText, "2 张缩略图生成失败");
  assert.match(row.meta, /已完成 18\/20/);
  assert.match(row.meta, /失败 2 张/);
  assert.match(row.meta, /A\.mkv（文件已被删除）/);
  // 没停在跑就不打百分比：一个静止的百分比会被读成"卡住了"。
  assert.equal(row.percent, null);
});

test("重试进行中显示百分比，并只列前几个文件名", () => {
  const failures = [
    failure("a", "一个很长很长的文件名用来验证截断行为.mkv"),
    failure("b", "B.mkv"),
    failure("c", "C.mkv"),
  ];
  const row = plan.describeThumbnailQueueRow({ isRunning: true, total: 4, done: 1, failed: failures });
  assert.equal(row.statusText, "正在重试失败的缩略图");
  assert.equal(row.percent, 25);
  assert.match(row.meta, /等 3 张/);
  assert.match(row.meta, /…/);
});

test("分母为 0 或计数越界时不撒谎", () => {
  const row = plan.describeThumbnailQueueRow({ isRunning: true, total: 0, done: 3, failed: [failure("a", "A.mkv")] });
  assert.equal(row.percent, null);
  assert.equal(row.meta.includes("已完成"), false);
  const clamped = plan.describeThumbnailQueueRow({ isRunning: true, total: 2, done: 9, failed: [failure("a", "A.mkv")] });
  assert.equal(clamped.percent, 100);
  assert.match(clamped.meta, /已完成 2\/2/);
});

test("没有原因时也说清楚，不留空括号", () => {
  const row = plan.describeThumbnailQueueRow({ isRunning: false, total: 1, done: 0, failed: [{ videoId: "a", name: "A.mkv", message: "" }] });
  assert.match(row.meta, /A\.mkv（未给出原因）/);
});
