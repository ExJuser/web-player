import assert from "node:assert/strict";
import test from "node:test";

import {
  actorCopyFilterThreshold,
  actorCopyInlineSeparator,
  actorCopyLineSeparator,
  actorCopyTitlePreviewLimit,
  createActorCopyEntryModel,
  filterActorCopyNames,
  joinActorNamesForCopy,
  normalizeActorCopyNames,
  shouldShowActorCopyFilter,
} from "../src/actorCopyCore.mjs";

test("演员名去空白、按归一化 key 去重并保留原顺序", () => {
  assert.deepEqual(
    normalizeActorCopyNames([" 演员甲 ", "演员甲", "ＡＢＣ", "abc", "", null, "演员乙"]),
    ["演员甲", "ＡＢＣ", "演员乙"],
    "全半角与大小写视为同一个演员，但显示名保留第一次出现的样子",
  );
});

test("单演员入口沿用点一下直接复制的提示", () => {
  const entry = createActorCopyEntryModel(["演员甲"]);
  assert.equal(entry.count, 1);
  assert.equal(entry.isMulti, false);
  assert.equal(entry.primaryName, "演员甲");
  assert.equal(entry.extraCount, 0);
  assert.match(entry.title, /点击复制演员名/);
  assert.equal(entry.ariaLabel, "复制演员名：演员甲");
});

test("多演员入口只给首位与剩余人数，完整名单不进 tooltip", () => {
  const names = ["演员甲", "演员乙", "演员丙", "演员丁"];
  const entry = createActorCopyEntryModel(names);
  assert.equal(entry.count, 4);
  assert.equal(entry.isMulti, true);
  assert.equal(entry.primaryName, "演员甲");
  assert.equal(entry.extraCount, 3);
  assert.equal(entry.title, "共 4 位演员：演员甲、演员乙、演员丙、演员丁\n点击查看演员表，可逐个复制");
  assert.equal(entry.ariaLabel, "查看演员表，共 4 位演员");
});

test("接近解析上限的演员表也不会撑出超长 tooltip", () => {
  const names = Array.from({ length: 100 }, (_, index) => `演员${String(index + 1).padStart(3, "0")}`);
  const entry = createActorCopyEntryModel(names);
  assert.equal(entry.count, 100);
  assert.equal(entry.extraCount, 99);
  const previewNames = entry.title.split("\n")[0].replace(/^共 100 位演员：/u, "").replace(/…$/u, "").split("、");
  assert.equal(previewNames.length, actorCopyTitlePreviewLimit, "tooltip 只预览固定几位");
  assert.match(entry.title, /…/);
  assert.ok(entry.title.length < 120, `tooltip 不该随演员数量线性增长：${entry.title.length}`);
});

test("整份复制支持每行一位与顿号一行两种分隔", () => {
  const names = ["演员甲", "演员乙", "演员丙"];
  assert.equal(joinActorNamesForCopy(names), names.join(actorCopyLineSeparator));
  assert.equal(joinActorNamesForCopy(names, "lines"), "演员甲\n演员乙\n演员丙");
  assert.equal(joinActorNamesForCopy(names, "inline"), `演员甲${actorCopyInlineSeparator}演员乙${actorCopyInlineSeparator}演员丙`);
  assert.equal(joinActorNamesForCopy([]), "");
  assert.equal(joinActorNamesForCopy([" 演员甲 ", "演员甲"], "inline"), "演员甲");
});

test("筛选按归一化包含匹配，空关键词返回完整名单", () => {
  const names = ["Alice", "Bob", "阿部乃みく", "ＡＢＣ"];
  assert.deepEqual(filterActorCopyNames(names, ""), names);
  assert.deepEqual(filterActorCopyNames(names, "  "), names);
  assert.deepEqual(filterActorCopyNames(names, "alice"), ["Alice"]);
  assert.deepEqual(filterActorCopyNames(names, "abc"), ["ＡＢＣ"], "全半角归一后匹配");
  assert.deepEqual(filterActorCopyNames(names, "みく"), ["阿部乃みく"]);
  assert.deepEqual(filterActorCopyNames(names, "没有这个演员"), []);
});

test("筛选框只在演员多到值得占一行时出现", () => {
  assert.equal(actorCopyFilterThreshold, 8);
  assert.equal(shouldShowActorCopyFilter(actorCopyFilterThreshold - 1), false);
  assert.equal(shouldShowActorCopyFilter(actorCopyFilterThreshold), true);
  assert.equal(shouldShowActorCopyFilter(100), true);
});
