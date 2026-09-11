import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  commandMatchScores,
  createCommandSearchDocuments,
  normalizeCommandText,
  rankCommands,
  scoreCommandMatch,
} = await importTsModule(new URL("../src/commandSearch.ts", import.meta.url));

const pinyinByLabel = new Map([
  ["精彩混剪", { fullPinyin: "jingcaihunjian", initials: "jchj" }],
  ["打开快捷键设置", { fullPinyin: "dakaikuaijiejianshezhi", initials: "dkkjjjsz" }],
  ["切换主题", { fullPinyin: "qiehuanzhuti", initials: "qhzt" }],
  ["标记精彩片段", { fullPinyin: "biaojijingcaipianduan", initials: "bjjcpd" }],
  ["下一集", { fullPinyin: "xiayiji", initials: "xyj" }],
]);

const resolvePinyin = (label) => pinyinByLabel.get(label) ?? null;

const entries = [
  { id: "montage", title: "精彩混剪", keywords: ["montage", "clip"], group: "创作" },
  { id: "shortcuts", title: "打开快捷键设置", keywords: ["shortcut", "keymap"], group: "设置" },
  { id: "theme", title: "切换主题", keywords: ["theme", "dark", "light"], group: "设置" },
  { id: "mark-segment", title: "标记精彩片段", keywords: ["segment", "playback"], group: "播放" },
  { id: "next-episode", title: "下一集", keywords: ["next", "playback"], group: "播放" },
];

const documents = createCommandSearchDocuments(entries, resolvePinyin);
const documentById = new Map(documents.map((document) => [document.id, document]));

test("normalizeCommandText folds full-width, spaces, and punctuation", () => {
  assert.equal(normalizeCommandText("　精彩 - 混剪  "), "精彩混剪");
  assert.equal(normalizeCommandText("Ｍｏｎｔａｇｅ"), "montage");
  assert.equal(normalizeCommandText("High/Light_Edit"), "highlightedit");
});

test("pinyin variants are attached only when the resolver provides them", () => {
  const [withPinyin] = createCommandSearchDocuments([{ id: "a", title: "精彩混剪", group: "g" }], resolvePinyin);
  assert.equal(withPinyin.fullPinyin, "jingcaihunjian");
  assert.equal(withPinyin.initials, "jchj");

  const [withoutPinyin] = createCommandSearchDocuments([{ id: "b", title: "自定义动作", group: "g" }], resolvePinyin);
  assert.equal(withoutPinyin.fullPinyin, "");
  assert.equal(withoutPinyin.initials, "");
});

test("title and keyword matches are scored by strength", () => {
  const montage = documentById.get("montage");
  assert.equal(scoreCommandMatch("精彩混剪", montage)?.kind, "title-exact");
  assert.equal(scoreCommandMatch("精彩", montage)?.kind, "title-prefix");
  assert.equal(scoreCommandMatch("混剪", montage)?.kind, "title-contains");
  assert.equal(scoreCommandMatch("montage", montage)?.kind, "keyword-exact");
  assert.equal(scoreCommandMatch("clip", montage)?.kind, "keyword-exact");
  assert.equal(scoreCommandMatch("完全不存在的命令", montage), null);
  assert.equal(scoreCommandMatch("   ", montage), null);
});

test("pinyin initials and full pinyin subsequences match partial keystrokes", () => {
  const montage = documentById.get("montage");
  assert.equal(scoreCommandMatch("hj", montage)?.kind, "pinyin-initials");
  assert.equal(scoreCommandMatch("hunji", montage)?.kind, "pinyin-full");
  assert.equal(scoreCommandMatch("jchj", montage)?.kind, "pinyin-initials");
  assert.equal(scoreCommandMatch("xyj", documentById.get("next-episode"))?.kind, "pinyin-initials");
});

test("multi-token queries require every token and rank below single matches", () => {
  const markSegment = documentById.get("mark-segment");
  const multi = scoreCommandMatch("标记 片段", markSegment);
  assert.equal(multi?.kind, "title-prefix");
  assert.ok(multi.score < commandMatchScores["title-prefix"]);
  assert.ok(multi.score > commandMatchScores["title-contains"]);
  assert.equal(scoreCommandMatch("标记 不存在", markSegment), null);
});

test("ranking prefers stronger matches, then recently used, then declaration order", () => {
  const themeFirst = rankCommands("主题", documents).map((document) => document.id);
  assert.deepEqual(themeFirst, ["theme"]);

  const emptyQuery = rankCommands("", documents, { recentIds: ["next-episode", "theme"] }).map((document) => document.id);
  assert.deepEqual(emptyQuery.slice(0, 2), ["next-episode", "theme"]);
  assert.deepEqual(emptyQuery.slice(2), ["montage", "shortcuts", "mark-segment"]);

  const tieBreak = rankCommands("playback", documents, { recentIds: ["next-episode"] }).map((document) => document.id);
  assert.deepEqual(tieBreak, ["next-episode", "mark-segment"]);

  const limited = rankCommands("", documents, { limit: 2 });
  assert.equal(limited.length, 2);
});

test("recent ids that are no longer registered are ignored", () => {
  const ranked = rankCommands("", documents, { recentIds: ["removed-command", "theme"] }).map((document) => document.id);
  assert.deepEqual(ranked.slice(0, 2), ["theme", "montage"]);
});
