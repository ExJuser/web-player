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
import { stepHoldPlaybackRate } from "./playerInteractionUtils";
import type { ShortcutMap } from "./playerTypes";
import { shouldRunShortcutAction } from "./shortcutActionPolicy";
import {
  describePictureInPictureCompactState,
  formatPictureInPictureClock,
  formatPlaybackRateLabel,
  pictureInPictureCompactWindowSize,
  resolveEpisodeNavigationAction,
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
  /** 主窗口当前的长按倍速档位：小窗里的长按倍速与它保持一致。 */
  getHoldPlaybackRate: () => number;
  /**
   * 切集键与启用状态都读主窗口的既有口径，不在小窗里另起一份：
   * 快捷键走 `ShortcutMap`，能否换集走播放队列的判定（播放模式、单集、片段连播各有各的边界）。
   */
  getShortcuts: () => ShortcutMap;
  getHasPrevious: () => boolean;
  getHasNext: () => boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onCyclePlaybackRate: () => void;
  onPlaybackRateChange: (rate: number) => void;
  /**
   * 小窗里长按倍速期间用上/下方向键调出来的新档位。
   *
   * 只在松开右键（或小窗收尾）时回报一次，不在按键过程中逐次回报：主窗口的
   * "按住倍速" 状态只认主窗口自己的右键，小窗按住期间主窗口并不知道倍速正在临时生效，
   * 中途回报会让主窗口按"没有长按"把元素倍速刷回固定倍速，长按倍速当场失效。
   */
  onHoldPlaybackRateChange: (rate: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  /** 小窗内的"返回播放器"：切回播放器视图，由 App 决定是否同时关窗。 */
  onReturnToPlayer: () => void;
  /**
   * 最小化状态变化（小窗内按钮触发）。
   *
   * React 侧据此更新命令面板与后台任务行；控制器自己不去猜主窗口什么时候重渲染，
   * 状态只在小窗真正收起/展开时回报一次。
   */
  onMinimizedChange?: (isMinimized: boolean) => void;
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
  /** 是否已经收成置顶细条（画面隐藏、音频继续）。 */
  isMinimized: () => boolean;
  /** 收成置顶细条：隐藏画面与控制条、缩小窗口，但不停播。 */
  minimize: () => void;
  /** 还原到最小化前的窗口尺寸与完整画面。 */
  restore: () => void;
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

const pictureInPictureHotkeys = new Set(["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyM", "KeyC", "KeyX", "Escape"]);

const seekStepSeconds = 5;
const progressTickMilliseconds = 200;
const statusAutoHideMilliseconds = 2600;
/**
 * 控制区（进度行 + 切集行）要占掉的固定高度，开窗时先按它留出画面。
 *
 * 只用在"开窗那一刻"：之后 `fitWindowToVideo` 会实测 `controls` 的高度来校正。
 * 开窗时 controls 还没进文档、量不到，写死一个估值也比按旧值（32px，那时只有进度行）留高度强——
 * 少留的几十像素会从画面上扣，小窗一开就是被压扁的。
 */
const estimatedControlsHeight = 72;
/** 进度条内部用 0~1000 的整数避免拖动的浮点噪声，`/ 10` 即为百分比。 */
const progressScale = 10;

/**
 * 图标按钮里的图形（与主控制条同一套 lucide 图形，只是这里要手工建 DOM）。
 * 不用 `innerHTML`：小窗内容全部是代码生成的，没有一处需要解析 HTML，留着这个口子只会让小窗多一条注入路径。
 */
function createIconButton(targetDocument: Document, label: string, paths: string[], onActivate: () => void) {
  const button = targetDocument.createElement("button");
  button.type = "button";
  button.className = "document-pip-nav-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  // 点按钮会把焦点移进小窗的 document，小窗里的空格/方向键随之被按钮接管：
  // 双击会在"下一集"上触发两次换集，"空格"还会把刚点过的按钮再按一次而不是暂停。
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    if (button.disabled) return;
    onActivate();
  });
  const svg = targetDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const definition of paths) {
    const path = targetDocument.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", definition);
    svg.append(path);
  }
  button.append(svg);
  return button;
}

/** lucide 的 SkipBack / SkipForward：与主控制条的"上一集 / 下一集"是同一个图形。 */
const previousEpisodeIconPaths = ["M19 20 9 12l10-8v16z", "M5 19V5"];
const nextEpisodeIconPaths = ["m5 4 10 8-10 8V4z", "M19 5v14"];
/** 最小化用一条横线；还原用 lucide 的 Maximize2（四角向外），不能和切集图标混淆。 */
const minimizeIconPaths = ["M5 12h14"];
const restoreIconPaths = [
  "M8 3H5a2 2 0 0 0-2 2v3",
  "M21 8V5a2 2 0 0 0-2-2h-3",
  "M3 16v3a2 2 0 0 0 2 2h3",
  "M16 21h3a2 2 0 0 0 2-2v-3",
];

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
  const pipWindow = await api.requestWindow({
    width: contentWidth,
    height: Math.floor(contentWidth / aspectRatio) + estimatedControlsHeight,
  });

  const targetDocument = pipWindow.document;
  const shell = targetDocument.createElement("div");
  shell.className = "document-pip-shell";
  shell.tabIndex = -1;

  const themeStyle = targetDocument.createElement("style");
  themeStyle.textContent = documentPipStyles;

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
  /** 小窗是否已收成置顶细条。必须在 resize 校正之前声明：校正要根据它让路。 */
  let minimized = false;
  /** 最小化前的内容尺寸：还原时回到用户当时看到的窗口大小。 */
  let savedInnerSize: { width: number; height: number } | null = null;
  /**
   * `resizeTo` 接收含系统边框的外框尺寸，而布局计算的是内容尺寸。
   * 最小化与还原都走这一处，避免两套加减边框的算法漂移。
   */
  const resizeWindowToContent = (width: number, height: number) => {
    if (pipWindow.closed) return;
    const frameWidth = Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth);
    const frameHeight = Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight);
    pipWindow.resizeTo(Math.round(width + frameWidth), Math.round(height + frameHeight));
  };
  const fitWindowToVideo = () => {
    resizeTimer = null;
    // 最小化时窗口只该是一条细条：自动按视频比例校正会把刚收起来的窗口又撑开。
    if (pipWindow.closed || minimized) return;
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : aspectRatio;
    const frameWidth = Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth);
    const frameHeight = Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight);
    const controlsHeight = controls.getBoundingClientRect().height;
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
    // 最小化时用户拖的是细条：不要为了"按视频比例"把它重新撑开。
    if (minimized || pipWindow.closed) return;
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

  /**
   * 切集控制行。
   *
   * 小窗里没有主窗口那套 React 控件，换集只能在这里补：按钮是给"不知道快捷键"的用户看的，
   * 快捷键（与小窗外的播放器同一个 `ShortcutMap`）是给不想去找按钮的用户用的，两条都要有。
   * 标题占满剩余宽度并按行尾省略——换集后必须能看出现在播的是哪一部，否则用户只能靠画面认。
   */
  const navigation = targetDocument.createElement("div");
  navigation.className = "document-pip-navigation";
  const title = targetDocument.createElement("div");
  title.className = "document-pip-title";
  const previousButton = createIconButton(targetDocument, "上一集", previousEpisodeIconPaths, () => options.onPrevious());
  const nextButton = createIconButton(targetDocument, "下一集", nextEpisodeIconPaths, () => options.onNext());
  const minimizeButton = createIconButton(targetDocument, "最小化画中画小窗", minimizeIconPaths, () => minimizeWindow());
  navigation.append(title, previousButton, nextButton, minimizeButton);

  /**
   * 最小化后的置顶细条。
   *
   * 画面与完整控制条都会被隐藏（`display: none`），但 `<video>` 仍留在小窗的 document 里继续出声：
   * 这里只换布局，不碰媒体元素，所以不会出现"最小化就把播放停掉"。整条都可以点，按钮之外也算还原，
   * 避免用户对着一条只有 44px 高的窗口去找那个 28px 的按钮。
   */
  const compact = targetDocument.createElement("div");
  compact.className = "document-pip-compact";
  compact.setAttribute("role", "group");
  compact.setAttribute("aria-label", "画中画小窗已最小化");
  const compactRestoreButton = createIconButton(targetDocument, "还原画中画小窗", restoreIconPaths, () => restoreWindow());
  const compactTitle = targetDocument.createElement("div");
  compactTitle.className = "document-pip-compact-title";
  const compactState = targetDocument.createElement("div");
  compactState.className = "document-pip-compact-state";
  compactState.setAttribute("aria-live", "polite");
  // 还原按钮放最右：系统标题栏的「返回标签页 / 关闭」就在上方右侧，用户会往那个方向找。
  // 标题栏本身是浏览器 chrome，网页放不进按钮，内容区的最右侧是能落到的最近位置。
  compact.append(compactTitle, compactState, compactRestoreButton);
  compact.addEventListener("click", (event) => {
    // 还原按钮自己的 click 已经处理过；点在按钮上不要再走一次整条还原。
    // 不能用 `instanceof Element`：事件目标来自小窗自己的 document，和主窗口不是同一个 realm。
    const target = event.target as Element | null;
    if (target && typeof target.closest === "function" && target.closest("button")) return;
    restoreWindow();
  });

  controls.append(timeline, navigation);
  media.append(status);
  shell.append(media, controls, compact);
  targetDocument.head.append(themeStyle);

  let closed = false;
  let finalized = false;
  let statusTimer: number | null = null;
  let progressTimer: number | null = null;
  /** React 只是"不再管"这个元素时保留的引用：窗口关掉后要把它送回主 document。 */
  let detachedVideo: HTMLVideoElement | null = null;
  /** 上一次画到标题行里的片名：换集后拿它判断"确实换了另一部"，而不是靠 React 的 id 再来一份状态。 */
  let renderedTitle = "";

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

  /**
   * 切集按钮的可用状态。
   *
   * 与主控制条的按钮同一口径（`canPlayNext/canPlayPrevious`）：队伍末尾、单集循环、收藏队列为空
   * 这些边界上按钮就该是灰的，而不是点下去什么都不发生。颜色由 `disabled` 走 CSS，
   * 状态每次 `render` 都重取一遍——换集后主窗口的队列判定可能已经变了。
   */
  const renderNavigation = () => {
    previousButton.disabled = !options.getHasPrevious();
    nextButton.disabled = !options.getHasNext();
  };

  /**
   * 细条里的状态字。画面这时不可见，所以它只能报播放/暂停/播完，不能报进度。
   * 有临时状态（音量、倍速）时让位给那条消息，消息消失后自动回到播放状态。
   */
  const renderCompactState = () => {
    if (statusTimer !== null) return;
    compactState.textContent = describePictureInPictureCompactState({
      isPlaying: !video.paused && !video.ended,
      isEnded: video.ended,
    });
  };

  const renderControls = () => {
    renderTimeline();
    renderNavigation();
    renderCompactState();
  };

  const setStatus = (message: string, autoHideMilliseconds: number | null = statusAutoHideMilliseconds) => {
    status.textContent = message;
    status.classList.toggle("visible", Boolean(message));
    // 小窗收起后状态字在画面里，用户看不到；同一条消息改写到细条上，音量/倍速操作才有回执。
    if (minimized) compactState.textContent = message;
    if (statusTimer !== null) {
      pipWindow.clearTimeout(statusTimer);
      statusTimer = null;
    }
    if (message && autoHideMilliseconds !== null) {
      statusTimer = pipWindow.setTimeout(() => {
        statusTimer = null;
        status.textContent = "";
        status.classList.remove("visible");
        renderCompactState();
      }, autoHideMilliseconds);
    } else if (!message) {
      renderCompactState();
    }
  };

  /**
   * 主窗口的标题 / 换集控制行刷新。
   *
   * 标题行是换集的唯一回执：换到下一集后小窗里的画面与进度都会重来，若片名不跟着换，
   * 用户没法确认自己到了哪一部。窗口标题（系统画中画条上那一行）用同一个值，别再取第二份。
   * 没有可见回执就没必要闪状态字——一次 `render` 也可能只是同步状态文案。
   */
  const refreshTitle = (nextTitle: string) => {
    const hasSwitched = Boolean(nextTitle) && Boolean(renderedTitle) && nextTitle !== renderedTitle;
    renderedTitle = nextTitle;
    title.textContent = nextTitle;
    title.title = nextTitle;
    // 最小化时完整标题行是隐藏的，细条上的片名必须同一时间跟上（换集也发生在这种情况下）。
    compactTitle.textContent = nextTitle;
    compactTitle.title = nextTitle;
    pipWindow.document.title = nextTitle;
    if (hasSwitched) setStatus(`正在播放 ${nextTitle}`);
  };

  /**
   * 收成置顶细条：隐藏画面与完整控制条，缩小窗口，但**不暂停**。
   *
   * Document PiP 没有系统级最小化 API；把内容换成一条带片名和还原按钮的窄条，
   * 是既能"不挡桌面"又能保留音频与原窗口的唯一做法。
   */
  const minimizeWindow = () => {
    if (minimized || closed || finalized) return;
    minimized = true;
    savedInnerSize = { width: pipWindow.innerWidth, height: pipWindow.innerHeight };
    shell.classList.add("is-minimized");
    // 首次开窗后 App 的 render 可能还没到：细条不能空着片名，退回入口给的标题。
    const nextTitle = renderedTitle || options.getTitle();
    compactTitle.textContent = nextTitle;
    compactTitle.title = nextTitle;
    // 先把状态字写好再缩放：窗口变化会触发 resize，但那条路径已经按 minimized 让路。
    // 状态字按真实播放状态写，暂停/播完时不能冒充"音频继续"。
    const state = describePictureInPictureCompactState({
      isPlaying: !video.paused && !video.ended,
      isEnded: video.ended,
    });
    setStatus(`已最小化 · ${state}`, 1600);
    resizeWindowToContent(
      Math.min(pictureInPictureCompactWindowSize.width, pipWindow.screen.availWidth),
      pictureInPictureCompactWindowSize.height,
    );
    options.onMinimizedChange?.(true);
  };

  /** 还原到最小化前的尺寸与完整画面；尺寸校正会随后把窗口重新对齐到视频比例。 */
  const restoreWindow = () => {
    if (!minimized || closed || finalized) return;
    minimized = false;
    shell.classList.remove("is-minimized");
    const previousSize = savedInnerSize;
    savedInnerSize = null;
    if (previousSize) resizeWindowToContent(previousSize.width, previousSize.height);
    renderControls();
    setStatus("已还原画中画小窗", 1200);
    options.onMinimizedChange?.(false);
  };

  const resolveVideo = () => detachedVideo ?? options.getVideo();

  let rightKeyDown = false;
  let holdTimer: number | null = null;
  let savedPlaybackRate: number | null = null;
  /** 长按倍速期间用上/下方向键调出来的档位；null 表示这一轮长按没调过。 */
  let pendingHoldRate: number | null = null;
  const releaseHold = () => {
    rightKeyDown = false;
    if (holdTimer !== null) pipWindow.clearTimeout(holdTimer);
    holdTimer = null;
    // 先回报调过的档位，再把倍速还原成固定倍速：主窗口收到新档位后挑的还是固定倍速，
    // 顺序反了这次回报会把刚还原的倍速又盖回去。
    if (pendingHoldRate !== null) {
      const nextRate = pendingHoldRate;
      pendingHoldRate = null;
      options.onHoldPlaybackRateChange(nextRate);
    }
    if (savedPlaybackRate !== null) {
      video.playbackRate = savedPlaybackRate;
      savedPlaybackRate = null;
      setStatus("");
    }
  };
  const adjustVolume = (direction: number) => {
    const volume = Math.min(1, Math.max(0, options.getVolume() + direction * 0.05));
    options.onVolumeChange(volume);
    setStatus(`音量 ${Math.round(volume * 100)}%`, 800);
  };
  /** 长按倍速进行中的上/下方向键：在设置里的预设档位间调加速倍率，不回环。 */
  const adjustHoldRate = (direction: number) => {
    const nextRate = stepHoldPlaybackRate(pendingHoldRate ?? options.getHoldPlaybackRate(), direction);
    pendingHoldRate = nextRate;
    video.playbackRate = nextRate;
    setStatus(`倍速 ${formatPlaybackRateLabel(nextRate)}`, 800);
  };
  const handleKeyUp = (event: KeyboardEvent) => {
    if (event.code !== "ArrowRight" || !rightKeyDown) return;
    event.preventDefault();
    const shortPress = savedPlaybackRate === null;
    releaseHold();
    if (shortPress) options.onSeek(Math.min(Number.isFinite(video.duration) ? video.duration : Infinity, video.currentTime + seekStepSeconds));
  };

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
    releaseHold();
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
    pipWindow.removeEventListener("resize", handleWindowResize);
    pipWindow.removeEventListener("blur", releaseHold);
    targetDocument.removeEventListener("keydown", handleKeyDown);
    targetDocument.removeEventListener("keyup", handleKeyUp);
    stopTimers();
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
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    /**
     * 切集键先判：它们来自 `ShortcutMap`，键位是用户自己定的（默认 B / N），
     * 不能在下面那张写死的按键表里再抄一遍。`shouldRunShortcutAction` 与主窗口共用——
     * 下一集/上一集属于"按一次生效一次"，按住不放连续跳集会一次冲出去好几集。
     */
    const episodeNavigation = resolveEpisodeNavigationAction(event.code, options.getShortcuts());
    if (episodeNavigation) {
      event.preventDefault();
      if (!shouldRunShortcutAction(episodeNavigation === "previous" ? "playPrevious" : "playNext", event)) return;
      if (episodeNavigation === "previous") options.onPrevious();
      else options.onNext();
      return;
    }
    if (!pictureInPictureHotkeys.has(event.code)) return;
    event.preventDefault();
    if (event.repeat && (event.code === "Space" || event.code === "KeyM" || event.code === "ArrowRight" || event.code === "KeyC" || event.code === "KeyX")) return;
    if (event.code === "Space") {
      event.preventDefault();
      options.onTogglePlay();
    } else if (event.code === "ArrowLeft") {
      event.preventDefault();
      options.onSeek(Math.max(0, video.currentTime - seekStepSeconds));
    } else if (event.code === "ArrowUp" || event.code === "ArrowDown") {
      event.preventDefault();
      const direction = event.code === "ArrowUp" ? 1 : -1;
      // 长按倍速进行中（savedPlaybackRate 非 null），这两个键改调加速倍率，与主窗口同一口径。
      if (savedPlaybackRate !== null) {
        adjustHoldRate(direction);
      } else {
        adjustVolume(direction);
      }
    } else if (event.code === "ArrowRight") {
      event.preventDefault();
      if (rightKeyDown) return;
      rightKeyDown = true;
      holdTimer = pipWindow.setTimeout(() => {
        holdTimer = null;
        savedPlaybackRate = video.playbackRate;
        pendingHoldRate = null;
        const holdRate = options.getHoldPlaybackRate();
        video.playbackRate = holdRate;
        setStatus(`倍速 ${formatPlaybackRateLabel(holdRate)}`, 800);
      }, 250);
    } else if (event.code === "KeyM") {
      event.preventDefault();
      options.onToggleMute();
    } else if (event.code === "KeyC" || event.code === "KeyX") {
      // 固定倍速接管临时倍速，避免松开右方向键时又还原成旧值。
      releaseHold();
      const rate = Math.min(4, Math.max(0.25, video.playbackRate + (event.code === "KeyC" ? 0.25 : -0.25)));
      video.playbackRate = rate;
      options.onPlaybackRateChange(rate);
      setStatus(`倍速 ${rate}x`, 800);
    } else {
      event.preventDefault();
      close();
    }
  };

  // 挂在画面元素上的监听器统一走 `listenVideo`：关窗时只有注册过的那些能被拆掉。
  listenVideo("click", () => options.onTogglePlay());
  listenVideo("play", renderControls);
  listenVideo("pause", renderControls);
  listenVideo("ended", renderControls);
  listenVideo("emptied", releaseHold);
  listenVideo("ended", releaseHold);
  listenVideo("volumechange", renderControls);
  listenVideo("resize", handleWindowResize);
  media.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.deltaY === 0) return;
    event.preventDefault();
    adjustVolume(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  progress.addEventListener("input", () => {
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    options.onSeek(resolveSeekTarget(Number(progress.value) / progressScale, duration));
  });
  targetDocument.addEventListener("keydown", handleKeyDown);
  targetDocument.addEventListener("keyup", handleKeyUp);
  pipWindow.addEventListener("blur", releaseHold);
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
  pipWindow.addEventListener("resize", handleWindowResize);
  handleWindowResize();
  return {
    window: pipWindow,
    close,
    teardown,
    isMinimized: () => minimized,
    minimize: minimizeWindow,
    restore: restoreWindow,
    syncTheme: (theme: string) => {
      targetDocument.documentElement.dataset.theme = theme;
    },
    render: (state: { title: string; playingMessage: string; pausedMessage: string }) => {
      refreshTitle(state.title);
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
