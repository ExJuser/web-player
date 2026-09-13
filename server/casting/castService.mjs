import { randomUUID } from "node:crypto";
import path from "node:path";
import { createContinuousCastStream } from "./castContinuousStream.mjs";
import { createIdleCastQueue, createIdleTimeline, idleSegmentKey, idleSegmentLength, validateIdleQueue } from "./idleCastQueue.mjs";
import { access, stat } from "node:fs/promises";
import { createCompatibleMediaCacheId, mediaContentTypeForPath, resolveCompatibleMediaPath } from "../mediaCompatibility.mjs";
import { resolveMediaPath } from "../mediaRoots.mjs";
import { createCastMediaGateway } from "./castMediaGateway.mjs";
import { discoverDlnaDevices } from "./dlnaDiscovery.mjs";
import { createDlnaTransport } from "./dlnaTransport.mjs";
import { selectDefaultLocalAddress, selectLocalAddressForRemote } from "./networkInterfaces.mjs";
import { createCastEnhancementPlan } from "./castPlaybackTranscoder.mjs";
import { nextCastEnhancementPlan, shouldDegradeForReceiverStall } from "./castEnhancementFallback.mjs";

/** 容器有可靠索引、网关能从 URL 起点直接出流的扩展名；其它容器仍走"播起来再 Seek"。 */
const urlStartExtensions = new Set([".mp4", ".m4v", ".mov"]);
const enhancementModes = new Set(["off", "auto", "anime", "general"]);

function parseFrameRate(value) {
  const text = String(value || "");
  const [numerator, denominator = "1"] = text.split("/");
  const fps = Number(numerator) / Number(denominator);
  return Number.isFinite(fps) && fps > 0 ? fps : 0;
}

function castVideoProbe(rawProbe) {
  const video = rawProbe?.streams?.find((stream) => stream.codec_type === "video");
  if (!video) return null;
  return {
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    displayWidth: Number(video.width) || 0,
    displayHeight: Number(video.height) || 0,
    fps: parseFrameRate(video.avg_frame_rate || video.r_frame_rate),
    pixelFormat: String(video.pix_fmt || ""),
    colorTransfer: String(video.color_transfer || ""),
  };
}

function requestedEnhancementMode(value) {
  const mode = typeof value === "string" ? value : value?.mode;
  return enhancementModes.has(mode) ? mode : "off";
}

function isDeviceMediaRejection(error) {
  return error?.code === "701" || error?.code === "717";
}

function enhancementFailureMessage(reason) {
  return ({
    alreadyAtTarget: "当前影片分辨率已达到增强目标",
    hdrUnsupported: "当前片源是 HDR 或 10-bit，暂不支持安全的实时增强",
    mediaProbeRequired: "无法读取当前片源的分辨率",
    vulkanUnavailable: "未检测到可用的 Vulkan 图形能力",
    nvencUnavailable: "未检测到可用的 NVIDIA 硬件编码器",
    shaderUnavailable: "增强着色器无法运行",
    enhanceBusy: "另一投屏会话正在使用显卡增强",
    deviceRejected: "该设备的已知能力不支持当前增强组合",
  })[reason] || "当前影片无法启用投屏增强";
}

function enhancementFailureCode(reason) {
  return ["vulkanUnavailable", "nvencUnavailable", "shaderUnavailable"].includes(reason)
    ? "noGpuEnhancement"
    : "enhanceUnsupported";
}

function normalizedDeviceEnhancementProfile(value) {
  if (!value || typeof value !== "object") return null;
  const profile = { checkedAt: Number(value.checkedAt) || 0, failureReasons: {} };
  for (const key of ["hevc2160", "h2642160", "hevc1440", "h2641440", "transcodedMpegTs"]) {
    if (typeof value[key] === "boolean") profile[key] = value[key];
    if (typeof value.failureReasons?.[key] === "string") profile.failureReasons[key] = value.failureReasons[key].slice(0, 64);
  }
  return profile;
}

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
    // 会话建立时间：界面重开后靠它判断"这是刚建的还是上次异常中断留下的"。
    startedAt: session.startedAt ?? session.lastUpdatedAt,
    ...(session.idle ? { idle: session.idle.state } : {}),
    ...(session.continuousReason ? { continuousReason: session.continuousReason } : {}),
    ...(session.enhance ? { enhance: session.enhance } : {}),
    ...(session.errorCode ? { errorCode: session.errorCode } : {}),
  };
}

export function createCastService(options) {
  const discover = options.discoverDevices ?? discoverDlnaDevices;
  const gateway = options.gateway ?? createCastMediaGateway({ port: options.gatewayPort ?? 3002 });
  const createTransport = options.createTransport ?? createDlnaTransport;
  const hasFfmpeg = options.hasFfmpeg ?? (async () => true);
  const probeMedia = options.probeMedia ?? (async () => null);
  const loadEnhancementCapabilities = options.loadEnhancementCapabilities ?? (async () => ({ available: false, reason: "enhanceUnsupported", encoders: {}, profiles: {} }));
  const prepareEnhancementShaderPaths = options.prepareEnhancementShaderPaths ?? (async () => ({}));
  const startupGraceMs = options.startupGraceMs ?? 15_000;
  const now = options.now ?? Date.now;
  const devices = new Map();
  const sessions = new Map();
  const stopIdleTimer = (session) => { if (session.idleTimer) clearInterval(session.idleTimer); session.idleTimer = null; };
  let discoveryPromise = null;
  let ffmpegAvailable = null;
  let enhancementOwnerSessionId = null;

  /** ffmpeg 探测只在第一次需要时做一次；连续流模式必须依赖它。 */
  const ffmpegReady = async () => {
    if (ffmpegAvailable === null) ffmpegAvailable = Promise.resolve(hasFfmpeg()).then(Boolean, () => false);
    return ffmpegAvailable;
  };

  const resolveEnhancement = async ({ sessionId, source, mode, mediaMode, mediaProbe = null, deviceProfile = null }) => {
    if (mode === "off") return { plan: null, state: { active: false, requestedMode: "off" }, mediaProbe };
    if (enhancementOwnerSessionId && enhancementOwnerSessionId !== sessionId) {
      return { plan: null, state: { active: false, requestedMode: mode, degradedReason: "enhanceBusy" }, mediaProbe };
    }
    const capabilities = await loadEnhancementCapabilities();
    if (!capabilities.available) {
      return { plan: null, state: { active: false, requestedMode: mode, degradedReason: capabilities.reason || "enhanceUnsupported" }, mediaProbe };
    }
    const profile = mode === "auto" ? (mediaMode === "anime" ? "anime" : "general") : mode;
    if (!capabilities.profiles?.[profile]?.available) {
      return { plan: null, state: { active: false, requestedMode: mode, profile, degradedReason: "enhanceUnsupported" }, mediaProbe };
    }
    const probe = mediaProbe ?? castVideoProbe(await probeMedia(source.filePath).catch(() => null));
    const shaderPaths = await prepareEnhancementShaderPaths();
    const defaultHeight = Number(probe?.fps) > 40 ? 1440 : 2160;
    let targetHeight = defaultHeight;
    let encoder = capabilities.encoders?.hevc ? "hevc" : "h264";
    if (deviceProfile?.transcodedMpegTs === false) {
      return { plan: null, state: { active: false, requestedMode: mode, profile, degradedReason: "deviceRejected" }, mediaProbe: probe };
    }
    const rememberedKey = `${encoder}${targetHeight}`;
    if (deviceProfile?.[rememberedKey] === false) {
      const rememberedReason = deviceProfile.failureReasons?.[rememberedKey];
      if (["receiverStalled", "transcodeTooSlow"].includes(rememberedReason) && targetHeight === 2160) {
        targetHeight = 1440;
      } else if (encoder === "hevc" && capabilities.encoders?.h264 && deviceProfile?.[`h264${targetHeight}`] !== false) {
        encoder = "h264";
      } else {
        return { plan: null, state: { active: false, requestedMode: mode, profile, degradedReason: rememberedReason || "deviceRejected" }, mediaProbe: probe };
      }
    }
    const plan = createCastEnhancementPlan({
      ...probe,
      profile,
      encoder,
      targetHeight,
      shaderPath: shaderPaths[profile],
      shaderCachePath: shaderPaths.shaderCache?.[profile] ?? null,
    });
    if (!plan.available) {
      return { plan: null, state: { active: false, requestedMode: mode, profile, degradedReason: plan.reason }, mediaProbe: probe };
    }
    return {
      plan,
      capabilities,
      mediaProbe: probe,
      state: {
        active: true,
        requestedMode: mode,
        profile: plan.profile,
        targetWidth: plan.targetWidth,
        targetHeight: plan.targetHeight,
        encoder: plan.encoder,
      },
    };
  };

  const setEnhancementOwner = (sessionId) => {
    const wasActive = Boolean(enhancementOwnerSessionId);
    enhancementOwnerSessionId = sessionId || null;
    if (wasActive !== Boolean(enhancementOwnerSessionId)) options.onEnhancementActivityChange?.(Boolean(enhancementOwnerSessionId));
  };

  const releaseEnhancement = (session) => {
    if (enhancementOwnerSessionId === session.id) setEnhancementOwner(null);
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
      // 连续三次失败后是服务端主动停下的：有些电视不认 pause，状态里仍报 PLAYING，
      // 所以暂停口径要带上这个标记，界面上的"挂机已暂停"才不会说谎。
      paused: session.state === "paused" || runner.pausedForFailures === true,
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
        workingRoot: options.castWorkingRoot,
        spawnImpl: options.spawnImpl,
        probeSegment: options.probeSegment,
        lookahead: options.segmentLookahead,
      }),
      timeline: null,
      /** 当前这条流覆盖的队列下标（都是切好的，切不出来的段已被跳过）。 */
      runIndices: null,
      /** 当前这条流的终点：队列里第一段还没切好的位置；等于队列长度说明这条流走到了队尾。 */
      runEndIndex: null,
      items: [],
      round: 1,
      failures: [],
      failureCount: 0,
      consecutiveFailures: 0,
      completedKeys: [],
      /** 已经报过的"片段准备失败"（按 下标+原因 去重），避免同一坏片段被反复记进失败列表。 */
      noticedKeys: new Set(),
      tokenId: null,
      stop: null,
      lastPosition: 0,
      lastMovedAt: now(),
      recovering: false,
      /** 连续三次失败后真的停住等用户处理；以前会立刻重开流，于是界面说"已暂停"而电视还在播。 */
      pausedForFailures: false,
      /** 换流累计的秒数：每条新流的电视位置都要加上它才是"总已播"。 */
      positionBase: 0,
      /** 电视当前这条流里的位置，换流时用它换算累计值。 */
      streamPosition: 0,
      streamStartedAt: 0,
      /** 上一次换流时间：防止电视还报着旧位置时反复换流。 */
      switchAt: 0,
      /** 刚换过流、电视可能还在报上一条流的位置。 */
      awaitingStreamRestart: false,
      streamOpened: false,
      streamFailed: false,
      hasReportedPosition: false,
      positionClockAt: now(),
      positionClockPlaying: false,
    };

    const runEntries = (indices) => indices.map((index) => ({
      index,
      item: runner.items[index],
      // 切片实际时长优先：copy 会回退到关键帧（比请求窗口长）、转码是精确时长。
      length: runner.stream.durationOf?.(index) ?? idleSegmentLength(runner.items[index]),
    }));

    const rebuildTimeline = (indices, from) => {
      const previous = runner.timeline;
      if (previous && previous.from !== from) {
        // 跳过/重开之后，把新流起点之前的段记为已播，避免用户看到进度倒退。
        const skipped = previous.boundaries.filter((boundary) => boundary.index < from).map((boundary) => idleSegmentKey(runner.items[boundary.index]));
        runner.completedKeys = [...new Set([...runner.completedKeys, ...skipped])].slice(-120);
      }
      runner.runIndices = indices;
      runner.timeline = createIdleTimeline(runner.items, { from, entries: runEntries(indices) });
    };

    /** 切段/转码是异步的，段长稍后才测出来：每次心跳按当前已知段长重铺一遍时间轴。 */
    runner.refreshTimeline = () => {
      if (!runner.runIndices?.length) return;
      runner.timeline = createIdleTimeline(runner.items, { from: runner.runIndices[0], entries: runEntries(runner.runIndices) });
    };

    /** 记一条"不算播放失败但要看得到"的异常：切不出来被跳过的片段。 */
    const notice = (title, reason) => {
      runner.failureCount += 1;
      runner.failures = [...runner.failures, { title, reason, at: now() }].slice(-50);
    };
    runner.notice = notice;

    /** 起流前先按"已经切好的前缀"预估这条流覆盖到哪儿；起流后再用真实结果对齐。 */
    const readyPrefix = (from) => {
      const indices = [];
      let endIndex = runner.items.length;
      for (let index = from; index < runner.items.length; index += 1) {
        const state = runner.stream.segmentState?.(index) ?? "ready";
        if (state === "ready") { indices.push(index); continue; }
        if (state === "failed") continue;
        endIndex = index;
        break;
      }
      return { indices, endIndex };
    };

    /** 起一条流并把电视切过去。`from` 是队列下标，新流的第一段就是它。 */
    runner.run = async (from) => {
      const startIndex = ((from % runner.items.length) + runner.items.length) % runner.items.length;
      // 先把起点段切出来：切不出来就直接换下一段，不要让电视起一条空流。
      const first = await runner.stream.waitForSegment(startIndex);
      if (!first.ok) return { ok: false, reason: first.reason, failedIndex: startIndex };
      const predicted = readyPrefix(startIndex);
      runner.runEndIndex = predicted.endIndex;
      rebuildTimeline(predicted.indices.length ? predicted.indices : [startIndex], startIndex);
      const previousTokenId = runner.tokenId;
      const previousStop = runner.stop;
      runner.streamOpened = false;
      runner.streamFailed = false;
      runner.hasReportedPosition = false;
      runner.positionClockAt = now();
      runner.positionClockPlaying = false;
      // 电视进度条需要媒体文件自身的时长索引与 Range；DIDL duration 无法替代它们。
      const prepared = runner.stream.prepareMedia ? await runner.stream.prepareMedia({ index: startIndex }) : null;
      if (prepared?.failed) return { ok: false, reason: prepared.reason, failedIndex: startIndex };
      if (prepared) {
        runner.runEndIndex = prepared.endIndex;
        rebuildTimeline(prepared.indices, startIndex);
        for (const entry of runner.stream.status?.() ?? []) {
          if (entry.state !== "failed" || entry.index < startIndex || entry.index >= runner.runEndIndex) continue;
          const key = `${entry.index}:${entry.detail}`;
          if (runner.noticedKeys.has(key)) continue;
          runner.noticedKeys.add(key);
          notice(runner.items[entry.index]?.title, `片段无法准备，已跳过：${entry.detail || "未知原因"}`);
        }
      }
      const token = prepared ? gateway.register({ filePath: prepared.filePath, contentType: prepared.contentType,
        durationSeconds: prepared.durationSeconds || runner.timeline.totalSeconds }) : gateway.registerStream({
        contentType: "video/mp2t",
        durationSeconds: runner.timeline.totalSeconds,
        open: async ({ reconnected } = {}) => {
          // 电视重连同一条 URL（探测/缓冲中断）：从它当前所在的那一段接着起流，
          // 而不是把这条流从头再放一遍——一条流可能覆盖整晚的队列。
          const resumeIndex = reconnected
            ? (runner.timeline?.locate(runner.streamPosition)?.index ?? startIndex)
            : startIndex;
          if (reconnected) {
            runner.streamPosition = 0;
            runner.lastPosition = 0;
            runner.hasReportedPosition = false;
            runner.positionClockAt = now();
            runner.positionClockPlaying = false;
            runner.lastMovedAt = now();
            runner.streamStartedAt = now();
            runner.awaitingStreamRestart = true;
            runner.switchAt = now();
            notice(runner.items[resumeIndex]?.title ?? `第 ${resumeIndex + 1} 段`, "电视重新连接了媒体流，已从当前片段接着播");
          }
          const started = await runner.stream.run({ index: resumeIndex });
          if (!started || started.failed) return null;
          runner.streamOpened = true;
          runner.positionClockAt = now();
          // 一条流只覆盖"已经切好的前缀"：真实范围以切段模块为准，起流前后就绪状态可能又前进了几段。
          runner.runEndIndex = Number.isFinite(started.endIndex) ? started.endIndex : runner.items.length;
          if (Array.isArray(started.indices) && started.indices.length) rebuildTimeline(started.indices, resumeIndex);
          for (const entry of runner.stream.status?.() ?? []) {
            if (entry.state !== "failed") continue;
            if (entry.index < startIndex || entry.index >= runner.runEndIndex) continue;
            // 同一条流以后还会被重建（跳过/重开），同一个坏片段只记一次，别把失败列表刷满。
            const key = `${entry.index}:${entry.detail}`;
            if (runner.noticedKeys.has(key)) continue;
            runner.noticedKeys.add(key);
            notice(runner.items[entry.index]?.title ?? `第 ${entry.index + 1} 段`, `片段无法准备，已跳过：${entry.detail || "未知原因"}`);
          }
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
          started.stream.once("error", () => {
            if (!stopped && runner.stop === stop) runner.streamFailed = true;
          });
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
          contentType: prepared?.contentType || "video/mp2t",
          durationSeconds: prepared?.durationSeconds || runner.timeline.totalSeconds,
        }, { startTime: 0, autoplay: !session.pausedByUser, transcodedPlayback: null });
      } catch (error) {
        gateway.revoke(token.id);
        if (prepared) await prepared.stop().catch(() => undefined);
        return { ok: false, reason: error instanceof Error ? error.message : "电视无法播放连续流" };
      }
      gateway.revoke(previousTokenId);
      if (prepared) {
        runner.stop = prepared.stop;
        await previousStop?.().catch(() => undefined);
      }
      const item = runner.items[startIndex];
      // 新流的电视位置从 0 开始：跳过/重开后流内位置要跟着归零，否则界面还停在上一段。
      runner.streamPosition = 0;
      runner.streamStartedAt = now();
      runner.lastPosition = 0;
      session.currentTime = runner.positionBase;
      session.sourceDuration = runner.timeline.totalSeconds;
      session.duration = runner.positionBase + runner.timeline.totalSeconds;
      session.title = item.title;
      session.videoId = item.videoId;
      session.source = { filePath: item.filePath, contentType: mediaContentTypeForPath(item.filePath) };
      session.lastUpdatedAt = now();
      return { ok: true, index: startIndex };
    };

    /** 换到下一段：整条流重开，从下一段接着播。 */
    runner.restart = async (targetIndex) => {
      if (!runner.stream.prepareMedia) {
        await runner.stop?.().catch(() => undefined);
        runner.stop = null;
      }
      const result = await runner.run(targetIndex);
      if (!result.ok) runner.fail(result.reason);
      return result;
    };

    /**
     * 换流：电视端看到的是"新的一条流"，位置从 0 重新报，界面上的"本轮剩余"按新流的进度算。
     * 一条流播到尽头有两种走法——队列还没走完就从下一段接着开，走完了才回绕到开头。
     */
    const switchStream = async (target, { wrap = false } = {}) => {
      if (!runner.stream.prepareMedia) {
        await runner.stop?.().catch(() => undefined);
        runner.stop = null;
      }
      const result = await runner.run(target);
      if (!result.ok) { runner.fail(result.reason); return result; }
      // 新流需要"忽略旧位置"的稳定窗口，且累计时间与新流位置不能重复计。
      runner.awaitingStreamRestart = true;
      runner.switchAt = now();
      runner.lastPosition = 0;
      if (wrap) {
        runner.round += 1;
        runner.consecutiveFailures = 0;
      }
      session.currentTime = runner.positionBase;
      return result;
    };

    /**
     * 这条流播到了它的终点：队列还有内容（只是起流时那段还没切好/还在转码）就从 runEndIndex
     * 接着开新流；走到队尾才回绕到开头挂第二轮。两种情况都只是换流，不算播放失败。
     */
    runner.advanceStream = async () => {
      const target = Number.isFinite(runner.runEndIndex) ? runner.runEndIndex : runner.items.length;
      if (target < runner.items.length) return switchStream(target);
      return switchStream(0, { wrap: true });
    };

    runner.fail = (reason) => {
      // 归因必须用"这条流里的位置"：session.currentTime 是跨流累计值，
      // 拿去查按新流从 0 重建的时间轴会把锅记到队列里毫不相干的影片上。
      const located = runner.timeline?.locate(runner.streamPosition);
      const title = located?.item.title ?? session.title;
      runner.failureCount += 1;
      runner.consecutiveFailures += 1;
      runner.failures = [...runner.failures, { title, reason, at: now() }].slice(-50);
      if (runner.consecutiveFailures >= 3) {
        runner.pausedForFailures = true;
        void session.transport.pause().catch(() => undefined);
        session.state = "paused";
      }
      return located?.index ?? 0;
    };

    /**
     * 看门狗：位置长期不动说明这一段读不下去（源文件损坏 / 电视读不出该格式）。
     * 记一次失败，从下一段重开流继续挂，而不是让整晚停在这里。
     * 但连续三次失败后不再自动重开：界面上那句"挂机已暂停"必须是真的暂停，
     * 由用户点重试/跳过再恢复，否则就是"文案说停了、电视还在播"。
     */
    runner.watch = async (position) => {
      if (!Number.isFinite(position)) return;
      if (session.pausedByUser || session.state === "paused" || runner.pausedForFailures) {
        runner.lastMovedAt = now();
        return;
      }
      if (runner.recovering) return;
      if (position > runner.lastPosition + 0.05) {
        runner.lastPosition = position;
        runner.lastMovedAt = now();
        if (position > (runner.timeline?.locate(position)?.streamOffset ?? 0) + 2) runner.consecutiveFailures = 0;
        return;
      }
      // 已经播到这条流的尽头、只是在等下一段切好/转码完：不算失败，等 advanceStream 接上。
      if (runner.timeline?.totalSeconds > 0 && position >= runner.timeline.totalSeconds - 2) {
        runner.lastMovedAt = now();
        return;
      }
      if (now() - runner.lastMovedAt < 25000) return;
      runner.recovering = true;
      try {
        const index = runner.fail(position > 0 ? "电视在超过 25 秒内没有推进播放位置" : "电视超过 25 秒未确认播放进度，请检查电视播放状态或重试");
        if (runner.pausedForFailures) return;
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
      receiverCurrentTime: position.currentTime,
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
    const previousMedia = session.currentMedia;
    const previousState = session.state;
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
      if (previousMedia) {
        await session.transport.stop().catch(() => undefined);
        await session.transport.setMedia(previousMedia).then(async () => {
          await session.transport.play(1);
          if (previousState === "paused") await session.transport.pause();
        }).catch(() => undefined);
      }
      throw error;
    }
    session.tokenId = token.id;
    session.transcodedPlayback = transcodedPlayback;
    session.currentMedia = media;
    session.currentTime = startTime;
    session.state = autoplay ? "casting" : "paused";
    session.startupDeadline = now() + startupGraceMs;
    gateway.revoke(previousTokenId);
  };

  const startServerTranscodedPlayback = async (session, {
    playbackRate = 1,
    startTime,
    autoplay,
    enhance = null,
    stopFirst = true,
  }) => {
    if (!(await hasFfmpeg())) {
      throw new CastServiceError(409, "playbackRateUnsupported", "投屏设备不支持倍速，且 Windows 服务端未检测到 FFmpeg。");
    }
    if (enhance) setEnhancementOwner(session.id);
    const processStartedAt = now();
    let token;
    try {
      const transcodeInput = {
        filePath: session.source.filePath,
        startTime,
        playbackRate,
      };
      if (enhance) Object.assign(transcodeInput, {
        enhance,
        onProgress: (progress) => {
          if (!enhance || session.tokenId !== token?.id) return;
          session.enhance = {
            ...session.enhance,
            active: true,
            ...(progress.speed === undefined ? {} : { speed: progress.speed }),
            ...(progress.bitrate === undefined ? {} : { bitrate: progress.bitrate / 1000 }),
            elapsedSeconds: Math.max(0, (now() - processStartedAt) / 1000),
          };
          session.lastUpdatedAt = now();
          if (Number.isFinite(progress.speed) && progress.speed < (options.enhancementSlowSpeedThreshold ?? 1.05)) {
            session.enhancementSlowSamples = (session.enhancementSlowSamples ?? 0) + 1;
            if (session.enhancementSlowSamples >= (options.enhancementSlowSampleCount ?? 3)) {
              scheduleEnhancementDegrade(session, "transcodeTooSlow", token.id);
            }
          } else if (Number.isFinite(progress.speed)) {
            session.enhancementSlowSamples = 0;
          }
        },
        onExit: (result) => {
          if (result.expected || session.tokenId !== token?.id || !sessions.has(session.id)) return;
          session.enhancementDiagnostic = result.diagnostics?.slice(-3).join(" | ") || null;
          scheduleEnhancementDegrade(session, "transcodeFailed", token.id);
        },
      });
      token = gateway.registerTranscoded(transcodeInput);
      await replaceMediaToken(session, token, {
        title: session.title,
        url: gateway.getUrl(token, session.localAddress),
        contentType: "video/mp2t",
      }, {
        startTime,
        autoplay,
        transcodedPlayback: { sourceStartTime: startTime, clockTime: startTime, clockUpdatedAt: now() },
        stopFirst,
      });
    } catch (error) {
      throw error;
    }
    session.playbackRate = playbackRate;
    session.playbackRateMode = "server";
    session.canSetPlaybackRate = true;
    session.enhancementPlan = enhance;
    session.enhancementSlowSamples = 0;
    if (enhance) session.enhance = { ...session.enhance, active: true, elapsedSeconds: 0 };
    delete session.errorCode;
  };

  const useServerPlaybackRate = async (session, playbackRate, startTime, autoplay, options = {}) => {
    await startServerTranscodedPlayback(session, {
      playbackRate,
      startTime,
      autoplay,
      enhance: session.enhancementPlan,
      stopFirst: options.stopFirst ?? true,
    });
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
    session.enhancementPlan = null;
    releaseEnhancement(session);
    delete session.errorCode;
  };

  const fallBackToOriginal = async (session, reason, position, autoplay, previousEnhance = session.enhance) => {
    if (session.playbackRate === 1) await useDirectPlayback(session, position, autoplay);
    else await startServerTranscodedPlayback(session, {
      playbackRate: session.playbackRate,
      startTime: position,
      autoplay,
      enhance: null,
    });
    releaseEnhancement(session);
    session.enhance = { ...previousEnhance, active: false, degradedReason: reason };
    session.errorCode = "enhanceDegraded";
    session.lastUpdatedAt = now();
  };

  const applyEnhancementFallback = async (session, reason, options = {}) => {
    const currentPlan = session.enhancementPlan;
    if (!currentPlan) return;
    const previousEnhance = session.enhance;
    const position = Number.isFinite(options.startTime)
      ? options.startTime
      : (await readLogicalPosition(session).catch(() => ({ currentTime: session.currentTime }))).currentTime;
    const autoplay = options.autoplay ?? session.state !== "paused";
    const nextPlan = nextCastEnhancementPlan(currentPlan, reason, session.enhancementCapabilities);
    const attempts = [
      ...(previousEnhance?.attempts ?? []),
      { encoder: currentPlan.encoder, targetHeight: currentPlan.targetHeight, reason },
    ];
    if (!nextPlan) {
      await fallBackToOriginal(session, reason, position, autoplay, { ...previousEnhance, attempts });
      return;
    }
    session.enhance = {
      ...previousEnhance,
      active: true,
      targetWidth: nextPlan.targetWidth,
      targetHeight: nextPlan.targetHeight,
      encoder: nextPlan.encoder,
      degradedReason: reason,
      attempts,
    };
    try {
      await startServerTranscodedPlayback(session, {
        playbackRate: session.playbackRate,
        startTime: position,
        autoplay,
        enhance: nextPlan,
      });
      session.errorCode = "enhanceDegraded";
    } catch (error) {
      const fallbackReason = isDeviceMediaRejection(error) ? "deviceRejected" : "transcodeFailed";
      await fallBackToOriginal(session, fallbackReason, position, autoplay, {
        ...session.enhance,
        attempts: [...attempts, { encoder: nextPlan.encoder, targetHeight: nextPlan.targetHeight, reason: fallbackReason }],
      });
    }
  };

  const scheduleEnhancementDegrade = (session, reason, tokenId) => {
    if (session.enhancementDegradePending || session.tokenId !== tokenId || !session.enhancementPlan) return;
    session.enhancementDegradePending = true;
    void enqueue(session, async () => {
      if (session.tokenId !== tokenId || !sessions.has(session.id)) return;
      await applyEnhancementFallback(session, reason);
    }).catch(() => {
      releaseEnhancement(session);
      session.state = "error";
      session.errorCode = "enhanceDegraded";
    }).finally(() => {
      session.enhancementDegradePending = false;
    });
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
      const sessionId = randomUUID();
      const enhanceMode = idleItems ? "off" : requestedEnhancementMode(payload?.enhance);
      let resolvedEnhancement = await resolveEnhancement({
        sessionId,
        source,
        mode: enhanceMode,
        mediaMode: payload?.mediaMode,
        deviceProfile: normalizedDeviceEnhancementProfile(payload?.enhance?.deviceProfile),
      });
      // 检查与占用必须在同一个同步片段内完成：两个并发请求可能同时完成前面的异步能力探测。
      if (resolvedEnhancement.plan) {
        if (enhancementOwnerSessionId && enhancementOwnerSessionId !== sessionId) {
          resolvedEnhancement = {
            ...resolvedEnhancement,
            plan: null,
            state: { ...resolvedEnhancement.state, active: false, degradedReason: "enhanceBusy" },
          };
        } else {
          setEnhancementOwner(sessionId);
        }
      }
      const localAddress = (options.selectLocalAddress ?? selectLocalAddressForRemote)(device.address);
      if (!localAddress) {
        if (enhancementOwnerSessionId === sessionId) setEnhancementOwner(null);
        throw new CastServiceError(409, "noNetworkInterface", "没有找到可连接该设备的本机局域网地址。");
      }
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
        id: sessionId,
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
        enhancementPlan: resolvedEnhancement.plan,
        enhancementCapabilities: resolvedEnhancement.capabilities,
        enhance: resolvedEnhancement.state,
        enhancementMediaProbe: resolvedEnhancement.mediaProbe,
        deviceEnhancementProfile: normalizedDeviceEnhancementProfile(payload?.enhance?.deviceProfile),
        mediaMode: payload?.mediaMode === "anime" ? "anime" : "general",
        canSetPlaybackRate: true,
        continuous: null,
        startedAt: Date.now(),
        lastUpdatedAt: Date.now(),
        startupDeadline: now() + startupGraceMs,
        receiverLastPosition: 0,
        receiverLastProgressAt: now(),
        receiverEverAdvanced: false,
        queue: Promise.resolve(),
        ...(enhanceMode !== "off" && !resolvedEnhancement.plan ? { errorCode: "enhanceDegraded" } : {}),
      };
      sessions.set(session.id, session);
      try {
        await enqueue(session, async () => {
          if (continuous) return;
          if (session.enhancementPlan) {
            try {
              await startServerTranscodedPlayback(session, {
                playbackRate: session.playbackRate,
                startTime: currentTime,
                autoplay: payload?.autoplay !== false,
                enhance: session.enhancementPlan,
                stopFirst: false,
              });
            } catch (error) {
              if (!isDeviceMediaRejection(error)) throw error;
              await applyEnhancementFallback(session, "deviceRejected", { startTime: currentTime, autoplay: payload?.autoplay !== false });
            }
            return;
          }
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
          session.continuousReason = runner.stream.prepareMedia
            ? "分批连播：已就绪片段封装为带时长索引的 MP4，批次内连续播放"
            : "单流连播：整条队列只 SetAVTransportURI 一次，换段在服务端流内完成";
          if (payload?.autoplay === false) await enqueue(session, () => transport.pause()).catch(() => undefined);
          session.idle = { state: continuousIdleState(session) };
          session.idleTimer = setInterval(() => {
            if (session.idlePolling) return;
            session.idlePolling = true;
            void enqueue(session, async () => {
              gateway.extend(session.tokenId);
              const transportState = await transport.getStatus();
              const status = mapTransportState(transportState);
              const position = await transport.getPosition();
              session.state = session.pausedByUser ? "paused" : status;
              // 刚换过流时电视可能还在报上一条流的位置：位置明显超前就忽略，
              // 否则会被误判成"已到队列末尾"而反复回绕。
              const reported = Math.max(0, position.currentTime);
              const clockTime = now();
              const playing = transportState === "PLAYING" && !session.pausedByUser && !runner.pausedForFailures;
              const clockDelta = playing && runner.positionClockPlaying ? Math.max(0, (clockTime - runner.positionClockAt) / 1000) : 0;
              runner.positionClockAt = clockTime;
              runner.positionClockPlaying = playing;
              const settling = runner.awaitingStreamRestart && now() - runner.streamStartedAt < 5000 && reported > 5;
              if (!settling) runner.awaitingStreamRestart = false;
              if (settling) {
                // 回绕窗口内电视还在报上一条流的位置：忽略这次读数，累计时间继续由新流从头算。
                runner.streamPosition = 0;
              } else {
                // 部分电视能播放 TS，却始终回报 00:00:00。只在已拉流且明确 PLAYING 时
                // 用服务端时钟估算；曾回报有效位置的设备仍保留原来的停滞检测。
                const estimated = reported === 0 && !runner.hasReportedPosition && runner.streamOpened && !runner.streamFailed;
                if (estimated) {
                  runner.streamPosition = Math.min(runner.timeline.totalSeconds, runner.streamPosition + clockDelta);
                  session.continuousReason = "连续流播放；电视未回报进度，当前进度由服务端估算";
                } else {
                  if (runner.hasReportedPosition && reported < runner.lastPosition - 10) runner.positionBase += runner.lastPosition;
                  runner.streamPosition = reported;
                }
                if (reported > 0 && !runner.hasReportedPosition) {
                  runner.hasReportedPosition = true;
                  runner.lastPosition = reported;
                  runner.lastMovedAt = clockTime;
                  session.continuousReason = "连续流播放；当前进度由电视回报";
                }
              }
              // 切段是异步的（不兼容编码还要转码）：段长一旦测出来，时间轴要跟着重铺，
              // 否则电视位置会映射到错的那一段，"正在播哪一段"和换流时机都会偏。
              runner.refreshTimeline?.();
              session.currentTime = runner.positionBase + runner.streamPosition;
              session.duration = runner.positionBase + runner.timeline.totalSeconds;
              // 单流连播：影片信息跟着流内位置走，客户端才能显示"正在播哪一段"。
              const located = runner.timeline.locate(runner.streamPosition);
              if (located && located.item.videoId !== session.videoId) {
                session.videoId = located.item.videoId;
                session.title = located.item.title;
                session.source = { filePath: located.item.filePath, contentType: mediaContentTypeForPath(located.item.filePath) };
              }
              session.idle.state = continuousIdleState(session);
              // 连续流被 ffmpeg 中断（列表里的文件读不到、码流拼接失败……）：如实记一条，
              // 别让电视端只剩"无法播放这一段的格式"这种猜出来的原因。
              for (const failure of runner.stream.takeStreamErrors?.() ?? []) {
                runner.streamFailed = true;
                runner.notice(runner.items[failure.index]?.title ?? `第 ${failure.index + 1} 段`, `连续流中断：${failure.detail}`);
              }
              // 一条流播到尽头：队列还有内容就从下一段接着开新流，走到队尾才回绕。
              // 尽头常常是"后面那段还没切好/还在转码"，所以先确认它已就绪，别在心跳里干等。
              const nextRunIndex = Number.isFinite(runner.runEndIndex) ? runner.runEndIndex : runner.items.length;
              const nextRunReady = nextRunIndex >= runner.items.length || runner.stream.isReady?.(nextRunIndex) === true;
              if (!session.pausedByUser && !runner.pausedForFailures && !runner.recovering && nextRunReady
                && now() - runner.switchAt >= 5000
                && runner.timeline.totalSeconds > 0
                && runner.streamPosition >= runner.timeline.totalSeconds - 2
                && runner.streamPosition > 1) {
                runner.recovering = true;
                try { await runner.advanceStream(); } finally { runner.recovering = false; }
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
        releaseEnhancement(session);
        gateway.revoke(token.id);
        throw new CastServiceError(502, "mediaUnsupported", error instanceof Error ? error.message : "设备无法播放当前影片。");
      }
    },
    /**
     * 列出服务端仍在进行的投屏会话。
     * 挂机投屏由服务端推进，网页关掉/异常中断后电视还在播，只有服务端知道它还在；
     * 没有这份清单，首页后台任务就看不到这条会话，用户也没法手动断开（设备一直被 deviceBusy 挡着）。
     */
    listSessions() {
      const active = [...sessions.values()];
      active.forEach((session) => gateway.extend(session.tokenId));
      return { sessions: active.map(publicSession), updatedAt: Date.now() };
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
        const readAt = now();
        const receiverPosition = Number(position.receiverCurrentTime ?? position.currentTime) || 0;
        if (receiverPosition > session.receiverLastPosition + 0.25) {
          session.receiverLastPosition = receiverPosition;
          session.receiverLastProgressAt = readAt;
          session.receiverEverAdvanced = true;
        }
        if (nextState === "disconnected" && readAt < session.startupDeadline) {
          session.state = "connecting";
        } else {
          session.state = nextState;
          if (nextState === "casting" || nextState === "paused") session.startupDeadline = 0;
        }
        session.currentTime = position.currentTime;
        session.duration = session.sourceDuration || position.duration;
        if (session.enhancementPlan && nextState === "disconnected" && readAt >= session.startupDeadline) {
          await applyEnhancementFallback(session, "deviceRejected", { startTime: position.currentTime, autoplay: true });
          return;
        }
        const transfer = gateway.getTransferStats?.(session.tokenId);
        const outputBitrate = Number(session.enhance?.bitrate) * 1000;
        const receiverStalled = shouldDegradeForReceiverStall({
          plan: session.enhancementPlan,
          receiverEverAdvanced: session.receiverEverAdvanced,
          lastReceiverProgressAt: session.receiverLastProgressAt,
          transfer,
          outputBitrateKbps: outputBitrate,
          now: readAt,
          stallMs: options.enhancementReceiverStallMs ?? 10_000,
          minimumBackpressureCount: options.enhancementBackpressureCount ?? 2,
          bitratePressureRatio: options.enhancementBitratePressureRatio ?? 0.8,
        });
        if (receiverStalled) {
          await applyEnhancementFallback(session, "receiverStalled", { startTime: position.currentTime, autoplay: true });
          return;
        }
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
          // 位置换算必须用"当前这条流里的秒数"：session.currentTime 是跨流累计值，
          // 拿它去查按新流从 0 重建的时间轴会跳到别的片段上。
          const located = session.continuous.timeline?.locate(session.continuous.streamPosition);
          const currentIndex = located?.index ?? 0;
          // idleRetry 原地重开当前段；idleSkip 换下一段。两者都是"重开一条流"。
          const target = command === "idleRetry" ? currentIndex : currentIndex + 1;
          session.continuous.consecutiveFailures = 0;
          session.continuous.pausedForFailures = false;
          session.pausedByUser = false;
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
        if ((session.idle || session.continuous) && command === "setEnhancement") {
          throw new CastServiceError(409, "enhanceUnsupported", "挂机投屏增强将在第二阶段接入。");
        }
        if (command === "setEnhancement") {
          const mode = requestedEnhancementMode(payload?.mode);
          if (mode !== payload?.mode) throw new CastServiceError(400, "enhanceUnsupported", "投屏增强档位无效。");
          const position = await readLogicalPosition(session).catch(() => ({ currentTime: session.currentTime }));
          const wasPlaying = session.state !== "paused";
          if (mode === "off") {
            session.enhancementPlan = null;
            if (session.playbackRate === 1) await useDirectPlayback(session, position.currentTime, wasPlaying);
            else await startServerTranscodedPlayback(session, {
              playbackRate: session.playbackRate,
              startTime: position.currentTime,
              autoplay: wasPlaying,
              enhance: null,
            });
            releaseEnhancement(session);
            session.enhance = { active: false, requestedMode: "off" };
            delete session.errorCode;
          } else {
            const previousPlan = session.enhancementPlan;
            const previousState = session.enhance;
            const resolved = await resolveEnhancement({
              sessionId: session.id,
              source: session.source,
              mode,
              mediaMode: session.mediaMode,
              mediaProbe: session.enhancementMediaProbe,
              deviceProfile: session.deviceEnhancementProfile,
            });
            if (!resolved.plan) {
              throw new CastServiceError(
                409,
                enhancementFailureCode(resolved.state.degradedReason),
                enhancementFailureMessage(resolved.state.degradedReason),
              );
            }
            setEnhancementOwner(session.id);
            session.enhance = resolved.state;
            session.enhancementCapabilities = resolved.capabilities;
            try {
              await startServerTranscodedPlayback(session, {
                playbackRate: session.playbackRate,
                startTime: position.currentTime,
                autoplay: wasPlaying,
                enhance: resolved.plan,
              });
              session.enhancementMediaProbe = resolved.mediaProbe;
            } catch (error) {
              if (isDeviceMediaRejection(error)) {
                session.enhancementPlan = resolved.plan;
                await applyEnhancementFallback(session, "deviceRejected", { startTime: position.currentTime, autoplay: wasPlaying });
                session.enhancementMediaProbe = resolved.mediaProbe;
                return;
              }
              session.enhancementPlan = previousPlan;
              session.enhance = previousState;
              if (!previousPlan) releaseEnhancement(session);
              throw error;
            }
          }
        } else if (command === "play") {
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
            if (playbackRate === 1 && !session.enhancementPlan) await useDirectPlayback(session, position.currentTime, wasPlaying);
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
        if (session.continuous) session.idle.state = continuousIdleState(session);
        else if (session.idle && (command === "play" || command === "pause")) await session.idle.command(command);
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
      releaseEnhancement(session);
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
      setEnhancementOwner(null);
      await gateway.close();
    },
  };
}
