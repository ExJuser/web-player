/// <reference types="vite/client" />

/**
 * 定制画中画小窗的窗口控制器（Document Picture-in-Picture）。
 *
 * 职责边界：这里只做"开一个同源置顶窗口、把画面和控件放进去、关掉时还原"，
 * 不持有 React 状态、也不决定什么时候该开——入口判定在 `documentPipWindow.ts`，
 * React 侧的开关在 `useDocumentPictureInPicture.ts`。
 *
 * 画面是**移动同一个 `<video>` 元素**而不是新建一个：同源 HTTP 媒体在两份 document 之间
 * 搬运时元素本身不重载（`currentTime`、`volume`、`playbackRate`、暂停状态都还在），
 * 不会出现"进小窗就从头发一次、服务端被读两遍"的问题。
 */

import documentPipStyles from "./styles/features/document-pip.css?raw";
import {
  formatPictureInPictureClock,
  resolveProgressPercent,
  resolveSeekTarget,
} from "./documentPipWindow";

export type DocumentPipWindowControllerOptions = {
  /** 关闭小窗时把画面还给主窗口用；窗口被浏览器卸载时可能已经拿不到它。 */
  getVideo: () => HTMLVideoElement | null;
  /** 小窗里的标题（一般是去扩展名的影片名）。 */
  getTitle: () => string;
  /** 播放状态读的是主窗口的既有口径，不在小窗里另起一份。 */
  getIsPlaying: () => boolean;
  getIsMuted: () => boolean;
  getVolume: () => number;
  getPlaybackRate: () => number;
  getHasPrevious: () => boolean;
  getHasNext: () => boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onCyclePlaybackRate: () => void;
  onPrevious: () => void;
  onNext: () => void;
  /** 小窗内的"返回播放器"：切回播放器视图，由 App 决定是否同时关窗。 */
  onReturnToPlayer: () => void;
  /**
   * 小窗已经关闭（用户点右上角、按 Esc、或主窗口把画面卸载了）。
   * 只会被调用一次，React 状态以它为准复位；`reason` 用来区分"用户退出"与"画面被卸载"。
   */
  onClose: (reason: "manual" | "unmounted") => void;
};

export type DocumentPipWindowController = {
  window: Window;
  /** 用户主动退出：关窗口（会连带触发 onClose）。 */
  close: () => void;
  /** 主窗口画面被卸载时的收尾：把画面还给主窗口并通知 React 复位。 */
  teardown: () => void;
  syncTheme: (theme: string) => void;
  /**
   * 主窗口状态变化时刷新小窗标题与状态字。
   * 播放/暂停两种状态字都传进来，由控制器按元素真实状态挑一条——
   * 状态变化（含小窗内的播放暂停）只走控制器自己的事件，不必让 React 每秒重渲染一次。
   */
  render: (state: { title: string; playingMessage: string; pausedMessage: string }) => void;
  /** 立刻按当前播放/音量/倍速刷新控件。 */
  refresh: () => void;
};

type DocumentPipWindowHost = Window & {
  documentPictureInPicture?: {
    requestWindow?: (options?: { width?: number; height?: number }) => Promise<Window>;
  } | null;
};

const iconNamespace = "http://www.w3.org/2000/svg";
const iconStroke = {
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "stroke-width": "2",
} as const;

/** 小窗图标：与项目其余播放控件一样用线性图标，不额外引入依赖。 */
const iconPaths = {
  play: ["M6 4.5 19.5 12 6 19.5Z"],
  pause: ["M9 4.5v15", "M15 4.5v15"],
  previous: ["M18.5 5.5v13", "M16 12 6.5 5.5v13Z"],
  next: ["M5.5 5.5v13", "M8 12l9.5-6.5v13Z"],
  volume: ["M4.5 9.5h3l4-3.5v12l-4-3.5h-3z", "M15.5 9a4 4 0 0 1 0 6"],
  muted: ["M4.5 9.5h3l4-3.5v12l-4-3.5h-3z", "M15.5 9.5 20 14.5", "M20 9.5l-4.5 5"],
  frame: ["M4.5 5.5h15v13h-15z", "M10 9.5 15 12l-5 2.5z"],
  close: ["M6.5 6.5 17.5 17.5", "M17.5 6.5 6.5 17.5"],
} as const;

function createIcon(name: keyof typeof iconPaths) {
  const svg = document.createElementNS(iconNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const [key, value] of Object.entries(iconStroke)) svg.setAttribute(key, value);
  for (const d of iconPaths[name]) {
    const path = document.createElementNS(iconNamespace, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function createButton(targetDocument: Document, className: string, label: string, icon: keyof typeof iconPaths) {
  const button = targetDocument.createElement("button");
  button.type = "button";
  // 小窗里没有页面的全局按钮样式兜底，`title` 也会被系统画成原生提示，所以只用 aria-label 表达含义。
  button.className = className;
  button.setAttribute("aria-label", label);
  button.append(createIcon(icon));
  return button;
}

/**
 * 按当前状态更新按钮的图标与无障碍名称。
 * 只在文字真的变了才动 DOM：这两个函数在进度心跳里被反复调用，无谓的 DOM 写入会让小窗里的
 * 按钮出现闪烁一样的重排。
 */
function syncButton(button: HTMLButtonElement, label: string, icon: keyof typeof iconPaths) {
  if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  if (button.dataset.icon !== icon) {
    button.dataset.icon = icon;
    replaceButtonIcon(button, icon);
  }
}

function replaceButtonIcon(button: HTMLButtonElement, icon: keyof typeof iconPaths) {
  button.replaceChildren(createIcon(icon));
}

/**
 * 小窗里收哪些快捷键。
 *
 * 小窗是独立 document，主窗口 window 上的播放器快捷键不会跟着过来，所以这里按需补一份；
 * 但故意只补最必要的几个：数字跳转、Ctrl+K 命令面板这类"主界面专属"的动作
 * 在小窗里放一份走样的副本只会让人困惑。
 */
const pictureInPictureHotkeys = new Set(["Space", "ArrowLeft", "ArrowRight", "KeyM", "Escape"]);

const seekStepSeconds = 5;
const progressTickMilliseconds = 200;
const statusAutoHideMilliseconds = 2600;
/** 进度条内部用 0~1000 的整数避免拖动的浮点噪声，`/ 10` 即为百分比。 */
const progressScale = 10;

export async function openDocumentPictureInPictureWindow(
  options: DocumentPipWindowControllerOptions,
): Promise<DocumentPipWindowController | null> {
  const host = window as DocumentPipWindowHost;
  // 必须保留 `documentPictureInPicture` 这个宿主对象：`requestWindow` 是接口方法，
  // 把它解构成独立函数再调用会丢失 `this`，浏览器以 "Illegal invocation" 拒绝，
  // 表现就是"点了画中画按钮没有任何反应"（异常还会被上层静默转成 null）。
  const api = host.documentPictureInPicture;
  if (typeof api?.requestWindow !== "function") return null;

  const video = options.getVideo();
  if (!video) return null;
  // 记下"画面原来挂在哪儿"：关窗时原样放回去。播放器画面区是按视口尺寸布局的，
  // 随手丢到 body 上虽然还能看见，但容器查询（`cqw/cqh`）与边框就会跟着错位。
  const homeParent = video.parentElement;

  // 小窗默认尺寸按视频原始宽高比给：定制的窗口不再受浏览器"只显示视频"的比例约束，
  // 但控制条要占掉固定高度，这里把它加回去，避免画面被压扁。
  const aspectRatio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
  const contentWidth = 420;
  const chromeHeight = 106;
  const pipWindow = await api.requestWindow({
    width: contentWidth,
    height: Math.floor(contentWidth / aspectRatio) + chromeHeight,
  });

  const targetDocument = pipWindow.document;
  const shell = targetDocument.createElement("div");
  shell.className = "document-pip-shell";
  shell.tabIndex = -1;

  const themeStyle = targetDocument.createElement("style");
  themeStyle.textContent = documentPipStyles;

  const topbar = targetDocument.createElement("div");
  topbar.className = "document-pip-topbar";
  const titleLabel = targetDocument.createElement("span");
  titleLabel.className = "document-pip-title";
  // 小窗顶部只放影片名：窗口比主界面窄得多，模式标签挤在同一行会吃掉标题宽度。
  // 是定制小窗还是原生小窗，由主窗口的提示卡与后台任务行说明。
  topbar.append(titleLabel);

  const media = targetDocument.createElement("div");
  media.className = "document-pip-media";
  const status = targetDocument.createElement("div");
  status.className = "document-pip-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  const controls = targetDocument.createElement("div");
  controls.className = "document-pip-controls";
  // requestWindow 接收内容尺寸，resizeTo 接收含系统边框的外框尺寸。
  // 拖动结束后按宽度校正，避免拖动中与系统抢尺寸；程序产生的 resize 用目标值去重。
  let resizeTimer: number | null = null;
  let lastResizeTarget = "";
  const fitWindowToVideo = () => {
    resizeTimer = null;
    if (pipWindow.closed) return;
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : aspectRatio;
    const frameWidth = Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth);
    const frameHeight = Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight);
    const controlsHeight = topbar.getBoundingClientRect().height + controls.getBoundingClientRect().height;
    const maxWidth = Math.max(1, Math.min(
      pipWindow.screen.availWidth - frameWidth,
      (pipWindow.screen.availHeight - frameHeight - controlsHeight) * ratio,
    ));
    const width = Math.round(Math.min(maxWidth, Math.max(contentWidth, pipWindow.innerWidth)));
    const height = Math.round(width / ratio + controlsHeight);
    if (Math.abs(width - pipWindow.innerWidth) <= 1 && Math.abs(height - pipWindow.innerHeight) <= 1) {
      lastResizeTarget = "";
      return;
    }
    const target = `${width + frameWidth}:${height + frameHeight}`;
    if (target === lastResizeTarget) return;
    lastResizeTarget = target;
    pipWindow.resizeTo(width + frameWidth, height + frameHeight);
  };
  const handleWindowResize = () => {
    if (resizeTimer !== null) pipWindow.clearTimeout(resizeTimer);
    resizeTimer = pipWindow.setTimeout(fitWindowToVideo, 160);
  };
  const timeline = targetDocument.createElement("div");
  timeline.className = "document-pip-timeline";
  const currentTimeLabel = targetDocument.createElement("span");
  currentTimeLabel.className = "document-pip-time";
  const durationLabel = targetDocument.createElement("span");
  durationLabel.className = "document-pip-time";
  const progress = targetDocument.createElement("input");
  progress.type = "range";
  progress.className = "document-pip-progress";
  progress.min = "0";
  progress.max = String(progressScale * 100);
  progress.step = "1";
  progress.value = "0";
  progress.setAttribute("aria-label", "播放进度");
  timeline.append(currentTimeLabel, progress, durationLabel);

  const buttons = targetDocument.createElement("div");
  buttons.className = "document-pip-buttons";
  const previousButton = createButton(targetDocument, "document-pip-button", "上一集", "previous");
  const playButton = createButton(targetDocument, "document-pip-button", "播放", "play");
  const nextButton = createButton(targetDocument, "document-pip-button", "下一集", "next");
  const speedButton = targetDocument.createElement("button");
  speedButton.type = "button";
  speedButton.className = "document-pip-button wide";
  speedButton.setAttribute("aria-label", "切换倍速");
  const volumeGroup = targetDocument.createElement("div");
  volumeGroup.className = "document-pip-volume";
  const muteButton = createButton(targetDocument, "document-pip-button", "静音", "volume");
  const volumeSlider = targetDocument.createElement("input");
  volumeSlider.type = "range";
  volumeSlider.className = "document-pip-volume-slider";
  volumeSlider.min = "0";
  volumeSlider.max = "1";
  volumeSlider.step = "0.05";
  volumeSlider.value = "1";
  volumeSlider.setAttribute("aria-label", "音量");
  volumeGroup.append(muteButton, volumeSlider);
  const spacer = targetDocument.createElement("span");
  spacer.className = "document-pip-spacer";
  const returnButton = createButton(targetDocument, "document-pip-button", "返回播放器", "frame");
  const closeButton = createButton(targetDocument, "document-pip-button", "退出画中画", "close");
  buttons.append(previousButton, playButton, nextButton, speedButton, volumeGroup, spacer, returnButton, closeButton);

  const stateLabel = targetDocument.createElement("div");
  stateLabel.className = "document-pip-state";
  controls.append(timeline, buttons, stateLabel);

  // 状态字压在画面上（只在短暂提示时出现），所以放在 media 里而不是控制条里。
  media.append(status);
  shell.append(topbar, media, controls);
  targetDocument.head.append(themeStyle);

  let closed = false;
  let finalized = false;
  let statusTimer: number | null = null;
  let progressTimer: number | null = null;
  /** React 只是"不再管"这个元素时保留的引用：窗口关掉后要把它送回主 document。 */
  let detachedVideo: HTMLVideoElement | null = null;
  /** 状态字的两条候选文案，由主窗口给；控制器按当前是否在播挑一条。 */
  let playingMessage = "";
  let pausedMessage = "";

  const renderTimeline = () => {
    const duration = video.duration;
    const hasDuration = Number.isFinite(duration) && duration > 0;
    currentTimeLabel.textContent = formatPictureInPictureClock(video.currentTime);
    durationLabel.textContent = formatPictureInPictureClock(duration);
    progress.disabled = !hasDuration;
    progress.value = hasDuration
      ? String(Math.round(resolveProgressPercent(video.currentTime, duration) * progressScale))
      : "0";
  };

  const renderControls = () => {
    const isPlaying = options.getIsPlaying();
    syncButton(playButton, isPlaying ? "暂停" : "播放", isPlaying ? "pause" : "play");
    previousButton.disabled = !options.getHasPrevious();
    nextButton.disabled = !options.getHasNext();
    const isMuted = options.getIsMuted();
    syncButton(muteButton, isMuted ? "取消静音" : "静音", isMuted ? "muted" : "volume");
    const volume = options.getVolume();
    volumeSlider.value = String(Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1);
    speedButton.textContent = `${String(options.getPlaybackRate())}x`;
    stateLabel.textContent = isPlaying ? playingMessage : pausedMessage;
    renderTimeline();
  };

  const setStatus = (message: string, autoHideMilliseconds: number | null = statusAutoHideMilliseconds) => {
    status.textContent = message;
    status.classList.toggle("visible", Boolean(message));
    if (statusTimer !== null) {
      pipWindow.clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (message && autoHideMilliseconds !== null) {
      statusTimer = pipWindow.setTimeout(() => {
        statusTimer = null;
        status.textContent = "";
        status.classList.remove("visible");
      }, autoHideMilliseconds);
    }
  };

  const resolveVideo = () => detachedVideo ?? options.getVideo();

  const restoreVideo = () => {
    const element = resolveVideo();
    if (!element) return null;
    if (element.style.position === "relative") element.style.removeProperty("position");
    if (!document.contains(element)) {
      // 原父容器还在就放回去（顺序由 React 的既有子节点保证不了，但播放器画面区只有一个元素，
      // 追加等价于原位）；原父容器已被卸载时退回 body。
      const parent = homeParent && document.contains(homeParent) ? homeParent : document.body;
      parent.append(element);
    }
    detachedVideo = null;
    return element;
  };

  const stopTimers = () => {
    if (resizeTimer !== null) {
      pipWindow.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (statusTimer !== null) {
      pipWindow.clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (progressTimer !== null) {
      pipWindow.clearInterval(progressTimer);
      progressTimer = null;
    }
  };

  /**
   * 小窗留在画面元素上的原生监听器。
   *
   * 这块 `<video>` 不是"窗口关掉就跟小窗一起消失"的东西：关窗后它会被还给主窗口继续用。
   * 监听器若留着，主窗口的 React `onClick` 之外还会再触发一次这里的 `onTogglePlay`，
   * 一次点击 toggle 两次（`play()` 又把 `paused` 置回 true），表现正是
   * "退出画中画、回到播放器后点画面恢复不了播放"；`play`/`pause`/`volumechange`
   * 那几个还会往已经关掉的窗口 DOM 上写状态。所以收尾时必须逐个拆掉，
   * 重开小窗时再重新挂一份（否则每开关一次就多叠一层，问题随次数放大）。
   */
  const videoListeners: Array<[string, EventListener]> = [];
  const listenVideo = (type: string, handler: EventListener) => {
    video.addEventListener(type, handler);
    videoListeners.push([type, handler]);
  };
  const releaseVideoListeners = () => {
    for (const [type, handler] of videoListeners) video.removeEventListener(type, handler);
    videoListeners.length = 0;
  };

  /** 收尾只做一次：把画面还给主窗口，并让 React 复位状态（pagehide 与主动关窗都会走到这里）。 */
  const finalize = (reason: "manual" | "unmounted") => {
    if (finalized) return;
    finalized = true;
    closed = true;
    stopTimers();
    pipWindow.removeEventListener("resize", handleWindowResize);
    releaseVideoListeners();
    restoreVideo();
    options.onClose(reason);
  };

  const close = () => {
    if (closed) return;
    closed = true;
    stopTimers();
    try {
      // 窗口一关 pagehide 就会跑 finalize，所以这里只负责关，不重复做归还。
      pipWindow.close();
    } catch {
      finalize("manual");
    }
  };

  const teardown = () => {
    if (finalized) return;
    if (!closed) {
      closed = true;
      try {
        pipWindow.close();
      } catch {
        // 窗口已被浏览器收走时 close 会抛，收尾照常进行。
      }
    }
    finalize("unmounted");
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !pictureInPictureHotkeys.has(event.code)) return;
    if (event.code === "Space") {
      event.preventDefault();
      options.onTogglePlay();
    } else if (event.code === "ArrowLeft") {
      event.preventDefault();
      options.onSeek(Math.max(0, video.currentTime - seekStepSeconds));
    } else if (event.code === "ArrowRight") {
      event.preventDefault();
      options.onSeek(video.currentTime + seekStepSeconds);
    } else if (event.code === "KeyM") {
      event.preventDefault();
      options.onToggleMute();
    } else {
      event.preventDefault();
      close();
    }
  };

  playButton.addEventListener("click", () => options.onTogglePlay());
  previousButton.addEventListener("click", () => options.onPrevious());
  nextButton.addEventListener("click", () => options.onNext());
  speedButton.addEventListener("click", () => options.onCyclePlaybackRate());
  muteButton.addEventListener("click", () => options.onToggleMute());
  returnButton.addEventListener("click", () => options.onReturnToPlayer());
  closeButton.addEventListener("click", () => close());
  // 挂在画面元素上的监听器统一走 `listenVideo`：关窗时只有注册过的那些能被拆掉。
  listenVideo("click", () => options.onTogglePlay());
  listenVideo("play", renderControls);
  listenVideo("pause", renderControls);
  listenVideo("ended", renderControls);
  listenVideo("volumechange", renderControls);
  listenVideo("resize", handleWindowResize);
  volumeSlider.addEventListener("input", () => options.onVolumeChange(Number(volumeSlider.value)));
  progress.addEventListener("input", () => {
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    options.onSeek(resolveSeekTarget(Number(progress.value) / progressScale, duration));
  });
  targetDocument.addEventListener("keydown", handleKeyDown);
  // 浏览器把窗口关掉（用户点右上角/系统收走）只会发 pagehide，这时按"用户退出"处理。
  pipWindow.addEventListener("pagehide", () => finalize("manual"));

  // 样式表整份搬进小窗：小窗里同样要有 :root / :root[data-theme="light"] 的 token 与 .video-element 规则。
  copyDocumentStyles(targetDocument);
  if (!targetDocument.body) {
    close();
    return null;
  }
  targetDocument.body.className = "document-pip-body";

  media.prepend(video);
  targetDocument.body.append(shell);
  detachedVideo = video;

  progressTimer = pipWindow.setInterval(() => {
    if (!finalized) renderTimeline();
  }, progressTickMilliseconds);

  renderControls();
  titleLabel.textContent = options.getTitle();
  titleLabel.title = titleLabel.textContent;
  pipWindow.addEventListener("resize", handleWindowResize);
  handleWindowResize();
  setStatus("已切到定制画中画小窗");
  return {
    window: pipWindow,
    close,
    teardown,
    syncTheme: (theme: string) => {
      targetDocument.documentElement.dataset.theme = theme;
    },
    render: ({ title, playingMessage: nextPlayingMessage, pausedMessage: nextPausedMessage }) => {
      titleLabel.textContent = title;
      titleLabel.title = title;
      playingMessage = nextPlayingMessage;
      pausedMessage = nextPausedMessage;
      renderControls();
    },
    refresh: renderControls,
  };
}

/**
 * 把主窗口的样式表整份搬进小窗。
 *
 * 小窗的 body 是空的，搬 DOM 节点没有意义；复制 head 里的样式节点则能让 `@import` 进来的
 * tokens 与播放器样式一并生效，小窗里的 `.video-element`、明暗主题才会和主窗口一致。
 */
function copyDocumentStyles(target: Document) {
  for (const node of Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))) {
    target.head.append(node.cloneNode(true));
  }
}
