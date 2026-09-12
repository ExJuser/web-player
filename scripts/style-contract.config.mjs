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
  ],
  tokenFile: "src/styles/foundations/tokens.css",
};
