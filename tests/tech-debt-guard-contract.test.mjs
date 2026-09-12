import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

test("file media scanning resets isScanning inside its own finally block", () => {
  const start = appSource.indexOf("const loadFileMedia = useCallback(");
  const end = appSource.indexOf("useMediaLibraryInputController({", start);
  assert.ok(start >= 0 && end > start, "应能定位 loadFileMedia 实现");
  const body = appSource.slice(start, end);
  assert.match(body, /try\s*\{/);
  assert.match(body, /finally\s*\{\s*setIsScanning\(false\);\s*\}/);
});

test("player shortcuts stop while any destructive confirmation is open", () => {
  const start = appSource.indexOf("if (\n        !currentVideo");
  const end = appSource.indexOf(") return;", start);
  assert.ok(start >= 0 && end > start, "应能定位播放器快捷键守卫");
  const guard = appSource.slice(start, end);
  for (const state of [
    "isShortcutDialogOpen",
    "videoDeleteCandidate",
    "photoDeleteCandidate",
    "photoAlbumDeleteCandidate",
    "isClearCacheConfirmOpen",
    "compatibleMediaConfirm",
  ]) {
    assert.match(guard, new RegExp(`\\|\\| ${state}\\b`), `快捷键守卫缺少 ${state}`);
  }
});
