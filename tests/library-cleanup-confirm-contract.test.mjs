import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageSource = await readFile(new URL("../src/useLibraryCleanupPage.ts", import.meta.url), "utf8");
const sectionSource = await readFile(new URL("../src/LibraryCleanupSection.tsx", import.meta.url), "utf8");

/** 「已选统计」那个 effect 的源码片段：它和确认弹窗用的是同一个 /cleanup/prepare 接口。 */
function statsEffectSource() {
  const start = pageSource.indexOf("// 已选统计");
  assert.ok(start !== -1, "找不到已选统计 effect");
  // 只定位到该 effect 的结尾（`}, [`），不锁死依赖数组内容：依赖项会随重构调整，
  // 这个用例要守的是 effect 体内的写法（不写 preparation、失败要有回执）。
  const end = pageSource.indexOf("\n  }, [", start);
  assert.ok(end > start, "已选统计 effect 的结束位置变了，本测试要同步更新定位方式");
  return pageSource.slice(start, end);
}

test("勾选或「选择低风险项」只统计已选，不会自己弹出永久删除确认框", () => {
  const statsEffect = statsEffectSource();
  assert.doesNotMatch(statsEffect, /setPreparation\(/, "统计已选不能写 preparation——那是确认弹窗的快照，会自动打开弹窗");
  assert.doesNotMatch(statsEffect, /setPreparationError\(/);

  assert.doesNotMatch(sectionSource, /if \(preparation\) setIsConfirmOpen\(true\)/, "确认框不能由 preparation 的存在自动打开");
  const openCalls = sectionSource.match(/setIsConfirmOpen\(true\)/g) ?? [];
  assert.equal(openCalls.length, 1, "打开确认框只允许一个入口：用户点「删除选中文件」");

  const openStart = sectionSource.indexOf("onOpenConfirm={() =>");
  assert.ok(openStart !== -1, "找不到确认入口");
  const openHandler = sectionSource.slice(openStart, sectionSource.indexOf("}}", openStart));
  assert.match(openHandler, /setIsConfirmOpen\(true\)/);
  assert.match(openHandler, /actions\.openConfirm\(\)/);
});

test("已选统计失败要写在动作条上，不能静默显示「已选 0 个」", () => {
  assert.match(statsEffectSource(), /setSelectedSummaryError\(/);
  assert.match(pageSource, /selectedSummaryError: string \| null;/);
  assert.match(sectionSource, /summaryError=\{controller\.selectedSummaryError\}/);
});
