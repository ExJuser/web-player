import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sectionSource = await readFile(new URL("../src/LibraryCleanupSection.tsx", import.meta.url), "utf8");
const topBarSource = await readFile(new URL("../src/PlayerTopBar.tsx", import.meta.url), "utf8");

test("清理页头不再自己放「返回首页」——整页视图的回家入口由顶栏统一提供", () => {
  const headerStart = sectionSource.indexOf('<header className="library-cleanup-head">');
  const headerEnd = sectionSource.indexOf("</header>", headerStart);
  assert.ok(headerStart !== -1 && headerEnd > headerStart, "找不到清理页头");
  const header = sectionSource.slice(headerStart, headerEnd);
  assert.equal((header.match(/<button/g) ?? []).length, 1, "页头只该留「重新扫描媒体库」，不要再放一个和顶栏重复的返回按钮");
  assert.match(header, /重新扫描媒体库/);
  assert.doesNotMatch(header, /<p[ >]/, "页头不要再加解释段落：会删什么、不会删什么已经由分类名、风险提示和确认弹窗说清楚了");
  assert.doesNotMatch(sectionSource, /onGoHome/, "没人用的回家 prop 不要留在组件签名里");
  assert.doesNotMatch(sectionSource, /ArrowLeft/, "返回按钮的图标导入也要一起清掉");

  // 顶栏那一个必须还在：它一没，整页视图（看图/探索/清理…）就都没有回家的入口了。
  assert.match(topBarSource, /className="secondary-button top-home-button"[\s\S]{0,160}onClick=\{onShowHome\}/);
});
