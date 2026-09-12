import { randomUUID } from "node:crypto";
import path from "node:path";
import { createContinuousCastStream } from "./castContinuousStream.mjs";
import { createIdleCastQueue, createIdleTimeline, idleSegmentKey, validateIdleQueue } from "./idleCastQueue.mjs";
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
    title: session.title,
    currentTime: session.currentTime,
    duration: session.duration,
    volume: session.volume,
    playbackRate: session.playbackRate,
    playbackRateMode: session.playbackRateMode ?? "device",
    canSeek: !session.continuous,
    canPause: true,
    canSetVolume: Boolean(session.device.renderingControl),
    canSetPlaybackRate: session.canSetPlaybackRate !== false,
    lastUpdatedAt: session.lastUpdatedAt,
    ...(session.idle ? { idle: session.idle.state } : {}),
    ...(session.continuousReason ? { continuousReason: session.continuousReason } : {}),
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
  let ffmpegAvailable = null;

  /** ffmpeg 探测只在第一次需要时做一次；连续流模式必须依赖它。 */
  const ffmpegReady = async () => {
    if (ffmpegAvailable === null) ffmpegAvailable = Promise.resolve(hasFfmpeg()).then(Boolean, () => false);
    return ffmpegAvailable;
  };

  /** 连续流模式下推给客户端的挂机状态：队列位置由"本条流内的秒数"反推，口径与逐段模式一致。 */
  const continuousIdleState = (session) => {
    const runner = session.continuous;
    const located = runner?.timeline?.locate(runner.streamPosition ?? 0);
    if (!located) return { index: 0, round: 1, elapsed: 0, failures: [], failureCount: 0, consecutiveFailures: 0, completedKeys: [], paused: false };
    return {
      index: located.index,
      round: runner.round,
      elapsed: located.played,
      failures: runner.failures,
      failureCount: runner.failureCount,
      consecutiveFailures: runner.consecutiveFailures,
      completedKeys: [...runner.completedKeys],
      paused: session.state === "paused",
      continuous: true,
    };
  };

  /**
   * 挂机连续流：整条队列由服务端切成一条 MPEG-TS 连续供给，电视全程只 SetAVTransportURI 一次，
   * 换段发生在流内部，因此没有"换段重新缓冲"。跳过/失败恢复靠从目标段重开一条流，
   * 位置口径随之归零，所以每次重开都要把队列下标换算成新的起点。
   */
  const createContinuousRunner = (session) => {
    const runner = {
      stream: options.createContinuousStream?.() ?? createContinuousCastStream({
        ffmpegPath: options.ffmpegPath,
        segmentCacheRoot: options.segmentCacheRoot,
        spawnImpl: options.spawnImpl,
        lookahead: options.segmentLookahead,
      }),
      timeline: null,
      items: [],
      round: 1,
      failures: [],
      failureCount: 0,
      consecutiveFailures: 0,
      completedKeys: [],
      tokenId: null,
      stop: null,
      lastPosition: 0,
      lastMovedAt: now(),
      recovering: false,
      /** 队列回绕累计的秒数：每条新流的电视位置都要加上它才是"总已播"。 */
      positionBase: 0,
      /** 电视当前这条流里的位置，回绕时用它换算累计值。 */
      streamPosition: 0,
      streamStartedAt: 0,
      /** 上一次回绕时间：防止电视还报着末尾位置时反复回绕。 */
      wrappedAt: 0,
      /** 刚回绕、电视可能还在报上一条流的位置。 */
      awaitingStreamRestart: false,
    };

    const rebuildTimeline = (from) => {
      const previous = runner.timeline;
      if (previous && (previous.from !== from || previous.items !== runner.items)) {
        // 跳过/重开之后，把新流起点之前的段记为已播，避免用户看到进度倒退。
        const skipped = previous.boundaries.filter((boundary) => boundary.index < from).map((boundary) => idleSegmentKey(runner.items[boundary.index]));
        runner.completedKeys = [...new Set([...runner.completedKeys, ...skipped])].slice(-120);
      }
      runner.timeline = createIdleTimeline(runner.items, { from });
    };

    /** 起一条流并把电视切过去。`from` 是队列下标，新流的第一段就是它。 */
    runner.run = async (from) => {
      const startIndex = ((from % runner.items.length) + runner.items.length) % runner.items.length;
      // 先把起点段切出来：切不出来就直接换下一段，不要让电视起一条空流。
      const first = await runner.stream.waitForSegment(startIndex);
      if (!first.ok) return { ok: false, reason: first.reason, failedIndex: startIndex };
      rebuildTimeline(startIndex);
      const totalSeconds = runner.timeline.totalSeconds;
      const previousTokenId = runner.tokenId;
      // ffmpeg 在电视真正拉流时才启动（网关负责懒起流），避免"电视没请求"时白跑进程。
      const token = gateway.registerStream({
        contentType: "video/mp2t",
        durationSeconds: totalSeconds,
        paceSize: runner.items.slice(startIndex).reduce((sum, item) => sum + (Number(item.size) || 0), 0) || null,
        open: async () => {
          const started = await runner.stream.run({ index: startIndex });
          if (!started || started.failed) return null;
          // 先停旧流再记新的：避免"重开时停掉刚起的那条"。
          await runner.stop?.().catch(() => undefined);
          let stopped = false;
          const stop = async () => {
            if (stopped) return;
            stopped = true;
            if (runner.stop === stop) runner.stop = null;
            await started.stop().catch(() => undefined);
          };
          runner.stop = stop;
          return { stream: started.stream, stop };
        },
      });
      runner.tokenId = token.id;
      runner.lastPosition = 0;
      runner.lastMovedAt = now();
      try {
        await replaceMediaToken(session, token, {
          title: session.title,
          url: gateway.getUrl(token, session.localAddress),
          contentType: "video/mp2t",
        }, { startTime: 0, autoplay: !session.pausedByUser, transcodedPlayback: null, stopFirst: Boolean(previousTokenId) });
      } catch (error) {
        gateway.revoke(token.id);
        return { ok: false, reason: error instanceof Error ? error.message : "电视无法播放连续流" };
      }
      gateway.revoke(previousTokenId);
      const item = runner.items[startIndex];
      // 新流的电视位置从 0 开始：跳过/重开后流内位置要跟着归零，否则界面还停在上一段。
      runner.streamPosition = 0;
      runner.streamStartedAt = now();
      runner.lastPosition = 0;
      session.currentTime = runner.positionBase;
      session.sourceDuration = totalSeconds;
      session.duration = totalSeconds;
      session.title = item.title;
      session.videoId = item.videoId;
      session.source = { filePath: item.filePath, contentType: mediaContentTypeForPath(item.filePath) };
      session.lastUpdatedAt = now();
      return { ok: true, index: startIndex };
    };

    /** 换到下一段：整条流重开，从下一段接着播。 */
    runner.restart = async (targetIndex) => {
      await runner.stop?.().catch(() => undefined);
      runner.stop = null;
      const result = await runner.run(targetIndex);
      if (!result.ok) runner.fail(result.reason);
      return result;
    };

    /**
     * 队列播完接着从头挂：电视端看到的是"新的一条流"，位置归零，
     * 因此把已播累计记进 positionBase，界面上的时间轴继续往前走而不是跳回去。
     */
    runner.wrap = async () => {
      await runner.stop?.().catch(() => undefined);
      runner.stop = null;
      const result = await runner.run(0);
      if (!result.ok) { runner.fail(result.reason); return result; }
      runner.positionBase += runner.streamPosition;
      runner.round += 1;
      runner.consecutiveFailures = 0;
      runner.wrappedAt = now();
      // 回绕后的流需要"忽略旧位置"的稳定窗口，且累计时间与新流位置不能重复计。
      runner.awaitingStreamRestart = true;
      runner.lastPosition = 0;
      return result;
    };

    runner.fail = (reason) => {
      const located = runner.timeline?.locate(session.currentTime);
      const title = located?.item.title ?? session.title;
      runner.failureCount += 1;
      runner.consecutiveFailures += 1;
      runner.failures = [...runner.failures, { title, reason, at: now() }].slice(-50);
      if (runner.consecutiveFailures >= 3) {
        void session.transport.pause().catch(() => undefined);
        session.state = "paused";
      }
      return located?.index ?? 0;
    };

    /**
     * 看门狗：位置长期不动说明这一段读不下去（源文件损坏 / 电视读不出该格式）。
     * 记一次失败，从下一段重开流继续挂，而不是让整晚停在这里。
     */
    runner.watch = async (position) => {
      if (!Number.isFinite(position)) return;
      if (session.pausedByUser || session.state === "paused") return;
      if (runner.recovering) return;
      if (position > runner.lastPosition + 0.05) {
        runner.lastPosition = position;
        runner.lastMovedAt = now();
        if (position > (runner.timeline?.locate(position)?.streamOffset ?? 0) + 2) runner.consecutiveFailures = 0;
        return;
      }
      if (now() - runner.lastMovedAt < 25000) return;
      runner.recovering = true;
      try {
        const index = runner.fail(position > 0 ? "电视在超过 25 秒内没有推进播放位置" : "电视无法播放这一段的格式");
        await runner.restart(index + 1);
      } finally {
        runner.recovering = false;
      }
    };

    return runner;
  };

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
      // 连续流模式：整条队列由服务端拼成一条流，电视全程只换一次 URI。
      // 任何一段取不到本机路径、或服务端没有 ffmpeg 时，退回逐段投屏。
      let continuousItems = null;
      if (idleItems && options.continuousIdle !== false && await ffmpegReady()) {
        try {
          continuousItems = await Promise.all(idleItems.map(async (item) => ({ ...item, filePath: (await resolveSource(item)).filePath })));
        } catch {
          continuousItems = null;
        }
      }
      const continuous = Boolean(continuousItems);
      const continuousFallbackReason = idleItems && !continuous
        ? (options.continuousIdle === false ? "连续投屏已关闭" : (!await ffmpegReady() ? "服务端未检测到 FFmpeg" : "有片段缺少本机真实路径"))
        : null;
      await gateway.start();
      // 挂机首段也用"起点写进 URL"：有索引的容器直接由网关从起点出流，
      // 起播时不必再补一次 Seek（那次 Seek 正是电视端转圈的来源）。
      const idleStartViaUrl = Boolean(idleItems && !continuous && urlStartExtensions.has(path.extname(source.filePath).toLowerCase()));
      const token = continuous
        ? gateway.registerStream({ contentType: "video/mp2t", open: () => null })
        : gateway.register({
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
        continuous: null,
        lastUpdatedAt: Date.now(),
        startupDeadline: Date.now() + startupGraceMs,
        queue: Promise.resolve(),
      };
      sessions.set(session.id, session);
      try {
        await enqueue(session, async () => {
          if (continuous) return;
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
        if (continuous) {
          const runner = createContinuousRunner(session);
          runner.items = continuousItems;
          runner.timeline = createIdleTimeline(continuousItems, { from: idleIndex });
          session.continuous = runner;
          session.pausedByUser = payload?.autoplay === false;
          await enqueue(session, () => runner.stream.plan(continuousItems));
          const started = await enqueue(session, () => runner.run(idleIndex));
          if (!started.ok) {
            await runner.stop?.().catch(() => undefined);
            throw new CastServiceError(502, "mediaUnsupported", `连续投屏起流失败：${started.reason}`);
          }
          session.continuousReason = "单流连播：整条队列只 SetAVTransportURI 一次，换段在服务端流内完成";
          if (payload?.autoplay === false) await enqueue(session, () => transport.pause()).catch(() => undefined);
          session.idle = { state: continuousIdleState(session) };
          session.idleTimer = setInterval(() => {
            if (session.idlePolling) return;
            session.idlePolling = true;
            void enqueue(session, async () => {
              gateway.extend(session.tokenId);
              const status = mapTransportState(await transport.getStatus());
              const position = await transport.getPosition();
              session.state = session.pausedByUser ? "paused" : status;
              // 刚换过流时电视可能还在报上一条流的位置：位置明显超前就忽略，
              // 否则会被误判成"已到队列末尾"而反复回绕。
              const reported = Math.max(0, position.currentTime);
              const settling = runner.awaitingStreamRestart && now() - runner.streamStartedAt < 5000 && reported > 5;
              if (!settling) runner.awaitingStreamRestart = false;
              if (settling) {
                // 回绕窗口内电视还在报上一条流的位置：忽略这次读数，累计时间继续由新流从头算。
                runner.streamPosition = 0;
              } else {
                runner.streamPosition = reported;
                if (reported < runner.lastPosition - 10) runner.positionBase += runner.lastPosition;
              }
              session.currentTime = runner.positionBase + runner.streamPosition;
              session.duration = runner.timeline.totalSeconds;
              // 单流连播：影片信息跟着流内位置走，客户端才能显示"正在播哪一段"。
              const located = runner.timeline.locate(runner.streamPosition);
              if (located && located.item.videoId !== session.videoId) {
                session.videoId = located.item.videoId;
                session.title = located.item.title;
                session.source = { filePath: located.item.filePath, contentType: mediaContentTypeForPath(located.item.filePath) };
              }
              session.idle.state = continuousIdleState(session);
              // 队列播完：从头接上，不要停在流的末尾（极短队列刚起流时不触发，避免原地打转）。
              if (!session.pausedByUser && !runner.recovering
                && now() - runner.wrappedAt >= 5000
                && runner.timeline.totalSeconds > 10
                && runner.streamPosition >= runner.timeline.totalSeconds - 5
                && runner.streamPosition > 5) {
                runner.recovering = true;
                try { await runner.wrap(); } finally { runner.recovering = false; }
              }
              await runner.watch(runner.streamPosition);
              session.lastUpdatedAt = Date.now();
            }).catch(() => undefined).finally(() => { session.idlePolling = false; });
          }, options.idlePollMs ?? 750);
          session.idleTimer.unref?.();
        } else if (idleItems) {
          // 逐段投屏（连续流的回退路径）：把回退原因带给客户端，便于排查为什么不是单流连播。
          session.continuousReason = continuousFallbackReason;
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
        if (session.continuous && (command === "idleSkip" || command === "idleRetry")) {
          const located = session.continuous.timeline?.locate(session.currentTime);
          const currentIndex = located?.index ?? 0;
          // idleRetry 原地重开当前段；idleSkip 换下一段。两者都是"重开一条流"。
          const target = command === "idleRetry" ? currentIndex : currentIndex + 1;
          session.continuous.consecutiveFailures = 0;
          const restarted = await session.continuous.restart(target);
          if (!restarted.ok) throw new CastServiceError(502, "mediaUnsupported", `跳过失败：${restarted.reason}`);
          session.idle.state = continuousIdleState(session);
          return;
        }
        if (session.idle && (command === "idleSkip" || command === "idleRetry")) {
          await session.idle.command(command);
          return;
        }
        if (session.idle && (command === "seek" || command === "setPlaybackRate")) throw new CastServiceError(409, "seekUnsupported", "挂机模式请使用跳过片段，或退出后自由播放。");
        if (command === "play") {
          session.pausedByUser = false;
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
        else if (command === "pause") { session.pausedByUser = true; await session.transport.pause(); }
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
      // 连续流是懒起的：电视可能还没来拉流，revoke 停不到它，必须显式收一次。
      await session.continuous?.stop?.().catch(() => undefined);
      await session.continuous?.stream?.close?.().catch(() => undefined);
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
      await Promise.allSettled(Array.from(sessions.values()).map((session) => session.continuous?.stream?.close?.()));
      sessions.clear();
      await gateway.close();
    },
  };
}
