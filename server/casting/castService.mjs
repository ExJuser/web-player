import { randomUUID } from "node:crypto";
import { access, stat } from "node:fs/promises";
import { createCompatibleMediaCacheId, mediaContentTypeForPath, resolveCompatibleMediaPath } from "../mediaCompatibility.mjs";
import { resolveMediaPath } from "../mediaRoots.mjs";
import { createCastMediaGateway } from "./castMediaGateway.mjs";
import { discoverDlnaDevices } from "./dlnaDiscovery.mjs";
import { createDlnaTransport } from "./dlnaTransport.mjs";
import { selectDefaultLocalAddress, selectLocalAddressForRemote } from "./networkInterfaces.mjs";
import { createCastEnhancementPlan, createVideoProbeFromFfprobe } from "./castPlaybackTranscoder.mjs";
import { nextCastEnhancementPlan, shouldDegradeForReceiverStall } from "./castEnhancementFallback.mjs";

const enhancementModes = new Set(["off", "auto", "anime", "general"]);

function requestedEnhancementMode(value) {
  const mode = typeof value === "string" ? value : value?.mode;
  return enhancementModes.has(mode) ? mode : "off";
}

function isDeviceMediaRejection(error) {
  return error?.code === "701" || error?.code === "717";
}

/**
 * 设备能力记忆 → 这一档还要不要试：
 * - 记忆里没有这个组合：照常试；
 * - 记忆中"接收端停滞/转码太慢"：2160p 降到 1440p 再试；
 * - 记忆中 HEVC 被拒：同分辨率换 H.264 再试；
 * - 否则这个组合不再尝试（返回 null，由调用方给出降级原因）。
 */
function applyDeviceEnhancementMemory({ encoder, targetHeight }, deviceProfile, capabilities) {
  if (!deviceProfile) return { encoder, targetHeight };
  const rememberedKey = `${encoder}${targetHeight}`;
  if (deviceProfile[rememberedKey] !== false) return { encoder, targetHeight };
  const rememberedReason = deviceProfile.failureReasons?.[rememberedKey];
  if (["receiverStalled", "transcodeTooSlow"].includes(rememberedReason) && targetHeight > 1440) {
    return { encoder, targetHeight: 1440 };
  }
  if (encoder === "hevc" && capabilities?.encoders?.h264 && deviceProfile[`h264${targetHeight}`] !== false) {
    return { encoder: "h264", targetHeight };
  }
  return null;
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
    canSeek: true,
    canPause: true,
    canSetVolume: Boolean(session.device.renderingControl),
    canSetPlaybackRate: session.canSetPlaybackRate !== false,
    lastUpdatedAt: session.lastUpdatedAt,
    // 会话建立时间：界面重开后靠它判断"这是刚建的还是上次异常中断留下的"。
    startedAt: session.startedAt ?? session.lastUpdatedAt,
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
  /** 数值型配置统一走这里：`0` 也是合法值，不能用 `??` 让 NaN 漏过去。 */
  const numberOption = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  /** 多久没有客户端联系就算"可能已经没人管了"：由服务端自己探一次电视。 */
  const unreachableSessionTtlMs = Math.max(0, numberOption(options.unreachableSessionTtlMs, 90_000));
  /** 服务端看门狗节奏；设 0 可以关掉（测试里只想要确定性行为时用）。 */
  const sessionWatchdogIntervalMs = Math.max(0, numberOption(options.sessionWatchdogIntervalMs, 20_000));
  const now = options.now ?? Date.now;
  const devices = new Map();
  const sessions = new Map();
  let discoveryPromise = null;
  let enhancementOwnerSessionId = null;
  let sessionWatchdogTimer = null;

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
    const probe = mediaProbe ?? createVideoProbeFromFfprobe(await probeMedia(source.filePath).catch(() => null));
    const shaderPaths = await prepareEnhancementShaderPaths();
    const defaultHeight = Number(probe?.fps) > 40 ? 1440 : 2160;
    const baseEncoder = capabilities.encoders?.hevc ? "hevc" : "h264";
    if (deviceProfile?.transcodedMpegTs === false) {
      return { plan: null, state: { active: false, requestedMode: mode, profile, degradedReason: "deviceRejected" }, mediaProbe: probe };
    }
    const remembered = applyDeviceEnhancementMemory({ encoder: baseEncoder, targetHeight: defaultHeight }, deviceProfile, capabilities);
    if (!remembered) {
      return {
        plan: null,
        state: {
          active: false,
          requestedMode: mode,
          profile,
          degradedReason: deviceProfile?.failureReasons?.[`${baseEncoder}${defaultHeight}`] || "deviceRejected",
        },
        mediaProbe: probe,
      };
    }
    const plan = createCastEnhancementPlan({
      ...probe,
      profile,
      encoder: remembered.encoder,
      targetHeight: remembered.targetHeight,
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
   * 换媒体。默认不再先发 Stop：
   * Stop 会把设备打回"无媒体"状态，换媒体时多一次完整解码器重启；直接覆盖 URI 更快。
   * `stopFirst` 保留给"重新初始化成服务端转码流"这种确实需要干净状态的场景。
   */
  const replaceMediaToken = async (session, token, media, { startTime = 0, autoplay = true, transcodedPlayback = null, stopFirst = false } = {}) => {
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
      if (!transcodedPlayback && startTime >= 1) await session.transport.seek(startTime);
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
    return { previousTokenId };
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
    await replaceMediaToken(session, token, {
      title: session.title,
      url: mediaUrl,
      contentType: session.source.contentType,
    }, { startTime, autoplay, transcodedPlayback: null, stopFirst: options.stopFirst ?? false });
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

  /**
   * 投屏会话的服务端收尾（电视已经不可用，不再向它发 Stop）：撤销媒体 token 并删掉会话记录。
   *
   * 不删的话，这条"其实已经不在播"的会话会一直占着设备：同一台电视再投只会拿到 deviceBusy，
   * 用户必须自己去后台任务里手动断开（AGENTS.md 里"报 deviceBusy 必须留断开入口"的另一半——
   * 电视都失联了，服务端应当自己收干净）。看门狗与 listSessions 共用这一份实现。
   */
  const reapSession = (session, reason) => {
    if (!sessions.has(session.id)) return;
    sessions.delete(session.id);
    releaseEnhancement(session);
    gateway.revoke(session.tokenId);
    session.state = "disconnected";
    session.endedReason = reason;
    session.lastUpdatedAt = now();
  };

  /**
   * 这条会话是不是已经联系不上了。
   *
   * 客户端不轮询（页面关了、异常中断）时 `failures` 永远不会涨、`state` 永远是 casting，
   * 会话就会一直占着设备：用户再投只会拿到 deviceBusy，除了手动断开没有任何出路
   * （审计文档 S-7 / AGENTS「持续失联后服务端自己收掉这条会话」）。
   * 所以由服务端自己探一次电视：探得通就刷新活跃时间（电视还在播，会话该留着给用户手动断开），
   * 探不通就按普通投屏同一口径计数，连续失败即标失联。
   */
  const isSessionUnreachable = async (session, failureThreshold = 3) => {
    if (session.state === "disconnected") return true;
    if (now() - (session.lastUpdatedAt ?? 0) < unreachableSessionTtlMs) return false;
    try {
      await enqueue(session, async () => {
        await session.transport.getStatus();
        session.lastUpdatedAt = now();
        session.failures = 0;
      });
      return false;
    } catch {
      // 与 getSession 的失败计数走同一份阈值：电视拔网/退出投屏时两端得出同一个结论。
      session.failures = (session.failures ?? 0) + 1;
      if (session.failures >= failureThreshold) session.state = "disconnected";
      return session.state === "disconnected";
    }
  };

  /** 服务端看门狗：页面没了也要能把失联会话收掉，否则同一台电视再也投不上。 */
  const sessionWatchdogTick = async () => {
    for (const session of [...sessions.values()]) {
      if (!await isSessionUnreachable(session)) continue;
      reapSession(session, "投屏会话已失联，服务端自动收尾");
    }
  };

  const ensureSessionWatchdog = () => {
    if (sessionWatchdogTimer || sessionWatchdogIntervalMs <= 0) return;
    sessionWatchdogTimer = setInterval(() => {
      void sessionWatchdogTick().catch(() => undefined);
    }, sessionWatchdogIntervalMs);
    sessionWatchdogTimer.unref?.();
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
      const device = devices.get(String(payload?.deviceId || ""));
      if (!device || device.expiresAt <= Date.now()) throw new CastServiceError(404, "deviceNotFound", "投屏设备已离线，请重新搜索。");
      // 挡路的会话如果已经联系不上，先由服务端收掉再判断：否则页面关了以后这台电视再也投不上。
      // 这里只探一次就判定：既然它已经超过保留时间没人联系、现在又探不通，两个独立信号够了
      // （看门狗那条路径仍按普通投屏的连续失败口径计数，避免网络抖动误杀）。
      const busySessions = [...sessions.values()].filter((active) => active.device.id === device.id);
      for (const blocking of busySessions) {
        if (await isSessionUnreachable(blocking, 1)) {
          reapSession(blocking, "投屏会话已失联，服务端自动收尾");
        }
      }
      if ([...sessions.values()].some((active) => active.device.id === device.id)) throw new CastServiceError(409, "deviceBusy", "该设备已有投屏会话，请先停止原投屏。");
      const currentTime = Math.max(0, Number(payload?.currentTime) || 0);
      const playbackRate = Number(payload?.playbackRate ?? 1);
      if (!Number.isFinite(playbackRate) || playbackRate < 0.25 || playbackRate > 4) {
        throw new CastServiceError(400, "internalError", "倍速值无效。");
      }
      const source = await resolveSource(payload ?? {});
      const sessionId = randomUUID();
      const enhanceMode = requestedEnhancementMode(payload?.enhance);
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
      await gateway.start();
      const token = gateway.register({
        ...source,
        durationSeconds: Number(payload?.duration) || undefined,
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
        enhancementCapabilities: resolvedEnhancement.capabilities ?? null,
        enhance: resolvedEnhancement.state,
        enhancementMediaProbe: resolvedEnhancement.mediaProbe,
        deviceEnhancementProfile: normalizedDeviceEnhancementProfile(payload?.enhance?.deviceProfile),
        mediaMode: payload?.mediaMode === "anime" ? "anime" : "general",
        canSetPlaybackRate: true,
        startedAt: Date.now(),
        lastUpdatedAt: Date.now(),
        startupDeadline: now() + startupGraceMs,
        receiverLastPosition: 0,
        receiverLastProgressAt: now(),
        receiverEverAdvanced: false,
        queue: Promise.resolve(),
        // 增强没生效时必须给客户端一个明确原因，而不是静默直投。
        ...(enhanceMode !== "off" && !resolvedEnhancement.plan ? { errorCode: "enhanceDegraded" } : {}),
      };
      sessions.set(session.id, session);
      // 有会话在跑才需要看门狗：页面关了以后由它替客户端发现"电视已经联系不上"。
      ensureSessionWatchdog();
      try {
        await enqueue(session, async () => {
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
            url: mediaUrl,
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
          // 网关从文件起点供给，续播位置只能起播后再用 REL_TIME 补一次 Seek。
          if (currentTime >= 1) await transport.seek(currentTime);
          if (payload?.autoplay === false) await transport.pause();
          session.state = payload?.autoplay === false ? "paused" : "casting";
          session.lastUpdatedAt = Date.now();
        });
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
     * 网页关掉/异常中断后电视可能还在播，只有服务端知道它还在；
     * 没有这份清单，首页后台任务就看不到这条会话，用户也没法手动断开（设备一直被 deviceBusy 挡着）。
     */
    listSessions() {
      // 已知失联且超过保留时间的会话先收掉：清单是客户端唯一能看到出口的地方，
      // 让它同时承担"顺手清理"，页面关掉之后再打开也不会看到一条永远断不掉的会话。
      const staleDeadline = now() - unreachableSessionTtlMs;
      for (const session of [...sessions.values()]) {
        if (session.state === "disconnected" && (session.lastUpdatedAt ?? 0) <= staleDeadline) {
          reapSession(session, "投屏会话已失联，服务端自动收尾");
        }
      }
      const active = [...sessions.values()];
      // 只给还在播/收尾中的会话续媒体 token：给失联会话续期会让它永远不被回收。
      active.forEach((session) => {
        if (session.state !== "disconnected") gateway.extend(session.tokenId);
      });
      return { sessions: active.map(publicSession), updatedAt: Date.now() };
    },
    async getSession(id) {
      const session = sessions.get(id);
      if (!session) throw new CastServiceError(404, "deviceNotFound", "投屏会话不存在。");
      // 失联会话不再续媒体 token：续了它就不会过期，等于永远占着设备。
      if (session.state !== "disconnected") gateway.extend(session.tokenId);
      // 读会话状态不能被"上一次命令失败"连坐：命令（例如 setEnhancement 拿到 409）会让
      // `session.queue` 停在 rejected 上，直接 await 就会把同一个旧错误当成读取失败报给客户端，
      // 于是界面上会多出一条莫名其妙的"无法读取电视状态"。心跳很快会换掉这条队列，
      // 这里只需把读取本身和它解耦。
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
        session.lastUpdatedAt = Date.now();
      });
      return publicSession(session);
    },
    async stopSession(id) {
      const session = sessions.get(id);
      if (!session) return { ok: true, remoteStopConfirmed: false };
      let remoteStopConfirmed = true;
      await enqueue(session, () => session.transport.stop()).catch(() => {
        remoteStopConfirmed = false;
      });
      sessions.delete(id);
      releaseEnhancement(session);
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
      if (sessionWatchdogTimer) clearInterval(sessionWatchdogTimer);
      sessionWatchdogTimer = null;
      await Promise.allSettled(Array.from(sessions.values()).map((session) => enqueue(session, () => session.transport.stop())));
      sessions.clear();
      setEnhancementOwner(null);
      await gateway.close();
    },
  };
}
