export const styleModules = [
  {
    id: "creative-workshop",
    file: "src/styles/features/creative-workshop.css",
    owns: [".creative-workshop", ".creative-feature-"],
    allowsForeign: [".explore-dashboard.mosaic-active .creative-feature-shell"],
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
    "./features/creative-workshop.css",
  ],
  tokenFile: "src/styles/foundations/tokens.css",
};
