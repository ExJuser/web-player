import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const {
  assToVtt,
  createSubtitleContextChunks,
  createViewedSubtitleText,
  extractActiveCueLines,
  formatActiveCueText,
  normalizeSubtitleText,
  parseSubtitleCues,
  parseSubtitleTimestamp,
  selectRelevantSubtitleChunks,
  srtToVtt,
  stripSubtitleMarkup,
  stripVttStyleBlocks,
} = await importTsModule(new URL("../src/subtitleUtils.ts", import.meta.url));

test("normalizes subtitle text and strips VTT style blocks", () => {
  assert.equal(normalizeSubtitleText(" a\r\nb\rc "), "a\nb\nc");

  const vtt = `WEBVTT

STYLE
::cue { color: red; }

00:00:01.000 --> 00:00:02.000
Hello`;

  assert.equal(
    stripVttStyleBlocks(vtt),
    `WEBVTT



00:00:01.000 --> 00:00:02.000
Hello`,
  );
});

test("converts SRT cues to escaped VTT cues", () => {
  assert.equal(
    srtToVtt(`1
00:00:01,000 --> 00:00:02,500
A & <B>

2
00:00:03,000 --> 00:00:04,000
Next`),
    `WEBVTT

00:00:01.000 --> 00:00:02.500
A &amp; &lt;B&gt;

00:00:03.000 --> 00:00:04.000
Next`,
  );
});

test("converts ASS/SSA cues to VTT, keeping text and timing only", () => {
  const vtt = assToVtt(`[Script Info]
Title: Test
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,ignored comment
Dialogue: 0,0:00:05.00,0:00:06.50,Default,,0,0,0,,{\\pos(960,80)\\c&H0000FF&}Second\\Nline
Dialogue: 0,0:00:01.00,0:00:02.25,Default,,0,0,0,,{\\k20}Hello{\\k30}, {\\i1}world{\\i0} & <you>
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,a\\h b`);

  assert.equal(
    vtt,
    `WEBVTT

00:00:01.000 --> 00:00:02.250
Hello, world &amp; &lt;you&gt;

00:00:05.000 --> 00:00:06.500
Second
line

00:00:07.000 --> 00:00:08.000
a b`,
  );
  // 绘图指令不是字幕文字，{\p1} 到 {\p0} 之间必须整段丢弃。
  assert.doesNotMatch(vtt, /m 0 0/);
  assert.doesNotMatch(vtt, /\\pos|\\k20|\\i1/);
});

test("ASS conversion tolerates malformed or empty input", () => {
  assert.equal(assToVtt(""), "WEBVTT\n\n");
  assert.equal(
    assToVtt(`[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:02.00,0:00:01.00,Default,,0,0,0,,reversed
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,
Dialogue: 0,not-a-time,0:00:04.00,Default,,0,0,0,,bad time`),
    "WEBVTT\n\n",
  );
});

test("parses subtitle timestamps and cues", () => {
  assert.equal(parseSubtitleTimestamp("01:02:03.500"), 3723.5);
  assert.equal(parseSubtitleTimestamp("02:03,250"), 123.25);
  assert.equal(parseSubtitleTimestamp("bad"), 0);

  assert.deepEqual(
    parseSubtitleCues(`WEBVTT

intro
00:00:01.000 --> 00:00:03.000 align:start
<v Speaker>Hello&nbsp;{\\an8}world</v>

00:00:05,000 --> 00:00:06,000
Tom &amp; Jerry`),
    [
      { start: 1, end: 3, text: "Hello world" },
      { start: 5, end: 6, text: "Tom & Jerry" },
    ],
  );
});

test("creates subtitle context chunks and viewed text", () => {
  const cues = [
    { start: 1, end: 3, text: "first" },
    { start: 20, end: 25, text: "second" },
    { start: 95, end: 100, text: "third" },
  ];

  assert.deepEqual(createSubtitleContextChunks(cues), [
    { start: "00:01", end: "00:25", text: "first second" },
    { start: "01:35", end: "01:40", text: "third" },
  ]);

  assert.equal(createViewedSubtitleText(cues, 20), "[00:01 - 00:03] first\n[00:20 - 00:25] second");
  assert.equal(createViewedSubtitleText(cues, 0), "");
});

test("selects subtitle chunks by keyword before falling back to initial context", () => {
  const cues = [
    { start: 1, end: 2, text: "opening quiet scene" },
    { start: 100, end: 101, text: "important mystery clue" },
    { start: 220, end: 221, text: "ending credits" },
  ];

  assert.deepEqual(selectRelevantSubtitleChunks("mystery clue", cues, 0), [
    { start: "01:40", end: "01:41", text: "important mystery clue" },
  ]);

  assert.deepEqual(selectRelevantSubtitleChunks("unmatched", cues, 0), createSubtitleContextChunks(cues).slice(0, 8));
});

test("formats active VTT cues for overlay rendering without stripping escaped brackets", () => {
  assert.equal(
    formatActiveCueText("<v Speaker><i>Hello</i><00:00:01.200> &amp; &lt;3\r\n  第二行  </v>"),
    "Hello & <3\n第二行",
  );
  assert.deepEqual(
    extractActiveCueLines([{ text: "<b>Line 1</b>" }, { text: "   " }, { text: "Tom &amp; Jerry" }]),
    ["Line 1", "Tom & Jerry"],
  );
  assert.deepEqual(extractActiveCueLines(null), []);
});
