import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("tag editor input and add button use the same control height", () => {
  const inputRule = styles.match(/\.tag-editor-form input\s*\{(?<body>[^}]+)\}/);
  const buttonRule = styles.match(/\.tag-editor-form \.primary-button\s*\{(?<body>[^}]+)\}/);

  assert.ok(inputRule?.groups?.body, "缺少样式规则：.tag-editor-form input");
  assert.ok(buttonRule?.groups?.body, "缺少样式规则：.tag-editor-form .primary-button");

  assert.match(inputRule?.groups?.body ?? "", /height:\s*38px;/);
  assert.match(buttonRule?.groups?.body ?? "", /height:\s*38px;/);
});

test("tag search results stay in normal flow and use a bounded custom list", () => {
  const listRule = styles.match(/\.tag-input-suggestions\s*\{(?<body>[^}]+)\}/);

  assert.ok(listRule?.groups?.body, "缺少样式规则：.tag-input-suggestions");

  assert.doesNotMatch(listRule?.groups?.body ?? "", /position:\s*absolute;/);
  assert.match(listRule?.groups?.body ?? "", /max-height:\s*188px;/);
  assert.match(listRule?.groups?.body ?? "", /overflow:\s*auto;/);
});

test("tag view tabs have light theme coverage in app and root scopes", () => {
  assert.match(styles, /\.tag-view-tabs button\.active\s*\{/);
  assert.match(styles, /\.app-shell\.theme-light \.tag-view-tabs button\s*\{/);
  assert.match(styles, /:root\[data-theme="light"\] \.tag-view-tabs button\s*\{/);
});

test("tag chips have explicit light theme colors in app and root theme scopes", () => {
  const appShellRule = styles.match(
    /\.app-shell\.theme-light \.tag-chip,\s*\.app-shell\.theme-light \.tag-editor-chip\s*\{(?<body>[^}]+)\}/,
  );
  const rootRule = styles.match(
    /:root\[data-theme="light"\] \.tag-chip,\s*:root\[data-theme="light"\] \.tag-editor-chip\s*\{(?<body>[^}]+)\}/,
  );

  assert.ok(appShellRule?.groups?.body, "缺少浅色样式规则：.app-shell.theme-light 标签芯片");
  assert.ok(rootRule?.groups?.body, "缺少浅色样式规则：:root[data-theme=light] 标签芯片");

  for (const body of [appShellRule?.groups?.body ?? "", rootRule?.groups?.body ?? ""]) {
    assert.match(body, /background:\s*#e1f5fd;/);
    assert.match(body, /color:\s*#0077a8;/);
  }
});

test("special insight controls have light theme coverage in app and root theme scopes", () => {
  assert.match(styles, /\.special-tag-group\s*\{(?<body>[^}]+align-content:\s*start;[^}]+)\}/);
  assert.match(styles, /\.special-tag-chart\s*\{(?<body>[^}]+align-content:\s*start;[^}]+)\}/);
  assert.match(styles, /\.app-shell\.theme-light \.special-tag-insight,/);
  assert.match(styles, /\.app-shell\.theme-light \.special-tag-insight-meter,/);
  assert.match(styles, /\.special-tag-insight-meter span\s*\{(?<body>[^}]+height:\s*var\(--tag-share\);[^}]+)\}/);
  assert.match(styles, /:root\[data-theme="light"\] \.special-tag-insight\s*\{/);
  assert.match(styles, /:root\[data-theme="light"\] \.special-tag-insight-copy small\s*\{/);
  assert.match(styles, /\.app-shell\.theme-light \.special-insight-tabs button:hover,/);
  assert.match(styles, /:root\[data-theme="light"\] \.special-insight-video-row:focus-visible\s*\{/);
});

test("watch activity controls have responsive and light theme coverage", () => {
  assert.match(styles, /\.watch-activity-calendar\s*\{(?<body>[^}]+grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);[^}]+)\}/);
  assert.match(styles, /\.watch-activity-month\s*\{(?<body>[^}]+background:\s*#1b222c;[^}]+)\}/);
  assert.match(styles, /\.watch-activity-month-days\s*\{(?<body>[^}]+grid-template-columns:\s*repeat\(7,\s*minmax\(28px,\s*1fr\)\);[^}]+)\}/);
  assert.match(styles, /\.watch-activity-day\s*\{(?<body>[^}]+aspect-ratio:\s*1;[^}]+min-height:\s*28px;[^}]+--activity-level[^}]+)\}/);
  assert.match(styles, /\.app-shell\.theme-light \.watch-activity-month,/);
  assert.match(styles, /\.app-shell\.theme-light \.watch-activity-day,/);
  assert.match(styles, /:root\[data-theme="light"\] \.watch-activity-day\s*\{/);
  assert.match(styles, /@media \(max-width:\s*640px\)\s*\{[\s\S]+\.watch-activity-calendar\s*\{[\s\S]+grid-template-columns:\s*1fr;/);
  assert.match(styles, /@media \(max-width:\s*640px\)\s*\{[\s\S]+\.watch-activity-video-list\s*\{[\s\S]+grid-template-columns:\s*1fr;/);
});

test("media library refresh button keeps the sidebar control compact", () => {
  const rule = styles.match(/\.media-library-refresh-button\s*\{(?<body>[^}]+)\}/);

  assert.ok(rule?.groups?.body, "缺少样式规则：.media-library-refresh-button");

  assert.match(rule?.groups?.body ?? "", /min-height:\s*36px;/);
  assert.match(rule?.groups?.body ?? "", /width:\s*100%;/);
  assert.match(rule?.groups?.body ?? "", /white-space:\s*nowrap;/);
});

test("duplicate detection progress has light theme coverage", () => {
  assert.match(styles, /\.app-shell\.theme-light \.duplicate-detection-progress,/);
  assert.match(styles, /:root\[data-theme="light"\] \.duplicate-detection-progress\s*\{(?<body>[^}]+background:\s*#d7e0ea;[^}]+)\}/);
});

test("duplicate detection coverage note keeps readable long text and light theme", () => {
  const darkRule = styles.match(/\.duplicate-video-coverage\s*\{(?<body>[^}]+)\}/);
  assert.ok(darkRule?.groups?.body, "缺少样式规则：.duplicate-video-coverage");
  assert.match(darkRule?.groups?.body ?? "", /overflow-wrap:\s*anywhere;/);
  assert.match(darkRule?.groups?.body ?? "", /font-size:\s*0\.82rem;/);
  assert.match(styles, /\.app-shell\.theme-light \.duplicate-video-coverage,/);
  assert.match(styles, /:root\[data-theme="light"\] \.duplicate-video-coverage\s*\{(?<body>[^}]+background:\s*#fdf6e6;[^}]+)\}/);
});
