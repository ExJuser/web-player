import { randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import { Transform } from "node:stream";
import { parseHttpRange } from "../httpResponses.mjs";
import { createCastPlaybackTranscodeStream } from "./castPlaybackTranscoder.mjs";

const mebibyte = 1024 * 1024;

export function calculateCastPacingRate(fileSize, durationSeconds, options = {}) {
  if (!Number.isFinite(fileSize) || fileSize <= 0 || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const minimum = options.minBytesPerSecond ?? 4 * mebibyte;
  const maximum = options.maxBytesPerSecond ?? 16 * mebibyte;
  const multiplier = options.bandwidthMultiplier ?? 2.5;
  return Math.min(maximum, Math.max(minimum, (fileSize / durationSeconds) * multiplier));
}

/**
 * 限速器：允许领先 `burstMs`，且至少领先 4 个 chunk，
 * 保证起播时电视能一次拿够启动缓冲，同时不会把整部片子灌进局域网。
 */
function createPacingStream(entry, bytesPerSecond, burstMs) {
  let timer = null;
  return new Transform({
    transform(chunk, encoding, callback) {
      const now = performance.now();
      const durationMs = (chunk.length / bytesPerSecond) * 1000;
      const finishAt = Math.max(now, entry.nextSendAt ?? now) + durationMs;
      entry.nextSendAt = finishAt;
      const allowedMs = Math.max(burstMs, durationMs * 4);
      const delayMs = Math.max(0, finishAt - now - allowedMs);
      if (delayMs < 1) callback(null, chunk);
      else timer = setTimeout(() => {
        timer = null;
        callback(null, chunk);
      }, delayMs);
    },
    destroy(error, callback) {
      if (timer) clearTimeout(timer);
      timer = null;
      callback(error);
    },
  });
}

function createTransferMonitor(entry) {
  return new Transform({
    transform(chunk, encoding, callback) {
      entry.transferStats.bytesSent += chunk.length;
      entry.transferStats.lastChunkAt = Date.now();
      callback(null, chunk);
    },
  });
}

function createTransferStats() {
  return { requestCount: 0, bytesSent: 0, lastRequestAt: 0, lastChunkAt: 0, backpressureCount: 0, lastBackpressureAt: 0 };
}

function sendNotFound(response) {
  response.statusCode = 404;
  response.end();
}

export function createCastMediaGateway(options = {}) {
  const tokens = new Map();
  let server = null;
  let listenPromise = null;
  const port = options.port ?? 3002;
  const burstMs = options.burstMs ?? 4000;
  const createTranscodeStream = options.createTranscodeStream ?? createCastPlaybackTranscodeStream;
  let listeningPort = port;

  const handleRequest = async (request, response) => {
    try {
      const url = new URL(request.url || "/", "http://127.0.0.1");
      const match = /^\/cast\/media\/([A-Za-z0-9_-]{32,})(?:\.ts)?$/.exec(url.pathname);
      if (!match) return sendNotFound(response);
      const entry = tokens.get(match[1]);
      if (!entry || entry.expiresAt <= Date.now()) {
        if (entry) tokens.delete(match[1]);
        return sendNotFound(response);
      }
      if (request.method === "GET") {
        entry.transferStats.requestCount += 1;
        entry.transferStats.lastRequestAt = Date.now();
      }
      response.setHeader("Access-Control-Allow-Origin", "*");
      response.setHeader("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, contentFeatures.dlna.org, transferMode.dlna.org");
      if (request.method === "OPTIONS") {
        response.statusCode = 204;
        response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Range, Accept-Encoding, Content-Type");
        response.end();
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") return sendNotFound(response);

      const fileStat = entry.kind === "file" ? await stat(entry.filePath) : null;
      if (entry.kind === "file" && !fileStat?.isFile()) return sendNotFound(response);
      const range = fileStat && request.headers.range ? parseHttpRange(request.headers.range, fileStat.size) : null;
      if (fileStat && request.headers.range && !range) {
        response.statusCode = 416;
        if (fileStat) response.setHeader("Content-Range", `bytes */${fileStat.size}`);
        response.end();
        return;
      }
      response.setHeader("Content-Type", entry.contentType);
      if (fileStat) response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("transferMode.dlna.org", "Streaming");
      if (request.headers["getcontentfeatures.dlna.org"] === "1") {
        response.setHeader("contentFeatures.dlna.org", entry.kind === "file"
          ? "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"
          : "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000");
      }
      if (range) {
        response.statusCode = 206;
        response.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${fileStat.size}`);
        response.setHeader("Content-Length", String(range.end - range.start + 1));
      } else {
        response.statusCode = 200;
        if (fileStat) response.setHeader("Content-Length", String(fileStat.size));
      }
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      const handle = entry.kind === "file"
        ? (() => {
            const stream = createReadStream(entry.filePath, range ? { start: range.start, end: range.end } : undefined);
            return { stream, close: () => stream.destroy() };
          })()
        : createTranscodeStream(entry.transcode);
      const stream = handle.stream;
      const bytesPerSecond = fileStat ? calculateCastPacingRate(fileStat.size, entry.durationSeconds, options) : null;
      const pacingStream = bytesPerSecond ? createPacingStream(entry, bytesPerSecond, burstMs) : null;
      const transferMonitor = createTransferMonitor(entry);
      const onDrain = () => {
        entry.transferStats.backpressureCount += 1;
        entry.transferStats.lastBackpressureAt = Date.now();
      };
      response.on("drain", onDrain);
      entry.activeStreams.add(handle);
      const cleanup = () => {
        entry.activeStreams.delete(handle);
        if (!entry.activeStreams.size) entry.nextSendAt = performance.now();
        handle.close();
        pacingStream?.destroy();
        transferMonitor.destroy();
        response.off("drain", onDrain);
      };
      response.once("close", cleanup);
      stream.once("error", () => response.destroy());
      pacingStream?.once("error", () => response.destroy());
      if (pacingStream) stream.pipe(pacingStream).pipe(transferMonitor).pipe(response);
      else stream.pipe(transferMonitor).pipe(response);
    } catch {
      if (!response.headersSent) response.statusCode = 500;
      response.end();
    }
  };

  return {
    async start() {
      if (server?.listening) return listeningPort;
      if (!listenPromise) {
        server = http.createServer((request, response) => void handleRequest(request, response));
        listenPromise = new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, options.host ?? "0.0.0.0", () => {
            const address = server.address();
            listeningPort = typeof address === "object" && address ? address.port : port;
            resolve(listeningPort);
          });
        }).finally(() => {
          listenPromise = null;
        });
      }
      return listenPromise;
    },
    register({ filePath, contentType, durationSeconds, ttlMs = 10 * 60 * 1000 }) {
      const id = randomUUID();
      const secret = randomBytes(24).toString("base64url");
      const expiresAt = Date.now() + ttlMs;
      tokens.set(secret, { id, kind: "file", filePath, contentType, durationSeconds, expiresAt, activeStreams: new Set(), nextSendAt: 0, transferStats: createTransferStats() });
      return {
        id,
        secret,
        expiresAt,
        path: `/cast/media/${secret}`,
      };
    },
    registerTranscoded({ filePath, startTime, playbackRate, enhance = null, onProgress, onExit, ttlMs = 10 * 60 * 1000 }) {
      const id = randomUUID();
      const secret = randomBytes(24).toString("base64url");
      const expiresAt = Date.now() + ttlMs;
      tokens.set(secret, {
        id,
        kind: "transcoded",
        contentType: "video/mp2t",
        expiresAt,
        activeStreams: new Set(),
        nextSendAt: 0,
        transferStats: createTransferStats(),
        transcode: {
          filePath,
          startTime,
          playbackRate,
          ...(enhance ? { enhance } : {}),
          ...(onProgress ? { onProgress } : {}),
          ...(onExit ? { onExit } : {}),
        },
      });
      return { id, secret, expiresAt, path: `/cast/media/${secret}.ts` };
    },
    revoke(id) {
      for (const [secret, entry] of tokens) {
        if (entry.id === id) {
          entry.activeStreams.forEach((handle) => handle.close());
          entry.activeStreams.clear();
          tokens.delete(secret);
        }
      }
    },
    extend(id, ttlMs = 10 * 60 * 1000) {
      for (const entry of tokens.values()) {
        if (entry.id === id) {
          entry.expiresAt = Date.now() + ttlMs;
          return entry.expiresAt;
        }
      }
      return null;
    },
    getTransferStats(id) {
      for (const entry of tokens.values()) {
        if (entry.id === id) return { ...entry.transferStats };
      }
      return null;
    },
    getUrl(token, address) {
      return `http://${address}:${listeningPort}${token.path}`;
    },
    async close() {
      for (const entry of tokens.values()) entry.activeStreams.forEach((handle) => handle.close());
      tokens.clear();
      if (!server) return;
      const current = server;
      server = null;
      await new Promise((resolve) => current.close(() => resolve()));
    },
    get port() {
      return listeningPort;
    },
  };
}
