import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const subtitleMedia = await importTsModule(new URL("../src/subtitleMedia.ts", import.meta.url));

test("creates object urls for raw SRT subtitle text", async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const created = [];
  URL.createObjectURL = (blob) => {
    created.push(blob);
    return "blob:subtitle";
  };

  try {
    const url = await subtitleMedia.createSubtitleUrl({
      id: "s1",
      name: "episode.srt",
      relativePath: "episode.srt",
      url: "",
      rawText: "1\n00:00:01,000 --> 00:00:02,000\nHello",
      format: "srt",
    });

    assert.equal(url, "blob:subtitle");
    assert.equal(created[0].type, "text/vtt");
    assert.match(await created[0].text(), /^WEBVTT/);
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

const assSubtitle = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\pos(960,80)\\k20}Hello\\Nworld`;

test("converts ASS raw text to a VTT blob (styling dropped)", async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const created = [];
  URL.createObjectURL = (blob) => {
    created.push(blob);
    return "blob:subtitle";
  };

  try {
    const url = await subtitleMedia.createSubtitleUrl({
      id: "s1",
      name: "episode.ass",
      relativePath: "episode.ass",
      url: "",
      rawText: assSubtitle,
      format: "ass",
    });

    assert.equal(url, "blob:subtitle");
    assert.equal(created[0].type, "text/vtt");
    const text = await created[0].text();
    assert.match(text, /^WEBVTT/);
    assert.match(text, /00:00:01\.000 --> 00:00:02\.500/);
    assert.match(text, /Hello\nworld/);
    assert.doesNotMatch(text, /\\pos|\\k20/);
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test("converts remote ASS subtitles by extension even without a format hint", async () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectUrl = URL.createObjectURL;
  let createdBlob;
  globalThis.fetch = async () => new Response(assSubtitle, { status: 200 });
  URL.createObjectURL = (blob) => {
    createdBlob = blob;
    return "blob:subtitle";
  };

  try {
    await subtitleMedia.createSubtitleUrl({
      id: "s1",
      name: "episode.ass",
      relativePath: "Show/episode.ass",
      url: "/subtitle.ass",
    });

    assert.match(await createdBlob.text(), /^WEBVTT[\s\S]*Hello\nworld/);
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test("reads ASS subtitles as VTT text so cues can be parsed", async () => {
  const text = await subtitleMedia.readSubtitleText({
    id: "s1",
    name: "episode.ass",
    relativePath: "episode.ass",
    url: "",
    rawText: assSubtitle,
    format: "ass",
  });

  assert.match(text, /^WEBVTT/);
  assert.match(text, /Hello\nworld/);
});

test("reads normalized remote subtitle text", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("  hello\r\nworld  ", { status: 200 });

  try {
    const text = await subtitleMedia.readSubtitleText({
      id: "s1",
      name: "episode.srt",
      relativePath: "episode.srt",
      url: "/subtitle.srt",
    });

    assert.equal(text, "hello\nworld");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("strips style blocks from remote VTT subtitles", async () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectUrl = URL.createObjectURL;
  let createdBlob;
  globalThis.fetch = async () => new Response(
    "WEBVTT\n\nSTYLE\n::cue { font-family: serif; font-size: 48px; }\n\n00:00:01.000 --> 00:00:02.000\nHello",
    { status: 200 },
  );
  URL.createObjectURL = (blob) => {
    createdBlob = blob;
    return "blob:subtitle";
  };

  try {
    const url = await subtitleMedia.createSubtitleUrl({
      id: "s1",
      name: "episode.vtt",
      relativePath: "episode.vtt",
      url: "/subtitle.vtt",
      format: "vtt",
    });

    assert.equal(url, "blob:subtitle");
    assert.doesNotMatch(await createdBlob.text(), /font-family|font-size/);
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
  }
});

test("identifies whether a subtitle url is ready for native track rendering", () => {
  assert.equal(subtitleMedia.isSubtitleTrackReady(null), false);
  assert.equal(subtitleMedia.isSubtitleTrackReady({ name: "SNOS-166.srt", relativePath: "SNOS-166.srt", url: "" }), false);
  assert.equal(
    subtitleMedia.isSubtitleTrackReady({ name: "SNOS-166.srt", relativePath: "SNOS-166.srt", url: "/api/media/root/SNOS-166.srt" }),
    false,
  );
  assert.equal(
    subtitleMedia.isSubtitleTrackReady({ name: "SNOS-166.ass", relativePath: "SNOS-166.ass", url: "/api/media/root/SNOS-166.ass", format: "ass" }),
    false,
  );
  assert.equal(
    subtitleMedia.isSubtitleTrackReady({ name: "SNOS-166.srt", relativePath: "SNOS-166.srt", url: "blob:http://127.0.0.1:3001/vtt-id" }),
    true,
  );
  assert.equal(
    subtitleMedia.isSubtitleTrackReady({ name: "SNOS-166.vtt", relativePath: "SNOS-166.vtt", url: "/api/media/root/SNOS-166.vtt" }),
    true,
  );
});
