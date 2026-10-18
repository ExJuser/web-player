import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { requestLaunchThunderMagnets } = await importTsModule(
  new URL("../src/thunderMagnetClient.ts", import.meta.url),
);

const duplicate = {
  infoHash: "0e211bd77975063677b872a89755dd98b793ae3d",
  displayName: "ABP-123.mp4",
  avid: "ABP-123",
  libraryMatch: {
    basis: "avid",
    key: "ABP-123",
    downloadBytes: null,
    sizeComparison: null,
    videos: [],
    totalCount: 1,
  },
};

test("拉起前查重命中时返回 duplicates，不当成错误抛掉", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "/api/thunder/magnet/open");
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
    const result = await requestLaunchThunderMagnets(["magnet:?xt=urn:btih:abc"]);
    assert.equal(result.kind, "duplicates");
    assert.equal(result.duplicates.length, 1);
    assert.equal(result.duplicates[0].avid, "ABP-123");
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
          return { launched: [{ displayName: "ABP-123.mp4", infoHash: "abc" }], failed: [], thunderDetected: true };
        },
      };
    };
    const result = await requestLaunchThunderMagnets(["magnet:?xt=urn:btih:abc"], { allowDuplicates: true });
    assert.equal(requestBody.allowDuplicates, true);
    assert.equal(result.kind, "launched");
    assert.equal(result.summary.launched.length, 1);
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
      () => requestLaunchThunderMagnets(["magnet:?xt=urn:btih:abc"]),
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
      () => requestLaunchThunderMagnets(["magnet:?xt=urn:btih:abc"]),
      /Internal Server Error/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
