import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sectionSource = await readFile(new URL("../src/LibraryCleanupSection.tsx", import.meta.url), "utf8");
const navSource = await readFile(new URL("../src/LibraryCleanupCategoryNav.tsx", import.meta.url), "utf8");
const cleanupStyles = await readFile(new URL("../src/styles/features/library-cleanup.css", import.meta.url), "utf8");
const globalStyles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const controlSelectSource = await readFile(new URL("../src/ControlSelect.tsx", import.meta.url), "utf8");

test("排序控件属于清单工具栏，不回到左侧分类导航", () => {
  assert.doesNotMatch(navSource, /ControlSelect/, "排序下拉不该塞回左侧分类导航");
  assert.doesNotMatch(navSource, /onSortChange/);

  const toolbarStart = sectionSource.indexOf("library-cleanup-toolbar");
  const contentStart = sectionSource.indexOf("library-cleanup-content");
  const sortIndex = sectionSource.indexOf('ariaLabel="库外文件排序方式"');
  assert.ok(toolbarStart !== -1, "缺少清单工具栏");
  assert.ok(contentStart !== -1, "缺少清单内容区");
  assert.ok(sortIndex !== -1, "缺少排序控件");
  assert.ok(sortIndex > toolbarStart && sortIndex < contentStart, "排序控件必须落在搜索框同一行的工具栏里");

  assert.match(cleanupStyles, /\.library-cleanup-sort-control\s*\{[^}]*flex:\s*none;/s);
  assert.match(cleanupStyles, /\.library-cleanup-toolbar\s*\{[^}]*flex-wrap:\s*wrap;/s);
});

test("搜索框不再用可见文字重复 placeholder 的文案", () => {
  const search = sectionSource.match(/<label className="library-cleanup-search">(?<body>[^]*?)<\/label>/);
  assert.ok(search?.groups?.body, "缺少搜索框");
  assert.doesNotMatch(search.groups.body, /<span/, "搜索框里只留 input，文案交给 placeholder 与 aria-label");
  assert.match(search.groups.body, /placeholder="在当前位置及子文件夹中搜索…"/);
  assert.match(search.groups.body, /aria-label="在当前位置及子文件夹中搜索"/);
});

test("工具栏里的排序下拉向下弹，不盖住上面的页头与状态条", () => {
  // ControlSelect 默认向上弹（播放器控制条在底部，必须向上）；工具栏要显式选向下。
  assert.match(controlSelectSource, /placement\?: "up" \| "down"/);
  assert.match(controlSelectSource, /placement === "down" \? " is-below" : ""/);
  assert.match(sectionSource, /ariaLabel="库外文件排序方式"[\s\S]{0,220}placement="down"/);
  assert.match(
    globalStyles,
    /\.control-select-list\.is-below\s*\{[^}]*top:\s*calc\(100% \+ 6px\);[^}]*bottom:\s*auto;[^}]*\}/s,
    "向下弹要把默认的 bottom 定位换掉",
  );
});
