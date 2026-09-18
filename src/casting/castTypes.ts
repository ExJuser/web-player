export type CastProtocol = "dlna" | "native";

export type CastSessionState =
  | "connecting"
  | "casting"
  | "paused"
  | "stopping"
  | "disconnected"
  | "error";

export type CastErrorCode =
  | "unsupportedBrowser"
  | "noServerPath"
  | "noNetworkInterface"
  | "gatewayPortInUse"
  | "firewallBlocked"
  | "deviceNotFound"
  | "deviceBusy"
  | "mediaUnsupported"
  | "seekUnsupported"
  | "playbackRateUnsupported"
  | "enhanceUnsupported"
  | "noGpuEnhancement"
  | "enhanceDegraded"
  | "connectionTimeout"
  | "remoteDisconnected"
  | "mediaMissing"
  | "internalError";

export type CastDevice = {
  id: string;
  name: string;
  modelName: string;
  address: string;
  expiresAt: number;
  capabilities: {
    pause: boolean;
    seek: boolean;
    volume: boolean;
  };
};

export type CastSession = {
  /** `continuous` = 单流连播：电视只换一次 URI，换段发生在服务端拼好的流内部。 */
  idle?: { index: number; round: number; elapsed: number; paused: boolean; failureCount: number; consecutiveFailures: number; completedKeys: string[]; failures: Array<{ title: string; reason: string; at: number }>; continuous?: boolean; waitingForNextBatch?: boolean; preparedSegments?: number; plannedSegments?: number; preparingSegmentSeconds?: number };
  /** 连续流模式或回退原因的一句话说明，用于挂机界面显示"为什么这样投"。 */
  continuousReason?: string;
  id: string;
  protocol: CastProtocol;
  state: CastSessionState;
  deviceId: string | null;
  deviceName: string;
  videoId: string;
  /** 服务端会话带影片名；浏览器原生投屏会话只在本机视频元素上播，标题由界面另给。 */
  title?: string;
  currentTime: number;
  duration: number;
  volume: number | null;
  playbackRate: number;
  playbackRateMode?: "device" | "server";
  enhance?: {
    active: boolean;
    requestedMode: CastEnhancementMode;
    profile?: "anime" | "general";
    targetWidth?: number;
    targetHeight?: number;
    encoder?: "hevc" | "h264";
    speed?: number;
    /** FFmpeg 输出码率，单位 Mbps；不是链路可用带宽。 */
    bitrate?: number;
    /** 挂机口径：最近一次增强切段的墙钟耗时（秒）。 */
    segmentSeconds?: number;
    /** 挂机口径：当前档下已切好的段数（分子）。 */
    preparedSegments?: number;
    /** 挂机口径：本会话登记的队列段数（含被排除的段，用于说明"可增强多少"）。 */
    plannedSegments?: number;
    /** 队列里因为色彩管线不安全（HDR/10-bit）被排除的段数。 */
    ineligibleSegments?: number;
    /** 挂机口径：可以进入增强流的段数（"已备 N/M"的分母，排除掉的段不算）。 */
    eligibleSegments?: number;
    elapsedSeconds?: number;
    degradedReason?: string;
    attempts?: Array<{
      encoder: "hevc" | "h264";
      targetHeight: number;
      reason: string;
    }>;
  };
  canSeek: boolean;
  canPause: boolean;
  canSetVolume: boolean;
  canSetPlaybackRate: boolean;
  /** 会话建立时间：服务端投屏会话才有；界面重开后用来区分"刚建的"和"上次异常中断留下的"。 */
  startedAt?: number;
  lastUpdatedAt: number;
  errorCode?: CastErrorCode;
};

export type CastEnhancementMode = "off" | "auto" | "anime" | "general";

export type CastDeviceEnhancementProfile = {
  hevc2160?: boolean;
  h2642160?: boolean;
  hevc1440?: boolean;
  h2641440?: boolean;
  transcodedMpegTs?: boolean;
  failureReasons?: Partial<Record<"hevc2160" | "h2642160" | "hevc1440" | "h2641440" | "transcodedMpegTs", string>>;
  checkedAt: number;
};

export type CastDiscoveryResponse = {
  devices: CastDevice[];
  scannedAt: number;
};

export type CastEnhancementCapabilities = {
  available: boolean;
  vulkan: boolean;
  encoders: { hevc: boolean; h264: boolean };
  profiles: Record<"anime" | "general", { available: boolean; shader: boolean }>;
  reason: string | null;
};

export type StartDlnaCastRequest = {
  idleQueue?: Array<{ videoId: string; rootId: string; relativePath: string; title: string; startTime: number; endTime: number; duration: number; sourceChoice: "original" | "compatible" }>;
  idleIndex?: number;
  protocol: "dlna";
  deviceId: string;
  videoId: string;
  title: string;
  rootId: string;
  relativePath: string;
  sourceChoice: "compatible" | "original";
  duration: number;
  currentTime: number;
  playbackRate: number;
  autoplay: boolean;
  mediaMode?: "anime" | "general";
  enhance?: { mode: CastEnhancementMode; deviceProfile?: CastDeviceEnhancementProfile | null };
};

export type CastMediaToken = {
  id: string;
  url: string;
  contentType: string;
  expiresAt: number;
};
