import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCommandIntentMessages,
  normalizeCommandIntentCandidates,
  normalizeCommandIntentContext,
  resolveCommandIntentWithAi,
} from "../server/aiCommandService.mjs";

const candidates = [
  { id: "player.seekTo", title: "跳转到指定时间", group: "播放器", keywords: ["seek"], input: "seconds" },
  { id: "playlist.search", title: "搜索片库", group: "媒体库", input: "text" },
  { id: "player.markSegment", title: "标记精彩片段", group: "播放器" },
];

test("candidate normalization trims, dedupes, bounds fields, and validates input kinds", () => {
  const normalized = normalizeCommandIntentCandidates([
    { id: "  a  ", title: "  甲  ", group: "  g  ", keywords: ["  k  ", "", 5], input: "seconds" },
    { id: "a", title: "重复 id 应被丢弃" },
    { id: "", title: "缺少 id" },
    { id: "b", title: "乙", input: "未知输入类型" },
  ]);
  assert.deepEqual(normalized, [
    { id: "a", title: "甲", group: "g", keywords: ["k"], input: "seconds" },
    { id: "b", title: "乙", group: "", keywords: [], input: "none" },
  ]);
  assert.equal(normalizeCommandIntentCandidates(Array.from({ length: 120 }, (_, index) => ({ id: `id-${index}`, title: "t" }))).length, 80);
});

test("context normalization bounds free text and tag counts", () => {
  const context = normalizeCommandIntentContext({
    view: "x".repeat(80),
    mediaMode: "anime",
    videoTitle: "y".repeat(300),
    isFavorite: true,
    tags: Array.from({ length: 40 }, (_, index) => `tag-${index}`),
  });
  assert.equal(context.view.length, 40);
  assert.equal(context.videoTitle.length, 200);
  assert.equal(context.tags.length, 20);
  assert.equal(context.mediaMode, "anime");
  assert.equal(context.isFavorite, true);
  assert.deepEqual(normalizeCommandIntentContext(null), { view: "", mediaMode: "", videoTitle: "", isFavorite: false, tags: [] });
});

test("prompt lists candidates with id, group, keywords, and input hints", () => {
  const messages = buildCommandIntentMessages("跳到 12 分钟", candidates, { view: "player", videoTitle: "第 03 集", isFavorite: true, tags: ["中文字幕"] });
  assert.match(messages[0].content, /只能从给定候选命令中选择最匹配的一条/);
  const userContent = messages[1].content;
  assert.match(userContent, /id="player\.seekTo" \| 播放器 \/ 跳转到指定时间 \| 关键词：seek｜需要参数 seconds（整数秒）/);
  assert.match(userContent, /id="player\.markSegment" \| 播放器 \/ 标记精彩片段\n/);
  assert.match(userContent, /当前影片：第 03 集/);
  assert.match(userContent, /当前影片已收藏：是/);
  assert.match(userContent, /当前影片标签：中文字幕/);
  assert.match(userContent, /用户说：跳到 12 分钟/);
});

test("no query, no candidates, or unconfigured AI returns an empty intent without calling the model", async () => {
  let called = 0;
  const callDeepSeekImpl = async () => {
    called += 1;
    return "{}";
  };
  assert.deepEqual(await resolveCommandIntentWithAi({ DEEPSEEK_API_KEY: "k" }, { query: "  ", commands: candidates }, { callDeepSeekImpl }), { commandId: null, reason: "" });
  assert.deepEqual(await resolveCommandIntentWithAi({ DEEPSEEK_API_KEY: "k" }, { query: "跳转", commands: [] }, { callDeepSeekImpl }), { commandId: null, reason: "" });
  assert.deepEqual(await resolveCommandIntentWithAi({}, { query: "跳转", commands: candidates }, { callDeepSeekImpl }), { commandId: null, reason: "" });
  assert.equal(called, 0);
});

test("valid intents return the matched command with a bounded reason", async () => {
  const result = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "标记一下这段", commands: candidates },
    {
      callDeepSeekImpl: async (_env, messages, options) => {
        assert.deepEqual(options, { responseFormat: { type: "json_object" } });
        assert.match(messages[1].content, /标记一下这段/);
        return JSON.stringify({ commandId: "player.markSegment", reason: "r".repeat(300) });
      },
    },
  );
  assert.deepEqual(result, { commandId: "player.markSegment", reason: "r".repeat(120) });
});

test("hallucinated or missing command ids are discarded together with the model explanation", async () => {
  const hallucinated = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "删除媒体库", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "library.deleteEverything", reason: "我建议删除" }) },
  );
  assert.deepEqual(hallucinated, { commandId: null, reason: "" });

  const missing = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "随便", commands: candidates },
    { callDeepSeekImpl: async () => "不是 JSON" },
  );
  assert.deepEqual(missing, { commandId: null, reason: "" });
});

test("seconds are only applied to commands that accept a time argument", async () => {
  const accepted = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "跳到 12 分 30 秒", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "player.seekTo", seconds: 750.6, reason: "跳到断点" }) },
  );
  assert.deepEqual(accepted, { commandId: "player.seekTo", reason: "跳到断点", seconds: 751 });

  const outOfRange = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "跳到很久以后", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "player.seekTo", seconds: 999999 }) },
  );
  assert.deepEqual(outOfRange, { commandId: "player.seekTo", reason: "" });

  const ignoredForPlainCommand = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "标记 300 秒", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "player.markSegment", seconds: 300, text: "x" }) },
  );
  assert.deepEqual(ignoredForPlainCommand, { commandId: "player.markSegment", reason: "" });
});

test("text arguments are trimmed, bounded, and only applied where declared", async () => {
  const accepted = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "搜孤独摇滚", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "playlist.search", text: `  ${"z".repeat(120)}  `, seconds: 10 }) },
  );
  assert.deepEqual(accepted, { commandId: "playlist.search", reason: "", text: "z".repeat(80) });

  const blankText = await resolveCommandIntentWithAi(
    { DEEPSEEK_API_KEY: "k" },
    { query: "搜点什么", commands: candidates },
    { callDeepSeekImpl: async () => JSON.stringify({ commandId: "playlist.search", text: "   " }) },
  );
  assert.deepEqual(blankText, { commandId: "playlist.search", reason: "" });
});
