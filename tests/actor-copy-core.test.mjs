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
  partitionActorCopyNamesByGender,
  resolveActorCopyArchiveIds,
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

test("每位演员按名字对齐到自己的档案 id，未收录的只保留复制", () => {
  const names = ["結城りの", "トニー大木", "三上悠亜"];
  assert.deepEqual(
    resolveActorCopyArchiveIds(names, [
      { id: "actor:tony", name: "トニー大木" },
      { id: "actor:yuki", name: "結城りの" },
    ]),
    ["actor:yuki", "actor:tony", null],
    "档案目标顺序与名单无关，按名字对齐；没有档案的演员给 null",
  );
});

test("档案对齐按归一化 key 匹配，同名档案只认第一个", () => {
  assert.deepEqual(
    resolveActorCopyArchiveIds(["ＡＢＣ", "abc"], [{ id: "actor:abc", name: "abc" }]),
    ["actor:abc"],
    "全半角归一后是同一个演员，名单本身也去重",
  );
  assert.deepEqual(
    resolveActorCopyArchiveIds(["演员甲"], [
      { id: "actor:first", name: " 演员甲 " },
      { id: "actor:second", name: "演员甲" },
    ]),
    ["actor:first"],
    "同名档案只认第一个，不能把用户带到另一个人的档案",
  );
  assert.deepEqual(resolveActorCopyArchiveIds(["演员甲"], []), [null]);
  assert.deepEqual(resolveActorCopyArchiveIds(["演员甲"], [{ id: "", name: "演员甲" }]), [null]);
});

test("筛选框只在演员多到值得占一行时出现", () => {
  assert.equal(actorCopyFilterThreshold, 8);
  assert.equal(shouldShowActorCopyFilter(actorCopyFilterThreshold - 1), false);
  assert.equal(shouldShowActorCopyFilter(actorCopyFilterThreshold), true);
  assert.equal(shouldShowActorCopyFilter(100), true);
});

test("按档案性别拆分复制名单，只过滤明确男性", () => {
  const names = ["男演员", "女演员", "未知演员"];
  const partition = partitionActorCopyNamesByGender(names, [
    { id: "actor:male", name: "男演员", gender: "male" },
    { id: "actor:female", name: "女演员", gender: "female" },
    { id: "actor:unknown", name: "未知演员", gender: "unknown" },
  ]);
  assert.deepEqual(partition.maleNames, ["男演员"]);
  assert.deepEqual(partition.names, ["女演员", "未知演员"], "女性与性别未知的演员都保留");

  assert.deepEqual(
    partitionActorCopyNamesByGender([" 男演员 "], [{ id: "actor:male", name: "男演员", gender: " MALE " }]),
    { names: [], maleNames: ["男演员"] },
    "性别值大小写/空白归一后再判断",
  );
  assert.deepEqual(partitionActorCopyNamesByGender(["无档案演员"], []), { names: ["无档案演员"], maleNames: [] });
  assert.deepEqual(partitionActorCopyNamesByGender(["女演员"], [{ id: "actor:female", name: "女演员" }]), {
    names: ["女演员"],
    maleNames: [],
  });
});
