import assert from "node:assert/strict";
import { once } from "node:events";
import { Writable, Readable } from "node:stream";
import test from "node:test";

import { parseHttpRange, pipeMediaFileStream, sendBlob, sendJson, sendNdjson, writeStreamEvent } from "../server/httpResponses.mjs";

function createMockResponse() {
  const headers = {};
  return {
    headers,
    chunks: [],
    statusCode: 0,
    setHeader(name, value) {
      headers[name] = value;
    },
    end(value) {
      this.ended = true;
      if (value !== undefined) this.body = value;
    },
    write(value) {
      this.chunks.push(value);
    },
  };
}

test("parseHttpRange accepts bounded byte ranges", () => {
  assert.deepEqual(parseHttpRange("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(parseHttpRange("bytes=10-", 100), { start: 10, end: 99 });
  assert.deepEqual(parseHttpRange("bytes=-9", 100), { start: 91, end: 99 });
  assert.deepEqual(parseHttpRange("bytes=90-1000", 100), { start: 90, end: 99 });
});

test("parseHttpRange rejects invalid or out of bounds ranges", () => {
  assert.equal(parseHttpRange("items=0-9", 100), null);
  assert.equal(parseHttpRange("bytes=9-0", 100), null);
  assert.equal(parseHttpRange("bytes=100-200", 100), null);
  assert.equal(parseHttpRange("bytes=-", 100), null);
  assert.equal(parseHttpRange("bytes=0-1,4-5", 100), null);
});

test("sendJson writes json response headers and body", () => {
  const response = createMockResponse();

  sendJson(response, 201, { ok: true });

  assert.equal(response.statusCode, 201);
  assert.equal(response.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(response.headers["Content-Length"], "11");
  assert.equal(response.headers["X-Response-Bytes"], "11");
  assert.match(response.headers["Server-Timing"], /^json;dur=/);
  assert.equal(response.body, "{\"ok\":true}");
});

test("sendBlob writes immutable cache metadata", () => {
  const response = createMockResponse();
  const body = Buffer.from("image");

  sendBlob(response, 200, body, {
    contentType: "image/jpeg",
    cacheControl: "public, max-age=31536000, immutable",
    etag: '"thumbnail"',
  });

  assert.equal(response.headers["Content-Type"], "image/jpeg");
  assert.equal(response.headers["Content-Length"], "5");
  assert.equal(response.headers["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(response.headers.ETag, '"thumbnail"');
});

function createStreamResponse() {
  const response = new Writable({ write(chunk, encoding, callback) { callback(); } });
  response.headersSent = false;
  response.removeHeader = () => {};
  return response;
}

test("pipeMediaFileStream releases the file stream when the client aborts the response", async () => {
  const stream = new Readable({ read() {} });
  const response = createStreamResponse();
  const closed = once(response, "close");

  pipeMediaFileStream(stream, response);
  // 浏览器拖动进度条/切集时会直接断开旧的 Range 请求：pipe 不会销毁源流，
  // 句柄必须在这里主动收掉，否则长会话累积到 EMFILE。
  response.destroy();
  await closed;

  assert.equal(stream.destroyed, true);
});

test("pipeMediaFileStream answers 500 instead of crashing on a source stream error", async () => {
  const stream = new Readable({ read() {} });
  const response = createStreamResponse();
  const removedHeaders = [];
  response.removeHeader = (name) => removedHeaders.push(name);
  const closed = once(response, "close");

  pipeMediaFileStream(stream, response);
  stream.destroy(Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" }));
  await closed;

  assert.equal(stream.destroyed, true);
  assert.equal(response.statusCode, 500);
  assert.equal(response.writableEnded, true);
  assert.deepEqual(removedHeaders, ["Content-Length", "Content-Range", "Content-Type", "Accept-Ranges"]);
});

test("pipeMediaFileStream reports a vanished source file as 404", async () => {
  const stream = new Readable({ read() {} });
  const response = createStreamResponse();
  const closed = once(response, "close");

  pipeMediaFileStream(stream, response);
  stream.destroy(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }));
  await closed;

  assert.equal(response.statusCode, 404);
});

test("ndjson helpers set streaming headers and append newline events", () => {
  const response = createMockResponse();

  sendNdjson(response, 200);
  writeStreamEvent(response, { type: "done" });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Content-Type"], "application/x-ndjson; charset=utf-8");
  assert.equal(response.headers["Cache-Control"], "no-cache, no-transform");
  assert.equal(response.headers["X-Accel-Buffering"], "no");
  assert.deepEqual(response.chunks, ["{\"type\":\"done\"}\n"]);
});
