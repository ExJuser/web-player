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
  id: string;
  protocol: CastProtocol;
  state: CastSessionState;
  deviceId: string | null;
  deviceName: string;
  videoId: string;
  currentTime: number;
  duration: number;
  volume: number | null;
  playbackRate: number;
  playbackRateMode?: "device" | "server";
  canSeek: boolean;
  canPause: boolean;
  canSetVolume: boolean;
  canSetPlaybackRate: boolean;
  lastUpdatedAt: number;
  errorCode?: CastErrorCode;
};

export type CastDiscoveryResponse = {
  devices: CastDevice[];
  scannedAt: number;
};

export type StartDlnaCastRequest = {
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
};

export type CastMediaToken = {
  id: string;
  url: string;
  contentType: string;
  expiresAt: number;
};
