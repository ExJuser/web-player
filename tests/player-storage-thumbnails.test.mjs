import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";
import { thumbnailCacheVersions } from "../shared/thumbnailCacheContract.mjs";

const storage = await importTsModule(new URL("../src/playerStorage.ts", import.meta.url));
const playlistVersionPattern = thumbnailCacheVersions.playlist.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

test("cached thumbnails use one GET and return an object URL", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return new Response(new Blob(["thumbnail"], { type: "image/jpeg" }), { status: 200 });
    };

    const thumbnailUrl = await storage.findCachedThumbnailUrl("global", "root|video.mp4|100|200");

    assert.equal(requests.length, 1);
    assert.equal(requests[0].init?.method, undefined);
    assert.match(thumbnailUrl, /^blob:/u);
    URL.revokeObjectURL(thumbnailUrl);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cached thumbnails retry the legacy id with GET after a current id miss", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return requests.length === 1
        ? new Response(null, { status: 404 })
        : new Response(new Blob(["legacy"], { type: "image/jpeg" }), { status: 200 });
    };

    const thumbnailUrl = await storage.findCachedThumbnailUrl("global", "root|video.mp4|100|200");

    assert.equal(requests.length, 2);
    assert.ok(requests.every(({ init }) => init?.method === undefined));
    assert.match(thumbnailUrl, /^blob:/u);
    URL.revokeObjectURL(thumbnailUrl);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("playlist thumbnails use an isolated cache id without legacy fallback", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  try {
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return new Response(null, { status: 404 });
    };

    const thumbnailUrl = await storage.findCachedThumbnailUrl(
      "global",
      "root|video.mp4|100|200",
      undefined,
      "playlist",
    );

    assert.equal(thumbnailUrl, null);
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, new RegExp(`\\.${playlistVersionPattern}\\.`, "u"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("server thumbnail generation posts media identity and returns the stable cache url", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const thumbnailUrl = await storage.generateServerThumbnail(
      "global",
      "root|video.mp4|100|200",
      "root",
      "folder/video.mp4",
    );

    assert.equal(request.init.method, "POST");
    assert.deepEqual(JSON.parse(request.init.body), { rootId: "root", relativePath: "folder/video.mp4" });
    assert.equal(request.url, `${thumbnailUrl}/generate`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("playlist thumbnail generation uses a separate cache id and variant", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const requests = [];
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const standardUrl = await storage.generateServerThumbnail("global", "video", "root", "video.mp4");
    const playlistUrl = await storage.generateServerThumbnail("global", "video", "root", "video.mp4", undefined, "playlist");

    assert.notEqual(playlistUrl, standardUrl);
    assert.deepEqual(JSON.parse(requests[1].init.body), { rootId: "root", relativePath: "video.mp4", variant: "playlist" });
    assert.match(playlistUrl, new RegExp(`\\.${playlistVersionPattern}\\.`, "u"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("server thumbnail generation surfaces the server reason instead of swallowing it", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: "未检测到 ffmpeg，无法由服务端生成缩略图。" }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    });

    await assert.rejects(
      () => storage.generateServerThumbnail("global", "video", "root", "video.mp4"),
      /未检测到 ffmpeg/u,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("playlist slot can hold a standard-size server image as a fallback", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const thumbnailUrl = await storage.generateServerThumbnail(
      "global",
      "video",
      "root",
      "video.mp4",
      undefined,
      "playlist",
      undefined,
      "standard",
    );

    // 缓存槽位仍是播放列表口径，服务端按标准尺寸生成：body 里不带 variant。
    assert.match(thumbnailUrl, new RegExp(`\\.${playlistVersionPattern}\\.`, "u"));
    assert.deepEqual(JSON.parse(request.init.body), { rootId: "root", relativePath: "video.mp4" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resume thumbnail generation uses a stable cache slot and progress revision", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const thumbnailUrl = await storage.generateServerThumbnail(
      "global",
      "video",
      "root",
      "video.mp4",
      undefined,
      "resume",
      143.25,
    );

    assert.deepEqual(JSON.parse(request.init.body), {
      rootId: "root",
      relativePath: "video.mp4",
      variant: "resume",
      seekTime: 143.25,
    });
    assert.match(request.url, /\.resume1\./u);
    assert.match(thumbnailUrl, /\?revision=143250$/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("thumbnail slot id is stable and variant-scoped", () => {
  const standard = storage.createThumbnailSlotId("global", "root|video.mp4|100|200");
  const playlist = storage.createThumbnailSlotId("global", "root|video.mp4|100|200", "playlist");

  assert.match(standard, /^global\.v4\./u);
  assert.match(playlist, new RegExp(`^global\\.${playlistVersionPattern}\\.`, "u"));
  assert.notEqual(standard, playlist);
  assert.equal(
    standard,
    storage.createThumbnailSlotId("global", "root|video.mp4|100|200"),
  );
});

test("batch thumbnail query posts slots once and returns server states", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({
        items: [
          { thumbnailId: "slot-a", state: "ready", url: "/api/player-data/thumbnails/slot-a" },
          { thumbnailId: "slot-b", state: "queued" },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const results = await storage.queryThumbnailStates([
      { thumbnailId: "slot-a", rootId: "root", relativePath: "a.mp4", variant: "standard" },
      { thumbnailId: "slot-b", rootId: "root", relativePath: "b.mp4", variant: "playlist" },
    ]);

    assert.equal(request.init.method, "POST");
    assert.match(request.url, /\/thumbnails\/query$/u);
    assert.deepEqual(JSON.parse(request.init.body), {
      items: [
        { thumbnailId: "slot-a", rootId: "root", relativePath: "a.mp4", variant: "standard" },
        { thumbnailId: "slot-b", rootId: "root", relativePath: "b.mp4", variant: "playlist" },
      ],
    });
    assert.deepEqual(results.map((result) => result.state), ["ready", "queued"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("batch thumbnail query surfaces the server error instead of returning empty", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: "批量查询失败。" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });

    await assert.rejects(
      () => storage.queryThumbnailStates([{ thumbnailId: "slot", rootId: "root", relativePath: "v.mp4" }]),
      /批量查询失败/u,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
