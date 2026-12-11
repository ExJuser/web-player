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
 * 「浏览器到底有没有解出画面」的判定：有视频轨，却一直给不出画面尺寸。
 *
 * 这是第三个口径，专治前两个都盖不住的文件。实测（headless Chrome 154）播
 * mpeg4 / MPEG-4 Part 2 的 MP4：`error === null`、`readyState === 4`、`paused === false`、
 * 时间在走、`videoWidth === 0`、`totalVideoFrames === 0`——它只是把解不开的视频轨丢掉、
 * 照常放音频。于是"容器不解封装"与"媒体元素报错"两个条件都不成立，
 * 用户看到的是**有声黑屏、一句话都没有**。
 *
 * 两个事实缺一不可：
 * - 服务端 ffprobe 说这个文件**有**视频轨（`probedVideoCodec` 存在）——排除纯音频文件；
 * - 画面元素已经拿到数据（`readyState >= HAVE_CURRENT_DATA`）却仍是 `videoWidth === 0`
 *   ——浏览器根本没解出画面尺寸。
 * 这是拿引擎实测说话、不按扩展名猜，任何这个内核解不开的编码都盖得住。
 */
export function isVideoTrackUndecoded(input: {
  readyState: number;
  videoWidth: number;
  /** 服务端 ffprobe 报出的视频编码；为空表示"没有视频轨，或者还没探测"。 */
  probedVideoCodec?: string | null;
}): boolean {
  if (!input.probedVideoCodec) return false;
  // HAVE_CURRENT_DATA：到这里解码器存不存在、画面尺寸是多少都已经确定了。
  if (!(input.readyState >= 2)) return false;
  return !(input.videoWidth > 0);
}

/**
 * 画面区中央的"这个文件浏览器播不了"提示。
 *
 * 两种情况都给内容，且都是"画面必然是黑的"：
 * - 服务端确认容器根本不被浏览器解封装（`containerUndemuxable`，如 .flv/.avi/.wmv）；
 * - 引擎实测有视频轨却解不出画面（`videoTrackUndecoded`，见 `isVideoTrackUndecoded`）。
 *
 * 编码层面的 `unsupported`（如 HEVC、10-bit）**不能**只凭探测结果就这样断言——用户机器上有可能
 * 真的能放（硬解或系统解码器），误报一张"播不了"的大卡片比不报更糟；那种情况只在影片信息的
 * "播放兼容 / 编码"字段里如实标注，要等引擎实测（`videoTrackUndecoded`）才占用画面区。
 */
export function describeLiveHlsNotice(input: {
  videoName: string;
  status: "idle" | "starting" | "playing" | "error";
  reason?: "container-undemuxable" | "non-monotonic-pts" | "video-track-undecoded" | "media-element-error" | null;
  error?: string;
}): PlayerStageNoticeContent | null {
  if (input.status === "starting") {
    if (input.reason === "non-monotonic-pts") {
      return {
        title: "正在准备平滑播放",
        meta: input.videoName,
        detail: "检测到影片时间戳顺序异常，正在通过本机 ffmpeg 实时流平滑起播，通常需要 1~3 秒。",
        actionLabel: "",
      };
    }
    return {
      title: "正在准备实时播放",
      meta: input.videoName,
      detail: "浏览器无法直接解码此格式，正在通过本机 ffmpeg 实时转码起播，通常需要 2~5 秒。",
      actionLabel: "",
    };
  }
  if (input.status === "error") {
    return {
      title: "实时转码播放失败",
      meta: input.videoName,
      detail: input.error || "本机 ffmpeg 未能输出可播放的视频流，请检查源文件与 ffmpeg 状态后重试。",
      actionLabel: "重试实时播放",
    };
  }
  return null;
}

export function describeUnplayableMediaNotice(input: {
  videoName: string;
  containerUndemuxable: boolean;
  /** 引擎实测：ffprobe 说有视频轨，画面元素却一帧都解不出来。 */
  videoTrackUndecoded: boolean;
  /** 实时 HLS 流已接管播放时，不再显示静态"不能播放"拦截卡。 */
  isLiveHlsActive: boolean;
  detail: string;
  actionLabel: string;
}): PlayerStageNoticeContent | null {
  if (input.isLiveHlsActive) return null;
  const hasAction = Boolean(input.actionLabel);
  if (input.containerUndemuxable) {
    return {
      title: "此格式当前无法播放",
      meta: input.videoName,
      detail: input.detail || "此容器浏览器无法直接解封装；配置本机路径与 ffmpeg 后可自动实时转码播放。",
      actionLabel: hasAction ? input.actionLabel : "",
    };
  }
  if (!input.videoTrackUndecoded) return null;
  // 容器和里面的编码都读得出来，只是这个内核没有对应的解码器：画面必然是黑的，声音照常。
  return {
    title: "此影片在本机显示不出画面",
    meta: input.videoName,
    detail: input.detail || "浏览器没有解出任何画面帧，只有声音；配置本机路径与 ffmpeg 后可自动实时转码播放。",
    actionLabel: hasAction ? input.actionLabel : "",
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
  /** 有可用的补救操作时给按钮文案；为空表示只解释不给按钮。 */
  actionLabel: string;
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
    ? `可点击「${input.actionLabel}」重新尝试。`
    : "请检查文件完整性，或配置本机路径与 ffmpeg 以启用实时转码播放。";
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
 * 画中画元素可能是别处（或浏览器自己）放进来的，不能只看 document.pictureInPictureElement 存不存在。
 */
export function isVideoInPictureInPicture(
  ownerDocument: Pick<Document, "pictureInPictureElement"> | null | undefined,
  video: HTMLVideoElement | null | undefined,
): boolean {
  if (!ownerDocument || !video) return false;
  return ownerDocument.pictureInPictureElement === video;
}
