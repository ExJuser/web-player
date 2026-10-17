/**
 * 画中画在"后台任务"里的呈现口径。
 *
 * 浏览器画中画和投屏一样属于"画面已经搬走"：离开播放器视图后画面还在小窗里活着，
 * 而后台任务卡片是首页侧栏与顶栏浮层共用的、唯一跨视图的状态清单。
 * 标题、状态、进度必须能被单测覆盖，且"暂停"与"播完"不能混成一句话。
 */
export type PictureInPictureTaskInfo = {
  /** 小窗里的影片名（去扩展名，与投屏行同一口径）。 */
  videoName: string;
  /**
   * 播放器视图是不是当前正看着的这一屏。
   * 画面本来就在眼前时不再给"返回播放器"按钮，避免出现一个点了没变化的入口。
   */
  isPlayerViewVisible: boolean;
  /**
   * 是定制小窗还是浏览器原生小窗。
   *
   * 两种小窗的能力不一样（定制小窗里能拖进度、切上/下一集），任务行必须说清是哪一个，
   * 否则用户会按"定制小窗"的说法去找原生小窗里根本没有的按钮。
   */
  mode?: "document" | "native";
  /**
   * 定制小窗是否已收成置顶细条。
   * 画面虽然隐藏了，音频仍在继续；任务行必须说清这一点，否则用户会以为播放已经停了。
   */
  isMinimized?: boolean;
};

export type PictureInPictureTaskRow = {
  id: string;
  title: string;
  kindLabel: string;
  statusText: string;
  meta: string;
  percent: number | null;
};

export const pictureInPictureTaskId = "picture-in-picture";

/** 播放进度贴近片尾时视为已播完：小窗停在片尾不能还报"正在播放"。 */
const endedToleranceSeconds = 0.5;

export function describePictureInPictureTaskRow(input: {
  videoName: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  formatTime: (seconds: number) => string;
  /** 小窗实现方式；缺省按浏览器原生小窗口径展示。 */
  mode?: "document" | "native";
  /** 定制小窗是否已最小化成置顶细条。 */
  isMinimized?: boolean;
}): PictureInPictureTaskRow {
  const title = input.videoName.trim() || "当前影片";
  const currentTime = Number.isFinite(input.currentTime) ? Math.max(0, input.currentTime) : 0;
  const hasDuration = Number.isFinite(input.duration) && input.duration > 0;
  const isEnded = hasDuration && currentTime >= input.duration - endedToleranceSeconds;
  const statusText = isEnded
    ? "画中画已播放结束"
    : input.isMinimized
      // 最小化藏的是画面，不是播放：还在出声时不能说成"已暂停"。
      ? (input.isPlaying ? "画中画已最小化，音频继续" : "画中画已最小化，已暂停")
      : input.isPlaying
        ? "正在画中画播放"
        : "画中画已暂停";
  const percent = hasDuration
    ? Math.min(100, Math.max(0, Math.round((currentTime / input.duration) * 100)))
    : null;
  return {
    id: pictureInPictureTaskId,
    title,
    kindLabel: "画中画",
    statusText,
    meta: [
      input.mode === "document" ? "画中画 · 定制小窗" : "画中画 · 浏览器小窗",
      input.isMinimized ? "小窗已最小化" : "",
      // 时长未知时不给时间与进度：编出来的 0% 比留白更容易误解。
      hasDuration ? `${input.formatTime(currentTime)} / ${input.formatTime(input.duration)}` : "",
      isEnded ? "画面停在片尾" : "",
    ].filter(Boolean).join(" · "),
    percent,
  };
}
