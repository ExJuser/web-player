# 瘦身执行记录

分支：`chore/slim-down`（基于 master 6e67c74b）。基线数字见 `docs/slim-down-baseline.md`。
本文件只记「改了什么、怎么验证的、结果如何」。

---

## 1. 磁盘：归档 17.6 GB（移动，非删除）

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

## 2. `build-tmp` 自清（永久性，不是一次性清理）

`scripts/build.mjs` 原来只 `mkdir` 临时目录、从不清理，累积到 **390.8 MB / 1,468 文件**。
新增 `resetTempDir()`：构建前 `rm -rf` 再 `mkdir`；清理失败只告警不中断（临时目录是丢弃型资源）。

| | 前 | 后 |
| --- | ---: | ---: |
| build-tmp | 390.8 MB / 1,468 files | **2.6 MB / 77 files** |

这是唯一一处「清干净了还会再长回来」的问题，属于必须改代码而不是删文件的那类。

## 3. 修好一个坏掉的基准

`scripts/benchmark-search-chain.mjs` 一直在崩：

```
TypeError: Cannot read properties of undefined (reading 'length')
    at isSameIdentity (src/actorUtils.ts)
```

脚本仍按旧契约传 `versionKey`，而 `createVideoActorMetadataResolver` 现在要求 `identity: readonly unknown[]`。
改成 `identity: [versionKey]` 后跑通：

```
演员索引 12.4 ms / 搜索记录 13.5 ms / 冷构建 26.1 ms / 暖遍历 5.2 ms（暖=冷 19.9%）
```

## 4. CSS 死规则：删 44 条规则（收益比预估小一个数量级）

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

## 5. 验证

| 项 | 结果 |
| --- | --- |
| `npm run build` | 通过，2.6–2.9 s，入口仍 907.90 kB / gzip 288.10 kB（CSS 降 4.8 kB raw） |
| `npm test` | **1515 pass / 0 fail**，14.6 s |
| `npm run check:styles` | 通过（coverage 6828/29636 行，23%） |
| dev server `GET /` | 200 |
| `GET /api/player-data/global` | 200，3,614,080 B |
| `GET /api/local-config` | 200 |

（dev server 全程未重启、未 kill；归档操作不触碰任何被引用的路径。）

## 6. 下一步

按收益排序，详见 `docs/slim-down-candidates.md`：

1. **入口 907 KB**：291 个模块、0 第三方，全是应用代码；`App.tsx` 一个文件就占 163 KB（minified）。把低频弹窗改 `React.lazy` 可望到 820 kB 量级。
2. **CSS 不是删规则，是拆加载**：542 kB 单入口 CSS 每页全量下载，按视图拆才有效。
3. **`/api/player-data/global` 3.6 MB / p50 274 ms**：在线最大的单点延迟，改响应体要前后端一起动。

**明确不建议做的**：全仓死代码清理。证据见候选文档第 5 条——扫描 327 个 src 文件，导出符号「全文只出现一次」的数量是 **0**。

## 7. 死导出清理（2026-11-22）

上一节的结论基于「标识符全文只出现一次」的正则口径。本轮改用 TypeScript 编译器建引用图，并按「生产引用 / 仅测试引用」拆分，只删生产端零引用、测试端唯一覆盖的导出；「仅在本文件内部使用」的导出不动。

- `c412b9ed refactor: 清理死代码与废弃样式`（14 文件，+11/−1102）：删除重复实现 `src/browserPhotoAlbums.ts` 与已被 `migrateMovedVideoData` 取代的 `src/videoIdentityReconcile.mjs`；清理 `special-insight-*`、`tag-picker-*`、`tag-actor-editor` 等无引用样式及失效 CSS 变量。
- `420e88ed refactor: 清理无引用的死导出与死代码`（56 文件，+16/−894）：删除 48 个仅测试引用的导出及连带失效的辅助常量/类型，同步精简对应测试；`opencc-js`、`pinyin-pro`、`fast-xml-parser` 等依赖与 `public/` 资源均已确认在用。

保留：`/api/local-config/media-root/local-path` 与 `/api/media/compatible/remux` 仓内客户端已不调用，但设计文档记录为兼容/外部客户端接口，按「不影响现有功能」保留。

验证：`npx tsc --noEmit` 通过；`npm test` **1348 pass / 0 fail**；`npm run check:styles` 通过。
