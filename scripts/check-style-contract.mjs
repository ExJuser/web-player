import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const featurePath = path.join(projectRoot, "src", "styles", "features", "creative-workshop.css");
const tokenPath = path.join(projectRoot, "src", "styles", "foundations", "tokens.css");
const mainPath = path.join(projectRoot, "src", "main.tsx");

const errors = [];

function read(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function lineNumber(source, index) {
  return source.slice(0, index).split("\n").length;
}

function lineAt(source, index) {
  const start = source.lastIndexOf("\n", index - 1) + 1;
  const end = source.indexOf("\n", index);
  return source.slice(start, end === -1 ? source.length : end);
}

function hasAllowComment(source, index) {
  const current = lineAt(source, index);
  const previousEnd = source.lastIndexOf("\n", index - 1);
  const previousStart = source.lastIndexOf("\n", previousEnd - 1) + 1;
  const previous = previousEnd === -1 ? "" : source.slice(previousStart, previousEnd);
  return `${previous}\n${current}`.includes("token-lint-allow");
}

function addError(filePath, source, index, message, value) {
  if (hasAllowComment(source, index)) {
    return;
  }
  errors.push(`${path.relative(projectRoot, filePath)}:${lineNumber(source, index)} ${message}: ${value}`);
}

function checkFeatureStyles() {
  const source = read(featurePath);

  for (const match of source.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba)\s*\(/g)) {
    addError(featurePath, source, match.index, "use a semantic or feature token instead of a hard-coded color", match[0]);
  }

  for (const match of source.matchAll(/^\s*(border-radius|box-shadow)\s*:\s*([^;]+);/gm)) {
    const value = match[2].trim();
    if (!value.includes("var(") && !/^(?:none|0|transparent|currentColor|inherit|initial|unset|revert)$/.test(value)) {
      addError(featurePath, source, match.index, `${match[1]} must consume a token`, value);
    }
  }

  for (const match of source.matchAll(/!important\b/g)) {
    addError(featurePath, source, match.index, "do not use !important in migrated feature styles", match[0]);
  }

  for (const prefix of [".mosaic-", ".growth-ring-", ".growth-rings-"]) {
    const pattern = new RegExp(`\\${prefix}`, "g");
    for (const match of source.matchAll(pattern)) {
      addError(featurePath, source, match.index, "feature stylesheet must not own another module prefix", prefix);
    }
  }
}

function checkLegacyOwnership() {
  const legacyPaths = [path.join(projectRoot, "src", "styles.css"), path.join(projectRoot, "src", "styles", "legacy.css")];
  for (const filePath of legacyPaths) {
    if (!fs.existsSync(filePath)) {
      continue;
    }
    const source = read(filePath);
    for (const prefix of [".creative-workshop", ".creative-feature-"]) {
      const pattern = new RegExp(`\\${prefix}`, "g");
      for (const match of source.matchAll(pattern)) {
        addError(filePath, source, match.index, "migrated creative selector must be owned by creative-workshop.css", prefix);
      }
    }
  }
}

function checkTokenSelectors() {
  const source = read(tokenPath);
  const allowedSelector = /^(?::root(?:\[[^\]]+\])?|\.app-shell\.theme-light)(?:\s*,\s*(?::root(?:\[[^\]]+\])?|\.app-shell\.theme-light))*$/;

  for (const match of source.matchAll(/([^{}]+)\{/g)) {
    const selector = match[1].trim();
    if (selector.startsWith("/*") || selector.startsWith("@")) {
      continue;
    }
    if (!allowedSelector.test(selector)) {
      addError(tokenPath, source, match.index, "tokens.css may only define root/theme token selectors", selector);
    }
  }
}

function checkStyleEntry() {
  const source = read(mainPath);
  const imports = [...source.matchAll(/import\s+["']([^"']+\.css)["'];/g)];
  if (imports.length !== 1 || imports[0][1] !== "./styles/index.css") {
    errors.push("src/main.tsx: CSS imports must contain only ./styles/index.css");
  }
}

checkFeatureStyles();
checkLegacyOwnership();
checkTokenSelectors();
checkStyleEntry();

if (errors.length > 0) {
  console.error("Style contract check failed:");
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exitCode = 1;
} else {
  console.log("Style contract check passed.");
}
