# 瘦身候选清单（带证据）

采集于 2026-11-15，分支 `chore/slim-down`。每条都附「证据」「预期收益」「风险 / 需要什么 gate」。
已完成的见 `docs/slim-down-report.md`。

---

## 1. CSS 死规则 —— 已做完，但收益比预估小一个数量级（实测 -4.8 kB / -0.6 kB gzip）

**先说我之前估错的地方**：早先报「47 个类名 0 命中、623 条规则、130.2 KB」，这个数字站不住。两个原因：

1. 把动态类算进去了。代码里真实存在 `is-${...}`、`tone-${...}`、`source-${...}`、`reader-background-${...}`、`subtitle-size-${...}` 这类模板拼接，
   所以 `.reader-background-sepia`、`.subtitle-size-12` 在源码里搜不到字面量，但它们**活着**。
   删之前必须先从代码里抽出所有 `xxx-${` 前缀（`.local-web-player-data/bench/css-remove.mjs` 会做这一步），否则必删错。
2. 统计粒度太粗。当时按「一条规则只要含一个死类名就整条算进去」，而实际大量规则是这样的混合选择器：

```css
.app-shell.theme-light .special-insight-summary span,
.app-shell.theme-light .special-insight-row-copy small,
.app-shell.theme-light .special-tag-group small { ... }
```

  这种只能裁掉其中一段，不能整条删——整条删就是 130 KB 那个数字的由来。

**严格判定后的真实规模**：13 个类名真死 → **44 条规则 / 276 行 / 6.0 KB 源码**。

| 类名 | 来源 |
| --- | --- |
| `.special-preference-panel`、`.special-preference-heading` | 旧偏好面板 |
| `.special-facet-card`、`.special-facet-switch` | 旧分面卡片 |
| `.special-ranking-panel` | 旧排行面板 |
| `.special-insight-list`、`.special-insight-rank`、`.special-insight-row-copy`、`.special-insight-layout` | 旧「特别洞察」列表（现役组件用的是 `.special-insights-card`，复数） |
| `.special-tag-chart-played`、`.special-tag-chart-emission`、`.special-tag-insight-rank` | 旧标签图表 |
| `.toggle-row` | 旧开关行 |

**实测 A/B**（同一构建流程，只替换这两个 CSS 文件）：

| | raw | gzip |
| --- | ---: | ---: |
| 删前 | 551.3 kB | 83.6 kB |
| 删后 | 546.5 kB | 83.0 kB |

**gzip 几乎不动（-0.6 kB）**：CSS 重复度高，6 KB 的删除只压掉 0.6 KB。规则数 3,495 → 3,451（-44），对可维护性也没有实质影响。
结论：**CSS 死规则不是杠杆，别再往这个方向投入**。

**两处被测试钉住、我没动**：`tests/tag-dialog-style.test.mjs:52` 断言 `.special-tag-group` 规则存在，`:59` 断言
`.app-shell.theme-light .special-insight-tabs button:hover` 存在——这两个类名在组件里 0 命中，但测试要求样式存在。
删它们等于弱化 contract，需要单独决定（约 3.7 KB）。

**真正剩下的 CSS 问题不是死规则，是加载策略**：`styles.css`（19,080 行）+ `responsive.css` + `features/*.css` 全部由 `styles/index.css`
用 `@import` 汇成**一个** 542 kB 的入口 CSS，每个页面都下载全部内容，哪怕只是打开播放器。
要降首屏，方向是「按视图拆 CSS / 让懒加载组件带自己的 CSS」，不是继续找死规则。

## 2. 入口包体 907.90 kB —— 全是自己的代码，没有第三方可甩

**证据**（`dist/assets/index-modMj7gA.js.map`）：入口 291 个模块、源码 2,147 KB、**node_modules 占比 0.0%**。
已经拆出去、拆得很干净的部分**别再动**：

- `pinyin-pro` 已独立成 `index-rYYnXV35.js`（311.60 kB，100% 第三方），按需加载 —— 正常设计；
- `opencc-js` 在 `vendor-opencc`（64.36 kB）；`lucide-react` 在 `vendor-icons`（25.61 kB）；react 系在 `vendor-react`（192.36 kB）。

入口里最重的 14 个模块（源码 KB / minified 约）：

| 模块 | 源码 | 类型 |
| --- | ---: | --- |
| `src/App.tsx` | 411.8 | 单体组件（9,447 行） |
| `src/playerStorage.ts` | 63.2 | 存储解析 |
| `src/commandRegistry.ts` | 44.9 | 命令表 |
| `src/TagDialog.tsx` | 38.2 | 弹窗 |
| `src/BackgroundTasksCard.tsx` | 33.4 | 卡片 |
| `src/useIdleChannelController.ts` | 29.2 | 控制器 |
| `src/casting/useCastController.ts` | 25.9 | 投屏控制器 |
| `src/documentPipController.ts` | 25.8 | 画中画 |
| `src/libraryCleanup.ts` | 25.2 | 清理库 |
| `src/photoAlbumStorage.ts` | 22.0 | 相册存储 |
| `src/playerUiState.ts` | 21.3 | UI 状态 |
| `src/videoThumbnail.ts` | 20.3 | 缩略图 |
| `src/VideoSearchView.tsx` | 19.8 | 搜索视图 |
| `src/tagUtils.ts` | 17.6 | 标签 |

**预期收益**：把「只在高频交互后才出现」的弹窗/卡片（TagDialog、TagManagerDialog、CacheStatusDialog、HomeTagExplorerDialog、ClipboardIntentPanel、SpecialInsightsCard 等，合计约 100 KB 源码 / 40 KB minified）改成 `React.lazy`，
入口可望从 907.90 kB 降到 **820 kB 量级**；`App.tsx` 拆分的收益更大但风险更高。

**风险 / gate**：懒加载会改变首屏时序和弹窗打开时机（首开有 chunk 拉取延迟）；
`tests/` 里有 30 个 `*contract*` 测试监控模块边界，改 import 结构很可能直接打到它们。改完必须 `npm test` + 人工点一遍弹窗。

## 3. `/api/player-data/global` —— 在线唯一热点

**证据**（dev server :3001，各 5 次）：响应体 **3,614,080 B**，min 125 / **p50 274** / max 378 ms。
对照：`/api/local-config` 1,199 B / p50 2 ms；`/api/dev/runtime-status` 443 B / p50 2 ms。

**预期收益**：这是「响应速度 + 内存」两个指标的交点——单次 3.6 MB 不只是传输，浏览器还要 `JSON.parse` 3.6 MB 的字符串。
若按视图裁剪（列表页不需要全量演员档案/标签定义），首屏可望减半。

**风险 / gate**：改响应体是前后端契约变更，`src/playerStorage.ts` 的 `parse*` 系列（29 个导出）与 30 个 contract 测试都会盯这一块。
必须：先写一个「谁在什么时候需要哪些字段」的对照表，再改，且服务端与客户端同一次提交。

## 4. 遗留工具链文件（顺手，1 分钟）

- `pnpm-lock.yaml`（39.5 KB）+ `pnpm-workspace.yaml`：项目实际用 npm（`package-lock.json` + `npm run build` 走 `scripts/build.mjs`）。
  **先确认没有 pnpm 工作流**再删，否则 CI/别人机器会退回无锁安装。
- `.local-web-player-data/` 下的 `amane-openapi.json`（198.8 KB）、`recommendations.json`（19.8 KB）：需确认是否是运行时读的配置，**不确定别动**。

## 5. 明确**不**建议做：全仓死代码清理

**证据**：扫描 327 个 `src` 文件的所有导出（function/const/class/type/interface/enum），
统计每个符号在 `src + tests + server + scripts + shared` 全文的出现次数，
**「只出现 1 次（即只有声明处）」的导出数量 = 0**。

结论：这个仓库没有成片的孤儿模块。139,116 行不是靠「删没人用的函数」瘦下来的，行数问题在**单体文件**：
`App.tsx` 9,447 行、`styles.css` 19,080 行、`playerDataApiPlugin.mjs` 2,982 行、`sqliteStorage.mjs` 2,526 行。
对这四处的任何「大改」都属于重构，应该有独立分支 + 独立验收，不要混在瘦身里做（混做 = 出问题定位不到是哪一步引入的）。

## 工具（都在 `.local-web-player-data/bench/`，不提交 git）

| 文件 | 用途 |
| --- | --- |
| `analyze-bundle.mjs` | 用 esbuild 以 splitting 模式复刻分包，输出「每个 chunk 里各模块占多少字节」 |
| `chunk-modules.mjs` | 直接读 vite 的 `.js.map`，列出每个 chunk 装了哪些模块（`npm run build -- --sourcemap` 后运行） |
| `css-audit.mjs` | CSS 规则级审计：完全重复、同选择器覆盖、代码里找不到的类名 |
| `unused-exports.mjs` | 导出符号死代码扫描 |
| `run-bench.ps1` | 跑 `scripts/benchmark-*.mjs` 并每 80 ms 采样进程峰值 RSS |
