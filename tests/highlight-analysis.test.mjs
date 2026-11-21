import assert from "node:assert/strict";
import test from "node:test";

import {
  createHighlightAnalysisService,
  createHighlightCandidates,
  parseSubtitleCues,
  selectHighlightWindows,
} from "../server/highlightAnalysis.mjs";

test("parses SRT and hour-less VTT cues", () => {
  const cues = parseSubtitleCues([
    "1",
    "00:00:01,500 --> 00:00:04,000",
    "第一句",
    "",
    "00:01:02.250 --> 00:01:05.000",
    "第二句<i>强调</i>",
    "",
    "WEBVTT",
    "",
    "00:02.000 --> 00:04.500",
    "无小时的时间戳",
  ].join("\n"));

  assert.deepEqual(cues, [
    { startTime: 1.5, endTime: 4, text: "第一句" },
    { startTime: 62.25, endTime: 65, text: "第二句强调" },
    { startTime: 2, endTime: 4.5, text: "无小时的时间戳" },
  ]);
});

test("highlight candidate selection produces bounded, separated windows", () => {
  const selected = selectHighlightWindows([
    { startTime: 0, endTime: 60, score: 0.9 },
    { startTime: 30, endTime: 90, score: 0.8 },
    { startTime: 200, endTime: 260, score: 0.7 },
    { startTime: 203, endTime: 263, score: 0.6 },
  ], { duration: 600, mode: "balanced", limit: 5, minGap: 8 });

  assert.equal(selected.length, 2);
  assert.deepEqual(selected.map((item) => item.startTime), [0, 197]);
  for (const item of selected) {
    assert.ok(item.startTime >= 0);
    assert.ok(item.endTime <= 600);
    assert.ok(item.endTime > item.startTime);
  }
});

test("long-video highlight selection expands clips and scales coverage with duration", () => {
  const [shortVideo] = selectHighlightWindows([
    { startTime: 100, endTime: 160, score: 0.9 },
  ], { duration: 900, mode: "balanced", limit: 5 });
  assert.ok(shortVideo.endTime - shortVideo.startTime >= 60);
  assert.ok(shortVideo.endTime - shortVideo.startTime <= 70);

  const [longVideo] = selectHighlightWindows([
    { startTime: 0, endTime: 60, score: 0.9 },
  ], { duration: 3600, mode: "balanced", limit: 5 });
  assert.equal(Math.round(longVideo.endTime - longVideo.startTime), 120);
  assert.equal(longVideo.startTime, 0);
});

test("analysis stores generated highlights without touching manual ones", async () => {
  const video = { id: "root:video.mp4", mediaRootId: "root", relativePath: "video.mp4", size: 1, lastModified: 1 };
  const manual = { id: "manual-1", startTime: 0, endTime: 12, source: "manual" };
  const store = {
    videoHighlights: { [video.id]: [manual] },
    saved: null,
    replaceVideoHighlights(scope, videoId, highlights) {
      this.saved = { scope, videoId, highlights };
    },
  };
  const scan = {
    videos: [video],
    subtitles: [],
    roots: [{ root: { id: "root", source: "local", path: "D:/media" } }],
  };
  const runProcess = async (command, _args, options) => {
    if (command === "ffprobe") {
      return JSON.stringify({
        format: { duration: "900" },
        streams: [{ codec_type: "video" }, { codec_type: "audio" }],
      });
    }
    options?.onStderr?.(Buffer.from("lavfi.scene_score=0.5\nmean_volume: -20 dB\n"));
    return "";
  };
  const service = createHighlightAnalysisService({
    loadConfig: async () => ({}),
    loadPlayerStore: async () => store,
    loadLocalDataStore: async () => store,
    resolveMediaPath: () => "D:/media/sub.srt",
    resolveVideoPath: () => "D:/media/video.mp4",
    runProcess,
    scanMediaRoots: async () => scan,
  });

  const result = await service.analyzeHighlights({ videoId: video.id, mode: "balanced" });

  assert.equal(store.saved.scope, "global");
  assert.equal(store.saved.videoId, video.id);
  assert.ok(result.generated > 0);
  assert.ok(result.highlights.some((highlight) => highlight.id === manual.id));
  const generated = result.highlights.filter((highlight) => highlight.source === "auto");
  assert.equal(generated.length, result.generated);
  assert.ok(generated.every((highlight) => highlight.analyzerVersion === 3 && highlight.id.startsWith("auto-v3-")));
});
