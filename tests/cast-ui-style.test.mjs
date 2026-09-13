import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("casting popover is bounded and uses a custom scrollbar", () => {
  const rule = styles.match(/\.cast-popover\s*\{(?<body>[^}]+)\}/);
  assert.ok(rule?.groups?.body, "缺少样式规则：.cast-popover");
  assert.match(rule?.groups?.body ?? "", /max-height:\s*min\(440px,/);
  assert.match(rule?.groups?.body ?? "", /overflow-y:\s*auto;/);
  assert.match(styles, /\.cast-popover::-webkit-scrollbar-thumb\s*\{/);
});

test("casting menu buttons define dark, disabled, and both light theme states", () => {
  assert.match(styles, /\.cast-device-list > button,\s*\.cast-active-device\s*\{[^}]*background:\s*#17212c;/s);
  assert.match(styles, /\.cast-device-list > button:disabled,/);
  assert.match(styles, /\.app-shell\.theme-light \.cast-device-list > button,/);
  assert.match(styles, /:root\[data-theme="light"\] \.cast-device-list > button/);
  assert.match(styles, /\.app-shell\.theme-light \.cast-active-device > button,/);
  assert.match(styles, /:root\[data-theme="light"\] \.cast-active-device > button/);
});

test("casting enhancement controls define explicit dark, disabled, and light states", () => {
  assert.match(styles, /\.cast-enhancement-switch\s*\{[^}]*background:\s*#202a34;/s);
  assert.match(styles, /\.cast-enhancement-settings > select\s*\{[^}]*background:\s*#151f29;/s);
  assert.match(styles, /\.cast-enhancement-switch:disabled,/);
  assert.match(styles, /\.app-shell\.theme-light \.cast-enhancement-switch,/);
  assert.match(styles, /:root\[data-theme="light"\] \.cast-enhancement-switch/);
  assert.match(styles, /\.app-shell\.theme-light \.cast-enhancement-settings > select,/);
  assert.match(styles, /:root\[data-theme="light"\] \.cast-enhancement-settings > select/);
});
