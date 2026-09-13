import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

import { calculateCastPacingRate, createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";

test("paces casting above the media bitrate without saturating the LAN", () => {
  assert.equal(calculateCastPacingRate(120 * 1024 * 1024, 60), 5 * 1024 * 1024);
  assert.equal(calculateCastPacingRate(1024, 0), null);
  assert.equal(calculateCastPacingRate(1024 * 1024 * 1024, 10), 16 * 1024 * 1024);
});

test("re-opens the continuous stream when the device reconnects to the same URL", async () => {
  // 很多电视会"先探一下再正式拉流"，或者缓冲中断后重连同一个 URL。
  // 旧响应关闭时会把 ffmpeg 停掉，但 token 上缓存的流必须一起清掉，
  // 否则第二次请求拿到的是一个已经死掉的响应 —— 电视看到空流，位置停在 0，
  // 服务端只会记成"电视无法播放这一段的格式"。
  const opened = [];
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  try {
    const port = await gateway.start();
    const token = gateway.registerStream({
      contentType: "video/mp2t",
      open: async ({ reconnected } = {}) => {
        opened.push(reconnected === true);
        const stream = new Readable({ read() {} });
        stream.push(Buffer.alloc(1024, 0x47));
        return { stream, stop: async () => { stream.push(null); } };
      },
    });
    const url = `http://127.0.0.1:${port}${token.path}`;

    const first = await fetch(url);
    assert.equal(first.status, 200);
    const reader = first.body.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const second = await fetch(url);
    assert.equal(second.status, 200);
    const reader2 = second.body.getReader();
    const chunk = await reader2.read();
    await reader2.cancel();
    assert.ok(chunk.value?.length, "重连必须重新起流，不能返回一个已经死掉的响应");
    assert.deepEqual(opened, [false, true], "重连要告诉上层这是重连，好从当前片段接着播");
  } finally {
    await gateway.close();
  }
});

test("serves and cleans up a transcoded casting stream", async () => {
  const inputs = [];
  let closed = 0;
  const gateway = createCastMediaGateway({
    host: "127.0.0.1",
    port: 0,
    createTranscodeStream(input) {
      inputs.push(input);
      return { stream: Readable.from([Buffer.from("transcoded")]), close: () => { closed += 1; } };
    },
  });
  try {
    const port = await gateway.start();
    const token = gateway.registerTranscoded({ filePath: "movie.mp4", startTime: 42, playbackRate: 1.5 });
    const response = await fetch(`http://127.0.0.1:${port}${token.path}`, {
      headers: { Range: "bytes=0-", "getcontentFeatures.dlna.org": "1" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "video/mp2t");
    assert.equal(response.headers.get("accept-ranges"), null);
    assert.match(response.headers.get("contentfeatures.dlna.org"), /DLNA\.ORG_CI=1/);
    assert.equal(await response.text(), "transcoded");
    assert.deepEqual(inputs, [{ filePath: "movie.mp4", startTime: 42, playbackRate: 1.5 }]);
    assert.deepEqual(gateway.getTransferStats(token.id), {
      requestCount: 1,
      bytesSent: 10,
      lastRequestAt: gateway.getTransferStats(token.id).lastRequestAt,
      lastChunkAt: gateway.getTransferStats(token.id).lastChunkAt,
      backpressureCount: 0,
      lastBackpressureAt: 0,
    });
    assert.equal(closed, 1);
  } finally {
    await gateway.close();
  }
});

test("serves tokenized media with HEAD and byte ranges, then revokes it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-gateway-"));
  const filePath = path.join(directory, "sample.mp4");
  await writeFile(filePath, Buffer.from("0123456789"));
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  try {
    const port = await gateway.start();
    const token = gateway.register({ filePath, contentType: "video/mp4" });
    const url = `http://127.0.0.1:${port}${token.path}`;

    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "10");
    assert.equal(head.headers.get("access-control-allow-origin"), "*");
    assert.equal(await head.text(), "");

    const preflight = await fetch(url, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");

    const range = await fetch(url, { headers: { Range: "bytes=-4", "getcontentFeatures.dlna.org": "1" } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("content-range"), "bytes 6-9/10");
    assert.equal(range.headers.get("contentfeatures.dlna.org")?.startsWith("DLNA.ORG_OP=01"), true);
    assert.equal(await range.text(), "6789");

    assert.equal(typeof gateway.extend(token.id, 60_000), "number");
    gateway.revoke(token.id);
    assert.equal(gateway.extend(token.id), null);
    assert.equal((await fetch(url)).status, 404);
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});
