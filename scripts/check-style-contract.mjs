import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { styleContract, styleModules } from "./style-contract.config.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tokenPath = resolveProjectPath(styleContract.tokenFile);
const mainPath = resolveProjectPath(styleContract.mainFile);
const styleEntryPath = resolveProjectPath(styleContract.styleEntryFile);
const errors = [];

function resolveProjectPath(relativePath) {
  return path.join(projectRoot, relativePath);
}

function read(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function lineNumber(source, index) {
  return source.slice(0, index).split("\n").length;
}

/**
 * 样式契约的覆盖率（审计文档 §4 批次 4 的"盲区"）：模块契约只管到
 * `src/styles/features/*.css`，`src/styles.css` 与 `src/responsive.css` 不在任何模块名下。
 * 不做断言，只报告——先把数字摆出来，再决定怎么拆。
 */
function measureStyleCoverage() {
  const collect = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collect(entryPath);
    return entry.name.endsWith(".css") ? [entryPath] : [];
  });
  const countLines = (filePath) => read(filePath).split("\n").length;
  const moduleFiles = new Set(styleModules.map((module) => resolveProjectPath(module.file)));
  const allFiles = collect(resolveProjectPath("src"));
  const totalLines = allFiles.reduce((sum, filePath) => sum + countLines(filePath), 0);
  const coveredLines = allFiles
    .filter((filePath) => moduleFiles.has(filePath))
    .reduce((sum, filePath) => sum + countLines(filePath), 0);
  return {
    totalLines,
    coveredLines,
    percent: totalLines ? Math.round((coveredLines / totalLines) * 100) : 0,
  };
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMatches(source, value) {
  return source.matchAll(new RegExp(escapeRegExp(value), "g"));
}

function normalizeSelector(selector) {
  return selector.replace(/\/\*[^]*?\*\//g, "").replace(/\s+/g, " ").trim();
}

function selectorAt(source, index) {
  const currentLine = normalizeSelector(lineAt(source, index));
  const currentLineRuleEnd = currentLine.indexOf("{");
  if (currentLineRuleEnd !== -1) {
    return currentLine.slice(0, currentLineRuleEnd).trim();
  }

  const ruleStart = source.lastIndexOf("}", index) + 1;
  const ruleEnd = source.indexOf("{", index);
  if (ruleEnd === -1 || ruleEnd < index) {
    return normalizeSelector(lineAt(source, index));
  }
  return normalizeSelector(source.slice(ruleStart, ruleEnd));
}

function selectorIsAllowed(module, source, index) {
  const selector = selectorAt(source, index);
  return module.allowsForeign.some((allowedSelector) => normalizeSelector(allowedSelector) === selector);
}

function selectorIsAllowedByAnyModule(source, index) {
  return styleModules.some((module) => selectorIsAllowed(module, source, index));
}

function collectCssFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectCssFiles(entryPath));
    } else if (entry.isFile() && entry.name.endsWith(".css")) {
      files.push(entryPath);
    }
  }
  return files;
}

function validateConfig() {
  const moduleIds = new Set();
  const ownedPrefixes = new Map();

  for (const module of styleModules) {
    if (moduleIds.has(module.id)) {
      errors.push(`style-contract.config.mjs duplicate module id: ${module.id}`);
    }
    moduleIds.add(module.id);

    const ownerPath = resolveProjectPath(module.file);
    if (!fs.existsSync(ownerPath)) {
      errors.push(`style-contract.config.mjs missing owner file: ${module.file}`);
    }

    for (const prefix of module.owns) {
      const existingOwner = ownedPrefixes.get(prefix);
      if (existingOwner) {
        errors.push(`style-contract.config.mjs prefix has multiple owners: ${prefix} (${existingOwner} and ${module.id})`);
      }
      ownedPrefixes.set(prefix, module.id);
    }

    if (!["deny", "annotated-data-viz-only"].includes(module.hardcodedColorPolicy)) {
      errors.push(`style-contract.config.mjs unsupported hardcodedColorPolicy: ${module.hardcodedColorPolicy}`);
    }
  }
}

function checkModuleStyles(module) {
  const filePath = resolveProjectPath(module.file);
  if (!fs.existsSync(filePath)) {
    return;
  }
  const source = read(filePath);

  if (module.hardcodedColorPolicy === "deny" || module.hardcodedColorPolicy === "annotated-data-viz-only") {
    for (const match of source.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba)\s*\(/g)) {
      addError(filePath, source, match.index, "use a semantic or feature token instead of a hard-coded color", match[0]);
    }
  }

  for (const match of source.matchAll(/^\s*(border-radius|box-shadow)\s*:\s*([^;]+);/gm)) {
    const value = match[2].trim();
    if (!value.includes("var(") && !/^(?:none|0|transparent|currentColor|inherit|initial|unset|revert)$/.test(value)) {
      addError(filePath, source, match.index, `${match[1]} must consume a token`, value);
    }
  }

  for (const match of source.matchAll(/!important\b/g)) {
    addError(filePath, source, match.index, "do not use !important in migrated feature styles", match[0]);
  }

  for (const otherModule of styleModules) {
    if (otherModule.id === module.id) {
      continue;
    }
    for (const prefix of otherModule.owns) {
      for (const match of findMatches(source, prefix)) {
        if (selectorIsAllowed(module, source, match.index)) {
          continue;
        }
        addError(filePath, source, match.index, "feature stylesheet must not own another module prefix", prefix);
      }
    }
  }
}

function checkSelectorOwnership() {
  const stylePaths = collectCssFiles(path.join(projectRoot, "src"));
  const ownersByPrefix = new Map();
  for (const module of styleModules) {
    for (const prefix of module.owns) {
      ownersByPrefix.set(prefix, module);
    }
  }

  for (const filePath of stylePaths) {
    const source = read(filePath);
    for (const [prefix, owner] of ownersByPrefix) {
      if (path.resolve(filePath) === path.resolve(resolveProjectPath(owner.file))) {
        continue;
      }
      for (const match of findMatches(source, prefix)) {
        if (selectorIsAllowedByAnyModule(source, match.index)) {
          continue;
        }
        addError(filePath, source, match.index, `selector prefix must be owned by ${owner.file}`, prefix);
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
  const mainSource = read(mainPath);
  const imports = [...mainSource.matchAll(/import\s+["']([^"']+\.css)["'];/g)];
  if (imports.length !== 1 || imports[0][1] !== styleContract.styleEntryImport) {
    errors.push(`${styleContract.mainFile}: CSS imports must contain only ${styleContract.styleEntryImport}`);
  }

  const entrySource = read(styleEntryPath);
  const entryImports = [...entrySource.matchAll(/@import\s+["']([^"']+\.css)["'];/g)].map((match) => match[1]);
  if (entryImports.length !== styleContract.orderedImports.length || entryImports.some((value, index) => value !== styleContract.orderedImports[index])) {
    errors.push(`${styleContract.styleEntryFile}: @import declarations must match the configured order`);
  }
}

validateConfig();
for (const module of styleModules) {
  checkModuleStyles(module);
}
checkSelectorOwnership();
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
  // 覆盖率是这套契约当前最大的缺口（审计文档 §4 批次 4：模块契约只覆盖约四分之一）：
  // 把它打出来，别让"77% 的 CSS 没有模块归属"这件事只存在于审计文档里。
  const coverage = measureStyleCoverage();
  console.log(
    `Style module coverage: ${coverage.coveredLines}/${coverage.totalLines} 行`
    + `（${coverage.percent}% 由模块契约管辖，其余在 styles.css / responsive.css 里）`,
  );
}
