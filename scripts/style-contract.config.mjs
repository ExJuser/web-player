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
    id: "timeline-workbench",
    file: "src/styles/features/timeline-workbench.css",
    owns: [".timeline-ai-", ".timeline-workbench-"],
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
    id: "library-cleanup",
    file: "src/styles/features/library-cleanup.css",
    owns: [".library-cleanup"],
    // 首页媒体库卡片里那一行清理入口属于这个功能，但挂在媒体库卡片的 DOM 上。
    allowsForeign: [".media-library-cleanup-entry"],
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
    "./features/timeline-workbench.css",
    "./features/document-pip.css",
    "./features/library-cleanup.css",
    "./features/library-browser.css",
  ],
  tokenFile: "src/styles/foundations/tokens.css",
};
