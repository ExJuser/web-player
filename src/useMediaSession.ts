import { useEffect } from "react";

const appMediaSessionAlbum = "Web Player";

export type MediaSessionOptions = {
  /** 当前影片标题；为空表示没有正在播的影片，会话元数据要清空。 */
  title: string;
  /** 副标题位：媒体模式或所在位置，用来区分同名文件。 */
  subtitle: string;
  isPlaying: boolean;
  /** 明确播放 / 明确暂停：系统面板的 play 与 pause 是两个动作，不能都接同一个开关（会互相打架）。 */
  onPlay: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeekBackward: () => void;
  onSeekForward: () => void;
  /**
   * 浏览器把画面收进画中画时触发（用户从浏览器控件而非页面按钮发起）。
   *
   * 这是系统级媒体控制里唯一和画中画相关的钩子：没有它，用户用浏览器的"画中画"菜单
   * 把画面搬走之后，应用完全不知道，后台任务卡片也就不会出现这一行。
   */
  onEnterPictureInPicture: () => void;
};

/**
 * 只声明"这台浏览器可能有的东西"，其余交给 lib.dom 自带的 `MediaSession` / `MediaMetadata`。
 *
 * 不能直接用 lib.dom 的类型做守卫：`MediaMetadata` 在 lib.dom 里是声明（type）而不是构造函数（var），
 * `typeof MediaMetadata === "function"` 这种运行时判断在类型层面无处落脚，所以这里自己补一个构造签名。
 */
type MediaSessionHost = {
  mediaSession?: MediaSession;
  MediaMetadata?: new (init: MediaMetadataInit) => MediaMetadata;
};

/**
 * 系统级媒体控制（耳机线控、锁屏、系统媒体面板）与播放器对齐。
 *
 * 这一层不负责播放本身：它只把"当前在播什么、能不能上一集/下一集"告诉操作系统，
 * 并把系统按下的动作转回应用已有的回调。画中画的一个已知缺口也在这里补上——
 * 浏览器自己把画面收进小窗时不会走页面的按钮，只能靠 MediaSession 的
 * `enterpictureinpicture` 动作拿到通知。
 *
 * 全部调用都做了能力判断与包裹：不支持 MediaSession 的浏览器上这段逻辑完全静默，
 * 不能因为"锁屏控制"这种增强项把播放器带崩。
 */
export function useMediaSession(options: MediaSessionOptions) {
  const {
    isPlaying,
    onEnterPictureInPicture,
    onNext,
    onPause,
    onPlay,
    onPrevious,
    onSeekBackward,
    onSeekForward,
    subtitle,
    title,
  } = options;

  useEffect(() => {
    const host = navigator as Navigator & MediaSessionHost;
    const session = host.mediaSession;
    if (!session) return;

    try {
      if (!title) {
        session.metadata = null;
      } else if (typeof host.MediaMetadata === "function") {
        session.metadata = new host.MediaMetadata({
          title,
          artist: subtitle,
          album: appMediaSessionAlbum,
        });
      }
    } catch {
      // 元数据只是系统面板上的展示，失败不影响播放。
    }

    // `enterpictureinpicture` 目前还不在 lib.dom 的 `MediaSessionAction` 联合里（各浏览器已实现），
    // 支持的浏览器会正常注册，不支持的由 try/catch 单个跳过，所以这里显式放宽动作名类型。
    const handlers: Array<[string, (() => void) | null]> = [
      ["play", onPlay],
      ["pause", onPause],
      ["previoustrack", onPrevious],
      ["nexttrack", onNext],
      ["seekbackward", onSeekBackward],
      ["seekforward", onSeekForward],
      ["enterpictureinpicture", onEnterPictureInPicture],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action as MediaSessionAction, handler);
      } catch {
        // 个别动作在部分浏览器上不支持（如 enterpictureinpicture），逐个忽略即可。
      }
    }
  }, [
    onEnterPictureInPicture,
    onNext,
    onPause,
    onPlay,
    onPrevious,
    onSeekBackward,
    onSeekForward,
    subtitle,
    title,
  ]);

  useEffect(() => {
    const session = (navigator as Navigator & MediaSessionHost).mediaSession;
    if (!session) return;
    try {
      session.playbackState = title ? (isPlaying ? "playing" : "paused") : "none";
    } catch {
      // 同上：系统面板状态是增强项。
    }
  }, [isPlaying, title]);
}
