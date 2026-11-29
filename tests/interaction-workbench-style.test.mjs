import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const paletteStyles = await readFile(new URL("../src/styles/features/command-palette.css", import.meta.url), "utf8");
const workbenchStyles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const styleEntry = await readFile(new URL("../src/styles/index.css", import.meta.url), "utf8");

function requireRuleBody(match, selector) {
  assert.ok(match?.groups?.body, `缺少样式规则：${selector}`);
  return match.groups.body;
}

test("new interaction surfaces are registered in the style entry", () => {
  assert.match(styleEntry, /@import "\.\/features\/command-palette\.css";/);
});

test("command palette is a top-anchored, bounded overlay", () => {
  const backdrop = requireRuleBody(paletteStyles.match(/\.command-palette-backdrop\s*\{(?<body>[^}]+)\}/), ".command-palette-backdrop");
  assert.match(backdrop, /align-items:\s*flex-start;/);
  assert.match(backdrop, /padding-top:\s*max\(18px, 7vh\);/);

  const surface = requireRuleBody(paletteStyles.match(/\n\.command-palette\s*\{(?<body>[^}]+)\}/), ".command-palette");
  assert.match(surface, /width:\s*min\(660px, 100%\);/);
  assert.match(surface, /max-height:\s*min\(78vh, 720px\);/);
});

test("command palette result list scrolls with the project's custom scrollbar", () => {
  const list = paletteStyles.match(/\.command-palette-list\s*\{(?<body>[^}]+)\}/);
  assert.ok(list?.groups?.body, "缺少样式规则：.command-palette-list");
  assert.match(list?.groups?.body ?? "", /overflow-y:\s*auto;/);
  assert.match(list?.groups?.body ?? "", /max-height:\s*min\(46vh, 380px\);/);
  assert.match(list?.groups?.body ?? "", /overscroll-behavior:\s*contain;/);
  assert.match(paletteStyles, /\.command-palette-list::-webkit-scrollbar\s*\{/);
  assert.match(paletteStyles, /\.command-palette-list::-webkit-scrollbar-thumb\s*\{/);
});

test("command palette rows define explicit background, active, disabled, and focus states", () => {
  const item = paletteStyles.match(/\n\.command-palette-item\s*\{(?<body>[^}]+)\}/);
  assert.ok(item?.groups?.body, "缺少样式规则：.command-palette-item");
  assert.match(item?.groups?.body ?? "", /background:\s*var\(--color-surface-1\);/);
  assert.match(paletteStyles, /\.command-palette-item\.is-active:not\(\.is-disabled\)/);
  const disabled = paletteStyles.match(/\.command-palette-item\.is-disabled\s*\{(?<body>[^}]+)\}/);
  assert.ok(disabled?.groups?.body, "缺少样式规则：.command-palette-item.is-disabled");
  assert.match(disabled?.groups?.body ?? "", /background:\s*var\(--color-surface-2\);/);
  assert.match(disabled?.groups?.body ?? "", /cursor:\s*not-allowed;/);
  assert.match(paletteStyles, /\.command-palette-item:focus-visible\s*\{/);
  assert.match(paletteStyles, /\.command-palette-close:hover/);
});

test("command palette uses theme tokens so both light and dark themes are covered", () => {
  const hexColors = paletteStyles.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.deepEqual(hexColors, [], "命令面板样式不应写死颜色，避免漏掉浅色主题");
  assert.match(paletteStyles, /var\(--color-surface-1\)/);
  assert.match(paletteStyles, /var\(--color-text-muted\)/);
  assert.match(paletteStyles, /var\(--color-focus-ring\)/);
});

test("command palette meta column is bounded by definite units, not percentages", () => {
  // 该列是 auto 轨道：百分比 max-width 会与轨道尺寸形成循环，
  // Chrome 内在尺寸计算时按极小值处理，整列会塌成两三个字符（曾出现的实际 UI 异常）。
  assert.doesNotMatch(paletteStyles, /\.command-palette-item-meta\s*\{[^}]*max-width:\s*\d+%/s);
  const meta = paletteStyles.match(/\n\.command-palette-item-meta\s*\{(?<body>[^}]+)\}/);
  assert.ok(meta?.groups?.body, "缺少样式规则：.command-palette-item-meta");
  assert.match(meta?.groups?.body ?? "", /max-width:\s*180px;/);
  assert.match(paletteStyles, /\.command-palette-item-meta\s*\{\s*max-width:\s*112px;/);

  // 标题列必须允许收缩，否则长标题会把 meta 挤没
  const title = paletteStyles.match(/\n\.command-palette-item-title\s*\{(?<body>[^}]+)\}/);
  assert.ok(title?.groups?.body, "缺少样式规则：.command-palette-item-title");
  assert.match(title?.groups?.body ?? "", /min-width:\s*0;/);
});

test("marker drag states are explicit", () => {
  assert.match(workbenchStyles, /\.timeline-highlights button\.is-dragging::before\s*\{/);
  assert.doesNotMatch(workbenchStyles, /timeline-edit/);
  assert.match(workbenchStyles, /\.timeline-highlights button\s*\{[^}]*touch-action:\s*none;/s);
  assert.match(workbenchStyles, /\.timeline-highlights button\.is-dragging\s*\{[^}]*cursor:\s*grabbing;/s);
});
