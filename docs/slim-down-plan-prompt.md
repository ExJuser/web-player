# web-player 瘦身计划：三段式投喂 Prompt

> 用途：把「项目瘦身」拆成 3 个可直接粘贴给 agent 的任务。每段结束必须停下等人确认，不要连着跑。
> 基线数据采集于 2026-11-15，`git HEAD = 6e67c74b`。

---

## 0. 用之前先记住三件事

1. **这个项目的瘦身是「数据面」为主，不是代码为主。** 实测项目目录 18,564 MB 里，`.local-web-player-data` 占 18.5 GB，代码本体（src+server+shared+scripts）只有 4.4 MB。先把那 18 GB 里真正没用的清掉，收益是代码层的几百倍。
2. **最近 5 条 commit 都在删功能**（移除重复视频检测、移除手动剪辑标记、移除影片版本关系、移除生成修复版与剪辑版）。**残留没删干净**才是行数和体积下不去的根因，所以先做「墓碑清扫」再谈重构。
3. **不要在主分支上做。** 先 `git worktree add .worktrees/slim-down -b chore/slim-down`，18 GB 的删除和大面积删代码都在 worktree 里做。

---

## 1. 实测体检结论（agent 不必重测，直接引用；重测时覆盖）

| 指标 | 实测值 | 说明 |
|---|---|---|
| 项目目录（不含 node_modules / 媒体库） | 18.7 GB | 其中 .local-web-player-data 18.5 GB |
| `.local-web-player-data/` | 18,564 MB / 9,983 files | |
| ├ `enhancement-research/` | 11,249 MB / 1,290 files | 马赛克修复/增强研究产物，功能已移除 |
| ├ `compatible-media/` | 5,773 MB / 2 files | 「生成兼容 MP4」产物，AGENTS.md 已认定该功能为死代码 |
| ├ `rebuild-20261018/` | 728 MB / 698 files | 一次性重建产物 |
| ├ `build-tmp/` | 391 MB / 1,467 files | esbuild 临时目录，构建后不自清 |
| ├ `thumbnails/` | 88 MB / 4,020 files | **真实缓存，不许删** |
| ├ `research/` | 28 MB / 1,301 files | 一次性研究输出 |
| ├ `npm-cache/` | 25 MB / 303 files | |
| ├ `amane-actor-covers/` | 16 MB / 292 files | **真实缓存，不许删** |
| └ 根目录 `web-player.sqlite.bak-*` | 107 MB | 备份，主库同名文件才是活的 |
| 根目录 `web-player.sqlite-wal` | 14.9 MB | 主库旁文件，不许手删 |
| `logs/` | 51.5 MB / 422 files | 2026-07-24 至今未轮转，单文件最大 6.6 MB |
| `dist/` 总量 | 2,272 KB raw / 707 KB gzip | **构建于 2026-10-18，已过期 1 个月** |
| 主包 `index-*.js` | 918.8 KB raw / 289.2 KB gzip | |
| 全量 `index-*.css` | 542.0 KB raw / 82.7 KB gzip | |
| 代码行数 | 139,116 | src 87,496 / tests 29,677 / server 19,634 / scripts 2,102 / shared 207 |
| 单文件最大 | `src/styles.css` 19,080 行、`src/App.tsx` 9,447 行 | |
| git | 758 tracked files / .git 37 MB | |

**判断：磁盘是 P0，包体是 P1，延迟/内存是 P2，行数是 P3（行数只是结果，不是目标）。**

---

## 2. Prompt A —— 基线采集（只读，不改任何代码）

```text
你是 D:\code\codex\web-player 的资深维护者。本次任务只做「基线采集」，不改业务代码。

先完整读 AGENTS.md（UTF-8），再执行下列步骤。PowerShell 分步执行，不要用 &&。

## 硬约束
- 除 docs/slim-down-baseline.md 与 docs/slim-down-baseline.json 外，不得修改、新增、删除任何文件。
- 不得 `npm install`，不得改 config/app.json，不得提交 dist/。
- 构建只能 `npm run build`（走 scripts/build.mjs），禁止裸 `vite build` / `tsc && vite build`。
- 不要打开浏览器验证（AGENTS.md：默认只做静态自检）。

## 采集项
1. 记录 `git rev-parse HEAD`、`git status --short`、Node 版本、CPU 核数、物理内存。
2. `npm run build` → 记录构建耗时、dist 内每个 js/css 的 raw 与 gzip 字节、文件数、构建时间戳。
   注意：现有 dist 构建于 2026-10-18，源码最后改动 2026-11-15，必须先重建再采数，不要引用旧数字。
3. `npm run benchmark:large-library` → 搜索构建耗时、P50/P95。
4. 逐个运行 scripts/benchmark-*.mjs（search-chain / sort / home-cards / load-views /
   patch-write / route-dispatch / config-read / thumbnail-warmup / browser-scan），
   每项跑 3 次取中位数，同时记录该进程结束时 `process.memoryUsage().rss` 峰值。
5. `npm test` → 记录用例总数、通过数、总耗时。
6. `npm run check:styles` → 记录结果。
7. 磁盘与临时文件统计（只读，不删任何东西）：
   - `.local-web-player-data/` 每个一级子目录的 MB 与文件数
   - `logs/` 文件数、总大小、最旧/最新时间
   - 根目录散落文件（*.bak / *.sqlite* / cover-test-* / *.png 等）
   - 仓库内 `*.tmpdir`、`*.bak`、`*.orig`、`*.log` 残留
8. 代码行数：按 src / server / shared / scripts / tests 分目录统计，输出 Top 20 单文件。

## 输出
- docs/slim-down-baseline.json：机器可读，键名用上面每一项，值是数字（毫秒/MB/字节/行）。
- docs/slim-down-baseline.md：一张表 + 一段「哪三项最值得先动」的判断（各给一句理由）。
- 结束时用 5 行以内汇报，然后停下等我确认。

以后每一批改动都要和这份基线对比，所以数字必须可复现、写清运行环境。
```

---

## 3. Prompt B —— 清理清单（只读，一行代码都不改）

```text
继续上次的基线（docs/slim-down-baseline.md）。本次只出清单，不改代码、不删文件、不提交代码改动。

## 任务：产出三张表 + 一份保护名单

### 表 1 磁盘清理候选
对 `.local-web-player-data/` 每个子目录、`logs/`、根目录散落文件逐项给出：
名称 | 体积 | 文件数 | 是什么 | 代码里还有谁在写/读（grep 证据） | 删掉会影响什么 | 建议动作（删除 / 归档 / 加保留策略 / 保留）
特别注意：thumbnails/ 与 amane-actor-covers/ 是真实缓存，默认「保留」。

### 表 2 死代码墓碑
最近删掉的功能有：生成修复版/剪辑版（lada）、兼容 MP4、影片版本关系、重复视频检测、手动剪辑标记。
对每个功能全仓库搜残留（前端入口、命令注册、API 路由、sqlite 表与列、缓存目录名、类型定义、
docs 引用、测试夹具），列出「功能名 | 残留文件:行 | 判定依据 | 能否删」。
再补一轮常规死代码扫描：无引用导出、只在测试里出现的模块、注释掉的实现、
从未被 setState 调用的控制器、注册了但没有任何 UI 入口的命令。

### 表 3 性能热点
- 包体：主包 918.8 KB 里体积 Top 10 的模块来源（用 rollup 产物 + sourcemap 或 esbuild metafile 判断），
  指出哪些是「本该按需加载却进了主包」。
- CSS：src/styles.css 19,080 行里，有多少选择器在 src/**/*.tsx 中从未出现（给出统计方法与数字）。
- 延迟：基线里 P95 最差的 3 个 benchmark 项，各自对应的代码路径。
- 内存：服务端 RSS 最高的 3 个 benchmark 项，各自可能的原因（全量载入 / 缓存无上限 / 正则回溯）。

### 保护名单
列出「看起来像死的、其实不能删」的东西，每项一句理由。至少覆盖：
- tests/ 下 30 个 *contract* 测试保护的契约（tech-debt-guard、thumbnail-demand 等）
- 兼容旧运行时的 60 秒逐张兜底（legacyThumbnailModeUntil）
- sqlite 迁移与 loadUnfinishedMediaProcessingTaskSnapshots 的恢复路径
- config/app.json 与 .env.local 里的真实配置

## 死亡判定证据（至少满足 3 级才可写「可删」）
1. 静态不可达（rg 全仓库无 import/引用链）
2. 运行时零命中（该路径无测试覆盖、无日志、无 API 调用记录）
3. 配置/开关从未开启
4. 外部无调用方（浏览器端无入口、服务端无路由注册）

## 输出
一份 docs/slim-down-candidates.md：三张表 + 保护名单 + 「建议执行顺序（按 收益÷风险 排序）」。
不确定的一律标 UNKNOWN 并说明缺什么证据，不要猜。停下等我挑。
```

---

## 4. Prompt C —— 分批执行

```text
按 docs/slim-down-candidates.md 里我确认过的条目执行。一次只做一批，做完停下等我确认再下一批。

## 通用规则
- 每批一个独立 commit，commit message 用 `chore(slim): ...`。
- 每批结束必须：`npm test` 全绿 + 重跑相关 benchmark + 在汇报里给 before→after。
- 改动任何 src 源码文件后，注意仓库 CRLF/LF 混排：整文件重写会把行尾统一成 CRLF，
  导致按源码文本定位的测试（tech-debt-guard-contract 等）失败。改完跑全量测试，必要时转回 LF。
- 不删、不改任何 *contract* 测试；不为了让指标好看 skip 测试。
- 不新增依赖；不升级 major；不整文件格式化。
- 单批 diff 超过 400 行有效变更就拆批。

## 批次顺序

C1 磁盘清理（零代码风险，收益最大）
  - 先把「删除」改成「归档」：移动到 D:\_archive\web-player\<日期>\，输出归档清单（含体积/文件数/sha 前缀）。
  - 我确认后再真删。
  - 归档范围：enhancement-research、compatible-media、rebuild-20261018、research、根目录 sqlite .bak、
    cover-test-*.jpg、*.png 调试图。
  - build-tmp 单独处理：在 scripts/build.mjs 里构建结束后清空该目录（try/finally），并验证
    dev server 监听不受影响（vite.config.ts 已忽略 build-tmp）。

C2 日志轮转
  - 找到写 logs/ 的唯一入口（不要各模块各写一份）。
  - 实现按天文件 + 保留 7 天 + 总量上限 50 MB；启动时清理过期文件。
  - 验证：连续写 8 天份的假日志后只剩 7 个文件。

C3 包体
  - 先重建 dist，拿到真实基线（当前 dist 是 2026-10-18 的，不要用旧数）。
  - 目标：主包 ≤ 700 KB raw、CSS ≤ 300 KB raw、dist 总量 -25%。
  - 手段按风险从低到高：把误进主包的大依赖改成动态 import → 清理 CSS 死选择器 →
    检查 manualChunks 划分是否把公共代码复制进多个 chunk。
  - 每步都要给 gzip 前后数字，不允许「重构了但数字没动」。
  - 不许改 vite manualChunks 的分包语义（vendor-react / vendor-icons / vendor-opencc 是刻意的）。

C4 延迟与内存
  - 只改基线里最差的那 2 个热点，从数据面下手：避免全量重算、给搜索文档建索引、限制缓存条目数、
    避免每次请求重新解析配置、避免同步 fs。
  - 服务端指标用 benchmark 内 `process.memoryUsage().rss` 采样。
  - 前端内存无法在本仓库约束下自动测量（AGENTS.md 禁止开浏览器），
    只做「静态推断 + 给出用户手动在 devtools 采样的步骤」，不要伪造数字。

C5 代码行数（最后做）
  - 只做两类：删墓碑残留（表 2 里判定为「可删」的）、合并同一口径的重复实现（如番号提取、路径口径）。
  - 目标 -15%（约 -20k 行），不允许靠拆文件凑数——拆分不减少行数，只降单文件行数，单列为可选项。
  - 明确不做：App.tsx / styles.css 的大规模搬迁（风险高、行数不变、回归面大）。

## 每批汇报格式
改了什么 / 为什么安全（证据）/ 指标 before→after / 回滚方式 / 剩余风险 / 成本转移到了哪里。
```

---

## 5. 指标口径表（写进 prompt 的目标值）

| 指标 | 基线 | 目标 | 口径 / 命令 |
|---|---|---|---|
| `.local-web-player-data/` | 18,564 MB | ≤ 1.5 GB | 目录递归求和 |
| `logs/` | 51.5 MB / 422 文件 | ≤ 20 MB / ≤ 8 文件 | 7 天轮转 |
| 主包 raw / gzip | 918.8 KB / 289.2 KB（已过期，需重建） | ≤ 700 KB / ≤ 220 KB | `npm run build` + `gzipSync` |
| CSS raw | 542.0 KB | ≤ 300 KB | 同上 |
| dist 总量 gzip | 707 KB | ≤ 530 KB（-25%） | 同上 |
| 搜索 P95 | 待测 | -30% | `npm run benchmark:large-library` |
| API P95 | 待测 | -30% | benchmark-route-dispatch / load-views |
| 服务端 RSS 峰值 | 待测 | -25% | benchmark 内采样 |
| 代码行数 | 139,116 | -15% | 只算删除与去重，不算拆分 |

---

## 6. 不要做的事（直接写进每段 prompt 的硬约束）

- 不删 `dist/` 之外的构建产物策略外的东西；`thumbnails/`、`amane-actor-covers/` 是真实缓存。
- 不碰 `web-player.sqlite` 主库与 `-wal`；只处理 `.bak`。
- 不改 `config/app.json`、`.env.local`。
- 不裸跑 `vite build`（会用 C 盘 Temp 并失败）。
- 不在 PowerShell 里用 `&&`。
- 不整文件重写被测试读取的源码（CRLF 陷阱）。
- 不删/弱化 30 个 *contract* 测试。
- 不为了「看起来瘦」去删功能开关的另一半分支——先证明分支不可达。
- 不在没有 before→after 数字的情况下宣布「已完成优化」。
