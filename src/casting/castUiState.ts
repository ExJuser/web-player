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
