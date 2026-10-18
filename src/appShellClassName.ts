import type { AppTheme } from "./appBrowserUtils";
import type { ActiveView } from "./playerTypes";

/**
 * 应用外壳的类名（审计文档 F-1 视图拆分的第一小步）。
 *
 * 这段条件原先是一行 15 个插值的模板字符串写在 JSX 里，于是"界面当前处于哪些状态"这件事
 * 只以 `class="…"` 的形式存在，既没法断言也没法当视图模型用。抽成纯函数后它同时是一份
 * **显式的视图状态清单**——后续把 App 的 JSX 按视图拆开时，这就是切分的依据。
 *
 * 类名顺序保持与原先一致（CSS 只按类名匹配，顺序无关，但保持稳定便于 diff 与截图比对）。
 */

export type AppShellClassInput = {
  theme: AppTheme;
  isDragActive: boolean;
  isPrivacyMode: boolean;
  isCinemaMode: boolean;
  isPhotoImmersive: boolean;
  activeView: ActiveView;
  isIdleVisible: boolean;
  isRecommendationFeedVisible: boolean;
  isNonPlayerViewVisible: boolean;
  isPlaylistCollapsed: boolean;
  isFullscreen: boolean;
  isFullscreenPlaylistOpen: boolean;
};

/**
 * 每个状态对应一个类名；`when` 为真才加进来。
 *
 * 注意 `playlist-collapsed` 的组合条件（折叠且非全屏）：全屏时有自己的
 * `fullscreen-playlist-open`，两个一起加会互相打架（高度与滚动规则不同）。
 */
export const appShellClassRules: Array<{ className: string; when: (input: AppShellClassInput) => boolean }> = [
  { className: "drag-active", when: (input) => input.isDragActive },
  { className: "privacy-mode", when: (input) => input.isPrivacyMode },
  { className: "cinema-mode", when: (input) => input.isCinemaMode },
  { className: "photo-immersive", when: (input) => input.isPhotoImmersive },
  { className: "photo-viewer-view", when: (input) => input.activeView === "photoViewer" },
  { className: "idle-view", when: (input) => input.isIdleVisible },
  { className: "feed-view", when: (input) => input.isRecommendationFeedVisible },
  { className: "home-view", when: (input) => input.isNonPlayerViewVisible },
  { className: "library-view", when: (input) => input.activeView === "library" },
  { className: "playlist-collapsed", when: (input) => input.isPlaylistCollapsed && !input.isFullscreen },
  { className: "player-fullscreen", when: (input) => input.isFullscreen },
  { className: "fullscreen-playlist-open", when: (input) => input.isFullscreenPlaylistOpen },
];

export function resolveAppShellClassName(input: AppShellClassInput) {
  const classes = ["app-shell", `theme-${input.theme}`];
  for (const rule of appShellClassRules) {
    if (rule.when(input)) classes.push(rule.className);
  }
  return classes.join(" ");
}
