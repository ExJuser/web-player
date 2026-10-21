import { useCallback, useEffect, useRef, useState } from "react";

import { openDocumentPictureInPictureWindow, type DocumentPipWindowController, type DocumentPipWindowControllerOptions } from "./documentPipController";
import { describePictureInPictureUnavailable, resolveDocumentWindowFallbackAction, resolvePictureInPictureCloseIntent, resolvePictureInPictureToggleAction, resolvePictureInPictureWindowMode } from "./documentPipWindow";

export type DocumentPictureInPictureOptions = Omit<
  DocumentPipWindowControllerOptions,
  "onClose" | "onReturnToPlayer"
> & {
  /**
   * 当前影片 id；为 null 表示这种视图不允许后台播放（多路播放、隐私模式、挂机、投屏）。
   * 回首页 / 片库 / 探索等非播放视图仍会带着 id：小窗要继续演，用户才能边看边找下一部。
   */
  activeVideoId: string | null;
  /** 进入浏览器原生画中画（定制小窗不可用或失败时的回退）。 */
  requestNativePictureInPicture: () => void;
  /** 是否已经在原生画中画里：已经在时不再叠加回退，避免同时开两个小窗。 */
  getIsNativePictureInPicture: () => boolean;
  /**
   * 明确暂停播放。小窗被关掉（用户点右上角、主窗口把画面卸载）时用来兑现
   * "小窗一关就不再出声"，不能复用 togglePlay——那会在本来就没播时反而开始播。
   */
  onPause: () => void;
  onReturnToPlayer: () => void;
  onNotice: (message: string) => void;
};

/**
 * 小窗开着时复查"宿主窗口还在不在"的间隔。
 *
 * `pagehide` 是主路径，这个复查只是兜底（浏览器直接收走窗口时页面可能收不到事件），
 * 因此间隔取一个"用户察觉不到、又不至于长时间卡在过期状态"的值。
 */
const documentWindowWatchIntervalMilliseconds = 1000;

export type DocumentPictureInPictureCloseOptions = {
  /**
   * 关窗时是否暂停播放，缺省 true（用户主动退出画中画）。
   * 从后台任务 / 命令面板"返回播放器"时传 false：画面只是搬回主窗口，不是离开播放。
   */
  pause?: boolean;
  /** 本次收窗的提示文案；传空字符串表示静默（返回播放器时不需要额外回执）。 */
  notice?: string;
};

export type DocumentPictureInPictureApi = {
  isWindowOpen: boolean;
  /** 定制小窗是否已收成置顶细条（画面隐藏、音频继续）。 */
  isMinimized: boolean;
  /** 主窗口主题变化时同步到小窗；页面只在切换主题时调用。 */
  syncTheme: (theme: string) => void;
  /** 主窗口状态变化时刷新小窗标题与状态字（小窗不在时是空操作）。 */
  render: (state: { title: string; playingMessage: string; pausedMessage: string }) => void;
  /** 入口统一走这里：能开定制小窗就开，否则按状态退出或回退原生画中画。 */
  toggle: () => void;
  /** 最小化 / 还原定制小窗；没有小窗时是空操作。 */
  toggleMinimize: () => void;
  /**
   * 收起小窗并把画面交给主窗口。
   * 只用于"主窗口主动收"（投屏、多路播放、隐私模式），默认保持"关小窗即暂停"的口径。
   */
  close: (options?: DocumentPictureInPictureCloseOptions) => void;
  /**
   * 回到播放器：先切路由，再把小窗里的画面搬回主窗口。
   * 与 `close` 的区别是不暂停、不提示——画面只是换了个地方继续播。
   */
  returnToPlayer: () => void;
};

/**
 * 定制画中画小窗的 React 侧开关。
 *
 * 这里不做"是不是在画中画里"的完整判断——那件事仍然由 `usePictureInPictureState` 负责
 * （它认浏览器原生小窗），本 hook 只额外回答"定制小窗开着没有"，
 * 两者合起来才是后台任务行与提示卡需要的口径。
 */
export function useDocumentPictureInPicture(
  options: DocumentPictureInPictureOptions,
): DocumentPictureInPictureApi {
  const [isWindowOpen, setIsWindowOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const controllerRef = useRef<DocumentPipWindowController | null>(null);
  const isOpeningRef = useRef(false);
  /**
   * 这一次收窗是不是"把画面还回主窗口"。
   * 只有后台任务 / 命令面板的"返回播放器"与路由回到播放器会把它置 true：
   * 画面本来就在播，收窗不该顺手暂停，否则用户点"返回"会看到主播放器停住。
   */
  const skipPauseOnCloseRef = useRef(false);
  /** 本次收窗要显示的提示；`null` 表示用默认的"已退出画中画"口径。 */
  const closeNoticeRef = useRef<string | null>(null);
  /**
   * 用 ref 存一份最新的 options：控制器里的回调（按钮、快捷键）生命周期比 React 渲染长，
   * 直接闭包捕获会在切集、换主题之后继续调用旧状态，所以每次调用都从这里现取。
   */
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!isWindowOpen) return;
    const host = window as Window & { documentPictureInPicture?: { window?: unknown } | null };
    // 用户从浏览器界面直接关掉小窗（或窗口被系统收走）时页面未必收到 pagehide，
    // 用"宿主里的 window 没了"做兜底复位，避免留下"状态显示还在画中画、按一下却没反应"。
    //
    // 两处讲究：一是窗口是在"打开之后"才被关掉的，只在打开那一刻查一次等于没查，得持续复查；
    // 二是复位不能只是把控制器丢掉——画面那会儿还在小窗的 document 里（搬回主窗口是收尾做的），
    // 丢掉引用就再没人把它还回来，播放器这侧永远没有画面、点播放也恢复不了。
    // 所以照 teardown 走一遍：拆掉挂在画面上的监听器、把画面送回主窗口、由 React 复位状态。
    const teardownIfWindowGone = () => {
      if (host.documentPictureInPicture?.window) return;
      const controller = controllerRef.current;
      controllerRef.current = null;
      isOpeningRef.current = false;
      setIsWindowOpen(false);
      setIsMinimized(false);
      controller?.teardown();
    };
    teardownIfWindowGone();
    const timer = window.setInterval(teardownIfWindowGone, documentWindowWatchIntervalMilliseconds);
    return () => window.clearInterval(timer);
  }, [isWindowOpen]);

  const close = useCallback((options: DocumentPictureInPictureCloseOptions = {}) => {
    // 先记下这次收窗的意图：`teardown()` 会同步走 `onClose`，那边要据此决定是否暂停。
    skipPauseOnCloseRef.current = options.pause === false;
    closeNoticeRef.current = options.notice ?? null;
    const controller = controllerRef.current;
    if (!controller) {
      skipPauseOnCloseRef.current = false;
      closeNoticeRef.current = null;
      setIsWindowOpen(false);
      setIsMinimized(false);
      return;
    }
    controllerRef.current = null;
    setIsWindowOpen(false);
    setIsMinimized(false);
    controller.teardown();
  }, []);

  const returnToPlayer = useCallback(() => {
    if (!controllerRef.current) {
      // 先切到播放器再退原生小窗：反过来会让 leave 事件和路由更新抢在同一次渲染里，
      // 后台"原生小窗关闭"的暂停兜底可能把这次返回误判成"在首页关掉了小窗"。
      optionsRef.current.onReturnToPlayer();
      // 原生小窗由浏览器绘制，页面只能让它退出；退出小窗不会暂停画面。
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => undefined);
      }
      return;
    }
    // 先切到播放器，再把画面从定制小窗搬回去：用户看到的是同一路播放，不是一次重启。
    skipPauseOnCloseRef.current = true;
    closeNoticeRef.current = "";
    optionsRef.current.onReturnToPlayer();
    close({ pause: false, notice: "" });
  }, [close]);

  const open = useCallback(async (): Promise<boolean> => {
    // 已经有窗口（或正在开）就直接算成功：调用方据此判断"定制小窗已经在了"，
    // 不能再走一次回退，否则会出现两个小窗同时播放。
    if (controllerRef.current || isOpeningRef.current) return true;
    if (resolvePictureInPictureWindowMode(window) !== "document") return false;

    isOpeningRef.current = true;
    // `requestWindow()` 必须吃用户手势，所以在同一个点击事件里同步发起，中间不插 await。
    const pending = openDocumentPictureInPictureWindow({
      getVideo: () => optionsRef.current.getVideo(),
      getTitle: () => optionsRef.current.getTitle(),
      getIsPlaying: () => optionsRef.current.getIsPlaying(),
      getIsMuted: () => optionsRef.current.getIsMuted(),
      getVolume: () => optionsRef.current.getVolume(),
      getPlaybackRate: () => optionsRef.current.getPlaybackRate(),
      getHoldPlaybackRate: () => optionsRef.current.getHoldPlaybackRate(),
      getShortcuts: () => optionsRef.current.getShortcuts(),
      getHasPrevious: () => optionsRef.current.getHasPrevious(),
      getHasNext: () => optionsRef.current.getHasNext(),
      onTogglePlay: () => optionsRef.current.onTogglePlay(),
      onSeek: (seconds) => optionsRef.current.onSeek(seconds),
      onVolumeChange: (volume) => optionsRef.current.onVolumeChange(volume),
      onToggleMute: () => optionsRef.current.onToggleMute(),
      onCyclePlaybackRate: () => optionsRef.current.onCyclePlaybackRate(),
      onPlaybackRateChange: (rate) => optionsRef.current.onPlaybackRateChange(rate),
      onHoldPlaybackRateChange: (rate) => optionsRef.current.onHoldPlaybackRateChange(rate),
      onPrevious: () => optionsRef.current.onPrevious(),
      onNext: () => optionsRef.current.onNext(),
      onReturnToPlayer: () => {
        // 画面只是搬回主窗口，不能顺手暂停；也不弹"已退出画中画"。
        skipPauseOnCloseRef.current = true;
        closeNoticeRef.current = "";
        optionsRef.current.onReturnToPlayer();
        // 画面已经在主窗口看得见了，小窗留着只是重复一份。
        controllerRef.current?.close();
      },
      onMinimizedChange: (minimized) => {
        // 小窗自己收起/展开时回报一次；命令面板与后台任务行的"还原"状态都读它。
        setIsMinimized(minimized);
      },
      onClose: (reason) => {
        controllerRef.current = null;
        isOpeningRef.current = false;
        setIsWindowOpen(false);
        setIsMinimized(false);
        // 关掉小窗后画面就回到主窗口了：按原生画中画同一口径暂停，不做"关了小窗还在后台出声"。
        // 例外是"返回播放器"：那一次画面只是换地方继续演，不能暂停。
        const intent = resolvePictureInPictureCloseIntent({
          reason,
          isPlaying: optionsRef.current.getIsPlaying(),
        });
        const shouldPause = skipPauseOnCloseRef.current ? false : intent.shouldPause;
        const notice = closeNoticeRef.current ?? intent.notice;
        skipPauseOnCloseRef.current = false;
        closeNoticeRef.current = null;
        if (shouldPause) optionsRef.current.onPause();
        if (notice) optionsRef.current.onNotice(notice);
      },
    }).catch((error: unknown) => {
      // 开窗失败本身会走原生回退，但失败原因不能吞掉：`requestWindow` 调用方式写错
      // （丢了 `this` 触发 Illegal invocation）时这里曾是唯一线索，静默转 null 会让"点了没反应"无从下手。
      console.warn("定制画中画小窗打开失败，将回退原生画中画", error);
      return null;
    });

    const controller = await pending;
    isOpeningRef.current = false;
    if (!controller) return false;
    controller.syncTheme(readAppTheme());
    controllerRef.current = controller;
    setIsWindowOpen(true);
    setIsMinimized(false);
    return true;
  }, []);

  const toggle = useCallback(() => {
    const current = optionsRef.current;
    const action = resolvePictureInPictureToggleAction({
      host: window,
      isDocumentWindowOpen: Boolean(controllerRef.current),
      isNativePictureInPicture: current.getIsNativePictureInPicture(),
    });

    if (action === "exit") {
      if (controllerRef.current) close();
      else current.requestNativePictureInPicture();
      return;
    }
    if (action === "unavailable") {
      current.onNotice(describePictureInPictureUnavailable(window));
      return;
    }
    if (action === "enter-native") {
      current.requestNativePictureInPicture();
      return;
    }

    void open().then((opened) => {
      if (opened) return;
      // 定制小窗被浏览器拒绝（手势过期、窗口数上限等）时才回退，且不能和原生小窗叠加。
      const fallback = resolveDocumentWindowFallbackAction({
        host: window,
        isDocumentWindowOpen: Boolean(controllerRef.current),
      });
      if (fallback !== "enter-native") {
        current.onNotice(describePictureInPictureUnavailable(window));
        return;
      }
      current.onNotice("定制小窗不可用，已改用浏览器原生画中画");
      current.requestNativePictureInPicture();
    });
  }, [close, open]);

  const toggleMinimize = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (controller.isMinimized()) controller.restore();
    else controller.minimize();
  }, []);

  // 多路播放 / 隐私模式 / 挂机 / 开始投屏：这些视图不允许后台播放，必须收掉小窗。
  // 回首页、片库、探索不在此列：用户要边看边找下一部，小窗留在桌面上继续演。
  useEffect(() => {
    if (!isWindowOpen || options.activeVideoId) return;
    close();
  }, [close, isWindowOpen, options.activeVideoId]);

  useEffect(() => () => {
    // 卸载时只把画面还回去，不再回调 React（卸载后 setState 没有意义）。
    controllerRef.current?.teardown();
    controllerRef.current = null;
  }, []);

  const syncTheme = useCallback((theme: string) => {
    controllerRef.current?.syncTheme(theme);
  }, []);

  const render = useCallback((state: { title: string; playingMessage: string; pausedMessage: string }) => {
    controllerRef.current?.render(state);
  }, []);

  return { close, isMinimized, isWindowOpen, render, returnToPlayer, syncTheme, toggle, toggleMinimize };
}

/** 主窗口主题挂在 `<html data-theme>` 上；读不到时交给 CSS 的深色默认值。 */
export function readAppTheme(): string {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}
