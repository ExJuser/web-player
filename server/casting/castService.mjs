import { randomUUID } from "node:crypto";
import path from "node:path";
import { createIdleCastQueue, validateIdleQueue } from "./idleCastQueue.mjs";
import { access, stat } from "node:fs/promises";
import { createCompatibleMediaCacheId, mediaContentTypeForPath, resolveCompatibleMediaPath } from "../mediaCompatibility.mjs";
import { resolveMediaPath } from "../mediaRoots.mjs";
import { createCastMediaGateway } from "./castMediaGateway.mjs";
import { discoverDlnaDevices } from "./dlnaDiscovery.mjs";
import { createDlnaTransport } from "./dlnaTransport.mjs";
import { selectDefaultLocalAddress, selectLocalAddressForRemote } from "./networkInterfaces.mjs";

/** 容器有可靠索引、网关能从 URL 起点直接出流的扩展名；其它容器仍走"播起来再 Seek"。 */
const urlStartExtensions = new Set([".mp4", ".m4v", ".mov"]);

export class CastServiceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "CastServiceError";
    this.status = status;
    this.code = code;
  }
}

function publicDevice(device) {
  return {
    id: device.id,
    name: device.name,
    modelName: device.modelName,
    address: device.address,
    expiresAt: device.expiresAt,
    capabilities: {
      pause: true,
      seek: true,
      volume: Boolean(device.renderingControl),
    },
  };
}

function mapTransportState(value) {
  if (value === "PLAYING" || value === "TRANSITIONING") return "casting";
  if (value === "PAUSED_PLAYBACK" || value === "PAUSED_RECORDING") return "paused";
  if (value === "STOPPED" || value === "NO_MEDIA_PRESENT") return "disconnected";
  return "casting";
}

function publicSession(session) {
  return {
    id: session.id,
    protocol: "dlna",
    state: session.state,
    deviceId: session.device.id,
    deviceName: session.device.name,
    videoId: session.videoId,
    currentTime: session.currentTime,
    duration: session.duration,
    volume: session.volume,
    playbackRate: session.playbackRate,
    playbackRateMode: session.playbackRateMode ?? "device",
    canSeek: true,
    canPause: true,
    canSetVolume: Boolean(session.device.renderingControl),
    canSetPlaybackRate: session.canSetPlaybackRate !== false,
    lastUpdatedAt: session.lastUpdatedAt,
    ...(session.idle ? { idle: session.idle.state } : {}),
    ...(session.errorCode ? { errorCode: session.errorCode } : {}),
  };
}

export function createCastService(options) {
  const discover = options.discoverDevices ?? discoverDlnaDevices;
  const gateway = options.gateway ?? createCastMediaGateway({ port: options.gatewayPort ?? 3002 });
  const createTransport = options.createTransport ?? createDlnaTransport;
  const hasFfmpeg = options.hasFfmpeg ?? (async () => true);
  const startupGraceMs = options.startupGraceMs ?? 15_000;
  const now = options.now ?? Date.now;
  const devices = new Map();
  const sessions = new Map();
  const stopIdleTimer = (session) => { if (session.idleTimer) clearInterval(session.idleTimer); session.idleTimer = null; };
  let discoveryPromise = null;

  const resolveSource = async (payload) => {
    const config = await options.loadConfig();
    let originalPath;
    try {
      originalPath = resolveMediaPath(config, payload.rootId, payload.relativePath);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法解析影片路径。";
      if (message.startsWith("Browser media libraries")) {
        throw new CastServiceError(409, "noServerPath", "该浏览器媒体库需要先配置本机真实路径才能投屏。");
      }
      if (message === "Unknown media root.") throw new CastServiceError(404, "mediaMissing", "媒体库不存在。");
      throw new CastServiceError(400, "mediaMissing", message);
    }
    let originalStat;
    try {
      originalStat = await stat(originalPath);
    } catch {
      throw new CastServiceError(404, "mediaMissing", "影片文件不存在。");
    }
    if (!originalStat.isFile()) throw new CastServiceError(404, "mediaMissing", "影片文件不存在。");
    if (payload.sourceChoice !== "compatible") {
      return { filePath: originalPath, contentType: mediaContentTypeForPath(originalPath) };
    }
    const cacheId = createCompatibleMediaCacheId(payload.rootId, payload.relativePath, originalStat.size, Math.round(originalStat.mtimeMs));
    const compatiblePath = resolveCompatibleMediaPath(options.compatibleMediaRoot, cacheId);
    try {
      await access(compatiblePath);
    } catch {
      throw new CastServiceError(409, "mediaUnsupported", "当前影片没有可用于投屏的兼容版。");
    }
    return { filePath: compatiblePath, contentType: "video/mp4" };
  };

  const enqueue = (session, operation) => {
    const next = session.queue.catch(() => undefined).then(operation);
    session.queue = next;
    return next;
  };

  const readLogicalPosition = async (session, isPlaying = session.state === "casting") => {
    const position = await session.transport.getPosition();
    if (!session.transcodedPlayback) return position;
    const readAt = now();
    const elapsedSeconds = Math.max(0, (readAt - session.transcodedPlayback.clockUpdatedAt) / 1000);
    const clockTime = session.transcodedPlayback.clockTime + (isPlaying ? elapsedSeconds * session.playbackRate : 0);
    session.transcodedPlayback.clockTime = clockTime;
    session.transcodedPlayback.clockUpdatedAt = readAt;
    return {
      currentTime: Math.min(
        session.sourceDuration || Number.POSITIVE_INFINITY,
        session.transcodedPlayback.clockTime,
      ),
      duration: session.sourceDuration || position.duration * session.playbackRate,
    };
  };

  const deviceAppliedPlaybackRate = async (session, playbackRate) => {
    if (typeof session.transport.getPlaybackRate !== "function") return true;
    const actualRate = await session.transport.getPlaybackRate().catch(() => null);
    return actualRate === null || Math.abs(actualRate - playbackRate) < 0.01;
  };

  /**
   * 换媒体（含挂机跨段连播）。默认不再先发 Stop：
   * Stop 会把设备打回"无媒体"状态，切段时多一次完整解码器重启；直接覆盖 URI 更快。
   * `stopFirst` 保留给"重新初始化成服务端转码流"这种确实需要干净状态的场景。
   */
  const replaceMediaToken = async (session, token, media, { startTime = 0, autoplay = true, transcodedPlayback = null, stopFirst = false, skipSeek = false } = {}) => {
    const previousTokenId = session.tokenId;
    const applyMedia = async () => {
      await session.transport.setMedia(media);
      await session.transport.play(1);
    };
    try {
      if (stopFirst) await session.transport.stop().catch(() => undefined);
      try {
        await applyMedia();
      } catch (error) {
        // 有些设备不允许在播放中直接换 URI，报错后按老序列重试一次。
        if (stopFirst) throw error;
        await session.transport.stop().catch(() => undefined);
        await applyMedia();
      }
      // 起点已经写进 URL、由网关直接从目标位置出流时，不再补一次 Seek REL_TIME：
      // 设备此刻往往还没拿到时长，这一跳要么被忽略，要么在缓慢状态下执行，正是换段卡顿的来源。
      if (!skipSeek && !transcodedPlayback && startTime >= 1) await session.transport.seek(startTime);
      if (!autoplay) await session.transport.pause();
    } catch (error) {
      gateway.revoke(token.id);
      throw error;
    }
    session.tokenId = token.id;
    session.transcodedPlayback = transcodedPlayback;
    session.currentTime = startTime;
    session.state = autoplay ? "casting" : "paused";
    session.startupDeadline = Date.now() + startupGraceMs;
    gateway.revoke(previousTokenId);
  };

  const useServerPlaybackRate = async (session, playbackRate, startTime, autoplay, options = {}) => {
    if (!(await hasFfmpeg())) {
      throw new CastServiceError(409, "playbackRateUnsupported", "投屏设备不支持倍速，且 Windows 服务端未检测到 FFmpeg。");
    }
    const token = gateway.registerTranscoded({
      filePath: session.source.filePath,
      startTime,
      playbackRate,
    });
    await replaceMediaToken(session, token, {
      title: session.title,
      url: gateway.getUrl(token, session.localAddress),
      contentType: "video/mp2t",
    }, {
      startTime,
      autoplay,
      transcodedPlayback: { sourceStartTime: startTime, clockTime: startTime, clockUpdatedAt: now() },
      stopFirst: options.stopFirst ?? true,
    });
    session.playbackRate = playbackRate;
    session.playbackRateMode = "server";
    session.canSetPlaybackRate = true;
    delete session.errorCode;
  };

  const useDirectPlayback = async (session, startTime, autoplay, options = {}) => {
    const token = gateway.register({ ...session.source, durationSeconds: session.sourceDuration || undefined });
    const mediaUrl = gateway.getUrl(token, session.localAddress);
    const viaUrl = options.viaUrl === true;
    await replaceMediaToken(session, token, {
      title: session.title,
      url: viaUrl ? `${mediaUrl}?seg=${options.segmentIndex ?? 0}&t=${startTime.toFixed(3)}` : mediaUrl,
      contentType: session.source.contentType,
    }, { startTime, autoplay, transcodedPlayback: null, stopFirst: options.stopFirst ?? false, skipSeek: viaUrl });
    session.playbackRate = 1;
    session.playbackRateMode = "device";
    session.canSetPlaybackRate = true;
    delete session.errorCode;
  };

  return {
    async discover() {
      if (!discoveryPromise) {
        discoveryPromise = discover().then((found) => {
          devices.clear();
          found.forEach((device) => devices.set(device.id, device));
          return found;
        }).finally(() => {
          discoveryPromise = null;
        });
      }
      const found = await discoveryPromise;
      return { devices: found.map(publicDevice), scannedAt: Date.now() };
    },
    async createSession(payload) {
      let idleItems;
      try { idleItems = validateIdleQueue(payload?.idleQueue); }
      catch (error) { throw new CastServiceError(400, "mediaMissing", error.message); }
      const idleIndex = Math.max(0, Math.min(idleItems ? idleItems.length - 1 : 0, Math.floor(Number(payload?.idleIndex) || 0)));
      if (idleItems) {
        const item = idleItems[idleIndex];
        payload = { ...payload, ...item, playbackRate: 1, currentTime: Math.max(item.startTime, Math.min(item.endTime - 0.1, Number(payload.currentTime) || item.startTime)) };
      }
      const device = devices.get(String(payload?.deviceId || ""));
      if (!device || device.expiresAt <= Date.now()) throw new CastServiceError(404, "deviceNotFound", "投屏设备已离线，请重新搜索。");
      if ([...sessions.values()].some((active) => active.device.id === device.id && (idleItems || active.idle))) throw new CastServiceError(409, "deviceBusy", "该设备已有投屏会话，请先停止原投屏。");
      const currentTime = Math.max(0, Number(payload?.currentTime) || 0);
      const playbackRate = Number(payload?.playbackRate ?? 1);
      if (!Number.isFinite(playbackRate) || playbackRate < 0.25 || playbackRate > 4) {
        throw new CastServiceError(400, "internalError", "倍速值无效。");
      }
      const source = await resolveSource(payload ?? {});
      const localAddress = (options.selectLocalAddress ?? selectLocalAddressForRemote)(device.address);
      if (!localAddress) throw new CastServiceError(409, "noNetworkInterface", "没有找到可连接该设备的本机局域网地址。");
      await gateway.start();
      // 挂机首段也用"起点写进 URL"：有索引的容器直接由网关从起点出流，
      // 起播时不必再补一次 Seek（那次 Seek 正是电视端转圈的来源）。
      const idleStartViaUrl = Boolean(idleItems && urlStartExtensions.has(path.extname(source.filePath).toLowerCase()));
      const token = gateway.register({
        ...source,
        durationSeconds: Number(payload?.duration) || undefined,
        ...(idleStartViaUrl ? { segmentIndex: idleIndex, seekableSeconds: currentTime } : {}),
      });
      const mediaUrl = gateway.getUrl(token, localAddress);
      const transport = createTransport(device);
      const title = String(payload?.title || payload?.relativePath || "影片");
      const session = {
        id: randomUUID(),
        device,
        transport,
        tokenId: token.id,
        source,
        sourceDuration: Number(payload?.duration) || 0,
        localAddress,
        title,
        videoId: String(payload?.videoId || ""),
        state: "connecting",
        currentTime,
        duration: 0,
        volume: null,
        playbackRate,
        playbackRateMode: "device",
        transcodedPlayback: null,
        canSetPlaybackRate: true,
        lastUpdatedAt: Date.now(),
        startupDeadline: Date.now() + startupGraceMs,
        queue: Promise.resolve(),
      };
      sessions.set(session.id, session);
      try {
        await enqueue(session, async () => {
          await transport.setMedia({
            title,
            url: idleStartViaUrl ? `${mediaUrl}?seg=${idleIndex}&t=${currentTime.toFixed(3)}` : mediaUrl,
            contentType: source.contentType,
          });
          try {
            await transport.play(session.playbackRate);
            if (session.playbackRate !== 1 && !(await deviceAppliedPlaybackRate(session, session.playbackRate))) {
              await useServerPlaybackRate(session, session.playbackRate, currentTime, payload?.autoplay !== false);
              return;
            }
          } catch (error) {
            if (session.playbackRate !== 1 && (error?.code === "701" || error?.code === "717")) {
              await useServerPlaybackRate(session, session.playbackRate, currentTime, payload?.autoplay !== false);
              return;
            }
            throw error;
          }
          // URL 起点已经带上了播放位置，只有退回"整段供给"时才需要补 Seek。
          if (currentTime >= 1 && !idleStartViaUrl) await transport.seek(currentTime);
          if (payload?.autoplay === false) await transport.pause();
          session.state = payload?.autoplay === false ? "paused" : "casting";
          session.lastUpdatedAt = Date.now();
        });
        if (idleItems) {
          session.idle = createIdleCastQueue({
            items: idleItems, index: idleIndex, now,
            heartbeat: options.onPlaybackActivity,
            pause: async () => { await transport.pause(); session.state = "paused"; },
            load: async (item, autoplay) => {
              const source = await resolveSource(item);
              // 有索引的容器（MP4/MOV）把片段起点写进 URL：网关直接从该位置出流，
              // 换段就不用再补一次 Seek。其它容器回退到"播起来再 Seek"。
              const viaUrl = urlStartExtensions.has(path.extname(source.filePath).toLowerCase());
              const startPosition = viaUrl ? item.startTime : session.currentTime;
              const token = gateway.register({
                ...source,
                durationSeconds: item.duration || undefined,
                segmentIndex: session.idle.state.index,
                seekableSeconds: viaUrl ? item.startTime : null,
              });
              await replaceMediaToken(session, token, {
                title: item.title,
                url: viaUrl
                  ? `${gateway.getUrl(token, localAddress)}?seg=${session.idle.state.index}&t=${item.startTime.toFixed(3)}`
                  : gateway.getUrl(token, localAddress),
                contentType: source.contentType,
              }, { startTime: item.startTime, autoplay, transcodedPlayback: null, skipSeek: viaUrl });
              session.source = source;
              session.sourceDuration = item.duration;
              session.duration = item.duration;
              session.title = item.title;
              session.videoId = item.videoId;
              return { startPosition, urlStart: viaUrl };
            },
          });
          session.idle.state.paused = payload.autoplay === false;
          session.idleTimer = setInterval(() => {
            if (session.idlePolling) return;
            session.idlePolling = true;
            void enqueue(session, async () => {
              gateway.extend(session.tokenId);
              if (!session.idle.state.paused) {
                const status = mapTransportState(await transport.getStatus());
                const position = await transport.getPosition();
                session.state = status;
                session.currentTime = position.currentTime;
                session.duration = position.duration || session.sourceDuration;
              }
              await session.idle.tick(publicSession(session));
              if (session.idle.state.paused) session.state = "paused";
              session.lastUpdatedAt = Date.now();
            }).catch(async (error) => {
              await enqueue(session, () => session.idle.fail(error.message)).catch(() => undefined);
            }).finally(() => { session.idlePolling = false; });
          }, options.idlePollMs ?? 750);
          session.idleTimer.unref?.();
        }
        return publicSession(session);
      } catch (error) {
        sessions.delete(session.id);
        gateway.revoke(token.id);
        throw new CastServiceError(502, "mediaUnsupported", error instanceof Error ? error.message : "设备无法播放当前影片。");
      }
    },
    async getSession(id) {
      const session = sessions.get(id);
      if (!session) throw new CastServiceError(404, "deviceNotFound", "投屏会话不存在。");
      gateway.extend(session.tokenId);
      if (session.idle) { await session.queue; return publicSession(session); }
      await enqueue(session, async () => {
        const transportState = await session.transport.getStatus();
        const nextState = mapTransportState(transportState);
        const position = await readLogicalPosition(session, nextState === "casting");
        if (nextState === "disconnected" && Date.now() < session.startupDeadline) {
          session.state = "connecting";
        } else {
          session.state = nextState;
          if (nextState === "casting" || nextState === "paused") session.startupDeadline = 0;
        }
        session.currentTime = position.currentTime;
        session.duration = session.sourceDuration || position.duration;
        if (session.device.renderingControl) session.volume = await session.transport.getVolume().catch(() => session.volume);
        session.lastUpdatedAt = Date.now();
        session.failures = 0;
      }).catch(() => {
        session.failures = (session.failures ?? 0) + 1;
        if (session.failures >= 3) session.state = "disconnected";
      });
      return publicSession(session);
    },
    async command(id, payload) {
      const session = sessions.get(id);
      if (!session) throw new CastServiceError(404, "deviceNotFound", "投屏会话不存在。");
      const command = payload?.command;
      await enqueue(session, async () => {
        if (session.idle && (command === "idleSkip" || command === "idleRetry")) {
          await session.idle.command(command);
          return;
        }
        if (session.idle && (command === "seek" || command === "setPlaybackRate")) throw new CastServiceError(409, "seekUnsupported", "挂机模式请使用跳过片段，或退出后自由播放。");
        if (command === "play") {
          try {
            await session.transport.play(session.transcodedPlayback ? 1 : session.playbackRate);
          } catch (error) {
            if (!session.transcodedPlayback && session.playbackRate !== 1 && (error?.code === "701" || error?.code === "717")) {
              await useServerPlaybackRate(session, session.playbackRate, session.currentTime, true);
            } else {
              throw error;
            }
          }
        }
        else if (command === "pause") await session.transport.pause();
        else if (command === "seek") {
          const time = Number(payload?.time);
          if (!Number.isFinite(time) || time < 0) throw new CastServiceError(400, "seekUnsupported", "跳转时间无效。");
          if (session.transcodedPlayback) {
            await useServerPlaybackRate(session, session.playbackRate, time, session.state !== "paused");
          } else {
            await session.transport.seek(time);
          }
          session.currentTime = time;
        } else if (command === "setVolume") {
          const volume = Number(payload?.volume);
          if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw new CastServiceError(400, "internalError", "音量值无效。");
          await session.transport.setVolume(volume);
          session.volume = volume;
        } else if (command === "setPlaybackRate") {
          const playbackRate = Number(payload?.playbackRate);
          if (!Number.isFinite(playbackRate) || playbackRate < 0.25 || playbackRate > 4) {
            throw new CastServiceError(400, "internalError", "倍速值无效。");
          }
          const wasPlaying = session.state !== "paused";
          if (session.transcodedPlayback) {
            const position = await readLogicalPosition(session).catch(() => ({ currentTime: session.currentTime }));
            if (playbackRate === 1) await useDirectPlayback(session, position.currentTime, wasPlaying);
            else await useServerPlaybackRate(session, playbackRate, position.currentTime, wasPlaying);
          } else if (session.state !== "paused") {
            try {
              await session.transport.play(playbackRate);
              if (!(await deviceAppliedPlaybackRate(session, playbackRate))) {
                const position = await readLogicalPosition(session).catch(() => ({ currentTime: session.currentTime }));
                await useServerPlaybackRate(session, playbackRate, position.currentTime, true);
              }
            } catch (error) {
              if (error?.code === "701" || error?.code === "717") {
                const position = await readLogicalPosition(session).catch(() => ({ currentTime: session.currentTime }));
                await useServerPlaybackRate(session, playbackRate, position.currentTime, true);
              } else {
                throw error;
              }
            }
          }
          session.playbackRate = playbackRate;
          if (!session.transcodedPlayback) {
            session.playbackRateMode = "device";
            delete session.errorCode;
          }
        } else throw new CastServiceError(400, "internalError", "未知投屏命令。");
        session.state = command === "pause" ? "paused" : command === "play" ? "casting" : session.state;
        if (session.idle) await session.idle.command(command);
        session.lastUpdatedAt = Date.now();
      });
      return publicSession(session);
    },
    async stopSession(id) {
      const session = sessions.get(id);
      if (!session) return { ok: true, remoteStopConfirmed: false };
      stopIdleTimer(session);
      let remoteStopConfirmed = true;
      await enqueue(session, () => session.transport.stop()).catch(() => {
        remoteStopConfirmed = false;
      });
      sessions.delete(id);
      gateway.revoke(session.tokenId);
      return { ok: true, remoteStopConfirmed };
    },
    async createMediaToken(payload) {
      const source = await resolveSource(payload ?? {});
      const address = String(payload?.address || "");
      const localAddress = address
        ? (options.selectLocalAddress ?? selectLocalAddressForRemote)(address)
        : (options.selectDefaultLocalAddress ?? selectDefaultLocalAddress)();
      if (!localAddress) throw new CastServiceError(409, "noNetworkInterface", "没有找到可用的局域网地址。");
      await gateway.start();
      const token = gateway.register({ ...source, durationSeconds: Number(payload?.duration) || undefined });
      return { id: token.id, url: gateway.getUrl(token, localAddress), contentType: source.contentType, expiresAt: token.expiresAt };
    },
    revokeMediaToken(id) {
      gateway.revoke(id);
      return { ok: true };
    },
    refreshMediaToken(id) {
      const expiresAt = gateway.extend(id);
      if (!expiresAt) throw new CastServiceError(404, "mediaMissing", "投屏媒体凭证已失效。");
      return { id, expiresAt };
    },
    async close() {
      sessions.forEach(stopIdleTimer);
      await Promise.allSettled(Array.from(sessions.values()).map((session) => enqueue(session, () => session.transport.stop())));
      sessions.clear();
      await gateway.close();
    },
  };
}
