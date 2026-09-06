export type NativeRemotePlaybackSupport = "standard" | "airplay" | "none";

type RemotePlaybackLike = EventTarget & {
  state: "connecting" | "connected" | "disconnected";
  prompt: () => Promise<void>;
  watchAvailability?: (callback: (available: boolean) => void) => Promise<number>;
  cancelWatchAvailability?: (id?: number) => Promise<void>;
};

export type NativeRemoteVideoElement = HTMLVideoElement & {
  remote?: RemotePlaybackLike;
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
};

export function getNativeRemotePlaybackSupport(video: HTMLVideoElement | null): NativeRemotePlaybackSupport {
  const candidate = video as NativeRemoteVideoElement | null;
  if (candidate?.remote?.prompt) return "standard";
  if (candidate?.webkitShowPlaybackTargetPicker) return "airplay";
  return "none";
}

export function promptNativeRemotePlayback(video: NativeRemoteVideoElement, support: NativeRemotePlaybackSupport) {
  if (support === "standard" && video.remote?.prompt) return video.remote.prompt();
  if (support === "airplay" && video.webkitShowPlaybackTargetPicker) {
    video.webkitShowPlaybackTargetPicker();
    return Promise.resolve();
  }
  return Promise.reject(new Error("当前浏览器不支持系统投屏。"));
}

export function subscribeNativeRemotePlayback(
  video: NativeRemoteVideoElement,
  support: NativeRemotePlaybackSupport,
  handlers: { onConnecting: () => void; onConnect: () => void; onDisconnect: () => void },
) {
  if (support === "standard" && video.remote) {
    video.remote.addEventListener("connecting", handlers.onConnecting);
    video.remote.addEventListener("connect", handlers.onConnect);
    video.remote.addEventListener("disconnect", handlers.onDisconnect);
    return () => {
      video.remote?.removeEventListener("connecting", handlers.onConnecting);
      video.remote?.removeEventListener("connect", handlers.onConnect);
      video.remote?.removeEventListener("disconnect", handlers.onDisconnect);
    };
  }
  if (support === "airplay") {
    const update = () => {
      if (video.webkitCurrentPlaybackTargetIsWireless) handlers.onConnect();
      else handlers.onDisconnect();
    };
    video.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", update);
    return () => video.removeEventListener("webkitcurrentplaybacktargetiswirelesschanged", update);
  }
  return () => undefined;
}
