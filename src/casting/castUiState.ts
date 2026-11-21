export function getCastDisabledReason(options: {
  castingEnabled: boolean;
  hasCurrentVideo: boolean;
  isSegmentPlaybackActive: boolean;
  hasServerMediaAccess: boolean;
}) {
  if (!options.castingEnabled) return "投屏功能已在本机配置中禁用";
  if (!options.hasCurrentVideo) return "请先选择影片";
  if (options.isSegmentPlaybackActive) return "片段连播暂不支持投屏";
  if (!options.hasServerMediaAccess) return "该媒体库需要先配置本机真实路径才能投屏";
  return "";
}

export function resolveRelativeSeekSnapshot(
  remote: { currentTime: number; duration: number } | null,
  local: { currentTime: number; duration: number },
) {
  return remote ?? local;
}

/**
 * 电视上还挂着一条界面已经失去掌控的旧投屏会话时，服务端只会回"该设备已有投屏会话"。
 * 只报这句话等于把用户锁死：必须同时指出断开入口（顶栏「后台任务」）。
 */
export function withDetachedCastHint(message: string) {
  if (!message.includes("该设备已有投屏会话")) return message;
  return `${message}可在顶栏「后台任务」里断开这条旧会话。`;
}
