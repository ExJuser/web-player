import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  aiAnchorMaxCount,
  createAiAnchorMarkers,
  createAiSummaryAnchors,
  createSubtitleTokenIndex,
  splitSummarySentences,
  tokenizeForTimelineMatch,
} = await importTsModule(new URL("../src/timelineAiAnchors.ts", import.meta.url));

const cues = [
  { start: 10, end: 12, text: "主角走进了教室" },
  { start: 12.5, end: 14, text: "他发现桌上有一封信" },
  { start: 100, end: 102, text: "两人在雨中奔跑" },
  { start: 200, end: 202, text: "结尾主角独自离开城市" },
];

test("summary text is split into sentences and list markers are stripped", () => {
  assert.deepEqual(splitSummarySentences("第一句。第二句！\n- 第三句？"), ["第一句。", "第二句！", "第三句？"]);
  assert.deepEqual(splitSummarySentences("1. 带序号的句子。\n\n• 项目符号"), ["带序号的句子。", "项目符号"]);
  assert.deepEqual(splitSummarySentences(""), []);
});

test("tokenizer keeps ascii words and emits chinese bigrams", () => {
  const tokens = tokenizeForTimelineMatch("主角 Hero 走进教室");
  assert.ok(tokens.includes("hero"));
  assert.ok(tokens.includes("主角"));
  assert.ok(tokens.includes("走进"));
  assert.ok(tokens.includes("教室"));
  assert.ok(!tokens.includes("主"));
});

test("subtitle token index maps tokens to cue positions", () => {
  const index = createSubtitleTokenIndex(cues);
  assert.deepEqual(index.get("教室"), [0]);
  assert.deepEqual(index.get("桌上"), [1]);
  assert.equal(index.get("不存在"), undefined);
});

test("anchors are inferred from subtitles and marked as inferred", () => {
  const anchors = createAiSummaryAnchors({
    summaryText: "主角走进教室后发现了桌上的信。两人在雨中奔跑。结尾主角独自离开城市。",
    cues,
  });
  assert.equal(anchors.length, 3);
  assert.deepEqual(anchors.map((anchor) => [anchor.start, anchor.end]), [[10, 14], [100, 102], [200, 202]]);
  assert.equal(anchors[0].text, "主角走进教室后发现了桌上的信。");
  assert.ok(anchors[0].matchedTokens >= 4);
  assert.ok(anchors.every((anchor) => anchor.inferred === true));
  assert.deepEqual(anchors.map((anchor) => anchor.start), anchors.map((anchor) => anchor.start).slice().sort((a, b) => a - b));
  assert.equal(anchors[0].id, "ai-anchor-0-1");
});

test("anchors need a minimum number of matched tokens and valid input", () => {
  assert.deepEqual(createAiSummaryAnchors({ summaryText: "完全无关的一句话。", cues }), []);
  assert.deepEqual(createAiSummaryAnchors({ summaryText: "主角。", cues }), [], "太短的句子被跳过");
  assert.deepEqual(createAiSummaryAnchors({ summaryText: "", cues }), []);
  assert.deepEqual(createAiSummaryAnchors({ summaryText: "主角走进教室。", cues: [] }), []);
  const strict = createAiSummaryAnchors({ summaryText: "两人在雨中奔跑。", cues, minMatchedTokens: 20 });
  assert.deepEqual(strict, []);
});

test("overlapping anchors collapse to the strongest sentence and respect the limit", () => {
  const anchors = createAiSummaryAnchors({
    summaryText: "两人在雨中奔跑。两人在雨中奔跑而且很快。结尾主角独自离开城市。",
    cues,
  });
  assert.equal(anchors.length, 2, "同一段字幕只保留命中最强的一句");
  assert.deepEqual(anchors.map((anchor) => [anchor.start, anchor.end]), [[100, 102], [200, 202]]);

  const limited = createAiSummaryAnchors({
    summaryText: "主角走进教室后发现了桌上的信。两人在雨中奔跑。结尾主角独自离开城市。",
    cues,
    limit: 2,
  });
  assert.equal(limited.length, 2);
  assert.equal(aiAnchorMaxCount, 8);
});

test("anchor markers always carry the inferred flag", () => {
  const markers = createAiAnchorMarkers([
    { id: "x", text: "文本", start: 1, end: 2, matchedTokens: 3, inferred: true },
  ]);
  assert.deepEqual(markers, [{ id: "x", kind: "ai", start: 1, end: 2, label: "文本", inferred: true }]);
});

test("a prebuilt token index produces the same anchors as building it inline", () => {
  const summaryText = "主角走进教室后发现了桌上的信。两人在雨中奔跑。";
  const inline = createAiSummaryAnchors({ summaryText, cues });
  const reused = createAiSummaryAnchors({ summaryText, cues, tokenIndex: createSubtitleTokenIndex(cues) });
  assert.deepEqual(reused, inline);
});
