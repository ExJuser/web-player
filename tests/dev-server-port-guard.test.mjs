import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";

import { formatPortConflictMessage, probeLoopbackPort } from "../scripts/devServerPortGuard.mjs";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function takeFreePort() {
  const server = net.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

test("reports a free loopback port", async () => {
  const port = await takeFreePort();
  assert.deepEqual(await probeLoopbackPort(port), { status: "free" });
});

test("detects this project already serving on the port", async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><html><head><title>Web Player</title></head><body></body></html>");
  });
  const port = await listen(server);
  try {
    const result = await probeLoopbackPort(port);
    assert.equal(result.status, "in-use");
    assert.equal(result.httpStatus, 200);
    assert.equal(result.isThisProject, true);
  } finally {
    await close(server);
  }
});

test("detects another program answering on the port", async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(426, { "content-type": "text/plain" });
    response.end("Upgrade Required");
  });
  const port = await listen(server);
  try {
    const result = await probeLoopbackPort(port);
    assert.equal(result.status, "in-use");
    assert.equal(result.httpStatus, 426);
    assert.equal(result.isThisProject, false);
  } finally {
    await close(server);
  }
});

test("keeps probing when the occupying socket does not answer HTTP", async () => {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const port = await listen(server);
  try {
    const result = await probeLoopbackPort(port, { timeoutMs: 200 });
    assert.equal(result.status, "in-use");
    assert.equal(result.httpStatus, 0);
    assert.equal(result.isThisProject, false);
  } finally {
    // 不答 HTTP 的服务端会一直挂着这条连接，先断开否则 server.close() 永不回调。
    for (const socket of sockets) socket.destroy();
    await close(server);
  }
});

test("explains a foreign port conflict with the status code", () => {
  const message = formatPortConflictMessage({ port: 3001, httpStatus: 426, isThisProject: false });
  assert.match(message, /127\.0\.0\.1:3001/);
  assert.match(message, /HTTP 426/);
  assert.match(message, /server\.port/);
});

test("explains an already running instance separately", () => {
  const message = formatPortConflictMessage({ port: 3010, httpStatus: 200, isThisProject: true });
  assert.match(message, /127\.0\.0\.1:3010/);
  assert.match(message, /本项目实例/);
  assert.doesNotMatch(message, /HTTP 200/);
});
