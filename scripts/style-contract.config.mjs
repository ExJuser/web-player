export const styleModules = [
  {
    id: "command-palette",
    file: "src/styles/features/command-palette.css",
    owns: [".command-palette"],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "creative-workshop",
    file: "src/styles/features/creative-workshop.css",
    owns: [".creative-workshop", ".creative-feature-"],
    allowsForeign: [".explore-dashboard.mosaic-active .creative-feature-shell"],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "explore-shell",
    file: "src/styles/features/explore-shell.css",
    owns: [".explore-", ".special-view-switch"],
    allowsForeign: [
      ".mosaic-picker-toolbar .special-view-switch",
      ".explore-dashboard.mosaic-active .explore-content",
      ".explore-dashboard.growth-rings-active .explore-content",
    ],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "growth-rings",
    file: "src/styles/features/growth-rings.css",
    owns: [".growth-ring-", ".growth-rings-"],
    allowsForeign: [],
    hardcodedColorPolicy: "annotated-data-viz-only",
  },
  {
    id: "mosaic-studio",
    file: "src/styles/features/mosaic-studio.css",
    owns: [".mosaic-"],
    allowsForeign: [],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "timeline-workbench",
    file: "src/styles/features/timeline-workbench.css",
    owns: [".timeline-ai-", ".timeline-danmaku-", ".timeline-workbench-"],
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
    id: "recommendation-feed",
    file: "src/styles/features/recommendation-feed.css",
    owns: [".recommendation-feed"],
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
    "./features/growth-rings.css",
    "./features/creative-workshop.css",
    "./features/mosaic-studio.css",
    "./features/command-palette.css",
    "./features/timeline-workbench.css",
    "./features/document-pip.css",
    "./features/library-cleanup.css",
    "./features/recommendation-feed.css",
  ],
  tokenFile: "src/styles/foundations/tokens.css",
};
