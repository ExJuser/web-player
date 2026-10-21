/**
 * 后台播放（画中画跨视图存活）的判定口径。
 *
 * 使用场景：当前影片正在播，用户要回首页粘磁力链接、找下一部，或去片库/探索翻片。
 * 这些操作不该打断正在看的画面，所以画中画小窗在非播放视图里要继续存在并继续播。
 *
 * 但"离开播放器"不等于"任何视图都允许后台播放"：
 * - 多路播放会整块卸载 PlayerStage，画面必须先回主窗口；
 * - 隐私模式要求画面消失；
 * - 挂机频道会锁住本机播放，画面交给频道控制；
 * - 投屏已经把画面交给电视，再留一个小窗只会两处出声。
 */
export type BackgroundPictureInPictureContext = {
  hasCurrentVideo: boolean;
  isMultiViewOpen: boolean;
  isPrivacyMode: boolean;
  isIdleVisible: boolean;
  isCasting: boolean;
};

export function shouldKeepPictureInPictureInBackground(
  input: BackgroundPictureInPictureContext,
): boolean {
  return input.hasCurrentVideo
    && !input.isMultiViewOpen
    && !input.isPrivacyMode
    && !input.isIdleVisible
    && !input.isCasting;
}

/**
 * 离开播放器视图时要不要暂停画面。
 *
 * 画面还在画中画里播时不能暂停——用户回首页那一刻小窗就停住，正是这次要修的现象。
 * 没有画中画时保持原来的"离开即暂停"，避免首页出现一段看不见也停不掉的音频。
 */
export function shouldPauseWhenLeavingPlayer(input: {
  isPictureInPictureActive: boolean;
}): boolean {
  return !input.isPictureInPictureActive;
}
