import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPlayerTitleCopyTargets,
  createPlayerTitleCopyMessage,
  resolvePlayerTitleCopyText,
  shortenForNotice,
  stripAvidFromTitle,
} from "../src/playerTitleCopyCore.mjs";

// 顶栏标题的三种复制粒度（完整 / 去番号 / 番号）只有一份实现，
// 这里盯住三件事：去番号删得干净、删空了要标成不可用、提示文案不撒谎。

test("完整标题原样保留，去番号只删番号本体", () => {
  const targets = buildPlayerTitleCopyTargets({
    title: "ABP-123 某某标题 1080p",
    filename: "ABP-123 某某标题 1080p.mp4",
  });
  assert.equal(targets.full, "ABP-123 某某标题 1080p");
  assert.equal(targets.avid, "ABP-123");
  assert.equal(targets.hasAvid, true);
  assert.equal(targets.withoutAvid, "某某标题 1080p");
  assert.equal(targets.canCopyWithoutAvid, true);
});

test("番号在括号里时，去番号会把空括号一起清掉", () => {
  assert.equal(stripAvidFromTitle("[ABP-123] 标题", "ABP-123"), "标题");
  assert.equal(stripAvidFromTitle("【ABP-123】标题", "ABP-123"), "标题");
  assert.equal(stripAvidFromTitle("标题 ABP-123", "ABP-123"), "标题");
});

test("全角写法与不同分隔符都能删掉", () => {
  const cases = [
    ["ＡＢＰ－１２３ 标题", "ABP-123", "标题"],
    ["abp_123 标题", "ABP-123", "标题"],
    ["ABP 123 标题", "ABP-123", "标题"],
    ["标题·ABP-123·副标题", "ABP-123", "标题 副标题"],
  ];
  for (const [title, avid, expected] of cases) {
    assert.equal(stripAvidFromTitle(title, avid), expected, `${title} 去掉 ${avid}`);
  }
});

test("番号带字母后缀时（ABP-123C）整段算番号", () => {
  assert.equal(stripAvidFromTitle("ABP-123C 标题", "ABP-123C"), "标题");
  assert.equal(stripAvidFromTitle("MXGS-846UC 标题", "MXGS-846UC"), "标题");
});

test("标题里只有番号时，去番号版不可用而不是复制空串", () => {
  const targets = buildPlayerTitleCopyTargets({ title: "ABP-123", filename: "ABP-123.mp4" });
  assert.equal(targets.withoutAvid, "");
  assert.equal(targets.canCopyWithoutAvid, false);
  assert.equal(targets.canCopyFull, true);
});

test("没有番号时不提供去番号副本，也不影响完整标题", () => {
  const targets = buildPlayerTitleCopyTargets({
    title: "家庭录像 2024 春",
    filename: "家庭录像 2024 春.mp4",
  });
  assert.equal(targets.avid, "");
  assert.equal(targets.hasAvid, false);
  assert.equal(targets.withoutAvid, "家庭录像 2024 春");
  assert.equal(targets.canCopyWithoutAvid, false);
  assert.equal(targets.canCopyFull, true);
});

test("番号优先从文件名取，文件名取不到时退回标题文本", () => {
  const fromFilename = buildPlayerTitleCopyTargets({ title: "标题", filename: "SSIS-001 标题.mp4" });
  assert.equal(fromFilename.avid, "SSIS-001");
  const fromTitle = buildPlayerTitleCopyTargets({ title: "SSIS-001 标题", filename: "标题.mp4" });
  assert.equal(fromTitle.avid, "SSIS-001");
  assert.equal(fromTitle.withoutAvid, "标题");
});

test("空标题不产生可复制目标", () => {
  const targets = buildPlayerTitleCopyTargets({ title: "   ", filename: "" });
  assert.equal(targets.canCopyFull, false);
  assert.equal(targets.canCopyWithoutAvid, false);
  assert.equal(resolvePlayerTitleCopyText(targets, "full"), "");
});

test("按粒度取文本：未知粒度退回完整标题", () => {
  const targets = buildPlayerTitleCopyTargets({ title: "ABP-123 标题", filename: "ABP-123.mp4" });
  assert.equal(resolvePlayerTitleCopyText(targets, "full"), "ABP-123 标题");
  assert.equal(resolvePlayerTitleCopyText(targets, "withoutAvid"), "标题");
  assert.equal(resolvePlayerTitleCopyText(targets, "avid"), "ABP-123");
  assert.equal(resolvePlayerTitleCopyText(targets, "other"), "ABP-123 标题");
  assert.equal(resolvePlayerTitleCopyText(undefined, "full"), "");
});

test("提示文案带上粒度标签，番号那条沿用既有说法", () => {
  const targets = buildPlayerTitleCopyTargets({ title: "ABP-123 标题", filename: "ABP-123.mp4" });
  assert.equal(createPlayerTitleCopyMessage(targets, "avid"), "已复制番号：ABP-123");
  assert.equal(createPlayerTitleCopyMessage(targets, "full"), "已复制标题：ABP-123 标题");
  assert.equal(createPlayerTitleCopyMessage(targets, "withoutAvid"), "已复制标题（去番号）：标题");
});

test("提示只显示截断版，长标题不把提示条撑开", () => {
  assert.equal(shortenForNotice("短标题"), "短标题");
  const long = "很长的标题".repeat(20);
  const shortened = shortenForNotice(long, 10);
  assert.equal(shortened.length, 10);
  assert.ok(shortened.endsWith("…"));
  const targets = buildPlayerTitleCopyTargets({ title: long, filename: "ABP-123.mp4" });
  // 剪贴板里是全文，提示里是截断版：两者不能混用。
  assert.equal(resolvePlayerTitleCopyText(targets, "full"), long.trim());
  assert.ok(createPlayerTitleCopyMessage(targets, "full").length < long.length);
});
