import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { styleContract } from "../scripts/style-contract.config.mjs";

const entrySource = fs.readFileSync(new URL("../src/styles/index.css", import.meta.url), "utf8");
const entryImports = [...entrySource.matchAll(/@import\s+["']([^"']+\.css)["'];/g)].map((match) => match[1]);

test("样式入口的 @import 与 style-contract 配置保持同一顺序", () => {
  assert.deepEqual(entryImports, styleContract.orderedImports);
});
