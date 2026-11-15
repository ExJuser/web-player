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

test("restores cached embedded subtitles with injected fetcher", async () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  URL.createObjectURL = () => "blob:embedded";
  const requests = [];

  try {
    const restored = await subtitleMedia.restoreCachedEmbeddedSubtitles(
      [
        {
          id: "embedded-1",
          name: "内封字幕 1",
          relativePath: "Show/E01.mkv#subtitle-0",
          url: "",
          videoId: "video-1",
          embeddedTrack: { streamIndex: 0, title: "简中", language: "chi", codec: "subrip", type: "text", extractable: true },
        },
      ],
      [{ id: "video-1", name: "E01.mkv", relativePath: "Show/E01.mkv", url: "/video", size: 1, lastModified: 1, mediaRootId: "root-1" }],
      null,
      async (path, init) => {
        requests.push({ path, body: JSON.parse(init.body) });
        return { text: "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello", format: "vtt" };
      },
    );

    assert.deepEqual(requests, [
      { path: "/api/subtitles/embedded/cached", body: { rootId: "root-1", relativePath: "Show/E01.mkv", streamIndex: 0 } },
    ]);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].url, "blob:embedded");
    assert.equal(restored[0].source, "embedded");
  } finally {
    URL.createObjectURL = originalCreateObjectUrl;
  }
});
