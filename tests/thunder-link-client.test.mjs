import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { requestLaunchThunderLinks } = await importTsModule(
  new URL("../src/thunderLinkClient.ts", import.meta.url),
);

const duplicate = {
  kind: "ed2k",
  id: "5285c12b24139bcb89b45ff3acc46aff",
  displayName: "300MIUM-1457_restored.mp4",
  sizeBytes: 5080043638,
  avid: "MIUM-1457",
  libraryMatch: {
    basis: "avid",
    key: "MIUM-1457",
    downloadBytes: 5080043638,
    sizeComparison: "same",
    videos: [],
    totalCount: 1,
  },
};

test("拉起前查重命中时返回 duplicates，不当成错误抛掉", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "/api/thunder/links/open");
      assert.deepEqual(JSON.parse(init.body), { links: ["magnet:?xt=urn:btih:abc"], allowDuplicates: false });
      return {
        ok: false,
        status: 409,
        statusText: "Conflict",
        async json() {
          return { error: "媒体库里疑似已有这部影片，确认后仍可下载。", code: "LIBRARY_DUPLICATE", duplicates: [duplicate] };
        },
      };
    };
    const result = await requestLaunchThunderLinks(["magnet:?xt=urn:btih:abc"]);
    assert.equal(result.kind, "duplicates");
    assert.equal(result.duplicates.length, 1);
    assert.equal(result.duplicates[0].avid, "MIUM-1457");
    assert.equal(result.duplicates[0].kind, "ed2k");
    assert.match(result.message, /媒体库里疑似已有/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("用户确认后请求带 allowDuplicates=true，并返回拉起摘要", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody = null;
  try {
    globalThis.fetch = async (_url, init) => {
      requestBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            launched: [{ displayName: "300MIUM-1457_restored.mp4", id: "5285c12b24139bcb89b45ff3acc46aff", kind: "ed2k" }],
            failed: [],
            thunderDetected: true,
          };
        },
      };
    };
    const result = await requestLaunchThunderLinks(["ed2k://|file|a|1|5285c12b24139bcb89b45ff3acc46aff|/"], { allowDuplicates: true });
    assert.equal(requestBody.allowDuplicates, true);
    assert.equal(result.kind, "launched");
    assert.equal(result.summary.launched.length, 1);
    assert.equal(result.summary.launched[0].kind, "ed2k");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("其它 409（例如没装迅雷）仍然按错误处理，保留服务端文案", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: false,
      status: 409,
      statusText: "Conflict",
      async json() {
        return { error: "没有检测到迅雷客户端。", code: "THUNDER_NOT_FOUND" };
      },
    });
    await assert.rejects(
      () => requestLaunchThunderLinks(["magnet:?xt=urn:btih:abc"]),
      /没有检测到迅雷客户端/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("响应体不是 JSON 时退回 statusText，不吞掉失败", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      async json() {
        throw new Error("not json");
      },
    });
    await assert.rejects(
      () => requestLaunchThunderLinks(["magnet:?xt=urn:btih:abc"]),
      /Internal Server Error/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
