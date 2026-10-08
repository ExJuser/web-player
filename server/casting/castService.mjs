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
import { createCastEnhancementPlan, createVideoProbeFromFfprobe } from "./castPlaybackTranscoder.mjs";
import { nextCastEnhancementPlan, shouldDegradeForReceiverStall } from "./castEnhancementFallback.mjs";

/** 容器有可靠索引、网关能从 URL 起点直接出流的扩展名；其它容器仍走"播起来再 Seek"。 */
const urlStartExtensions = new Set([".mp4", ".m4v", ".mov"]);
const enhancementModes = new Set(["off", "auto", "anime", "general"]);
/**
 * 换档/降级重开流时的最小续播窗口：片段只剩几秒时重切一段没有意义，
 * 直接从下一段起（并把这一段记为已播，界面进度不倒退）。
 */
const minimumResumeWindowSeconds = 5;

function requestedEnhancementMode(value) {
  const mode = typeof value === "string" ? value : value?.mode;
  return enhancementModes.has(mode) ? mode : "off";
}

function isDeviceMediaRejection(error) {
  return error?.code === "701" || error?.code === "717";
}

/**
 * 设备能力记忆 → 这一档还要不要试。普通投屏与挂机连续流共用同一份口径：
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
    idleContinuousRequired: "挂机连续流不可用（缺少本机真实路径或服务端 FFmpeg），无法启用增强",
    noEligibleSegments: "队列里没有可以进入增强流的片段",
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
  /** 数值型配置统一走这里：`0` 也是合法值，不能用 `??` 让 NaN 漏过去。 */
  const numberOption = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  /**
   * 电视连续多少次读不到状态才算"失联"。挂机心跳以前把 SOAP 异常整段吞掉，
   * 电视拔网/退出投屏后会话会一直显示"正在投屏"——这里必须按普通投屏同一口径计数。
   */
  const idleStatusFailureCount = Math.max(1, numberOption(options.idleStatusFailureCount, 3));
  /** 失联多久之后结束这条挂机会话：否则它会一直占着设备，同一台电视再也投不上（deviceBusy）。 */
  const idleUnreachableStopMs = Math.max(0, numberOption(options.idleUnreachableStopMs, 90_000));
  /** 多久没有客户端联系就算"可能已经没人管了"：由服务端自己探一次电视（普通投屏与挂机共用）。 */
  const unreachableSessionTtlMs = Math.max(0, numberOption(options.unreachableSessionTtlMs, 90_000));
  /** 服务端看门狗节奏；设 0 可以关掉（测试里只想要确定性行为时用）。 */
  const sessionWatchdogIntervalMs = Math.max(0, numberOption(options.sessionWatchdogIntervalMs, 20_000));
  /** 提前多久把下一批封装好（离片尾还有这么多秒就开始预取）。 */
  const prefetchLeadSeconds = Math.max(0, numberOption(options.prefetchLeadSeconds, 45));
  /**
   * 预取就绪后，离片尾还有多少秒就切换。
   * 电视的 RelTime 只有整秒精度、心跳是 750ms，等到"片尾 2 秒内"再动手，切换必然落在
   * 电视看到文件结束之后——那正是"播完一段大屏就断开"的直接原因。留够轮询+SOAP 的余量。
   *
   * 代价要说清楚：这一批最后这 3.5 秒不会再播（约每 300 秒丢 3.5 秒）。这是"绝不让电视
   * 看到文件结束"和"不丢内容"之间唯一的选择——两个独立 MP4 之间没有真正无缝的换棒办法。
   */
  const boundarySwitchLeadSeconds = Math.max(0.5, numberOption(options.boundarySwitchLeadSeconds, 3.5));
  /** 换批发生在旧批次还在播的时候：旧媒体 URL/旧批次文件要留一段宽限期再撤。 */
  const previousReleaseDelayMs = Math.max(0, numberOption(options.previousReleaseDelayMs, 20_000));
  /** 换棒后电视仍报上一条流位置的最长忽略时间（提前换棒时旧读数就在新批次"片尾附近"，要认出来）。 */
  const streamRestartGraceMs = Math.max(0, numberOption(options.streamRestartGraceMs, 15_000));
  /** 到换棒时机但预取还在封装时，最多等多久（封装挂住不能把心跳一起卡住）。 */
  const prefetchWaitMs = Math.max(1000, numberOption(options.prefetchWaitMs, 8000));
  /** `Promise.race` 的超时哨兵：与"预取失败返回 null"区分开。 */
  const prefetchWaitTimedOut = Symbol("prefetchWaitTimedOut");
  /** 预取失败后的冷却：失败就每个心跳重试会把 ffmpeg 打满。 */
  const prefetchRetryMs = Math.max(1000, numberOption(options.prefetchRetryMs, 30_000));
  const now = options.now ?? Date.now;
  const devices = new Map();
  const sessions = new Map();
  const stopIdleTimer = (session) => { if (session.idleTimer) clearInterval(session.idleTimer); session.idleTimer = null; };
  let discoveryPromise = null;
  let ffmpegAvailable = null;
  let enhancementOwnerSessionId = null;
  let sessionWatchdogTimer = null;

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

  /**
   * 挂机连续流的增强解析：能力探测、租约、设备画像与普通投屏同一套口径，
   * 区别只有一处——**目标档位不在这里定**。一条 MPEG-TS 只能有一种编码与分辨率，
   * 档位必须由整条队列（最高帧率）决定，所以这里只给出档位与编码器，
   * 具体包围盒等 `stream.plan()` 的探测结果。
   */
  const resolveContinuousEnhancement = async ({ sessionId, mode, mediaMode, deviceProfile = null }) => {
    const profile = mode === "auto" ? (mediaMode === "anime" ? "anime" : "general") : mode;
    if (mode === "off") return { template: null, state: { active: false, requestedMode: "off" } };
    if (enhancementOwnerSessionId && enhancementOwnerSessionId !== sessionId) {
      return { template: null, state: { active: false, requestedMode: mode, profile, degradedReason: "enhanceBusy" } };
    }
    const capabilities = await loadEnhancementCapabilities();
    if (!capabilities.available) {
      return { template: null, state: { active: false, requestedMode: mode, profile, degradedReason: capabilities.reason || "enhanceUnsupported" } };
    }
    if (!capabilities.profiles?.[profile]?.available) {
      return { template: null, state: { active: false, requestedMode: mode, profile, degradedReason: "enhanceUnsupported" } };
    }
    if (deviceProfile?.transcodedMpegTs === false) {
      return { template: null, state: { active: false, requestedMode: mode, profile, degradedReason: "deviceRejected" } };
    }
    const shaderPaths = await prepareEnhancementShaderPaths();
    const baseEncoder = capabilities.encoders?.hevc ? "hevc" : "h264";
    // 记忆里按 2160p 档记着这个组合不行：先按记忆降一档，别让电视再失败一次。
    const remembered = applyDeviceEnhancementMemory({ encoder: baseEncoder, targetHeight: 2160 }, deviceProfile, capabilities);
    if (!remembered) {
      return {
        template: null,
        state: {
          active: false,
          requestedMode: mode,
          profile,
          degradedReason: deviceProfile?.failureReasons?.[`${baseEncoder}2160`] || "deviceRejected",
        },
      };
    }
    return {
      capabilities,
      template: {
        available: true,
        profile,
        encoder: remembered.encoder,
        // 记忆把档位压到 1440p 时按 1440p 建流；否则留给队列探测定档。
        targetHeight: remembered.targetHeight === 1440 ? 1440 : null,
        shaderPath: shaderPaths[profile] ?? null,
        shaderCachePath: shaderPaths.shaderCache?.[profile] ?? null,
      },
      state: { active: true, requestedMode: mode, profile, encoder: remembered.encoder },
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

  /**
   * 连续流的来源说明：生产路径恒为"分批连播"（`prepareMedia` 存在，已就绪前缀被封装成带索引的 MP4），
   * 所以这句话不能写成"整条队列只 SetAVTransportURI 一次"——那是单流分支的口径，
   * 写错了会让用户按错误的预期去理解换批时的黑屏。
   */
  const continuousReasonText = (runner) => (runner?.stream?.prepareMedia
    ? "分批连播：已就绪片段封装为带时长索引的 MP4，批次内连续播放"
    : "单流连播：整条队列只 SetAVTransportURI 一次，换段在服务端流内完成");

  /** 连续流模式下推给客户端的挂机状态：队列位置由"本条流内的秒数"反推，口径与逐段模式一致。 */
  const continuousIdleState = (session) => {
    const runner = session.continuous;
    const located = runner?.timeline?.locate(runner.streamPosition ?? 0);
    if (!located) return { index: 0, round: 1, elapsed: 0, failures: [], failureCount: 0, consecutiveFailures: 0, completedKeys: [], paused: false, waitingForNextBatch: runner?.waitingForNextBatch === true, preparedSegments: runner?.preparedSegments ?? 0, plannedSegments: runner?.items?.length ?? 0, preparingSegmentSeconds: runner?.preparingSegmentSeconds ?? 0 };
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
      // 这一批已经播完、下一段/下一批还没准备好：界面要说"正在准备下一段"，
      // 既不能说"正在投屏"（电视那边其实已经停了），也不能说"电视已断开"（电视是好的）。
      waitingForNextBatch: runner.waitingForNextBatch === true,
      preparedSegments: runner.preparedSegments,
      plannedSegments: runner.items.length,
      preparingSegmentSeconds: runner.preparingSegmentSeconds,
      continuous: true,
    };
  };

  /**
   * 挂机连续流：整条队列由服务端切成一条 MPEG-TS 连续供给，电视全程只 SetAVTransportURI 一次，
   * 换段发生在流内部，因此没有"换段重新缓冲"。跳过/失败恢复靠从目标段重开一条流，
   * 位置口径随之归零，所以每次重开都要把队列下标换算成新的起点。
   */
  const createContinuousRunner = (session) => {
    /** 当前增强档下已经切好的段数：分子；分母是本会话登记的队列段数。 */
    const readySegmentCount = () => (runner.stream.status?.() ?? []).filter((entry) => entry.state === "ready").length;
    // 注入的假连续流（测试）与真实实现共用同一份参数：事件回调也一起传下去，
    // 否则"切段进度/切段结果"这类判据在注入实现下根本收不到。
    const streamOptions = {
      ffmpegPath: options.ffmpegPath,
      segmentCacheRoot: options.segmentCacheRoot,
      workingRoot: options.castWorkingRoot,
      spawnImpl: options.spawnImpl,
      probeSegment: options.probeSegment,
      lookahead: options.segmentLookahead,
      enhanceProbeConcurrency: options.enhanceProbeConcurrency,
      // 切段进度：挂机增强的"能看到它在动"全靠这两个真实数字（速度/码率/耗时）。
      onSegmentProgress: (progress) => {
        if (!sessions.has(session.id)) return;
        runner.preparingSegmentSeconds = Number(progress.seconds) || 0;
        if (session.idle) session.idle.state = continuousIdleState(session);
        session.lastUpdatedAt = now();
        if (!runner.enhancePlan) return;
        session.enhance = {
          ...session.enhance,
          active: true,
          ...(Number.isFinite(progress.speed) ? { speed: progress.speed } : {}),
          ...(Number.isFinite(progress.bitrate) ? { bitrate: progress.bitrate / 1000 } : {}),
          ...(Number.isFinite(progress.seconds) ? { segmentSeconds: progress.seconds } : {}),
        };
        session.lastUpdatedAt = now();
      },
      // 切段结果：唯一可信的"增强跟不跟得上"判据（切了多久 / 这段本来要播多久）。
      onSegmentState: (entry) => {
        if (!sessions.has(session.id)) return;
        runner.preparedSegments = readySegmentCount();
        runner.preparingSegmentSeconds = 0;
        if (session.idle) session.idle.state = continuousIdleState(session);
        session.lastUpdatedAt = now();
        if (!runner.enhancePlan) return;
        if (entry.state === "ready") {
          runner.enhanceFailures = 0;
          const window = Number(entry.windowSeconds) || 0;
          const ratio = window > 0 ? Number(entry.encodeSeconds) / window : 0;
          if (ratio > 0) runner.enhanceSamples = [...runner.enhanceSamples, ratio].slice(-3);
          session.enhance = {
            ...session.enhance,
            active: true,
            segmentSeconds: entry.encodeSeconds,
            preparedSegments: runner.preparedSegments,
            plannedSegments: runner.items.length,
          };
          const mean = runner.enhanceSamples.reduce((sum, value) => sum + value, 0) / (runner.enhanceSamples.length || 1);
          if (runner.enhanceSamples.length >= (options.enhancementIdleSlowSampleCount ?? 3)
            && mean >= (options.enhancementIdleSlowRatio ?? 1)) {
            scheduleIdleEnhancementDegrade(session, "transcodeTooSlow");
          }
        } else if (entry.state === "failed") {
          runner.enhanceFailures += 1;
          if (runner.enhanceFailures >= (options.enhancementIdleFailureCount ?? 3)) {
            scheduleIdleEnhancementDegrade(session, "transcodeFailed");
          }
        }
      },
    };
    const runner = {
      stream: options.createContinuousStream?.(streamOptions) ?? createContinuousCastStream(streamOptions),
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
      /** 已经封装好、等着接下一棒的批次：`{ target, wrap, media, ready }`。 */
      prefetch: null,
      /** 预取失败的冷却时间点：失败就每个心跳重试会把 ffmpeg 打满。 */
      prefetchRetryAt: 0,
      /** 换批时被延后释放的旧媒体（token + 旧批次临时目录）。 */
      pendingReleases: new Set(),
      /** 连续读不到电视状态的次数与起点（失联判定）。 */
      statusFailures: 0,
      unreachableSince: null,
      /** 电视已经播完这一批、下一段还没切好：界面要说"正在准备下一段"，不能说"正在投屏"。 */
      waitingForNextBatch: false,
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
      /** 本会话当前的增强计划（null = 无增强连续流）。 */
      enhancePlan: null,
      enhanceTemplate: null,
      /** 当前这条流的登记用过的续播起点（换档失败回滚时要按同一份口径重登记）。 */
      enhanceOverrides: null,
      enhanceStartedAt: 0,
      /** 最近几次增强切段的"耗时/播放窗口"比：均值 ≥1 就是跟不上播放。 */
      enhanceSamples: [],
      enhanceFailures: 0,
      preparedSegments: 0,
      /** 当前首段/后续段已经处理的墙钟秒数：连接页据此证明后台仍在推进。 */
      preparingSegmentSeconds: 0,
      /** 位置长期不动的次数：增强会话里连续两次说明不是单个坏片段。 */
      stallCount: 0,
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

    /**
     * 这条流播完之后该接哪一段。终点段（`runEndIndex`）可能已经被永久排除
     * （增强排除的 HDR/10-bit、切段失败），必须按 `usableIndex` 顺延：
     * 旧实现直接用裸 `isReady(终点段)` 当闸门，遇到 failed 段就永远打不开，
     * 电视那边已经播完停下，服务端却一直显示"正在投屏"。
     */
    runner.nextStreamTarget = () => {
      const raw = Number.isFinite(runner.runEndIndex) ? runner.runEndIndex : runner.items.length;
      const wrap = raw >= runner.items.length;
      const target = runner.stream.usableIndex?.(wrap ? 0 : raw) ?? (wrap ? 0 : raw);
      // 逐段流（真实连续流的回退实现）没有"切好没有"这个概念，就按"随时可用"处理。
      const ready = typeof runner.stream.isReady !== "function" || runner.stream.isReady(target) === true;
      return { raw, target, wrap, ready };
    };

    /**
     * 预取下一批：换批要现切、现封装（400MB 一批实测接近 1 秒，机械盘更久），
     * 等电视播到片尾再动手，电视早就看到文件结束（STOPPED）并退出投屏了。
     * 所以提前把下一批封好，到点只做一次 URI 切换；这一步不阻塞心跳。
     */
    runner.ensurePrefetch = () => {
      if (runner.prefetch || runner.streamFailed || !runner.stream.prepareMedia) return;
      if (runner.pausedForFailures || session.pausedByUser || runner.recovering) return;
      // 刚换过流时电视还在报上一条流的位置，别按旧位置误判"快到片尾"。
      if (runner.awaitingStreamRestart) return;
      if (now() < runner.prefetchRetryAt) return;
      if (!runner.timeline?.totalSeconds) return;
      const remaining = runner.timeline.totalSeconds - runner.streamPosition;
      if (remaining > prefetchLeadSeconds || remaining <= 0) return;
      const next = runner.nextStreamTarget();
      if (!next.ready) return;
      const pending = { target: next.target, wrap: next.wrap, ready: false, cancelled: false, media: null };
      runner.prefetch = pending;
      pending.media = Promise.resolve()
        .then(() => runner.stream.prepareMedia({ index: next.target }))
        .then((media) => {
          // 预取过程中这条流被换掉/会话停了：把已经落地的临时文件收掉，别留在磁盘上。
          if (pending.cancelled || runner.prefetch !== pending) {
            void media?.stop?.().catch(() => undefined);
            return null;
          }
          if (!media || media.failed) {
            runner.prefetchRetryAt = now() + prefetchRetryMs;
            runner.prefetch = null;
            return null;
          }
          pending.ready = true;
          return media;
        })
        .catch(() => {
          runner.prefetchRetryAt = now() + prefetchRetryMs;
          if (runner.prefetch === pending) runner.prefetch = null;
          return null;
        });
    };

    /** 丢掉预取（跳过、换档、停止、换流时都要调）：已经落地的临时目录由 stop 收掉。 */
    runner.discardPrefetch = () => {
      const pending = runner.prefetch;
      if (!pending) return;
      runner.prefetch = null;
      pending.cancelled = true;
      void Promise.resolve(pending.media).then((media) => media?.stop?.()).catch(() => undefined);
    };

    /**
     * 换批发生在旧批次还在播的时候：旧媒体 URL 与旧批次临时目录留一段宽限期再撤。
     * 立刻 revoke 会把电视正在读的那点尾巴连同连接一起掐断，大屏端表现为播放错误、直接退出投屏。
     */
    runner.holdPrevious = (tokenId, stop) => {
      if (!tokenId && !stop) return;
      const entry = { tokenId, stop, timer: null };
      entry.release = () => {
        if (!runner.pendingReleases.delete(entry)) return undefined;
        if (entry.timer) clearTimeout(entry.timer);
        if (tokenId) gateway.revoke(tokenId);
        return stop?.().catch(() => undefined);
      };
      runner.pendingReleases.add(entry);
      entry.timer = setTimeout(() => { void entry.release(); }, previousReleaseDelayMs);
      entry.timer.unref?.();
    };

    /** 会话停止/关闭时把宽限期里等着的旧媒体立刻收干净。 */
    runner.flushReleases = async () => {
      await Promise.allSettled([...runner.pendingReleases].map((entry) => entry.release()));
    };

    /** 会话停止/关闭的统一出口：在播的批次、预取、宽限期里的旧媒体一起收。 */
    runner.shutdown = async () => {
      runner.discardPrefetch();
      const stops = [runner.stop?.()];
      runner.stop = null;
      await Promise.allSettled(stops);
      await runner.flushReleases();
    };

    /** 起一条流并把电视切过去。`from` 是队列下标，新流的第一段就是它。 */
    runner.run = async (from, { prepared: adopted = null, holdPrevious = false } = {}) => {
      const startIndex = ((from % runner.items.length) + runner.items.length) % runner.items.length;
      // 非预取路径（跳过/换档/重试/首播）先丢掉预取，避免它和这条新流抢同一批缓存文件。
      if (!adopted) runner.discardPrefetch();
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
      const prepared = adopted ?? (runner.stream.prepareMedia ? await runner.stream.prepareMedia({ index: startIndex }) : null);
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
        }, { startTime: 0, autoplay: !session.pausedByUser, transcodedPlayback: null, keepPreviousToken: holdPrevious });
      } catch (error) {
        gateway.revoke(token.id);
        if (prepared) await prepared.stop().catch(() => undefined);
        // 把设备的错误码一起带出去：增强流被拒（701/717）与普通失败要走不同的降级阶梯。
        return { ok: false, reason: error instanceof Error ? error.message : "电视无法播放连续流", code: error?.code };
      }
      if (!holdPrevious) gateway.revoke(previousTokenId);
      if (prepared) {
        runner.stop = prepared.stop;
        if (holdPrevious) runner.holdPrevious(previousTokenId, previousStop);
        else await previousStop?.().catch(() => undefined);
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
      // 文件批次换棒时电视还在读旧文件：旧媒体延后释放（与预取换棒同一口径）。
      const result = await runner.run(targetIndex, { holdPrevious: Boolean(runner.stream.prepareMedia) });
      if (!result.ok) runner.fail(result.reason);
      return result;
    };

    /**
     * 换档/降级：按新模板重新登记整条队列，然后从**观众当前所在位置**重开一条流。
     *
     * 三条硬要求：
     * 1. **先切后停**——旧流继续播，等新档首段真的切好再换 URI，不把换档做成"停住等重切"；
     * 2. 续播位置写进 `overrides`，队列下标与 `runner.items` 的对齐关系不变，
     *    时间轴/跳段/失败归因全部沿用既有口径；
     * 3. **失败必须回滚登记**——`plan()` 是"整份覆盖"的（每段的 enhancePlan/cacheId 都按新模板重算），
     *    中途任何一步失败都得按当前这条流的模板重新登记一次，否则队列会停在一个与自己状态不符的
     *    口径上：轻则后面每个批次都被判 failed（挂机停摆），重则界面说"没增强"而实际按被拒档位出流。
     */
    runner.applyEnhance = async (template, resume = { index: 0, played: 0 }) => {
      if (!runner.items.length) return { ok: false, reason: "挂机队列为空" };
      const previousTemplate = runner.enhanceTemplate ?? null;
      const from = Math.max(0, Math.min(runner.items.length - 1, Math.floor(resume.index) || 0));
      const item = runner.items[from];
      const played = Math.max(0, Number(resume.played) || 0);
      const cutStart = item.startTime + played;
      const overrides = cutStart < item.endTime - minimumResumeWindowSeconds ? { [from]: { startTime: cutStart } } : null;
      const restorePrevious = () => runner.stream.plan(runner.items, {
        enhance: previousTemplate,
        overrides: runner.enhanceOverrides ?? null,
      }).catch(() => undefined);
      const summary = await runner.stream.plan(runner.items, { enhance: template, overrides });
      if (template && !summary.enhanceActive) {
        await restorePrevious();
        return { ok: false, reason: summary.enhanceReason ?? "noEligibleSegments", ...summary };
      }
      // 起点可能落在被增强排除的段上（HDR/10-bit）：顺延到能用的那一段。
      const target = runner.stream.usableIndex?.(from) ?? from;
      const ready = await runner.stream.waitForSegment(target);
      if (!ready.ok) {
        await restorePrevious();
        return { ok: false, reason: ready.reason, ...summary };
      }
      // 续播位置要补进累计基准（新流的电视位置从 0 起），否则界面进度会倒退。
      const bump = overrides && target === from ? played : 0;
      if (bump) runner.positionBase += bump;
      // 换档时电视还在播旧档那条流：旧媒体同样要延后释放，别把电视正在读的文件抽走。
      const result = await runner.run(target, { holdPrevious: Boolean(runner.stream.prepareMedia) });
      if (!result.ok) {
        if (bump) runner.positionBase -= bump;
        await restorePrevious();
        return { ok: false, reason: result.reason, code: result.code, ...summary };
      }
      runner.enhanceTemplate = template ?? null;
      runner.enhanceOverrides = overrides;
      runner.enhancePlan = summary.enhanceActive ? summary.plan ?? null : null;
      runner.enhanceSamples = [];
      runner.enhanceFailures = 0;
      runner.preparedSegments = readySegmentCount();
      runner.enhanceStartedAt = summary.enhanceActive ? now() : 0;
      runner.awaitingStreamRestart = true;
      runner.switchAt = now();
      return { ok: true, index: target, ...summary };
    };

    /**
     * 换流：电视端看到的是"新的一条流"，位置从 0 重新报，界面上的"本轮剩余"按新流的进度算。
     * 一条流播到尽头有两种走法——队列还没走完就从下一段接着开，走完了才回绕到开头。
     */
    const switchStream = async (target, { wrap = false, prepared = null } = {}) => {
      if (!runner.stream.prepareMedia && !prepared) {
        await runner.stop?.().catch(() => undefined);
        runner.stop = null;
      }
      // 用预取好的批次换棒：切换发生在电视还在播上一批的时候，旧媒体要延后释放（run 内部处理）。
      const result = await runner.run(target, { prepared, holdPrevious: Boolean(prepared) });
      if (!result.ok) { runner.fail(result.reason); return result; }
      // 新流需要"忽略旧位置"的稳定窗口，且累计时间与新流位置不能重复计。
      runner.awaitingStreamRestart = true;
      runner.switchAt = now();
      runner.lastPosition = 0;
      runner.waitingForNextBatch = false;
      if (wrap) {
        runner.round += 1;
        runner.consecutiveFailures = 0;
      }
      session.currentTime = runner.positionBase;
      return result;
    };

    /**
     * 这条流播到了它的终点：队列还有内容（只是起流时那段还没切好/还在转码）就从终点接着开新流；
     * 走到队尾才回绕到开头挂第二轮。两种情况都只是换流，不算播放失败。
     * 预取好的下一批优先——只有它能让电视在**看不到文件结束**的情况下换棒。
     */
    runner.advanceStream = async () => {
      const pending = runner.prefetch;
      if (pending) {
        // 预取可能还在封装（批次比预取提前量还短、或电视位置一次跳很多时会发生）：
        // 等它落地再用，别把同一批再封一遍（两份临时文件、两次磁盘写）。
        // 等待有上限：封装万一挂住，不能把心跳（以及挂机界面的状态读取）一起卡住。
        const waited = await Promise.race([
          pending.media,
          new Promise((resolve) => { const timer = setTimeout(() => resolve(prefetchWaitTimedOut), prefetchWaitMs); timer.unref?.(); }),
        ]);
        if (waited === prefetchWaitTimedOut) return { ok: false, reason: "下一批还在封装" };
        if (waited && runner.prefetch === pending) {
          runner.prefetch = null;
          return switchStream(pending.target, { wrap: pending.wrap, prepared: waited });
        }
      }
      const next = runner.nextStreamTarget();
      return switchStream(next.target, { wrap: next.wrap });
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
        runner.stallCount += 1;
        // 增强会话第一次停滞先当单个坏片段处理（跳过继续挂）；同一条会话再次停滞时，
        // 4K 码率/解码才是更可能的解释，按接收端停滞降档（2160p → 1440p → 无增强）。
        if (runner.enhancePlan && runner.stallCount >= 2) scheduleIdleEnhancementDegrade(session, "receiverStalled");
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
  const replaceMediaToken = async (session, token, media, { startTime = 0, autoplay = true, transcodedPlayback = null, stopFirst = false, skipSeek = false, keepPreviousToken = false } = {}) => {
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
    // 换批发生在旧批次还在播的时候（预取路径）：撤销必须交给调用方延后做，
    // 否则电视正在读的那点尾巴会连同连接一起被掐断。
    if (!keepPreviousToken) gateway.revoke(previousTokenId);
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

  /** 换档/降级时的续播点：当前片段还剩不到 5 秒就从下一段起（碎段没有意义）。 */
  const idleResumePoint = (runner) => {
    const located = runner?.timeline?.locate(runner.streamPosition);
    if (!located) return { index: 0, played: 0 };
    if (located.length - located.played < minimumResumeWindowSeconds) return { index: located.index + 1, played: 0 };
    return { index: located.index, played: located.played };
  };

  const idleEnhanceState = (session, { requestedMode, summary }) => ({
    active: true,
    requestedMode,
    profile: summary.profile ?? session.enhance?.profile,
    targetWidth: summary.targetWidth,
    targetHeight: summary.targetHeight,
    encoder: summary.encoder,
    // 分母是"本会话登记的队列段数"，分子是"当前档下已经切好的段数"：实时播放不该虚构百分比。
    plannedSegments: summary.planned,
    eligibleSegments: summary.eligible,
    preparedSegments: session.continuous?.preparedSegments ?? 0,
    ineligibleSegments: summary.ineligible?.length ?? 0,
    elapsedSeconds: 0,
  });

  const refreshContinuousEnhanceMetrics = (session) => {
    const runner = session.continuous;
    if (!runner?.enhancePlan || !session.enhance?.active) return;
    const status = runner.stream.status?.() ?? [];
    session.enhance = {
      ...session.enhance,
      preparedSegments: status.filter((entry) => entry.state === "ready").length,
      plannedSegments: runner.items.length,
      ...(runner.enhanceStartedAt
        ? { elapsedSeconds: Math.max(0, (now() - runner.enhanceStartedAt) / 1000) }
        : {}),
    };
  };

  /**
   * 增强没生效时，队列必须按**无增强口径**重新登记一次。
   *
   * 登记阶段会把不可增强的段标成 `failed`（HDR/10-bit、探测读不到），
   * 只写一句"已降级"就留在那个状态上，`run()` 连首段都起不来（`usableIndex` 全是 failed），
   * createSession 会抛 502——"挂机必须能播"和设计里"降级为无增强连续流"都会落空。
   */
  const registerWithoutEnhancement = async (runner) => {
    if (!runner?.items?.length) return;
    await runner.stream.plan(runner.items, { enhance: null }).catch(() => undefined);
  };

  /**
   * 登记完成后确认增强是否真的生效：档位、编码器、能不能进流都由队列探测决定。
   * 设备画像记忆里这一档已经失败过时，先按记忆降一档再来，而不是让电视再失败一次。
   */
  const activateContinuousEnhancement = async (session, runner, resolved) => {
    let template = resolved.template;
    let summary = runner.stream.enhanceInfo?.() ?? {};
    if (!template || !summary.enhanceActive) {
      const reason = template ? summary.enhanceReason || "noEligibleSegments" : resolved.state.degradedReason;
      session.enhance = {
        active: false,
        requestedMode: resolved.state.requestedMode,
        profile: summary.profile ?? resolved.state.profile,
        degradedReason: reason,
      };
      if (reason) session.errorCode = "enhanceDegraded";
      await registerWithoutEnhancement(runner);
      return { ok: false, reason };
    }
    const gated = applyDeviceEnhancementMemory(
      { encoder: summary.encoder, targetHeight: summary.targetHeight },
      session.deviceEnhancementProfile,
      resolved.capabilities,
    );
    if (!gated) {
      const reason = session.deviceEnhancementProfile?.failureReasons?.[`${summary.encoder}${summary.targetHeight}`] || "deviceRejected";
      session.enhance = { active: false, requestedMode: resolved.state.requestedMode, profile: summary.profile, degradedReason: reason };
      session.errorCode = "enhanceDegraded";
      await registerWithoutEnhancement(runner);
      return { ok: false, reason };
    }
    if (gated.encoder !== summary.encoder || gated.targetHeight !== summary.targetHeight) {
      template = { ...template, encoder: gated.encoder, targetHeight: gated.targetHeight };
      await runner.stream.plan(runner.items, { enhance: template });
      summary = runner.stream.enhanceInfo?.() ?? summary;
    }
    // 租约只能在"真的要占用"的这一步同步认领：解析能力、准备着色器、探测整条队列之间
    // 隔着好几次 await，别的会话可能已经把显卡租约拿走了（单路增强是硬约束）。
    if (enhancementOwnerSessionId && enhancementOwnerSessionId !== session.id) {
      const reason = "enhanceBusy";
      session.enhance = { active: false, requestedMode: resolved.state.requestedMode, profile: summary.profile, degradedReason: reason };
      session.errorCode = "enhanceDegraded";
      await registerWithoutEnhancement(runner);
      return { ok: false, reason };
    }
    session.continuousEnhanceTemplate = template;
    session.continuousEnhancePlan = summary.plan ?? template;
    session.enhancementCapabilities = resolved.capabilities;
    setEnhancementOwner(session.id);
    runner.enhancePlan = session.continuousEnhancePlan;
    // 换档回滚要靠这两个字段才知道"当前这条流是按什么登记的"。
    runner.enhanceTemplate = template;
    runner.enhanceOverrides = null;
    runner.enhanceStartedAt = now();
    runner.enhanceSamples = [];
    runner.enhanceFailures = 0;
    session.enhance = idleEnhanceState(session, { requestedMode: resolved.state.requestedMode, summary });
    delete session.errorCode;
    return { ok: true };
  };

  /**
   * 挂机增强降级：先按阶梯降档，仍不行再退回**无增强连续流**（挂机必须能继续播）。
   * 每一次都从观众当前位置重开流；降级本身不算播放失败，也不写退避。
   */
  const applyIdleEnhancementFallback = async (session, reason) => {
    const runner = session.continuous;
    if (!runner || !session.continuousEnhancePlan) return { ok: false, reason: "当前没有增强中的挂机流" };
    let plan = session.continuousEnhancePlan;
    const attempts = [...(session.enhance?.attempts ?? [])];
    let lastReason = reason;
    for (let step = 0; step < 4; step += 1) {
      const next = nextCastEnhancementPlan(plan, lastReason, session.enhancementCapabilities);
      attempts.push({ encoder: plan.encoder, targetHeight: plan.targetHeight, reason: lastReason });
      if (!next) break;
      plan = next;
      session.enhance = {
        ...session.enhance,
        active: true,
        targetWidth: next.targetWidth,
        targetHeight: next.targetHeight,
        encoder: next.encoder,
        degradedReason: lastReason,
        attempts,
      };
      const applied = await runner.applyEnhance(next, idleResumePoint(runner));
      if (applied.ok) {
        session.continuousEnhancePlan = applied.plan ?? next;
        session.continuousEnhanceTemplate = next;
        session.enhance = {
          ...idleEnhanceState(session, { requestedMode: session.enhance.requestedMode, summary: applied }),
          degradedReason: lastReason,
          attempts,
        };
        session.errorCode = "enhanceDegraded";
        return { ok: true, index: applied.index };
      }
      lastReason = applied.reason === "deviceRejected" ? "deviceRejected" : "transcodeFailed";
    }
    const fallback = await runner.applyEnhance(null, idleResumePoint(runner));
    releaseEnhancement(session);
    session.continuousEnhancePlan = null;
    session.continuousEnhanceTemplate = null;
    session.enhance = { ...session.enhance, active: false, degradedReason: lastReason, attempts };
    session.errorCode = "enhanceDegraded";
    if (!fallback.ok) {
      session.state = "error";
      return { ok: false, reason: fallback.reason };
    }
    session.continuousReason = `已切回无增强连续流（${enhancementFailureMessage(lastReason)}）`;
    return { ok: true, index: fallback.index };
  };

  const scheduleIdleEnhancementDegrade = (session, reason) => {
    if (session.enhancementDegradePending || !session.continuousEnhancePlan || !sessions.has(session.id)) return;
    session.enhancementDegradePending = true;
    void enqueue(session, async () => {
      if (!session.continuousEnhancePlan || !sessions.has(session.id)) return;
      await applyIdleEnhancementFallback(session, reason);
    }).catch(() => {
      releaseEnhancement(session);
      session.enhance = { ...session.enhance, active: false, degradedReason: reason };
      session.state = "error";
      session.errorCode = "enhanceDegraded";
    }).finally(() => {
      session.enhancementDegradePending = false;
    });
  };

  /**
   * 挂机会话的服务端收尾（电视已经不可用，不再向它发 Stop）：清心跳、撤媒体 token、
   * 收掉在播批次/预取/宽限期里的旧媒体，最后从会话表里删掉。
   *
   * 不删的话，这条"其实已经不在播"的会话会一直占着设备：同一台电视再投只会拿到 deviceBusy，
   * 用户必须自己去后台任务里手动断开（AGENTS.md 里"报 deviceBusy 必须留断开入口"的另一半——
   * 电视都失联了，服务端应当自己收干净）。
   */
  const closeIdleSession = async (session, reason) => {
    if (!sessions.has(session.id)) return;
    stopIdleTimer(session);
    sessions.delete(session.id);
    releaseEnhancement(session);
    gateway.revoke(session.tokenId);
    session.state = "disconnected";
    session.endedReason = reason;
    session.lastUpdatedAt = now();
    await session.continuous?.shutdown?.().catch(() => undefined);
    await session.continuous?.stream?.close?.().catch(() => undefined);
  };

  /** 同步版本的收尾（会话表先释放掉设备，底层流的关闭放后台）；供看门狗与清单使用。 */
  const reapSession = (session, reason) => {
    if (!sessions.has(session.id)) return;
    stopIdleTimer(session);
    sessions.delete(session.id);
    releaseEnhancement(session);
    gateway.revoke(session.tokenId);
    session.state = "disconnected";
    session.endedReason = reason;
    session.lastUpdatedAt = now();
    void session.continuous?.shutdown?.().catch(() => undefined);
    void session.continuous?.stream?.close?.().catch(() => undefined);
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
  const isSessionUnreachable = async (session, failureThreshold = idleStatusFailureCount) => {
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
      await closeIdleSession(session, "投屏会话已失联，服务端自动收尾").catch(() => undefined);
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
      // 挡路的会话如果已经联系不上，先由服务端收掉再判断：否则页面关了以后这台电视再也投不上。
      // 这里只探一次就判定：既然它已经超过保留时间没人联系、现在又探不通，两个独立信号够了
      // （看门狗那条路径仍按普通投屏的连续失败口径计数，避免网络抖动误杀）。
      const busySessions = [...sessions.values()].filter((active) => active.device.id === device.id && (idleItems || active.idle));
      for (const blocking of busySessions) {
        if (await isSessionUnreachable(blocking, 1)) {
          await closeIdleSession(blocking, "投屏会话已失联，服务端自动收尾").catch(() => undefined);
        }
      }
      if ([...sessions.values()].some((active) => active.device.id === device.id && (idleItems || active.idle))) throw new CastServiceError(409, "deviceBusy", "该设备已有投屏会话，请先停止原投屏。");
      const currentTime = Math.max(0, Number(payload?.currentTime) || 0);
      const playbackRate = Number(payload?.playbackRate ?? 1);
      if (!Number.isFinite(playbackRate) || playbackRate < 0.25 || playbackRate > 4) {
        throw new CastServiceError(400, "internalError", "倍速值无效。");
      }
      const source = await resolveSource(payload ?? {});
      const sessionId = randomUUID();
      const enhanceMode = requestedEnhancementMode(payload?.enhance);
      // 普通投屏走单个文件的档位解析；挂机的档位要等"能不能走连续流"确定后再解析。
      let resolvedEnhancement = idleItems
        ? { plan: null, state: { active: false, requestedMode: "off" }, mediaProbe: null }
        : await resolveEnhancement({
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
      // 挂机增强：只有连续流能承载（整条流一种编码，换段在流内完成）。
      // 逐段回退路径的成立前提就是"缺路径/缺 FFmpeg"，而增强对这些条件是同一份依赖，
      // 且逐段增强每段都要重启 Vulkan+FFmpeg（>1s 黑屏），与挂机的连续性直接冲突。
      let idleEnhancement = null;
      if (idleItems) {
        if (enhanceMode === "off") {
          idleEnhancement = { template: null, state: { active: false, requestedMode: "off" } };
        } else if (!continuous) {
          idleEnhancement = {
            template: null,
            state: { active: false, requestedMode: enhanceMode, degradedReason: "idleContinuousRequired" },
          };
        } else {
          idleEnhancement = await resolveContinuousEnhancement({
            sessionId,
            mode: enhanceMode,
            mediaMode: payload?.mediaMode,
            deviceProfile: normalizedDeviceEnhancementProfile(payload?.enhance?.deviceProfile),
          });
        }
      }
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
        enhancementCapabilities: resolvedEnhancement.capabilities ?? null,
        enhance: idleItems ? idleEnhancement.state : resolvedEnhancement.state,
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
        // 增强没生效时必须给客户端一个明确原因，而不是静默直投。
        ...(idleItems
          ? (enhanceMode !== "off" && !idleEnhancement.state.active ? { errorCode: "enhanceDegraded" } : {})
          : (enhanceMode !== "off" && !resolvedEnhancement.plan ? { errorCode: "enhanceDegraded" } : {})),
      };
      sessions.set(session.id, session);
      // 有会话在跑才需要看门狗：页面关了以后由它替客户端发现"电视已经联系不上"。
      ensureSessionWatchdog();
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
          session.continuousReason = "正在后台准备首批投屏片段";
          session.idle = { state: continuousIdleState(session) };
          const startContinuousSession = async () => {
          // 整条队列的增强口径（含队列定档）在这一步定型：一条 MPEG-TS 只能有一种编码与分辨率。
          await enqueue(session, () => runner.stream.plan(continuousItems, { enhance: idleEnhancement.template }));
          runner.preparedSegments = (runner.stream.status?.() ?? []).filter((entry) => entry.state === "ready").length;
          session.idle.state = continuousIdleState(session);
          if (idleEnhancement.template) {
            await enqueue(session, () => activateContinuousEnhancement(session, runner, idleEnhancement));
          }
          let started = await enqueue(session, () => runner.run(idleIndex));
          if (!started.ok && session.continuousEnhancePlan) {
            // 增强流被设备拒绝（4K HEVC in MPEG-TS）是已知风险：先按阶梯降级再来一次，
            // 而不是把"这台电视放不了增强流"报成"投屏失败"。
            const retried = await enqueue(session, () => applyIdleEnhancementFallback(session, "deviceRejected"));
            started = retried?.ok ? { ok: true, index: retried.index } : started;
          }
          if (!started.ok) {
            await runner.stop?.().catch(() => undefined);
            throw new CastServiceError(502, "mediaUnsupported", `连续投屏起流失败：${started.reason}`);
          }
          session.continuousReason = continuousReasonText(runner);
          if (payload?.autoplay === false) await enqueue(session, () => transport.pause()).catch(() => undefined);
          session.idle = { state: continuousIdleState(session) };
          session.idleTimer = setInterval(() => {
            if (session.idlePolling) return;
            session.idlePolling = true;
            void enqueue(session, async () => {
              gateway.extend(session.tokenId);
              // 电视读不到状态（SOAP 超时/拒绝：多半是它已经掉出投屏、退出播放器或掉线）：
              // 以前这里整段吞掉，会话会一直显示"正在投屏"，用户既看不到断开，也没法重投
              // （会话还在，同一台电视会被 deviceBusy 挡住）。
              let transportState;
              let position;
              try {
                transportState = await transport.getStatus();
                position = await transport.getPosition();
              } catch (error) {
                runner.statusFailures += 1;
                runner.unreachableSince ??= now();
                const detail = error instanceof Error ? error.message : "无法读取电视状态";
                if (runner.statusFailures === idleStatusFailureCount) {
                  session.state = "disconnected";
                  runner.notice(session.title, `电视已失联（连续 ${runner.statusFailures} 次读不到状态）：${detail}`);
                }
                const silentSeconds = Math.round((now() - runner.unreachableSince) / 1000);
                if (now() - runner.unreachableSince >= idleUnreachableStopMs) {
                  await closeIdleSession(session, `电视已失联 ${silentSeconds} 秒，挂机投屏已停止`);
                  return;
                }
                session.idle.state = continuousIdleState(session);
                return;
              }
              if (runner.statusFailures) {
                runner.statusFailures = 0;
                runner.unreachableSince = null;
              }
              const status = mapTransportState(transportState);
              session.state = session.pausedByUser ? "paused" : status;
              // 刚换过流时电视可能还在报上一条流的位置：位置明显超前就忽略，
              // 否则会被误判成"已到队列末尾"而反复回绕。
              const reported = Math.max(0, position.currentTime);
              const clockTime = now();
              const playing = transportState === "PLAYING" && !session.pausedByUser && !runner.pausedForFailures;
              const clockDelta = playing && runner.positionClockPlaying ? Math.max(0, (clockTime - runner.positionClockAt) / 1000) : 0;
              runner.positionClockAt = clockTime;
              runner.positionClockPlaying = playing;
              const staleGraceMs = now() - runner.streamStartedAt;
              // 提前换棒后有些电视要好几秒才报新媒体的位置，这期间报的仍是上一条流的片尾位置；
              // 若照那个读数判定，会被当成"新批次也播完了"而连着往下换批次，所以片尾附近的旧读数多忽略一会儿。
              const staleNearStreamEnd = runner.timeline.totalSeconds > 0
                && reported >= runner.timeline.totalSeconds - boundarySwitchLeadSeconds;
              const settling = runner.awaitingStreamRestart && reported > 5
                && (staleGraceMs < 5000 || (staleNearStreamEnd && staleGraceMs < streamRestartGraceMs));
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
              // 增强指标（已就绪段数/队列段数/运行时长）每次心跳刷新：界面上的数字必须来自真实状态。
              refreshContinuousEnhanceMetrics(session);
              // 起播超时：电视确实来拉过增强流，却在宽限期内报 STOPPED/无媒体且从未回报过进度，
              // 多半是不接受这条流（4K HEVC in MPEG-TS）：按设备拒绝降级，而不是一直空转。
              if (session.continuousEnhancePlan && runner.streamOpened && !runner.hasReportedPosition
                && session.state === "disconnected" && now() >= session.startupDeadline) {
                scheduleIdleEnhancementDegrade(session, "deviceRejected");
              }
              // 连续流被 ffmpeg 中断（列表里的文件读不到、码流拼接失败……）：如实记一条，
              // 别让电视端只剩"无法播放这一段的格式"这种猜出来的原因。
              for (const failure of runner.stream.takeStreamErrors?.() ?? []) {
                runner.streamFailed = true;
                runner.notice(runner.items[failure.index]?.title ?? `第 ${failure.index + 1} 段`, `连续流中断：${failure.detail}`);
              }
              // 一条流播到尽头前的处理。两件事按顺序做：
              // 1. 预取下一批（封装要花时间，等电视播到片尾再动手就来不及了）；
              // 2. 预取就绪时**提前**换棒，让电视始终看不到文件结束（换批黑屏的根因）。
              // 尽头常常是"后面那段还没切好/还在转码"：没就绪就等，等到了自然就换。
              const remainingSeconds = runner.timeline.totalSeconds - runner.streamPosition;
              runner.ensurePrefetch();
              // 预取已经在做（哪怕还没封装完）也按"提前换棒"的口径走：切换时会等它落地。
              const prefetchPending = Boolean(runner.prefetch);
              const next = runner.nextStreamTarget();
              const switchLead = prefetchPending ? boundarySwitchLeadSeconds : 2;
              if (!session.pausedByUser && !runner.pausedForFailures && !runner.recovering
                && now() - runner.switchAt >= 5000
                && runner.timeline.totalSeconds > 0
                && remainingSeconds <= switchLead
                && runner.streamPosition > 1
                && (prefetchPending || next.ready)) {
                runner.recovering = true;
                try { await runner.advanceStream(); } finally { runner.recovering = false; }
              }
              // 电视已经播完这一批、下一批还没就绪：界面要说"正在准备下一段"，
              // 既不能说"正在投屏"（电视那边已经停了），也不能说"电视已断开"（电视是好的）。
              const atStreamEnd = runner.timeline.totalSeconds > 0
                && runner.streamPosition >= runner.timeline.totalSeconds - boundarySwitchLeadSeconds;
              runner.waitingForNextBatch = !session.pausedByUser && !runner.pausedForFailures
                && atStreamEnd && !prefetchPending && !runner.nextStreamTarget().ready;
              await runner.watch(runner.streamPosition);
              session.idle.state = continuousIdleState(session);
              session.lastUpdatedAt = Date.now();
            }).catch(() => undefined).finally(() => { session.idlePolling = false; });
          }, options.idlePollMs ?? 750);
          session.idleTimer.unref?.();
          };
          const handleContinuousStartFailure = async (error) => {
            if (!sessions.has(session.id)) return;
            const detail = error instanceof Error ? error.message : "设备无法播放连续流";
            session.state = "error";
            session.errorCode = "mediaUnsupported";
            session.continuousReason = `首批准备失败：${detail}`;
            runner.notice(session.title, session.continuousReason);
            session.idle.state = continuousIdleState(session);
            session.lastUpdatedAt = now();
            releaseEnhancement(session);
            gateway.revoke(session.tokenId);
            await runner.shutdown?.().catch(() => undefined);
            await runner.stream.close?.().catch(() => undefined);
          };
          // 生产连续流需要先切首段、再封装带索引 MP4；这可能耗时一分钟，不能让创建接口一直挂起。
          // 会话先返回给客户端，准备工作留在服务端队列中推进，界面即可显示真实进度并允许停止。
          if (typeof runner.stream.prepareMedia === "function") {
            void startContinuousSession().catch(handleContinuousStartFailure);
          } else {
            await startContinuousSession();
          }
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
      if (session.idle) {
        // 连续流的首批切段/封装在 session.queue 中运行；读取状态不能跟着等，否则前端仍会卡一分钟。
        if (!(session.continuous && session.state === "connecting")) await session.queue.catch(() => undefined);
        return publicSession(session);
      }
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
        if (session.continuous && command === "setEnhancement") {
          const mode = requestedEnhancementMode(payload?.mode);
          if (mode !== payload?.mode) throw new CastServiceError(400, "enhanceUnsupported", "投屏增强档位无效。");
          const resume = idleResumePoint(session.continuous);
          if (mode === "off") {
            // 本来就没有在增强（从未开启，或已经降到无增强）：只对齐状态，不做一次无谓的换流
            // ——换流对电视就是一次重新 SetURI 的黑屏。
            if (!session.continuousEnhancePlan) {
              session.continuousEnhanceTemplate = null;
              releaseEnhancement(session);
              session.enhance = { active: false, requestedMode: "off" };
              session.continuousReason = continuousReasonText(session.continuous);
              delete session.errorCode;
              session.idle.state = continuousIdleState(session);
              session.lastUpdatedAt = Date.now();
              return;
            }
            const stopped = await session.continuous.applyEnhance(null, resume);
            if (!stopped.ok) throw new CastServiceError(502, "mediaUnsupported", `关闭增强后重开连续流失败：${stopped.reason}`);
            session.continuousEnhancePlan = null;
            session.continuousEnhanceTemplate = null;
            releaseEnhancement(session);
            session.enhance = { active: false, requestedMode: "off" };
            session.continuousReason = continuousReasonText(session.continuous);
            delete session.errorCode;
            session.idle.state = continuousIdleState(session);
            session.lastUpdatedAt = Date.now();
            return;
          }
          const previous = {
            plan: session.continuousEnhancePlan,
            template: session.continuousEnhanceTemplate,
            state: session.enhance,
            reason: session.continuousReason,
          };
          const resolved = await resolveContinuousEnhancement({
            sessionId: session.id,
            mode,
            mediaMode: session.mediaMode,
            deviceProfile: session.deviceEnhancementProfile,
          });
          if (!resolved.template) {
            throw new CastServiceError(
              409,
              enhancementFailureCode(resolved.state.degradedReason),
              enhancementFailureMessage(resolved.state.degradedReason),
            );
          }
          // 改成同一档、且当前确实在增强：不动流（换档对电视就是一次黑屏）。
          // 已降级的会话不算"同一档"：用户重新点一次就是想重试高一档。
          if (session.enhance?.active && previous.template
            && previous.template.profile === resolved.template.profile
            && previous.template.encoder === resolved.template.encoder
            && previous.template.targetHeight === resolved.template.targetHeight
            && previous.template.shaderPath === resolved.template.shaderPath) {
            session.enhance = { ...session.enhance, requestedMode: mode };
            session.idle.state = continuousIdleState(session);
            session.lastUpdatedAt = Date.now();
            return;
          }
          // 租约在这里同步认领：resolveContinuousEnhancement 里隔着能力探测/着色器准备的 await，
          // 那期间别的会话可能已经把显卡租约拿走（单路增强是硬约束）。
          if (enhancementOwnerSessionId && enhancementOwnerSessionId !== session.id) {
            throw new CastServiceError(409, enhancementFailureCode("enhanceBusy"), enhancementFailureMessage("enhanceBusy"));
          }
          setEnhancementOwner(session.id);
          const applied = await session.continuous.applyEnhance(resolved.template, resume);
          if (!applied.ok) {
            // 新档起不来：必须恢复旧档继续播，不能留下"设置显示已开启、电视已停播"的半状态。
            if (previous.template) {
              const restored = await session.continuous.applyEnhance(previous.template, idleResumePoint(session.continuous));
              if (!restored.ok) {
                releaseEnhancement(session);
                session.state = "error";
                throw new CastServiceError(502, "mediaUnsupported", `切换增强失败，且无法恢复原档：${restored.reason}`);
              }
              session.continuousEnhancePlan = previous.plan;
              session.continuousEnhanceTemplate = previous.template;
              session.enhance = previous.state;
              session.continuousReason = previous.reason;
              throw new CastServiceError(
                409,
                enhancementFailureCode(applied.reason),
                `切换增强失败，已恢复原档：${enhancementFailureMessage(applied.reason)}`,
              );
            }
            releaseEnhancement(session);
            session.enhance = { active: false, requestedMode: mode, degradedReason: applied.reason };
            throw new CastServiceError(409, enhancementFailureCode(applied.reason), enhancementFailureMessage(applied.reason));
          }
          session.continuousEnhancePlan = applied.plan ?? previous.plan;
          session.continuousEnhanceTemplate = resolved.template;
          session.enhancementCapabilities = resolved.capabilities;
          session.enhance = idleEnhanceState(session, { requestedMode: mode, summary: applied });
          delete session.errorCode;
          session.idle.state = continuousIdleState(session);
          session.lastUpdatedAt = Date.now();
          return;
        }
        if (session.idle && command === "setEnhancement") {
          // 逐段回退投屏：增强对该路径没有可用实现，如实给出原因而不是假装支持。
          throw new CastServiceError(409, "enhanceUnsupported", enhancementFailureMessage("idleContinuousRequired"));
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
      if (session.continuous && session.state === "connecting") {
        // 首批仍在切段时还没有可靠的电视媒体可停；先撤会话并关闭切段器，不能排队等准备完成。
        sessions.delete(id);
        releaseEnhancement(session);
        gateway.revoke(session.tokenId);
        await session.continuous.shutdown?.().catch(() => undefined);
        await session.continuous.stream?.close?.().catch(() => undefined);
        return { ok: true, remoteStopConfirmed: true };
      }
      let remoteStopConfirmed = true;
      await enqueue(session, () => session.transport.stop()).catch(() => {
        remoteStopConfirmed = false;
      });
      sessions.delete(id);
      releaseEnhancement(session);
      gateway.revoke(session.tokenId);
      // 连续流是懒起的：电视可能还没来拉流，revoke 停不到它，必须显式收一次。
      // shutdown 一起收掉在播批次、预取批次与宽限期里等着的旧媒体（预取会留下临时目录）。
      await session.continuous?.shutdown?.().catch(() => undefined);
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
      if (sessionWatchdogTimer) clearInterval(sessionWatchdogTimer);
      sessionWatchdogTimer = null;
      sessions.forEach(stopIdleTimer);
      await Promise.allSettled(Array.from(sessions.values()).map((session) => enqueue(session, () => session.transport.stop())));
      await Promise.allSettled(Array.from(sessions.values()).map((session) => session.continuous?.shutdown?.()));
      await Promise.allSettled(Array.from(sessions.values()).map((session) => session.continuous?.stream?.close?.()));
      sessions.clear();
      setEnhancementOwner(null);
      await gateway.close();
    },
  };
}
