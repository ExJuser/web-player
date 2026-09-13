import { randomBytes, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import { Transform } from "node:stream";
import { parseHttpRange } from "../httpResponses.mjs";
import { createCastPlaybackTranscodeStream } from "./castPlaybackTranscoder.mjs";
import { resolveMediaByteOffset } from "./mediaByteOffset.mjs";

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
 * 保证换段/起播时电视能一次拿够启动缓冲，同时不会把整部片子灌进局域网。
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

/**
 * 连续流的实际起流点：只有电视真的来拉流时才启动 ffmpeg，
 * 避免"投屏了但电视没请求"时白跑一个编码进程。
 * `entry.open()` 返回 `{ stream, stop }`；同一个 token 只起一次流。
 *
 * 同一个 token 被再次请求 = 电视重连（很多电视会"先探一下再正式拉流"，或者缓冲中断后
 * 重连同一个 URL）：旧响应关闭时 ffmpeg 已经被停掉，所以必须**重新起流**，
 * 并把 `reconnected` 告诉上层。以前这里直接复用 `entry.opened`，重连拿到的是一个
 * 已经死掉的响应（0 字节），电视端表现为位置停在 0、报"无法播放这一段的格式"。
 */
async function openStream(entry) {
  if (entry.opened) return entry.opened;
  if (!entry.open) return null;
  if (!entry.opening) {
    const reconnected = (entry.openedCount ?? 0) > 0;
    entry.opening = Promise.resolve()
      .then(() => entry.open({ reconnected }))
      .then((result) => {
        if (!result?.stream) return null;
        entry.opened = { stream: result.stream, close: result.stop ?? (() => undefined) };
        entry.openedCount = (entry.openedCount ?? 0) + 1;
        return entry.opened;
      })
      .catch(() => null)
      .finally(() => { entry.opening = null; });
  }
  return entry.opening;
}

/** `TimeSeekRange.dlna.org` / `X-AvailableSeekRange` 里的 npt 起点（秒）。 */
export function parseTimeSeekSeconds(value) {
  const match = /npt=([0-9:.]+)/i.exec(String(value || ""));
  if (!match) return null;
  const parts = match[1].split(":").map((part) => Number(part));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function createCastMediaGateway(options = {}) {
  const tokens = new Map();
  let server = null;
  let listenPromise = null;
  const port = options.port ?? 3002;
  const burstMs = options.burstMs ?? 4000;
  const createTranscodeStream = options.createTranscodeStream ?? createCastPlaybackTranscodeStream;
  const readByteOffset = options.readByteOffset ?? resolveMediaByteOffset;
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
      response.setHeader("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, contentFeatures.dlna.org, transferMode.dlna.org, TimeSeekRange.dlna.org");
      if (request.method === "OPTIONS") {
        response.statusCode = 204;
        response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Range, Accept-Encoding, Content-Type, TimeSeekRange.dlna.org");
        response.end();
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") return sendNotFound(response);

      const fileStat = entry.kind === "file" ? await stat(entry.filePath) : null;
      if (entry.kind === "file" && !fileStat?.isFile()) return sendNotFound(response);
      // 连续流：挂机整条队列由 ffmpeg 串成一条流，这里只做转发与限速。
      if (entry.kind === "stream") {
        response.setHeader("Content-Type", entry.contentType);
        response.setHeader("transferMode.dlna.org", "Streaming");
        if (request.headers["getcontentfeatures.dlna.org"] === "1") {
          response.setHeader("contentFeatures.dlna.org", "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000");
        }
        response.statusCode = 200;
        if (request.method === "HEAD") { response.end(); return; }
        const opened = await openStream(entry);
        if (!opened) return sendNotFound(response);
        const bytesPerSecond = calculateCastPacingRate(entry.paceSize ?? 0, entry.durationSeconds, options);
        const pacingStream = bytesPerSecond ? createPacingStream(entry, bytesPerSecond, burstMs) : null;
        const transferMonitor = createTransferMonitor(entry);
        const onDrain = () => {
          entry.transferStats.backpressureCount += 1;
          entry.transferStats.lastBackpressureAt = Date.now();
        };
        response.on("drain", onDrain);
        entry.activeStreams.add(opened);
        const cleanup = () => {
          entry.activeStreams.delete(opened);
          // 别把已经关掉的流留在 token 上：下一次请求是"电视重连"，要重新起流。
          if (entry.opened === opened) entry.opened = null;
          if (!entry.activeStreams.size) entry.nextSendAt = performance.now();
          opened.close?.();
          pacingStream?.destroy();
          transferMonitor.destroy();
          response.off("drain", onDrain);
        };
        response.once("close", cleanup);
        opened.stream.once("error", () => response.destroy());
        pacingStream?.once("error", () => response.destroy());
        if (pacingStream) opened.stream.pipe(pacingStream).pipe(transferMonitor).pipe(response);
        else opened.stream.pipe(transferMonitor).pipe(response);
        return;
      }
      const timeSeekHeader = parseTimeSeekSeconds(request.headers["timeseekrange.dlna.org"]);
      // 挂机换段时起点直接写在 URL 里（?seg=N&t=秒）：电视只要按自己的时间语义请求字节范围，
      // 网关就直接从目标位置开始供流，省掉 SetAVTransportURI 之后那次 Seek REL_TIME。
      const urlSeconds = Number(url.searchParams.get("seg")) === entry.segmentIndex
        ? Number(url.searchParams.get("t"))
        : Number.NaN;
      const wantedSeconds = timeSeekHeader ?? (Number.isFinite(urlSeconds) && urlSeconds > 0 ? urlSeconds : null);
      const seekOffset = fileStat && wantedSeconds !== null
        ? await readByteOffset(entry.filePath, fileStat.size, wantedSeconds).catch(() => null)
        : null;
      const forcedRange = fileStat && Number.isFinite(seekOffset) && seekOffset > 0
        ? { start: seekOffset, end: fileStat.size - 1 }
        : null;
      const range = fileStat && request.headers.range ? parseHttpRange(request.headers.range, fileStat.size) : null;
      if (fileStat && request.headers.range && !range) {
        response.statusCode = 416;
        if (fileStat) response.setHeader("Content-Range", `bytes */${fileStat.size}`);
        response.end();
        return;
      }
      // 服务端认定的起点优先于设备请求的范围：电视换段时常常直接 `Range: bytes=0-`，
      // 若让这个 0 覆盖掉起点，就又会从文件头开始播。设备要的范围更靠后时取交集。
      const servedRange = forcedRange && range
        ? (range.start <= forcedRange.end ? { start: Math.max(forcedRange.start, range.start), end: Math.min(forcedRange.end, range.end) } : null)
        : (forcedRange ?? range);
      response.setHeader("Content-Type", entry.contentType);
      if (fileStat) response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("transferMode.dlna.org", "Streaming");
      if (request.headers["getcontentfeatures.dlna.org"] === "1") {
        // 有索引的文件声明支持按时间定位（OP=11），没有索引时仍只声明字节范围。
        const seekable = (forcedRange && forcedRange.start > 0) || (entry.seekableSeconds ?? 0) > 0;
        response.setHeader("contentFeatures.dlna.org", entry.kind === "file"
          ? `DLNA.ORG_OP=${seekable ? "11" : "01"};DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000`
          : "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000");
      }
      if (servedRange) {
        response.statusCode = 206;
        response.setHeader("Content-Range", `bytes ${servedRange.start}-${servedRange.end}/${fileStat.size}`);
        response.setHeader("Content-Length", String(servedRange.end - servedRange.start + 1));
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
            const stream = createReadStream(entry.filePath, servedRange ? { start: servedRange.start, end: servedRange.end } : undefined);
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
    register({ filePath, contentType, durationSeconds, segmentIndex = null, seekableSeconds = null, ttlMs = 10 * 60 * 1000 }) {
      const id = randomUUID();
      const secret = randomBytes(24).toString("base64url");
      const expiresAt = Date.now() + ttlMs;
      tokens.set(secret, { id, kind: "file", filePath, contentType, durationSeconds, segmentIndex, seekableSeconds, expiresAt, activeStreams: new Set(), nextSendAt: 0, transferStats: createTransferStats() });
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
    /**
     * 连续流 token：`open()` 在电视真正拉流时被调用一次，返回 `{ stream, stop }`。
     * 同一个 token 生命周期内复用同一条流；`revoke` 会调 `stop()` 结束 ffmpeg。
     */
    registerStream({ contentType = "video/mp2t", durationSeconds = 0, paceSize = null, open, ttlMs = 10 * 60 * 1000 }) {
      const id = randomUUID();
      const secret = randomBytes(24).toString("base64url");
      const expiresAt = Date.now() + ttlMs;
      tokens.set(secret, {
        id, kind: "stream", contentType, durationSeconds, paceSize, open,
        expiresAt, activeStreams: new Set(), nextSendAt: 0, opened: null, opening: null, openedCount: 0, transferStats: createTransferStats(),
      });
      return {
        id,
        secret,
        expiresAt,
        path: `/cast/media/${secret}.ts`,
      };
    },
    revoke(id) {
      for (const [secret, entry] of tokens) {
        if (entry.id === id) {
          entry.activeStreams.forEach((handle) => handle.close());
          entry.activeStreams.clear();
          entry.opened?.close?.();
          entry.opened = null;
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
