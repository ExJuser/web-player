/**
 * 播放器画面区常驻提示（投屏 / 画中画）的文案口径。
 *
 * 浏览器原生画中画只在视频元素的位置留一块很粗糙的占位，投屏时原来的提示也只有一行标题。
 * 两处都换成同一张提示卡：图标 + 标题 + 影片名 + 说明，文案必须是当前真实状态。
 */
export type PlayerStageNoticeContent = {
  /** 主标题，例如"正在画中画播放"。 */
  title: string;
  /** 副标题位：当前影片名，作用等同参考稿里的设备编号，用来确认"是哪一部"。 */
  meta: string;
  /** 一句话说明现在发生了什么、要去哪里操作。 */
  detail: string;
  /** 提示卡上的操作按钮文案；为空表示只提示不给按钮。 */
  actionLabel: string;
};

export function describePictureInPictureNotice(input: {
  videoName: string;
  isPlaying: boolean;
  isDanmakuVisible: boolean;
  /**
   * 小窗是"定制"还是"浏览器原生"。
   * 两种小窗的能力不同（定制小窗里有进度条、倍速和上/下一集），提示卡必须说清是哪一个，
   * 否则用户会照着一句话去小窗里找主窗口才有的按钮。缺省按原生画中画的口径描述。
   */
  modeLabel?: string;
}): PlayerStageNoticeContent {
  // 暂停时还说"正在播放"就是撒谎，标题必须跟随真实播放状态。
  // 文案里绝不能出现 undefined：调用方漏传时退回一个通用的说法。
  const modeLabel = input.modeLabel?.trim() || "独立的画中画窗口";
  const detail = input.isDanmakuVisible
    ? `画面在${modeLabel}里播放，进度、字幕和音量跟这里同步；弹幕只在播放器画面里显示。`
    : `画面在${modeLabel}里播放，进度、字幕和音量跟这里同步。`;
  return {
    title: input.isPlaying ? "正在画中画播放" : "画中画已暂停",
    meta: input.videoName,
    detail,
    actionLabel: "退出画中画",
  };
}

export function describeCastNotice(input: { deviceName: string; videoName: string }): PlayerStageNoticeContent {
  const deviceName = input.deviceName.trim();
  return {
    title: deviceName ? `正在投屏到 ${deviceName}` : "正在投屏中",
    meta: input.videoName,
    detail: deviceName
      ? `画面正在 ${deviceName} 上播放，本机已暂停以免重复出声；可在播放器下方的投屏面板里停止。`
      : "画面正在电视上播放，本机已暂停以免重复出声；可在播放器下方的投屏面板里停止。",
    actionLabel: "",
  };
}

/**
 * 判断当前页面里的画中画窗口是不是本播放器的 <video>。
 * 画中画元素可能是别的组件（多路播放等）放进去的，不能只看 document.pictureInPictureElement 存不存在。
 */
export function isVideoInPictureInPicture(
  ownerDocument: Pick<Document, "pictureInPictureElement"> | null | undefined,
  video: HTMLVideoElement | null | undefined,
): boolean {
  if (!ownerDocument || !video) return false;
  return ownerDocument.pictureInPictureElement === video;
}
