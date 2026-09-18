import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 静态类名守卫：库外文件清理页用到的每个 class 必须在样式表里有定义。
 *
 * 起因：清单行与结果面板的「复制路径」写了 `className="link-button"`，而全项目都没有
 * `.link-button` 规则，按钮于是退回浏览器原生样式（浅色白底黑框），在深色主题里格外刺眼。
 * 这类「类名写了但没定义」的问题编译和运行都不报错，只能靠这条守卫拦住。
 */
const componentFiles = [
  "LibraryCleanupSection.tsx",
  "LibraryCleanupCategoryNav.tsx",
  "LibraryCleanupList.tsx",
  "LibraryCleanupActionBar.tsx",
  "LibraryCleanupConfirmDialog.tsx",
  "LibraryCleanupPreview.tsx",
  "LibraryCleanupResultPanel.tsx",
];

const styleFiles = [
  "../src/styles.css",
  "../src/responsive.css",
  "../src/styles/foundations/tokens.css",
  "../src/styles/features/library-cleanup.css",
];

/** 故意不写自己规则、只作为钩子存在的类：外观由同一元素上的基础类提供。 */
const hookClassesWithoutOwnRules = new Map([
  ["library-cleanup-status-item", "外观来自父级 .library-cleanup-status"],
  ["library-cleanup-preview-zoom", "外观来自 .secondary-button"],
]);

/** className 里出现的静态类名；模板字面量里的 ${...} 动态片段先剥掉（会留下以 - 结尾的前缀）。 */
function collectClassNames(source) {
  const names = new Set();
  for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    const raw = (match[1] ?? match[2] ?? "").replace(/\$\{[^}]*\}/g, " ");
    for (const token of raw.split(/\s+/)) {
      if (/^[a-z][a-z0-9-]*$/.test(token)) names.add(token);
    }
  }
  return names;
}

const styles = (await Promise.all(
  styleFiles.map((relativePath) => readFile(new URL(relativePath, import.meta.url), "utf8")),
)).join("\n");

const usedClassNames = new Map();
for (const fileName of componentFiles) {
  const source = await readFile(new URL(`../src/${fileName}`, import.meta.url), "utf8");
  for (const name of collectClassNames(source)) {
    if (!usedClassNames.has(name)) usedClassNames.set(name, []);
    usedClassNames.get(name).push(fileName);
  }
}

test("清理页用到的 class 在样式表里都有定义，不会退回浏览器原生按钮", () => {
  const problems = [];
  for (const [name, files] of usedClassNames) {
    if (hookClassesWithoutOwnRules.has(name)) continue;
    const where = `（${[...new Set(files)].join("、")}）`;
    if (name.endsWith("-")) {
      // 动态后缀（如 library-cleanup-badge-${category}）：只校验静态前缀有定义。
      const prefix = name.slice(0, -1);
      if (!styles.includes(`.${prefix}`)) problems.push(`${name}*：前缀 .${prefix} 未定义${where}`);
      continue;
    }
    if (!styles.includes(`.${name}`)) problems.push(`${name}${where}`);
  }
  assert.deepEqual(problems, []);
});

test("「复制路径」用项目既有的 text-button 文字动作样式", () => {
  const textButtonFiles = usedClassNames.get("text-button") ?? [];
  for (const fileName of ["LibraryCleanupList.tsx", "LibraryCleanupResultPanel.tsx"]) {
    assert.ok(textButtonFiles.includes(fileName), `${fileName} 的复制路径应使用 text-button`);
  }
  assert.equal(usedClassNames.has("link-button"), false, "link-button 在项目里没有定义，不要再用");
});

test("清单行内容区负责预览，左侧选择带与右侧动作区独立交互", () => {
  // 主内容区单击预览、双击放大；勾选只由左侧整行高的选择带触发。
  assert.equal(usedClassNames.has("library-cleanup-row-preview"), false, "整行点击改由行自身的 onClick 处理");
  assert.equal(usedClassNames.has("library-cleanup-preview-button"), false, "行内也不要独立的预览图标按钮，它会打乱列的上下对齐");
  // 文本单元格要让点击冒泡到行上：再写 pointer-events: none 就等于「点在文件名上没反应」。
  assert.doesNotMatch(styles, /\.library-cleanup-row-main,[^}]*pointer-events:\s*none;/s);
  // 不可勾选的条目也能查看详情，因此预览手势不应受 selectable 限制。
  assert.match(styles, /\.library-cleanup-row\s*\{[^}]*cursor:\s*pointer;[^}]*\}/s);
  assert.match(styles, /\.library-cleanup-row-check\s*\{[^}]*align-self:\s*stretch;[^}]*cursor:\s*pointer;[^}]*\}/s);
  assert.match(styles, /\.library-cleanup-row-check,\s*\.library-cleanup-row-actions\s*\{[^}]*z-index:\s*1;[^}]*\}/s);
});
