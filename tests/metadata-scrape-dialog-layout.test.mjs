import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("刮削弹窗正文整行铺开，不能被 delete-dialog 的图标列压成一字一行", async () => {
  const [dialog, styles] = await Promise.all([
    readFile(path.join(root, "src", "MetadataScrapeDialog.tsx"), "utf8"),
    readFile(path.join(root, "src", "styles.css"), "utf8"),
  ]);

  assert.match(dialog, /className="metadata-scrape-body"/u);
  const rule = styles.match(/\.metadata-scrape-body\s*\{([^}]*)\}/u)?.[1] ?? "";
  assert.match(rule, /grid-column:\s*1\s*\/\s*-1/u);
  assert.match(rule, /flex-direction:\s*column/u);
  assert.match(styles, /\.metadata-scrape-body \.delete-file-preview\s*\{[^}]*grid-column:\s*auto/u);
});
