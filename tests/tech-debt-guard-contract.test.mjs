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

test("播放器快捷键的拦截口径只走 playerShortcutGuard", () => {
  // 行为断言已经搬到 tests/player-shortcut-guard.test.mjs（每个弹窗、输入框焦点、无影片、顺序），
  // 这里只保证 App 真的走那份口径，而不是又长出第二条 || 长表达式（以前这条测试靠 indexOf
  // 匹配那段源码，抽走之后必然失败——它测的是"文本长得像"，不是行为）。
  assert.match(appSource, /resolvePlayerShortcutBlockReason\(\{/, "App 必须走抽出来的拦截口径");
  // 旧写法是 `!currentVideo\n || isShortcutDialogOpen || …` 的多行长表达式：不要再写回来。
  // （别用宽泛的 /\|\| videoDeleteCandidate/ 之类去匹配：删除弹窗的 previewMeta 里也有 `|| videoDeleteCandidate`。）
  assert.doesNotMatch(appSource, /!\s*currentVideo\s*\n\s*\|\|/, "不要再写回条件长表达式");
});
