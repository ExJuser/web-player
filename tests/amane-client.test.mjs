import assert from "node:assert/strict";
import test from "node:test";

import {
  AmaneClientError,
  createAmaneClient,
  isPathInsideAmaneRoot,
  isProxyableAmaneImageUrl,
  normalizeAmanePath,
  parentPathOf,
} from "../server/amaneClient.mjs";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFetchStub(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null, headers: init.headers };
    calls.push(call);
    return handler(call, calls);
  };
  return { fetchImpl, calls };
}

test("normalizes Windows paths for matching and containment", () => {
  assert.equal(normalizeAmanePath("E:\\学习资料\\A\\"), "e:/学习资料/a");
  assert.equal(parentPathOf("E:\\学习资料\\A\\ABC-123.mp4"), "E:/学习资料/A");
  assert.equal(isPathInsideAmaneRoot("E:\\学习资料\\A\\ABC-123.mp4", "E:\\学习资料"), true);
  assert.equal(isPathInsideAmaneRoot("E:\\学习资料2\\ABC-123.mp4", "E:\\学习资料"), false);
});

test("sends bearer token and maps 401 to a clear error", async () => {
  const { fetchImpl, calls } = createFetchStub(() => jsonResponse({ detail: "Invalid API token" }, 401));
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000/", token: "secret", fetchImpl });
  await assert.rejects(
    () => client.health(),
    (error) => error instanceof AmaneClientError
      && error.code === "unauthorized"
      && error.status === 401
      && !String(error.message).includes("secret"),
  );
  assert.equal(calls[0].url, "http://127.0.0.1:8000/api/health");
  assert.equal(calls[0].headers.Authorization, "Bearer secret");
});

test("finds a library by exact normalized path", async () => {
  const { fetchImpl } = createFetchStub(() => jsonResponse({
    items: [
      { id: 1, name: "学习资料", path: "E:/学习资料" },
      { id: 2, name: "欧美", path: "F:/欧美" },
    ],
  }));
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", fetchImpl });
  const library = await client.findLibraryForRoot("E:\\学习资料");
  assert.equal(library.id, 1);
  assert.equal(await client.findLibraryForRoot("G:\\学习资料"), null);
});

test("scrapes, organizes and cancels with the expected task payloads", async () => {
  const { fetchImpl, calls } = createFetchStub(() => jsonResponse({ id: 1 }));
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", fetchImpl });

  await client.scrape({ mediaId: 12, number: "ABC-123", useCache: [] });
  await client.organize({ libraryId: 3, mediaFileIds: [12] });
  await client.cancelTask(99);

  assert.deepEqual(calls[0].body, { type: "scrape", media_id: 12, number: "ABC-123", use_cache: [] });
  assert.deepEqual(calls[1].body, { type: "organize", library_id: 3, media_file_ids: [12] });
  assert.deepEqual(calls[2].body, { action: "cancel", task_ids: [99] });
});

test("finds a media file by path and refreshes its parent when not indexed", async () => {
  let mediaListCount = 0;
  const { fetchImpl, calls } = createFetchStub((call) => {
    if (call.url.includes("/api/media?")) {
      mediaListCount += 1;
      return jsonResponse({
        items: mediaListCount === 1
          ? []
          : [{ id: 7, path: "E:\\学习资料\\演员\\ABC-123\\ABC-123.mp4" }],
      });
    }
    if (call.url.endsWith("/api/tasks") && call.method === "POST") {
      return jsonResponse({ id: "refresh-1", status: "queued" });
    }
    if (call.url.includes("/api/tasks/refresh-1")) {
      return jsonResponse({ id: "refresh-1", status: "done" });
    }
    return jsonResponse({}, 404);
  });
  const client = createAmaneClient({
    baseUrl: "http://127.0.0.1:8000",
    fetchImpl,
    sleep: async () => {},
  });

  const media = await client.findMediaByPath({
    libraryId: 3,
    absolutePath: "E:\\学习资料\\演员\\ABC-123\\ABC-123.mp4",
  });
  assert.equal(media.id, 7);
  assert.equal(
    calls.filter((call) => call.url.includes("/api/media?")).length,
    2,
  );
  const firstMediaCall = calls.find((call) => call.url.includes("/api/media?"));
  assert.match(decodeURIComponent(firstMediaCall.url), /search=ABC-123\.mp4/u);
  const refreshCall = calls.find((call) => call.url.endsWith("/api/tasks") && call.method === "POST");
  assert.equal(refreshCall.body.path, "E:/学习资料/演员/ABC-123");
  assert.deepEqual(refreshCall.body.scan, ["add"]);
});

test("lists actors with pagination and clamps the page size", async () => {  const { fetchImpl, calls } = createFetchStub(() => jsonResponse({ items: [], total: 0 }));
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", fetchImpl });

  await client.listActors({ limit: 999, offset: 400 });
  await client.listActors({ search: "Hitomi" });

  assert.equal(
    calls[0].url,
    "http://127.0.0.1:8000/api/actors?limit=200&offset=400",
  );
  assert.match(calls[1].url, /\/api\/actors\?search=Hitomi&limit=200&offset=0$/u);
});

test("fetches the first public actor image through Amane's resource proxy", async () => {
  const { fetchImpl, calls } = createFetchStub((call) => {
    if (call.url.endsWith("/api/actors/583")) {
      return jsonResponse({
        id: 583,
        name: "Hitomi",
        image_urls: [
          "http://127.0.0.1/private.jpg",
          "https://raw.githubusercontent.com/gfriends/gfriends/master/Content/0-Hand-Storage/Hitomi.jpg",
        ],
      });
    }
    if (call.url.includes("/api/resources/proxy?url=")) {
      return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    return jsonResponse({}, 404);
  });
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", token: "secret", fetchImpl });

  const image = await client.fetchActorImage(583);
  assert.equal(image.contentType, "image/jpeg");
  assert.equal(image.buffer.length, 4);
  const proxyCall = calls.find((call) => call.url.includes("/api/resources/proxy"));
  assert.match(proxyCall.url, /raw\.githubusercontent\.com/u);
  assert.doesNotMatch(proxyCall.url, /127\.0\.0\.1%2Fprivate/u);
  assert.equal(proxyCall.headers.Authorization, "Bearer secret");
});

test("uses Amane's own resource URL directly instead of the external proxy", async () => {
  const { fetchImpl, calls } = createFetchStub((call) => {
    if (call.url.endsWith("/api/actors/1")) {
      return jsonResponse({ id: 1, name: "Resource Actor", image_urls: ["/api/resources/abc123"] });
    }
    return new Response(Buffer.from([0xff, 0xd8]), {
      status: 200,
      headers: { "content-type": "image/jpeg" },
    });
  });
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", fetchImpl });
  const image = await client.fetchActorImage(1);

  assert.equal(image.buffer.length, 2);
  assert.equal(calls.at(-1).url, "http://127.0.0.1:8000/api/resources/abc123");
});

test("returns null when the actor has no usable image", async () => {
  const { fetchImpl, calls } = createFetchStub(() => jsonResponse({
    id: 7,
    name: "No Image",
    image_urls: ["http://localhost/private.jpg", "file:///C:/cover.jpg"],
  }));
  const client = createAmaneClient({ baseUrl: "http://127.0.0.1:8000", fetchImpl });
  assert.equal(await client.fetchActorImage(7), null);
  assert.equal(calls.length, 1);
});

test("only proxies public http(s) image URLs", () => {
  assert.equal(isProxyableAmaneImageUrl("https://raw.githubusercontent.com/gfriends/gfriends/master/a.jpg"), true);
  assert.equal(isProxyableAmaneImageUrl("http://127.0.0.1/a.jpg"), false);
  assert.equal(isProxyableAmaneImageUrl("http://192.168.1.2/a.jpg"), false);
  assert.equal(isProxyableAmaneImageUrl("http://172.20.1.2/a.jpg"), false);
  assert.equal(isProxyableAmaneImageUrl("http://localhost/a.jpg"), false);
  assert.equal(isProxyableAmaneImageUrl("file:///C:/a.jpg"), false);
  assert.equal(isProxyableAmaneImageUrl("https://user:pass@example.com/a.jpg"), false);
});

test("waits for a task and reports progress until a terminal status", async () => {
  const statuses = ["queued", "running", "done"];
  let index = 0;
  const { fetchImpl } = createFetchStub(() => jsonResponse({ id: 42, status: statuses[Math.min(index++, statuses.length - 1)] }));
  const client = createAmaneClient({
    baseUrl: "http://127.0.0.1:8000",
    fetchImpl,
    sleep: async () => {},
  });

  const seen = [];
  const task = await client.waitForTask(42, { onProgress: (current) => seen.push(current.status) });
  assert.equal(task.status, "done");
  assert.deepEqual(seen, ["queued", "running", "done"]);
});
