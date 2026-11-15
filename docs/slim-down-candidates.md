# 瘦身候选清单（带证据）

采集于 2026-11-15，分支 `chore/slim-down`。每条都附「证据」「预期收益」「风险 / 需要什么 gate」。
已完成的见 `docs/slim-down-report.md`。

---

## 1. CSS 死规则 —— 最划算，但必须目视确认

**证据**：把 12 个 css 文件解析成 4,252 条规则，抽出 1,541 个类名，拿去 `src/`、`tests/`、`server/`、`scripts/` 全文找。
**47 个类名在代码里 0 命中，涉及 623 条规则，约 130.2 KB（占 CSS 源码 684.7 KB 的 19%）**。

其中「整族都没人引用」的（全仓 0 命中，是已经删掉的功能留下的壳）：

| 类名族 | 说明 |
| --- | --- |
| `.special-preference-*` | 偏好面板 |
| `.special-facet-*` | 分面卡片/开关 |
| `.special-ranking-*` | 排行面板 |
| `.special-tag-group` | 标签分组 |
| `.tag-all-toggle*`、`.toggle-row` | 全选开关 |
| `.subtitle-select` | 字幕选择器 |

已被部分引用的（**不能整族删**）：`.special-tag-chart*`（1 处）、`.special-tag-insight*`（5 处）、`.special-insight*`（14 处）。

**注意误报**：`.is-video`、`.is-inProgress`、`.tone-failed`、`.source-amane`、`.theme-light`、`.lucide-*` 这类是**动态拼接或库生成**的
（代码里出现的是 `is-${...}`、`tone-${...}`、`lucide-react` 内部类），扫描器会误判成死类，**不要删**。

**预期收益**：CSS 560.18 kB raw / 85.09 kB gzip → 若删掉那 130 KB 中确认无用的部分，约省 10–15%（gzip 后 3–6 kB）。
真正价值不在字节数，而在**规则数**（4,252 → 约 3,600）：CSS 越大，样式互相覆盖越难排查——这里已经有 **392 个选择器存在「同选择器多份不同声明」的覆盖关系**。

**风险 / gate**：`.local-web-player-data/bench/css-audit.mjs` 只是静态扫描，类名可能在运行时由未追踪的字符串拼出。
必须：改完跑 `npm run check:styles` + `npm test`，然后**人工开浏览器把受影响的几个页面扫一眼**（默认禁止 agent 开浏览器）。
**建议做法**：一次只删一族，单独提交，方便回滚。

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
