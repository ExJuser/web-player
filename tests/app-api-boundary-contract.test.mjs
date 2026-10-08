import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

/**
 * 审计文档 F-3：`App.tsx` 原先自己 `fetchJson` 打 10 个接口 + 1 个裸 `fetch`，
 * 于是"接口长什么样"散在近万行的视图层里。本会话已把它们全部交回各自的 client
 * （`f7da8b7` / `86d491c` / `c6f26ca` / `cd997e4`），这条守卫把结果钉住。
 *
 * 允许的例外只有"把 `fetchJson` 当依赖注入传给子模块"——那是接口设计，不是直连：
 * 看图扫描（`loadServerPhotoAlbumScan`）与内嵌字幕恢复（`restoreCachedEmbeddedSubtitles`）。
 */
test("App.tsx 不再直接打接口（接口形状归各 client 模块）", () => {
  const directCalls = appSource
    .split("\n")
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => /fetchJson</.test(line) || /await fetch\(/.test(line));
  assert.deepEqual(
    directCalls.map(({ number, line }) => `${number}: ${line}`),
    [],
    "接口调用要放进 client 模块（models: localConfigClient / mediaVideoClient / mediaRootScanCache / subtitleClient / ladaClient / mediaProcessingTaskApi）",
  );

  // 裸 URL 字面量也不该再出现在 App 里（接口路径属于 client 模块的知识）
  const apiPaths = appSource
    .split("\n")
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line.includes('"/api/'));
  assert.deepEqual(apiPaths.map(({ number, line }) => `${number}: ${line}`), []);

  // 依赖注入的用法仍然允许，且应当只有已知那几处
  assert.match(appSource, /import \{ fetchLocalJson as fetchJson \} from "\.\/localApiClient";/);
});
