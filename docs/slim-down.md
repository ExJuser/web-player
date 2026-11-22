# 瘦身记录（2026-11-15）

> 本文由原 `docs/slim-down-baseline.md`、`docs/slim-down-candidates.md`、`docs/slim-down-report.md` 合并而成，按「基线 → 候选 → 执行」排列。历史数字保持采集时口径。

## 基线

采集环境：Node v24.17.0 / npm 11.13.0 / 20 核 / 31.8 GB RAM / D: 154.2 GB 可用。
分支 `chore/slim-down`（基于 master 6e67c74b）。采集时用户 dev server 正在运行（端口 3001，PID 17720）。

本文件只记录**测量结果**，不含判断与计划；候选清单与执行记录见下文。

---

### 1. 磁盘

| 项目 | 瘦身前 | 瘦身后 | 说明 |
| --- | ---: | ---: | --- |
| 项目总计（不含 node_modules） | 18,700 MB | **641.1 MB** | 9616 files |
| `.local-web-player-data` | 18,564 MB / 9,983 files | **328.4 MB / 6,683 files** | 数据面 |
| `logs/` | 51.5 MB / 422 files | 0（仅剩 `.gitkeep`） | 归档 |
| `build-tmp` | 390.8 MB / 1,468 files | **2.6 MB / 77 files** | 构建前自清，已验证 |
| `dist` | 2.2 MB / 18 files | 2.2 MB / 18 files | 每次构建覆盖 |
| `node_modules` | 335.0 MB / 20,148 files | 335.0 MB | 不计入目标 |

归档去向 `D:\_slim-archive\2026-11-15\`（**移动，非删除**，恢复即 Move-Item 回来）：

| 目录 | 大小 | 判定依据 |
| --- | ---: | --- |
| `enhancement-research/` | 11,249.4 MB | 马赛克/画质增强研究产物，最近写入 2026-09-19；对应功能已在 commit 中移除 |
| `compatible-media/` | 5,773.1 MB | 兼容 MP4 转码缓存（2 个按内容哈希命名的 mp4）。功能仍存活（src 中 17 处引用），属可重新生成的缓存 |
| `rebuild-20261018/` | 728.5 MB | 一次性数据重建的 JSON 快照（`after-scan*.json`、`amane-config-*.json`、`backup/`） |
| `web-player.sqlite.bak-20261018-orphan-cleanup` | 107.0 MB | 10-18 孤儿清理前的库备份 |
| `logs/` | 51.5 MB | 运维/agent 产物，**无任何源码写入**（全仓 `logs` 字面量 86 处均为 `dialogs` 子串） |

合计归档 **17,909.5 MB**。

瘦身后 `.local-web-player-data` 构成（328.4 MB）：

```
sqlite 主库+WAL+SHM   ≈ 122.0 MB   真数据
thumbnails             88.0 MB    4,020 files   真缓存（不许删）
research               38.0 MB    1,363 files   今日仍在写入
image-previews         32.3 MB        4 files
npm-cache              24.6 MB      303 files
amane-actor-covers     16.3 MB      292 files   真缓存
build-tmp               2.6 MB       77 files
danmaku                 2.4 MB
bangumi / casting       0.8 MB
```

### 2. 包体

`npm run build`（vite 7.3.5，1,906 modules，2.65–3.43 s）：

| 产物 | raw | gzip |
| --- | ---: | ---: |
| `index-modMj7gA.js`（入口） | 907.90 kB | 288.10 kB |
| `index-rYYnXV35.js` | 311.60 kB | 141.84 kB |
| `index-B5tvaD2r.css` | 560.18 kB | 85.09 kB |
| `vendor-react` | 192.36 kB | 60.30 kB |
| `vendor-opencc` | 64.36 kB | 38.71 kB |
| `vendor-icons` | 25.61 kB | 8.32 kB |
| `libraryWorker` | 70.11 kB | — |
| `LibraryCleanupSection` | 60.34 kB | 17.57 kB |
| `ActorDashboardSection` | 30.34 kB | 9.77 kB |
| `RecommendationFeedSection` | 24.62 kB | 8.26 kB |
| `PhotoViewerSection` | 22.80 kB | 7.10 kB |

首屏关键路径（`index.html` 直连的 3 个 js + 1 个 css）：**raw 1,686 kB / gzip 442 kB**。
构建警告：存在 > 500 kB 的 chunk。

### 3. 延迟

#### 3.1 理论下界（`scripts/benchmarks/benchmark-*.mjs`，2 万视频规模）

| 基准 | 关键数字 |
| --- | --- |
| `benchmark-search-chain` | 演员索引 12.4 ms / 搜索记录 13.5 ms / 冷构建 26.1 ms / 暖遍历 5.2 ms（暖=冷 19.9%） |
| `benchmark-sort` | 全库 name 排序 **541.56 ms**；playedDuration 369.00 ms；单遍求首元素 58.39 ms（省 9.3×）；filter+sort 513.16 ms；按 2 条/批提交 25 次 ≈ **12,829 ms** |
| `benchmark-home-cards` | 单次进度保存 23.19 → **3.09 ms**（-87%）；连续播放 1 小时主线程时间 16,696 → 2,226 ms |
| `benchmark-load-views` | 19 条 SQL → startup 16 / deferred 3（-84%） |
| `benchmark-patch-write` | 旧 patch 73.2 ms（读改写全库）→ 收藏单字段 **4.3 ms**（17.1×） |
| `benchmark-route-dispatch` | 静态首分支 0.51 → 0.00 µs；中段 30 → 4 次匹配（-85%）；带参 30 → 7（-79%） |
| `benchmark-config-read` | 读盘+解析 102 → **41.2 µs**（-60%） |
| `benchmark-thumbnail-warmup` | 105 → 78 ms（-25%），启动阻塞 105 → **0 ms** |
| `benchmark-browser-scan` | 串行 3,420 ms → 有界并发 574 ms（**6.0×**） |

`scripts/performance-baseline.mjs`（3 次）：搜索文档构建 188.4 / 190.3 / 192.6 ms；暖搜 P50 7.2 / 7.4 / 8.3 ms，P95 10.8 / 11.7 / 12.1 ms。

#### 3.2 真实 API（dev server :3001，各 5 次）

| 端点 | 响应体 | min / p50 / max |
| --- | ---: | --- |
| `/api/player-data/global` | 3,614,080 B | 125 / **274** / 378 ms |
| `/api/local-config` | 1,199 B | 1 / 2 / 3 ms |
| `/api/dev/runtime-status` | 443 B | 1 / 2 / 2 ms |

`/api/player-data/global` 是唯一在线热点：单次 3.6 MB JSON，客户端还要 `JSON.parse` 3.6 MB。

### 4. 内存

| 观测点 | 数值 |
| --- | --- |
| dev server RSS | 726 MB（启动时 818 MB） |
| 基准进程峰值 RSS | 最大 184 MB（thumbnail-warmup）；其余 65–115 MB |
| 单次 `global` 响应 | 3.6 MB 序列化后体积 |

### 5. 代码行数（本轮未改动）

总计 **139,116** 行：`src` 87,496（342 files）/ `tests` 29,677（239）/ `server` 19,634（58）/ `scripts` 2,102（22）/ `shared` 207（5）。

### 6. 已修复的测量基建缺陷

两处「量不出来 / 量了白量」的问题，属于后续所有验收的前提，本轮已修：

1. `scripts/benchmarks/benchmark-search-chain.mjs` 直接崩溃：
   `TypeError: Cannot read properties of undefined (reading 'length')` at `isSameIdentity`（`src/actorUtils.ts`）。
   原因是脚本仍按旧契约传 `versionKey`，而 `createVideoActorMetadataResolver` 现在要求 `identity: readonly unknown[]`。
   改为 `identity: [versionKey]` 后跑通：暖遍历/冷构建 = 19.9%。
2. `scripts/build.mjs` 只 `mkdir` 临时目录、从不清理，`build-tmp` 累积到 390.8 MB / 1,468 文件。
   新增 `resetTempDir()`：构建前 `rm -rf` 再 `mkdir`，清理失败只告警不中断。实测一次构建后 2.6 MB / 77 文件。

---

## 候选清单

采集于 2026-11-15，分支 `chore/slim-down`。每条都附「证据」「预期收益」「风险 / 需要什么 gate」。
已完成的见本文「执行记录」。

---

### 1. CSS 死规则 —— 已做完，但收益比预估小一个数量级（实测 -4.8 kB / -0.6 kB gzip）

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

### 2. 入口包体 907.90 kB —— 全是自己的代码，没有第三方可甩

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

### 3. `/api/player-data/global` —— 在线唯一热点

**证据**（dev server :3001，各 5 次）：响应体 **3,614,080 B**，min 125 / **p50 274** / max 378 ms。
对照：`/api/local-config` 1,199 B / p50 2 ms；`/api/dev/runtime-status` 443 B / p50 2 ms。

**预期收益**：这是「响应速度 + 内存」两个指标的交点——单次 3.6 MB 不只是传输，浏览器还要 `JSON.parse` 3.6 MB 的字符串。
若按视图裁剪（列表页不需要全量演员档案/标签定义），首屏可望减半。

**风险 / gate**：改响应体是前后端契约变更，`src/playerStorage.ts` 的 `parse*` 系列（29 个导出）与 30 个 contract 测试都会盯这一块。
必须：先写一个「谁在什么时候需要哪些字段」的对照表，再改，且服务端与客户端同一次提交。

### 4. 遗留工具链文件（顺手，1 分钟）

- `pnpm-lock.yaml`（39.5 KB）+ `pnpm-workspace.yaml`：项目实际用 npm（`package-lock.json` + `npm run build` 走 `scripts/build.mjs`）。
  **先确认没有 pnpm 工作流**再删，否则 CI/别人机器会退回无锁安装。
- `.local-web-player-data/` 下的 `amane-openapi.json`（198.8 KB）、`recommendations.json`（19.8 KB）：需确认是否是运行时读的配置，**不确定别动**。

### 5. 明确**不**建议做：全仓死代码清理

**证据**：扫描 327 个 `src` 文件的所有导出（function/const/class/type/interface/enum），
统计每个符号在 `src + tests + server + scripts + shared` 全文的出现次数，
**「只出现 1 次（即只有声明处）」的导出数量 = 0**。

结论：这个仓库没有成片的孤儿模块。139,116 行不是靠「删没人用的函数」瘦下来的，行数问题在**单体文件**：
`App.tsx` 9,447 行、`styles.css` 19,080 行、`playerDataApiPlugin.mjs` 2,982 行、`sqliteStorage.mjs` 2,526 行。
对这四处的任何「大改」都属于重构，应该有独立分支 + 独立验收，不要混在瘦身里做（混做 = 出问题定位不到是哪一步引入的）。

### 工具（历史工具，未随仓库保留）

以下脚本只用于当时的分析，临时目录已清理；如需复现按用途重写即可。

| 文件 | 用途 |
| --- | --- |
| `analyze-bundle.mjs` | 用 esbuild 以 splitting 模式复刻分包，输出「每个 chunk 里各模块占多少字节」 |
| `chunk-modules.mjs` | 直接读 vite 的 `.js.map`，列出每个 chunk 装了哪些模块（`npm run build -- --sourcemap` 后运行） |
| `css-audit.mjs` | CSS 规则级审计：完全重复、同选择器覆盖、代码里找不到的类名 |
| `unused-exports.mjs` | 导出符号死代码扫描 |
| `run-bench.ps1` | 跑 `scripts/benchmarks/benchmark-*.mjs` 并每 80 ms 采样进程峰值 RSS |

---

## 执行记录

分支：`chore/slim-down`（基于 master 6e67c74b）。基线数字见本文「基线」。
本文件只记「改了什么、怎么验证的、结果如何」。

---

### 1. 磁盘：归档 17.6 GB（移动，非删除）

归档根目录 `D:\_slim-archive\2026-11-15\`：

```
enhancement-research/                        11,249.4 MB
compatible-media/                             5,773.1 MB
rebuild-20261018/                               728.5 MB
web-player.sqlite.bak-20261018-orphan-cleanup   107.0 MB
logs/                                            51.5 MB
data-scratch/（cover-test-*.jpg、rebuild-*.mjs 等 19 个散落文件）  ~1.2 MB
                                       合计 ≈ 17,909.5 MB
```

| 指标 | 前 | 后 |
| --- | ---: | ---: |
| 项目总计（不含 node_modules） | 18,700 MB | **641.1 MB** |
| `.local-web-player-data` | 18,564 MB | **328.4 MB** |
| 文件数（不含 node_modules） | 21,000+ | **9,616** |

恢复任意一项（同盘秒级）：

```powershell
Move-Item D:\_slim-archive\2026-11-15\compatible-media D:\code\codex\web-player\.local-web-player-data\compatible-media
```

### 2. `build-tmp` 自清（永久性，不是一次性清理）

`scripts/build.mjs` 原来只 `mkdir` 临时目录、从不清理，累积到 **390.8 MB / 1,468 文件**。
新增 `resetTempDir()`：构建前 `rm -rf` 再 `mkdir`；清理失败只告警不中断（临时目录是丢弃型资源）。

| | 前 | 后 |
| --- | ---: | ---: |
| build-tmp | 390.8 MB / 1,468 files | **2.6 MB / 77 files** |

这是唯一一处「清干净了还会再长回来」的问题，属于必须改代码而不是删文件的那类。

### 3. 修好一个坏掉的基准

`scripts/benchmarks/benchmark-search-chain.mjs` 一直在崩：

```
TypeError: Cannot read properties of undefined (reading 'length')
    at isSameIdentity (src/actorUtils.ts)
```

脚本仍按旧契约传 `versionKey`，而 `createVideoActorMetadataResolver` 现在要求 `identity: readonly unknown[]`。
改成 `identity: [versionKey]` 后跑通：

```
演员索引 12.4 ms / 搜索记录 13.5 ms / 冷构建 26.1 ms / 暖遍历 5.2 ms（暖=冷 19.9%）
```

### 4. CSS 死规则：删 44 条规则（收益比预估小一个数量级）

用 postcss 严格判定（类名在 `src`+`tests`+`server`+`scripts` 全文 0 命中、且不是 `xxx-${` 动态前缀拼出来的）：

| | 前 | 后 |
| --- | ---: | ---: |
| 规则数（两文件合计） | 3,495 | **3,451** |
| 源码行数 | — | **-276 行** |
| 源码字节 | — | **-6.0 kB** |
| 打包 CSS raw / gzip | 551.3 kB / 83.6 kB | **546.5 kB / 83.0 kB** |

删掉的是旧「特别洞察」面板与旧偏好/分面/排行面板的残留：`.special-insight-list|rank|row-copy|layout`、
`.special-preference-panel|heading`、`.special-facet-card|switch`、`.special-ranking-panel`、`.special-tag-chart-played|emission`、
`.special-tag-insight-rank`、`.toggle-row`。

gzip 只降 0.6 kB——CSS 重复度高，6 kB 源码压完几乎不剩。**这条线到此为止，继续删规则不划算**。

两处留着没动：`tests/tag-dialog-style.test.mjs:52` 和 `:59` 断言了 `.special-tag-group`、
`.app-shell.theme-light .special-insight-tabs button:hover` 必须存在。类名在组件里 0 命中，但测试要求样式在——
删就要连测试一起弱化，属于另一个决定（约 3.7 kB）。

工具教训：第一版用手写字节切片删选择器片段，把 `.special-insight-summary span` 切成了 `.special-insight-sumall`。
CSS 必须交给真正的解析器（`postcss`）按节点删，不要自己算偏移。

### 5. 验证

| 项 | 结果 |
| --- | --- |
| `npm run build` | 通过，2.6–2.9 s，入口仍 907.90 kB / gzip 288.10 kB（CSS 降 4.8 kB raw） |
| `npm test` | **1515 pass / 0 fail**，14.6 s |
| `npm run check:styles` | 通过（coverage 6828/29636 行，23%） |
| dev server `GET /` | 200 |
| `GET /api/player-data/global` | 200，3,614,080 B |
| `GET /api/local-config` | 200 |

（dev server 全程未重启、未 kill；归档操作不触碰任何被引用的路径。）

### 6. 下一步

按收益排序，详见本文「候选清单」：

1. **入口 907 KB**：291 个模块、0 第三方，全是应用代码；`App.tsx` 一个文件就占 163 KB（minified）。把低频弹窗改 `React.lazy` 可望到 820 kB 量级。
2. **CSS 不是删规则，是拆加载**：542 kB 单入口 CSS 每页全量下载，按视图拆才有效。
3. **`/api/player-data/global` 3.6 MB / p50 274 ms**：在线最大的单点延迟，改响应体要前后端一起动。

**明确不建议做的**：全仓死代码清理。证据见候选文档第 5 条——扫描 327 个 src 文件，导出符号「全文只出现一次」的数量是 **0**。

### 7. 死导出清理（2026-11-22）

上一节的结论基于「标识符全文只出现一次」的正则口径。本轮改用 TypeScript 编译器建引用图，并按「生产引用 / 仅测试引用」拆分，只删生产端零引用、测试端唯一覆盖的导出；「仅在本文件内部使用」的导出不动。

- `c412b9ed refactor: 清理死代码与废弃样式`（14 文件，+11/−1102）：删除重复实现 `src/browserPhotoAlbums.ts` 与已被 `migrateMovedVideoData` 取代的 `src/videoIdentityReconcile.mjs`；清理 `special-insight-*`、`tag-picker-*`、`tag-actor-editor` 等无引用样式及失效 CSS 变量。
- `420e88ed refactor: 清理无引用的死导出与死代码`（56 文件，+16/−894）：删除 48 个仅测试引用的导出及连带失效的辅助常量/类型，同步精简对应测试；`opencc-js`、`pinyin-pro`、`fast-xml-parser` 等依赖与 `public/` 资源均已确认在用。

保留：`/api/local-config/media-root/local-path` 与 `/api/media/compatible/remux` 仓内客户端已不调用，但设计文档记录为兼容/外部客户端接口，按「不影响现有功能」保留。

验证：`npx tsc --noEmit` 通过；`npm test` **1348 pass / 0 fail**；`npm run check:styles` 通过。
