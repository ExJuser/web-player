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
  return {
    title: input.isPlaying ? "正在画中画播放" : "画中画已暂停",
    meta: input.videoName,
    detail: `画面在${modeLabel}里播放，进度、字幕和音量跟这里同步。`,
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
 * 画面区中央的"这个文件浏览器播不了"提示。
 *
 * 只在服务端确认容器根本不被浏览器解封装（`containerUndemuxable`，如 .flv/.avi/.wmv）时才给内容：
 * 这种情况画面必然是黑的，把原因和可用的补救操作放在画面中央，和投屏/画中画提示同一套卡片。
 *
 * 编码层面的 `unsupported`（如 HEVC、10-bit）**不能**这样断言——用户机器上有可能真的能放
 * （硬解或系统解码器），误报一张"播不了"的大卡片比不报更糟；那种情况只在影片信息的
 * "播放兼容 / 编码"字段里如实标注，不占用画面区。
 */
export function describeUnplayableMediaNotice(input: {
  videoName: string;
  containerUndemuxable: boolean;
  /** 已经生成过兼容 MP4 时画面能正常播，不能再盖一层"播不了"。 */
  hasCompatibleMedia: boolean;
  detail: string;
  actionLabel: string;
}): PlayerStageNoticeContent | null {
  if (!input.containerUndemuxable || input.hasCompatibleMedia) return null;
  const canRemux = Boolean(input.actionLabel);
  return {
    title: canRemux ? "此格式浏览器不能直接播放" : "此格式当前无法播放",
    meta: input.videoName,
    detail: input.detail || (canRemux
      ? "内部编码本身可播，生成兼容 MP4 只换容器、不转码。"
      : "需要先转码成 H.264 MP4 才能播放，当前版本不自动处理。"),
    actionLabel: canRemux ? input.actionLabel : "",
  };
}

/**
 * 画面元素**真的报错**之后的提示（解码失败、读不到文件、地址不可用）。
 *
 * 和 `describeUnplayableMediaNotice` 的分工必须分清：
 * 那张卡是探测层面的**预判**（ffprobe 确认容器根本不被浏览器解封装），
 * 这张卡是浏览器**实测**放不出来之后的解释。
 *
 * 编码层面的 `unsupported`（HEVC / 10-bit）依旧不在打开影片时就断言"播不了"——用户机器上可能真有
 * 硬解；但浏览器已经明确报了错，此时再沉默就只剩一块没有任何说明的黑屏，必须把实测结果说出来。
 */
export function describeMediaElementErrorNotice(input: {
  videoName: string;
  /** `HTMLMediaElement.error.code`；拿不到时传 0。 */
  errorCode: number;
  /** 无法探测等场景可给出更准确的恢复说明。 */
  detail?: string;
  /** 有可用的补救操作（如"生成兼容 MP4"）时给按钮文案；为空表示只解释不给按钮。 */
  actionLabel: string;
  /**
   * 补救操作是"只换容器"还是"重新编码"。两者对用户的代价差一个量级（转码要重跑几十分钟），
   * 不能一律写成"只换容器、不转码"——那样会和按钮上的"转码为兼容 MP4"当场自相矛盾。
   * 只在 `actionLabel` 非空时有意义；没有入口时传什么都一样。
   */
  actionMode: "remux" | "transcode";
}): PlayerStageNoticeContent {
  if (input.detail) {
    return {
      title: "此影片无法播放",
      meta: input.videoName,
      detail: input.detail,
      actionLabel: input.actionLabel,
    };
  }
  const reason = mediaElementErrorReasons[input.errorCode] ?? "浏览器没能播放这个文件，容器或编码可能不受支持。";
  const remedy = input.actionLabel
    ? input.actionMode === "transcode"
      ? `可以先${input.actionLabel}再试（要重新编码，耗时较长）。`
      : `可以先${input.actionLabel}再试（只换容器、不转码）。`
    : "需要转码成 H.264 MP4 才能播放；当前没有可用的处理入口。";
  return {
    title: "此影片无法播放",
    meta: input.videoName,
    detail: `${reason}${remedy}`,
    actionLabel: input.actionLabel,
  };
}

/** `MediaError.code` → 一句人话；未知代码由调用方兜底，这里不写 undefined。 */
const mediaElementErrorReasons: Record<number, string> = {
  1: "播放被中断，通常是文件被其他程序占用或读取被取消。",
  2: "读取影片数据失败，文件可能已被移动、删除或暂时读不到。",
  3: "浏览器解码失败：这台机器上没有能解开该视频或音频编码的解码器。",
  4: "浏览器不支持这个文件的容器或编码（HEVC、10-bit 等本机没有解码器时也是这个结果）。",
};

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
