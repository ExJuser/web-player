/**
 * 实时流式转码（HLS）的自动启用口径（唯一判定处）。
 *
 * 原则：
 * - 只有服务端本机工具可用（有本机路径 + ffmpeg/ffprobe）时才能启用；
 * - 浏览器根本不解封装的容器（containerUndemuxable，如 .wmv/.avi/.flv）打开即自动启用；
 * - 视频帧 PTS 存在倒流（nonMonotonicPts，如含 B 帧却缺失 ctts 的 MP4）打开即自动启用，
 *   通过服务端实时转码重建单调递增 PTS，避免浏览器丢弃过期帧导致明显掉帧；
 * - 编码层面 unsupported（如 HEVC / 10-bit）不预判拦截，先让浏览器试直连；
 *   只有在引擎实测解不出画面（videoTrackUndecoded）或报解码/格式错（MediaError 3/4）时自动降级启用。
 */
export type LiveHlsDecisionInput = {
  canUseServerTools: boolean;
  containerUndemuxable: boolean;
  nonMonotonicPts?: boolean;
  videoTrackUndecoded: boolean;
  mediaErrorCode: number | null;
};

export type LiveHlsTriggerReason =
  | "container-undemuxable"
  | "non-monotonic-pts"
  | "video-track-undecoded"
  | "media-element-error"
  | null;

export function resolveLiveHlsTriggerReason(input: LiveHlsDecisionInput): LiveHlsTriggerReason {
  if (!input.canUseServerTools) return null;
  if (input.containerUndemuxable) return "container-undemuxable";
  if (input.nonMonotonicPts) return "non-monotonic-pts";
  if (input.videoTrackUndecoded) return "video-track-undecoded";
  if (input.mediaErrorCode === 3 || input.mediaErrorCode === 4) return "media-element-error";
  return null;
}

export function shouldUseLiveHlsForVideo(input: LiveHlsDecisionInput): boolean {
  return resolveLiveHlsTriggerReason(input) !== null;
}
