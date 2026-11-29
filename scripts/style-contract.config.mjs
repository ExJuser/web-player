export const styleModules = [
  {
    id: "command-palette",
    file: "src/styles/features/command-palette.css",
    owns: [".command-palette"],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "explore-shell",
    file: "src/styles/features/explore-shell.css",
    owns: [".explore-", ".special-view-switch"],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "document-pip",
    // 定制画中画小窗的样式：规则在小窗自己的 document 里生效，只允许 .document-pip 前缀，
    // 但主窗口挂载时也要加载（打开小窗时要把样式表整份搬过去）。
    file: "src/styles/features/document-pip.css",
    owns: [".document-pip"],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "library-browser",
    file: "src/styles/features/library-browser.css",
    owns: [
      ".library-browser",
      ".library-header",
      ".library-heading",
      ".library-eyebrow",
      ".library-search",
      ".library-warning",
      ".library-filter",
      ".library-active-filters",
      ".library-order-button",
      ".library-scroll",
      ".library-grid",
      ".library-card",
      ".library-empty",
      ".library-load-more",
      ".library-detail",
      ".home-library-stats-browse",
    ],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
];

export const styleContract = {
  mainFile: "src/main.tsx",
  styleEntryFile: "src/styles/index.css",
  styleEntryImport: "./styles/index.css",
  orderedImports: [
    "./foundations/tokens.css",
    "../styles.css",
    "../responsive.css",
    "./features/explore-shell.css",
    "./features/command-palette.css",
    "./features/document-pip.css",
    "./features/library-browser.css",
    // 播放器底栏的浮层与悬停动效：排在最后——它要压过 styles.css / responsive.css
    // 里底栏那几组旧规则（音量滑轨、倍速芯片），靠 @import 顺序而不是靠特异性堆叠。
    "./features/player-bar.css",
  ],
  tokenFile: "src/styles/foundations/tokens.css",
};
