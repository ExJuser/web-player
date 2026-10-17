/**
 * 定制画中画小窗（Document Picture-in-Picture）的纯逻辑口径。
 *
 * 浏览器原生画中画只能把单个 `<video>` 丢进系统窗口，样式与控件都由浏览器决定；
 * `documentPictureInPicture.requestWindow()` 则允许把任意 DOM 搬进一个同源置顶窗口，
 * 于是进度条、倍速、上/下一集这些"应用内才有"的能力才有可能出现在小窗里。
 *
 * 支持面只在 Chromium 桌面端（且需要安全上下文），所以这里同时给出回退口径：
 * 拿不到宿主 API 时必须还能退回原生画中画，不能把入口做成"点了没反应"。
 *
 * 本模块不碰 DOM：窗口生命周期在 `documentPipController.ts`，React 状态在
 * `useDocumentPictureInPicture.ts`。
 */

import { resolveShortcutAction } from "./playerInteractionUtils";
import type { ShortcutMap } from "./playerTypes";

/** 画中画小窗的两种实现：定制小窗 / 浏览器原生小窗。 */
export type PictureInPictureWindowMode = "document" | "native";

/**
 * 宿主对象只按"可能有什么"描述，全部可选。
 *
 * 刻意不写成 `Document & ...` / `Window & ...`：这两个类型对同名成员各有隐式声明，
 * 交叉后反而拒绝真实的 `window`；`window` 自身也没有这两个属性（TS 的弱类型判定会直接报错）。
 * 所以入参放宽成 `unknown`，运行时用类型守卫逐个字段判空，不靠断言。
 */
type DocumentPictureInPictureHost = {
  documentPictureInPicture?: { requestWindow?: unknown } | null;
  pictureInPictureEnabled?: boolean;
};

function toPictureInPictureHost(host: unknown): DocumentPictureInPictureHost | null {
  return host && typeof host === "object" ? (host as DocumentPictureInPictureHost) : null;
}

/**
 * 当前环境能不能开定制小窗。
 * 只认标准字段（`requestWindow` 是函数），不嗅探 UA：Safari/Firefox 上缺失即为回退。
 */
function supportsDocumentPictureInPicture(host: unknown): boolean {
  return typeof toPictureInPictureHost(host)?.documentPictureInPicture?.requestWindow === "function";
}

/** 当前环境有没有浏览器原生画中画（回退路径的前提）。 */
export function supportsNativePictureInPicture(host: unknown): boolean {
  return toPictureInPictureHost(host)?.pictureInPictureEnabled === true;
}

/**
 * 点击画中画入口时该走哪条路。
 *
 * 注意这只描述"能力"，不描述"当前状态"：已在画中画里时由 `resolvePictureInPictureToggleAction`
 * 判定为退出，退出路径与进入路径不是同一件事（定制小窗要关窗口，原生要 exitPictureInPicture）。
 */
export function resolvePictureInPictureWindowMode(host: unknown): PictureInPictureWindowMode | null {
  if (supportsDocumentPictureInPicture(host)) return "document";
  if (supportsNativePictureInPicture(host)) return "native";
  return null;
}

export type PictureInPictureToggleAction = "enter-document" | "enter-native" | "exit" | "unavailable";

/**
 * 画中画入口（顶栏按钮、命令面板、后台任务行）按当前状态决定动作。
 * `isDocumentWindowOpen` 由 React 状态给出——定制的窗口不是 `document.pictureInPictureElement`，
 * 只看后者会把"已经在定制小窗里"误判成"还没进画中画"。
 */
export function resolvePictureInPictureToggleAction(input: {
  host: unknown;
  isDocumentWindowOpen: boolean;
  /** 本播放器的 video 是否在浏览器原生小窗里。 */
  isNativePictureInPicture: boolean;
}): PictureInPictureToggleAction {
  if (input.isDocumentWindowOpen || input.isNativePictureInPicture) return "exit";
  const mode = resolvePictureInPictureWindowMode(input.host);
  if (mode === "document") return "enter-document";
  if (mode === "native") return "enter-native";
  return "unavailable";
}

/**
 * 定制小窗请求失败（用户手势过期、窗口被浏览器拒绝）时的回退动作。
 *
 * 定制小窗是"锦上添花"，不能因为它失败就让入口彻底失效：只要原生画中画可用就退回去。
 * 已经在小窗里时不叠加回退，避免开着定制窗口又弹一个原生窗口。
 */
export function resolveDocumentWindowFallbackAction(input: {
  host: unknown;
  isDocumentWindowOpen: boolean;
}): "enter-native" | "none" {
  if (input.isDocumentWindowOpen) return "none";
  return supportsNativePictureInPicture(input.host) ? "enter-native" : "none";
}

/** 未能进入画中画时的提示文案：区分"整台浏览器都不支持"和"定制小窗不可用但还能退回原生"。 */
export function describePictureInPictureUnavailable(host: unknown): string {
  if (!supportsNativePictureInPicture(host)) return "当前浏览器不支持画中画";
  return "当前浏览器不支持定制画中画小窗";
}

/** 小窗里的模式标签，同时用于提示卡与命令面板，避免各处各写一句话。 */
export function describePictureInPictureModeLabel(mode: PictureInPictureWindowMode): string {
  return mode === "document" ? "独立的定制小窗" : "独立的画中画窗口";
}

export type PictureInPictureEpisodeNavigationAction = "previous" | "next";

/**
 * 小窗里的按键该不该切集。
 *
 * 口径只有一份：仍然走播放器既有的 `ShortcutMap`（`resolveShortcutAction` 的 playback 作用域），
 * 所以用户在快捷键设置里把"上一集 / 下一集"改成别的键，小窗**跟着改**，不会退化成写死的 N/B。
 * 大小写与 `event.code` 的处理和主窗口同一个入口（主窗口也是把 `eventCode` 交给 `resolveShortcutAction`）。
 *
 * 返回 null 表示这个键不是切集键，调用方按原有分支继续处理，不要吞掉按键。
 */
export function resolveEpisodeNavigationAction(
  code: string,
  shortcuts: ShortcutMap | null | undefined,
): PictureInPictureEpisodeNavigationAction | null {
  if (!code || !shortcuts) return null;
  const action = resolveShortcutAction(shortcuts, code, "playback");
  if (action === "playPrevious") return "previous";
  if (action === "playNext") return "next";
  return null;
}

/**
 * 小窗里的时间读数。
 * 时长未知时给占位而不是恒为 `00:00`：编出来的 0 比留白更容易被读成"还没开始播"。
 */
export function formatPictureInPictureClock(seconds: number, fallback = "--:--"): string {
  if (!Number.isFinite(seconds) || seconds < 0) return fallback;
  const value = Math.floor(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = value % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * 进度条（`<input type="range">`）的百分位与目标时间。
 * 拖动过程中 `currentTime` 可能还是上一帧的值，所以两个方向都要夹住，不能相信入参。
 */
export function resolveProgressPercent(currentTime: number, duration: number): number {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(100, Math.max(0, (currentTime / duration) * 100));
}

export function resolveSeekTarget(percent: number, duration: number): number {
  if (!Number.isFinite(percent) || !Number.isFinite(duration) || duration <= 0) return 0;
  const clamped = Math.min(100, Math.max(0, percent));
  return (clamped / 100) * duration;
}

/** 小窗里的倍速档位：与播放器控制条同一组（`PLAYBACK_RATE_OPTIONS` 的取值）。 */
export const pictureInPicturePlaybackRates = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * 最小化后收成的置顶细条尺寸（内容尺寸，不含系统边框）。
 *
 * Document PiP 窗口没有"最小化到任务栏"的 API，能做的只有把内容收成一条窄条并缩小窗口：
 * 画面隐藏、音频继续，用户随时能在同一条里点还原。宽度取 300 是为了让常见片名还能露出一截，
 * 高度只够一行按钮与标题。
 */
export const pictureInPictureCompactWindowSize = { width: 300, height: 44 } as const;

/**
 * 细条里的播放状态字。
 *
 * 画面已经被隐藏，状态字是用户判断"音频还在不在走"的唯一线索，所以"已暂停 / 已播完"必须分开说，
 * 不能一律写成"最小化"。
 */
export function describePictureInPictureCompactState(input: {
  isPlaying: boolean;
  isEnded: boolean;
}): string {
  if (input.isEnded) return "已播完";
  return input.isPlaying ? "播放中" : "已暂停";
}

/**
 * 点一下倍速按钮切到下一档并回环。
 * 找不到当前档位（例如 1.75x 这种来自快捷键的临时倍速）时从最接近的档位继续，
 * 不能直接跳回第一档：那会让"再点一下"看起来像随机跳。
 */
export function getNextPlaybackRate(current: number, rates: readonly number[] = pictureInPicturePlaybackRates): number {
  const options = rates.length ? rates : pictureInPicturePlaybackRates;
  const index = options.findIndex((rate) => Math.abs(rate - current) < 0.001);
  if (index >= 0) return options[(index + 1) % options.length];
  const nearest = options.reduce(
    (best, rate) => (Math.abs(rate - current) < Math.abs(best - current) ? rate : best),
    options[0],
  );
  const nearestIndex = options.indexOf(nearest);
  return options[(nearestIndex + 1) % options.length];
}

/** 倍速按钮上的文案：`1x` / `1.25x`，不显示无意义的尾零。 */
export function formatPlaybackRateLabel(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "1x";
  // 档位只有 0.5~2 之间的几位小数，`String` 不会给出 1.4999999 这类浮点噪声。
  return `${String(rate)}x`;
}

/**
 * 小窗关闭后，主窗口画面该处于什么状态。
 *
 * 与浏览器原生画中画同一口径：小窗一关就暂停，不做"关了小窗还在后台出声"。
 * 两种情形不算"用户退出"：画面已经播完（不该再补一次暂停）、播放器画面已被卸载
 * （回首页/多路播放/隐私模式，那里各自有收尾逻辑）。所以这里只描述意图，不执行动作。
 */
export function resolvePictureInPictureCloseIntent(input: {
  reason: "manual" | "unmounted" | "ended" | "player-unmounted";
  isPlaying: boolean;
}): { shouldPause: boolean; notice: string } {
  if (input.reason === "ended") {
    return { shouldPause: false, notice: "画中画已播放结束" };
  }
  if (input.reason === "player-unmounted") {
    return { shouldPause: false, notice: "已退出画中画" };
  }
  if (!input.isPlaying) {
    return { shouldPause: false, notice: "已退出画中画" };
  }
  return { shouldPause: true, notice: "已退出画中画，播放已暂停" };
}
