import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const scanControllerSource = await readFile(new URL("../src/useMediaScanTaskController.ts", import.meta.url), "utf8");

test("三处扫描入口都在自己的 finally 里复位扫描态", () => {
  // AGENTS：设置扫描态的扫描函数必须在函数内部用 finally 复位，覆盖权限拒绝、用户取消和提前返回。
  // 扫描态的写入口已经收敛到 useMediaScanTaskController（App 侧只调 endMediaScan()），
  // 所以这里逐个入口断言"自己的 finally 里复位"，而不是只看其中一个。
  const markers = [
    "const loadGlobalMediaLibrary = useCallback(",
    "const loadDirectoryMedia = useCallback(",
    "const loadFileMedia = useCallback(",
  ];
  markers.forEach((marker, index) => {
    const start = appSource.indexOf(marker);
    const nextMarker = markers[index + 1];
    const end = nextMarker ? appSource.indexOf(nextMarker, start) : appSource.indexOf("useMediaLibraryInputController({", start);
    assert.ok(start >= 0 && end > start, `应能定位 ${marker} 的实现`);
    const body = appSource.slice(start, end);
    assert.match(body, /try\s*\{/, `${marker} 里应有 try`);
    assert.match(body, /finally\s*\{\s*endMediaScan\(\);\s*\}/, `${marker} 必须在自己的 finally 里复位扫描态`);
  });
});

test("扫描态的写入口只有 useMediaScanTaskController", () => {
  // App 不再持有 isScanning 的 setter：谁都能写就会出现"忘了复位 → 界面永远停在扫描中"。
  assert.doesNotMatch(appSource, /setIsScanning/, "App.tsx 不应再直接写扫描态");
  assert.match(scanControllerSource, /const \[isScanning, setIsScanning\] = useState\(false\)/);
  // runMediaScan 是最省心的入口：异常也会复位
  assert.match(
    scanControllerSource,
    /const runMediaScan = useCallback\(async \(task: \(\) => Promise<void>\) => \{[\s\S]*?finally \{\s*setIsScanning\(false\);\s*\}/,
    "runMediaScan 要用 try/finally 复位",
  );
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
