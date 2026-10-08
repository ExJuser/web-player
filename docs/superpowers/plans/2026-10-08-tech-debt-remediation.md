# 技术债审计与整改计划（第二轮）

> 文档日期：2026-10-08
>
> 审计对象：`D:\code\codex\web-player`（React 19 + TypeScript + Vite 7 + 本地 Node ESM API），基线 HEAD `544f96d`
>
> 上次审计：[2026-09-12 技术债审计与整改计划](2026-09-12-tech-debt-remediation.md)（commit `7df9a20`，之后 **176 个提交**）
>
> 结论：**基线是健康的**（`node --test` 1249 项全绿、`tsc --noEmit` 零输出、`check:styles` 通过），第一轮"阶段 0"的止血确实还了债（标签数据丢失、刷片死锁、探测丢弃、仓库卫生等 12 项已修并有测试锁定）。但**阶段 1—5 基本没有开工**：`shared/` 不存在、`server/routes/` 不存在、`schema_version` 仍只写不读、`/api/*` 仍无同源校验，而 `App.tsx`（9,011→9,586 非空行）与 `styles.css`（18,085→18,409 非空行）**不减反增**。176 个提交带来的新功能又新增了 3 类必须先修的债：**破坏性后台任务在热重启/关停后无人认领**、**投屏会话没有服务端回收者**、**长任务出口（缩略图队列 / AI 流 / 服务端扫描）缺席并被命令总线放大**。

## 0. 审阅与执行记录

- 本轮为**只读审计**：未修改任何源码，只新增本文档。等确认后再动代码。
- 方法：6 个并行审计员分区读取 + 父代理逐条抽查复核。**已亲自复核并确认的关键结论**：`upsertMediaRoot` 无存在性校验（`server/mediaRoots.mjs:215-256`）、`/api/*` 无 Origin 判定（全仓 grep 无命中，`:1343-1347`）、`schema_version` 只写不读（`server/sqliteStorage.mjs:7,652`）、测试目录无版本一致性断言、`libraryCleanupTask.markInterrupted` 全仓零调用（`:253`）、`mediaProcessingTaskOwnership` 的 `dispose` 不含 cleanup task（`server/playerDataApiPlugin.mjs:2807-2812`）、`castService.listSessions` 给所有会话续 token（`:1846-1850`）、FNV-1a 共 10 份（`2166136261` 命中 10 个文件）、`src/idleChannel.css` 未登记契约（grep 0 命中）、5 个孤立组件各只有自身一处引用、`logs/` 208 个文件 25.3 MB 含 22 个 `.mjs`、9 份计划文档 125 个复选框全未勾选。
- **本轮修正了上一轮的两处误判**（见附录 B）：`assert.match(x?.groups?.body ?? "", /…/)` **不是永真断言**（空串匹配不上非平凡正则，断言会失败）；`PhotoAlbumPagination` 没有页码列表项，`aria-current="page"` 无对象可标，不该按缺陷处理。
- 严重度沿用上一轮定义：**P0** 正确性 / 用户数据 / 安全 / 可复现功能不可用；**P1** 显著维护成本、性能隐患或明确规则被违反；**P2** 整洁性与一致性。

### 0.1 执行记录

**批次 0（护栏与止血）已完成**，每项一个独立提交，可单独回滚：

| # | 提交 | 内容 |
| --- | --- | --- |
| 0.1 | `8493d95` | 新增 `tests/store-version-contract.test.mjs`：双端版本号、看图存档/扫描缓存版本、媒体扩展名集合必须一致（已实测拿掉一侧即红）；服务端补常量导出，客户端去掉 2 处硬编码 `version: 1` |
| 0.2 | `0e694ab` | 新增 `server/apiRequestGuard.mjs`：`/api/*` 拒绝 `Sec-Fetch-Site: cross-site`、拒绝 Origin 与 Host 不同源、拒绝不可信 Host（DNS rebinding）；非浏览器客户端照常放行，`/api/` 路径/方法/响应结构不变 |
| 0.3 | `a36c92b` | `upsertMediaRoot` 对 `source=local` 补绝对路径与目录存在性校验；新增 `resolveMediaPathInsideRealRoot`，`/api/media/<rootId>/<path>` 与图片预览读取前用 `realpath` 确认没逃出媒体根 |
| 0.4 | `785bd46` | `markInterrupted()` 现在真的停掉删除协程（以前只改状态字），并挂进所有权 `dispose` 与 `httpServer.close` |
| 0.5 | `e9cc9f8` | 删 5 个孤立组件（328 行）、15 个真死导出、`App.tsx` 3 个零引用回调 |
| 0.6 | `9c362e2` | 新增 `src/pollingSchedule.ts` 并接入清理页重扫（含失败退避与失败出口）、App 扫描进度、刷片分析状态、挂机投屏会话 |
| 0.7 / 0.8 | `d848d14` | 两处拖拽补 `pointercancel` 收尾；删 `loadInventory` 的 `silent` 死分支；`resolveLadaOptions` 去掉双非空断言 |

批次 0 结束时基线：**1277 项测试全绿**（审计时 1249）、`tsc --noEmit` 零错误、`check:styles` 通过。

### 0.2 批次 1（共享口径收敛）执行记录

| # | 提交 | 内容 |
| --- | --- | --- |
| 1.1 | `07a3cd8` | 新增 `shared/mediaConstants.mjs`：扩展名集合、50MB 阈值、忽略名单、4 个持久化版本号收敛成一份；`src/libraryCleanupCore.mjs`、`src/playerConstants.ts`、`src/photoAlbumStorage.ts`、`server/mediaRoots.mjs`、`server/sqliteStorage.mjs` 全部改为 import（保留原导出名），契约测试补断言"两侧确实同源" |
| 1.2 | `8a17fea` | 新增 `shared/hashUtils.mjs` + 「冻结输出」测试：FNV-1a 从 10 份实现收敛（`fnv1aNumber`/`fnv1aBase36`/`fnv1aNumberSeeded`，以及刻意保留的 `fnv1aNumberOverCodePoints`——刷片流用它，与前者在 emoji 等代理对上结果不同） |
| 1.3 | `095ec5b` | 新增 `shared/mediaIdentity.mjs` + 测试：`normalizeTagKey`、`createGlobalVideoId`、`parseGlobalVideoId`、`isGlobalVideoId` 收敛（含服务端内联拼串与校验正则）；`normalizeActorKey` 两侧口径本就不同，**待产品确认后再统一** |
| 1.5 | `2dc3395` | 新增 `server/ffmpegProgress.mjs`：mediaCompatibility 与 highlightMontage 的 `-progress` 解析合一（文案仍由调用方给，用户可见文字未变） |
| 1.6 | `5342be5` | `writeJsonFile` 改同目录 temp+rename，`updateIndex` 改走它；`readJsonFile` 只在 ENOENT 时回落默认值，IO 故障抛出、内容损坏留档 `.corrupt-<时间戳>` |

批次 1 已完成 1.1、1.2、1.3、1.5、1.6；**1.4（`videoVersionRelations` 整份重复）按计划留到下一轮**，因为它要先把两份 227 行实现逐函数比对确认等价、再搬进 `shared/`，属于"必须先补对照期望值测试再搬"的一类（现有测试是对两份实现跑同一组断言，只能证明"两边一致"）。

基线：**1290 项测试全绿**、`tsc --noEmit` 零错误、`check:styles` 通过。

> **环境备注（需要单独处理）**：`npm run build` 在当前机器上会在 `vite:esbuild-transpile` 阶段报
> `remove C:\Users\…\Temp\esbuild-…: Access is denied.`。该失败在批次 1 之前的 HEAD 上同样复现，
> 与本次改动无关；把 `TEMP`/`TMP` 指向项目内的 `.local-web-player-data/build-tmp` 后构建正常
> （这也正好符合 AGENTS「临时文件不放系统临时目录」的要求）。建议在批次 6 给 build/dev 脚本
> 固定项目内临时目录。

### 0.3 批次 1 收尾与批次 2（长任务出口）执行记录

| # | 提交 | 内容 |
| --- | --- | --- |
| 1.4 | `9dfda34` | `shared/videoVersionRelations.mjs`：11 个同名函数从"前后端各一份"收敛成一份，两侧薄包装；测试从"对两份实现跑同一组断言"改为**对共享本体断言并写死分组 id**，另加"不改动入参"与"两侧确为同一实现"两条 |
| 2.5 | `ede65f4` | 失联投屏会话由服务端自己收掉：只给非失联会话续媒体 token；新增 20s 看门狗（unref）探活，探得通就刷新活跃时间、探不通按普通投屏口径连续计数后收尾；`createSession` 遇到挡路的失联会话先探一次再判断（活跃会话不探测，`deviceBusy` 仍立即返回）；`listSessions` 顺手收掉已知失联且超时的会话 |
| 2.2 | `4a458ae` | `isMainVideoLoading` 由登记它的 effect 在 cleanup 里无条件收掉（加载中删片/丢片时不再永久为真，缩略图队列不再被永久让路） |
| 2.7 | `72d25d5` | 任务嗅探连续失败按 15s/30s 退避、成功即恢复；处理任务详情弹窗结束态补"重试"；删掉客户端第二份"等待原因码→文案"表（服务端已有一份，界面本来就取服务端文案） |

批次 1 到此**全部完成**（1.1—1.6；`normalizeActorKey` 因两侧口径本就不同，等产品确认后再统一）。

**批次 2（长任务出口与状态自检）已完成 7/7**：

| # | 提交 | 内容 |
| --- | --- | --- |
| 2.1 | `d99555e` | 缩略图队列给出失败清单与重试出口：新增 `src/thumbnailQueuePlan.ts`（分母只算本轮确实要产的项、失败记 id/文件名/原因并按 id 去重、成功即从清单划掉）；后台任务卡片只在有失败项时出一行 + 「重试失败项」；控制器新增 `retryToken`；命令总线注册 `player.thumbnail.retry` |
| 2.2 | `4a458ae` | `isMainVideoLoading` 由登记它的 effect 在 cleanup 里无条件收掉 |
| 2.3 | `4533b6c` | AI 生成支持中断：三条流式路由挂 `response close → AbortController` 并把 signal 透到 DeepSeek fetch；客户端每轮持有 runId + AbortController（作废上一轮，旧流不再改 state）；弹窗给「取消生成」；命令总线注册 `player.ai.cancel`，生成中三条 AI 命令给 `disabledReason` |
| 2.4 | `0010e66` | 媒体库扫描可取消（`throwIfScanAborted` 检查点 + `DELETE /api/media-roots/scan`，取消写 `cancelled` 不是 `failed`）；启动时把上一次的 `running` 扫描标 `interrupted`（`stats_json` 与 `status` 列都要改，否则界面仍显示"扫描中"）；`DELETE /api/media-roots/scan-cache` + `clearMediaRootScanCache`；客户端分开说"已取消/已中断"，任务行给「取消扫描」，命令总线注册 `system.scan.cancel` |
| 2.5 | `ede65f4` | 失联投屏会话由服务端自己收掉（看门狗探活 + 只给非失联会话续 token） |
| 2.6 | `312ad7d` | `recommendationFeed.resetCache()` 接进缓存清理；`media_scan_runs` 保留最近 50 次 |
| 2.7 | `72d25d5` | 任务嗅探失败退避（15s/30s）；处理任务弹窗结束态补「重试」；删掉客户端第二份等待原因文案表 |

**批次 2 唯一未做的子项**：`2.4` 里的"看图扫描补 `onProgress`/`signal`"（浏览器目录扫描的进度与取消）。
它只影响客户端看图扫描，与服务端扫描是两条路径，留到下一轮与批次 3 一起做。

基线：**1314 项测试全绿**、`tsc --noEmit` 零错误、`check:styles` 通过、构建通过。

> 备注：`node --test` 全量跑时偶发几条**真实定时器 / 真实 ffmpeg** 的用例失败（单独跑必过），
> 属并行负载下的既有 flake，与整改改动无关。已确认过的三条，遇到时先单独跑再判断：
> `cast-media-gateway` 的两条流式用例、`idle-cast-continuous-recovery` 的"电视抖动后恢复"、
> `idle-cast-enhancement-ffmpeg` 的"挂机增强连续流"（单独跑要 11.7 秒）。前两条尚未定位；
> 第二条的真实成因已定位并修掉（见下方 flake 说明），另有一条是我引入后修掉的。
>
> 并发编辑提醒（已解除）：2026-10-08 18:20—18:25 期间同一个工作树里还有另一份在制品（dev 热加载），
> 两边改同一个文件时**暂存必须精确到路径甚至 hunk**（`git add <file>` 会把别人同一文件里的改动一起带走）。
> 那份在制品已在 `b1d5413` 提交，此后的整改可以正常整文件暂存；但同一文件里若再出现别人的改动，仍按此口径处理。

**批次 3（`App.tsx` 拆分）进行中。** 下表左列用**审计文档自己的编号**（§2 的 E-x / F-x）；
没有编号的项写内容名，避免与 E-1…E-6 的原意混淆：

| 审计项 | 提交 | 内容 |
| --- | --- | --- |
| E-2 | `f5a43e3` | 演员元数据缓存的失效口径从"渲染期自增版本号"改为**按数据源引用比较**（`createVideoActorMetadataResolver` 接受 `identity`），删掉 `lastActorDataIdentityRef` / `actorMetadataVersionRef` 与那段渲染期代码 |
| E-3 | `a66dde1` | 5 处 setState updater 里的副作用（改 `videosRef`/`subtitlesRef`、`revokeObjectUrl`）改为"从 ref 算好下一份 → 有变化才写 ref + setState"；新增纯函数 `src/videoListUpdates.ts`；**新增 `tests/state-updater-purity.test.mjs` 守卫**（按括号配对切出 updater 实参，断言里面没有 `.current =` / `revokeObjectUrl`） |
| E-2 | `2ddd893` | 12 个 ref 的渲染期镜像（13 行平铺赋值）合并成一个**声明最早的 `useLayoutEffect`**；删掉只写不读的 `isScanningRef`；`useRatingDialog` 里唯一一处渲染期读 ref 改为读 state；守卫增加"组件体不得写 ref" |
| E-4 | `aabe300` | 看图对象 URL 表收敛成单一真相 `useObjectUrlStore()`（`urls` 渲染用 / `read()` 回调读最新 / `apply()` 唯一写入口）；`usePhotoObjectUrls` 入参从三个收敛成一个 |
| E-5 | `7c251ef` | **旧数据迁移改表驱动单一实现**（`src/legacyStoreMigration.ts` + 6 条测试）：原先两套，其中 `loadDirectoryMedia` 那条只迁 3 类却把旧文件删掉——收藏/标签/统计/观看记录/内嵌字幕直接丢 |
| F-3（布局几何两份） | `9aeddcf` | 播放器双栏布局口径收敛到 `src/playerLayout.ts`（纯函数 + 8 条测试）：同一套列宽计算原先写了两遍、列间距兜底 16 与 12 不一致；顺带修掉 `parseFloat(...) \|\| 兜底` 把合法的 `gap: 0`（影院/全屏变体）当成"读不到"而多减 12~16px |
| （无编号）扫描状态 | `9d2827e` | 媒体库扫描状态收敛到 `useMediaScanTaskController`：`isScanning` + 逐库进度轮询 + 结束后留 8 秒 + 取消扫描；三处扫描入口改用 `beginMediaScan`/`endMediaScan`，`useMediaLibraryInputController` 的入参从 `setIsScanning` 换成 `endMediaScan`，App 不再持有扫描态 setter |
| （无编号）快捷键拦截 | `5686203` | 播放器快捷键的拦截口径抽成 `src/playerShortcutGuard.ts`（`resolvePlayerShortcutBlockReason` 返回命中的原因，含 `form-control`）：AGENTS 那条"任何破坏性确认弹窗打开时快捷键都要停"从源码文本断言变成行为断言（5 条测试） |
| F-1（视图拆分，第一步） | `4e5913d` | 外壳类名抽成 `src/appShellClassName.ts`（状态→类名清单 + 5 条测试）：原先是一行 15 个插值的模板串，「界面处于哪些状态」只以 class 形式存在；这份清单同时是后续按视图拆 JSX 的切分依据 |
| F-1（props 契约，第二步） | `f28f121` | `PlayerTopBar` 的 16 个搜索相关 props 打包成 `search: PlayerTopBarSearchProps`（48 → 32 个 props）；组件内部靠解构别名一个字没改，风险集中在类型与调用点。过程里被 CRLF、continue 顺序、以及 `backgroundTasks={...}` 在 App 里出现两处各绊了一次（错插的块被 tsc 立刻指出） |
| F-1（props 契约，第三步） | `017903d` | `PlayerTopBar` 的 7 个导航回调打包成 `navigation`；自身 props 48 → 26（另有 search / navigation 两个打包类型）。手法同上：签名解构回原名，组件内部零改动 |
| F-1（props 契约，第四步） | `dee1f1d` | `versionItems` / `onManageVersions` / `onSelectVersion` 打包成 `versions`：自身 props 26 → 24（另有 search / navigation / versions 三个打包类型）。合计 48 → 24 |
| F-2（按键处理） | `0b8f88d` | 按键重复策略收敛成 `src/shortcutActionPolicy.ts`（清单 + `shouldRunShortcutAction`，5 条测试）：原先十来处各自写 `if (!event.repeat)`；刻意保留 `toggleShortcuts` 允许重复的现状并在注释里写明原因（改它属行为变化） |
| F-3（App 直连接口） | `f7da8b7` + `86d491c` + `c6f26ca` | App 原先自己 fetchJson 打 10 个接口，已把归属明确的 8 个交回 client 模块：`mediaRootScanCache.scanMediaRoots`、`localConfigClient` 的三个、新建 `mediaVideoClient`（重命名/删除）、`ladaClient`（能力探测）与 `subtitleClient`（translated 字幕探测）；后两个都单列 client 而不是塞进纯逻辑模块——纯逻辑模块被测试直接 import，node 测试加载器不解析无扩展名相对导入，加进 `localApiClient` 会让测试连模块都加载不了 |
| F-2（删片状态收尾） | `b3417be` | 删片时"从十四类按影片存的数据里摘掉它"抽成 `src/videoStoreRemoval.ts`（纯函数 + 4 条测试）+ `videoScopedStoreKinds` 清单：新增一类带影片维度的数据时有明确落点，漏掉只会留下孤儿行 |

### F-1 实测与重新定界（2026-10-08，`App.tsx` 9893 行）

原来的整改方向写的是"视图拆分"。实测 JSX 构成之后这个方向需要重新定界——**JSX 里已经没有多少可抽的东西了**：

| 区域 | 行数 | 说明 |
| --- | --- | --- |
| 组件体（hooks / 回调，`return` 之前） | **8510** | 真正的大头 |
| `app-shell` + 拖拽浮层 | 36 | |
| `player-column` | 691 | 一级子元素只有 **2 个**：`<PlayerTopBar>`（474 行 props）与播放器画面 `<div>`（216 行） |
| 播放列表 / 全屏条件块 | 180 | |
| 已抽出的对话框（props 编排） | 476 | 37 个组件调用 |

结论：**"按视图拆 JSX"能省的行数很有限**（真正可拆的只有画面块与两个条件块，合计约 400 行），
而 `App()` 的问题主要来自那 8510 行 hooks/回调——也就是**控制器抽取**，正是 E-1…E-7 / F-2 / F-3 一直在做的事。

F-1 剩余计划因此改为（按价值排序）：

1. **继续控制器抽取**：每抽一块 App 就少几十到几百行，且新模块能带测试；
2. **收敛 `PlayerTopBar` 的 props 契约**：已完成第一步（16 个搜索 props → `search` 对象，48 → 32）；剩余 32 个里背景任务 / 主题 / 版本切换各成组，可继续按同一手法收（解构别名让组件内部零改动）；
3. **播放器画面块抽成 `PlayerStage`**：`player-frame` 那 216 行已经是一个自洽单元（一堆指针事件 + 多路播放分支），是 JSX 侧唯一值得动的一刀；
4. 两个条件块的收纳收益最小，放最后。

### 交接清单（2026-10-08 会话结束时的真实状态）

**基线**：`node --test` **1359 项全绿**、`npx tsc --noEmit` 零错误、`npm run check:styles` 通过、
`npm run build` 通过（Windows 上若报 `remove C:\…\Temp\esbuild-…: Access is denied.`，
先 `$env:TEMP = (Resolve-Path ".local-web-player-data\build-tmp").Path` 再跑——环境问题，与代码无关）。

**行数**：`App.tsx` 9892（会话开始时 10037）、`styles.css` 21305、`commandRegistry.ts` 986。

**新增模块 12 个**（都带测试或守卫）：`appShellClassName`、`ladaClient`、`legacyStoreMigration`、
`mediaVideoClient`、`playerLayout`、`playerShortcutGuard`、`shortcutActionPolicy`、`subtitleClient`、
`useMediaScanTaskController`、`useObjectUrlStore`、`videoListUpdates`、`videoStoreRemoval`。

**下一轮的起点（按建议顺序）**：

1. **批次 2 遗留**：看图扫描补 `onProgress` / `signal`（长扫描目前无进度、不可取消，是用户可感知的缺口）。
   参考实现：服务端那条已做完（`throwIfScanAborted` + `DELETE /api/media-roots/scan` + `useMediaScanTaskController`）。
2. **F-1 第 3 步**：画面块抽 `PlayerStage`（`App.tsx` 里 `player-frame` 那个 `<div>`，约 216 行）。
3. ~~**F-3 最后 1 处**~~：已完成（`cd997e4`，`src/mediaProcessingTaskApi.ts`）；App 里只剩把 `fetchJson` 当依赖注入传给子模块的三处，不再直接打接口。
4. `confirmDelete*` 控制器搬迁（纯逻辑与守卫都已就位）。
5. **批次 4**（样式治理；`check:styles` 现已每次报告覆盖率：实测 23% 由 9 个 feature 模块管辖，`styles.css` 21305 行与 `responsive.css` 是盲区——先决定是继续拆模块文件还是给盲区加守卫，见 `460e8dc`）、**批次 5**（命令总线与 a11y）、**批次 6**（工程化，含把
   `tech-debt-guard-contract` 这类 indexOf 源码断言换成行为断言——本会话已顺手升级过两条）。
6. 待产品定口径：`normalizeActorKey`（客户端 `src/actorNfoCore.mjs` 与服务端 `src/sqliteStorage.mjs`
   对空格/标点的处理不同）。

**三条已记档的并行 flake**（遇到先单独跑再判断）：`cast-media-gateway` 两条流式用例、
`idle-cast-enhancement-ffmpeg` 的挂机增强连续流（单独跑 11.7 秒）。`idle-cast-continuous-recovery`
那条的真实成因已定位并修掉（`6134dc4`）。

**E-2 的两条口径（改前先审计，别再猜）**：
1. **为什么必须是 `useLayoutEffect` 而不是 `useEffect`**：App 里有一个 `useLayoutEffect`（播放元素与当前影片一致性检查）也读 `currentVideoIdRef`，而 layout effect 整体早于 passive effect 执行——用 `useEffect` 同步会让它读到上一提交的值。
2. **为什么可以搬**：全仓扫描 `refName.current` 的读取点后确认 **1376 行之前一处读取都没有**（最早的读取在 1385），所以把镜像放在这个位置，同一提交里所有读者（含 layout effect）拿到的仍是本次渲染的值。渲染期读者只有 `useRatingDialog` 一处，已改成读 `videos` state。

`useMemo` 体内的两处 ref 回写（系列标题索引 `seriesTitleByVideoIdRef`、播放搜索记录集 `playlistSearchRecordsRef`）**刻意保留**：回写是"下一轮比较"的输入，是这两个身份稳定缓存的组成部分，挪出去只是把渲染期写入换个位置，代码里已写明原因。

**顺手修掉一个我自己引入的测试 flake**（`6134dc4`）：批次 2.5 的会话看门狗是真实 `setInterval`（默认 20 秒），而 `tests/idle-cast-continuous-recovery.test.mjs` 用 `now: () => clock` 只控制假时钟、不控制定时器——文件在有负载时跑过 20 秒，看门狗就会在断言中间把会话收掉，表现为并行跑全量时偶发 `a TV that comes back after a transient silence is not treated as disconnected` 失败（单独跑必过）。该 harness 显式传 `sessionWatchdogIntervalMs: 0`；机制验证过：把间隔临时改成 50ms，该文件立刻 3 条失败（含偶发那条），改回 0 后 15 条全过。

批次 3 剩余：`confirmDeletePhotoAlbum` / `confirmDeleteCurrentPhoto` 的**控制器**抽取（纯逻辑已经抽过：两者都走 `photoAlbumDeletionState`，本轮已加源码守卫钉住；剩下的长是权限检查、文件删除、落库与回执）、
视图拆分（F-1）、F-3 剩余的 3 处直连接口（translated 字幕探测、缩略图裸 `fetch`、highlights/analyze
与处理任务端点——留待与对应控制器一起搬）、
快捷键的按键→动作**调用链**（拦截口径与按键重复策略都已抽成纯模块，剩下的 if/else 是十来个本地回调的分发）。

基线：**1359 项测试全绿**、`tsc --noEmit` 零错误、`check:styles` 通过、构建通过。
`App.tsx` 9861 行（批次 3 开始时 10037 行；抽出的模块都带测试）。



---

## 1. 审计口径与基线

### 1.1 基线快照

| 指标 | 上次审计文档记录 | 本次实测（2026-10-08） |
| --- | --- | --- |
| 前端 `src/**/*.{ts,tsx}`（不含 `.d.ts`） | 262 个 / 51,493 行 | **295 个 / 61,062 行**（非空 57,067） |
| 前端 `src/**/*.css` | 约 21k 行（`styles.css` 一个文件） | **14 个 / 28,598 行**（非空 24,698） |
| 服务端 `server/**/*.mjs` | 41 个 / 12,148 行 | **52 个 / 20,340 行** |
| 测试 `tests/**/*.mjs` | 133 个 / 18,076 行 / 823 项通过 | **192 个 / 29,680 行 / 1249 项通过** |
| `tsc --noEmit` | 零错误 | 零错误 |
| `check:styles` | 通过 | 通过（但只覆盖 22.6% 的样式行，见 G-1） |

**最大的 6 个文件（总行数 / 非空行）**

| 文件 | 本次 | 上次 | 变化 |
| --- | --- | --- | --- |
| `src/styles.css` | 21,305 / 18,409 | 20,930 / 18,085 | **+375 / +324** |
| `src/App.tsx` | 10,003 / 9,586 | 9,403 / 9,011 | **+600 / +575** |
| `server/sqliteStorage.mjs` | 2,854 | 2,290 | +564 |
| `server/playerDataApiPlugin.mjs` | 2,846 | 2,349 | +497 |
| `server/casting/castService.mjs` | 2,222 | —（新功能） | 新增 |
| `server/recommendationFeed.mjs` | 1,601 | 约 1,300 | 增长 |

### 1.2 变更热点（最近 400 次提交按文件改动次数）

```
137  src/styles.css
129  src/App.tsx
 51  server/playerDataApiPlugin.mjs
 36  AGENTS.md
 35  server/casting/castService.mjs
 33  src/commandRegistry.ts
 31  src/BackgroundTasksCard.tsx
 30  src/styles/features/library-cleanup.css
 28  src/LibraryCleanupSection.tsx
 27  tests/command-registry.test.mjs
```

排名前二的改动热点仍然是两个最大的单体文件，与上一轮完全相同——**"改得最多的地方最难改"这条判断没有改善**。

## 2. 上一轮整改的落实情况

| 上一轮条目 | 状态 | 证据 |
| --- | --- | --- |
| 0.1 D-A1 标签身份（用户数据丢失） | ✅ 已修 | `src/useTagDialogDraft.ts:42-54` 双集合 `seenSystem`/`seenUser` + `kind` 区分；保存路径 `src/App.tsx:2203` 只写 user 标签 |
| 0.2 D-A2 刷片流死锁 | ✅ 已修 | `src/RecommendationFeedSection.tsx:242-266` 在途集合 + 无条件 `finally` 复位 |
| 0.3 D-A3 探测结果丢弃 | ✅ 已修 | `src/useMediaProbeController.ts:23-30,52-99` 同 key 复用 Promise、按请求身份收尾 |
| 0.4 D-A5 海报 object URL 泄漏 | ✅ 已修 | `src/videoThumbnail.ts:151-165` 测量 URL 在 `finally` revoke |
| 0.5 D-A9 看图扫描缓存串槽 | ✅ 已修 | `src/photoAlbumStorage.ts:467` 读写恒带 `rootId`；服务端支持显式 rootId |
| 0.6 D-A6 三个扫描入口 `finally` | ✅ 已修 | `src/App.tsx:4005↔4093`、`5993↔6197`、`6217↔6286` |
| 0.7 仓库止血（AGENTS.md 入库、logs 出 git） | ✅ 已修 | `git ls-files AGENTS.md` 有输出；`git ls-files logs` 只剩 `.gitkeep` |
| 0.8 风格契约补登记 2 个模块 | ✅ 已修，且后续外移都补了 | `scripts/style-contract.config.mjs` 现登记 9 个模块 |
| 0.10 46 处 CSS 空值断言 | ✅ 已加守卫（结论需修正） | 见附录 B |
| 0.11 D-C7 快捷键守卫回退 | ✅ 已修并有契约测试 | `src/App.tsx:7445-7454`；`tests/tech-debt-guard-contract.test.mjs:20-31` |
| 0.12 三条命令补 `disabledReason` | ✅ 已修 | `photos.random`、`system.duplicate`、`player.cinema` |
| 0.9 死代码清理 | ✅ 本轮批次 0.5 补做 | 删 5 个孤立组件 + 15 个真死导出 + App 3 个零引用回调 |
| 阶段 1 共享口径（`shared/`） | ✅ 本轮批次 1 完成 | `shared/{mediaConstants,hashUtils,mediaIdentity,videoVersionRelations}.mjs`；仅 `normalizeActorKey` 待产品确认 |
| 阶段 2 服务端拆分 / 数据库 / 同源校验 | ⚠️ 部分 | 同源校验（A-1）、原子写（1.6）、清理任务所有权（0.4）已做；`server/routes/` 拆分与 `schema_version` 迁移未做 |
| 阶段 3 `App.tsx` 拆分 | ⚠️ 部分 | 删死代码与修 `isMainVideoLoading` 已做（批次 0.5/2.2）；11 个抽取候选仍未做，文件仍近万行 |
| 阶段 4 样式拆分 | ⚠️ 部分 | 新增 3 个 feature 模块，但 `styles.css` 本身没变小；检查盲区仍 77% |
| 阶段 5 工程化与防线 | ⚠️ 极少 | 双 lockfile、tsconfig 漏 server/tests、`logs/` 以新形态回归、命令对账测试缺失 |

## 3. 本轮技术债清单

### A. 安全与破坏性操作

#### A-1 `[P0]` `/api/*` 仍无同源 / CSRF / token 校验（旧债 D-F 第 1 条）

**证据**：`server/playerDataApiPlugin.mjs:1343-1347` 的中间件只判 `request.url?.startsWith("/api/")`；全仓 grep `Origin|Sec-Fetch-Site|csrf` **0 命中**。`server/requestUtils.mjs:42-44` 的 `parseJsonBody` 直接 `JSON.parse(await readBody(...))`，**不校验 `Content-Type`**。

**可达路径（按真实浏览器行为分级）**：

1. **无需预检的简单请求已被打通**：跨站页面用 `fetch(url, { method:"POST", headers:{"Content-Type":"text/plain"}, body:'{…}' })` 即可命中任何 JSON 接口。可触发的状态变更包括 `POST /api/recommendations/analysis`（:1459，起大模型全库分析，烧 token）、`POST /api/local-config/media-root`（:1915，注册媒体根）、`POST /api/cache-status/clear`（:1976，清派生缓存）、`POST /api/cast/sessions`（:1385）。另有 **`GET /api/media-roots/scan`（:1585）是 GET 却强制全量重扫**，`<img src>` 即可触发。
2. **带二次确认的破坏性接口（`POST /api/media-roots/cleanup` :1790、DELETE 类）** 需要 `prepare` 返回的 `confirmationId`（:1726/:1792）或触发 CORS 预检；普通跨站页面读不到响应、预检也过不了，**当前打不通**。
3. **DNS rebinding 下全部可达**：攻击者域名先解析到自己、再解析到 `127.0.0.1`，浏览器按同源处理，`DELETE /api/media/video`（:2188）、`DELETE /api/photo-albums/album`（:2208，递归删盘）不再有预检和同源策略保护。配合 `--host` 暴露到局域网时风险更高。

**整改方向**：中间件入口统一判定 `Origin` / `Sec-Fetch-Site`（同源或本机来源放行，跨站拒绝 403）；JSON 接口要求自定义头（如 `X-Local-Player: 1`）以强制跨站预检，或校验 `Content-Type: application/json`；`/api/media-roots/scan` 改为 POST 或要求自定义头。**不改任何 `/api/` 路径、方法与响应结构**（破坏性接口的响应体只在被拒时新增 403）。

#### A-2 `[P0]` 媒体根注册不校验目录、路径逃逸校验缺 `realpath`（旧债 D-F 第 2、3 条）

**证据**：`server/mediaRoots.mjs:215-256` 的 `upsertMediaRoot` 全程没有 `stat`/`access` 就 `writeJsonFile`（对照同文件 `:356-364` 的 `updateMediaRootInfo` 有 `stat` + `isDirectory` 校验）；`:997-1018` 的 `resolveMediaPath` 只做 `path.resolve` + `startsWith` 前缀判断，**无 `realpath`**（对照删除路径 `:1114-1117` 就做了 realpath 二次校验）。

**后果**：把任意目录（含 `C:\`）注册为媒体库后即可通过 `GET /api/media/:rootId/:path` 读取；媒体根内的 symlink/junction 可指向根外，绕过 `:1015` 的前缀判断。与 A-1 组合后是完整的"跨站任意文件读取"链路。

**整改方向**：`upsertMediaRoot` 对 `source === "local"` 补 `stat` + `isDirectory`；`resolveMediaPath` 补 `realpath` 逃逸校验（复用删除路径的写法）。补测试：符号链接指向根外时必须 403/404。

#### A-3 `[P0]` 库外清理任务没有所有权与中断口径，热重启/关停后仍在删盘（新债）

**证据**：

- `server/libraryCleanupTask.mjs:74-133` 的删除协程只认 `running.paused` / `abortController.signal.aborted` / `running.cancelled`。
- `server/libraryCleanupTask.mjs:253-262` 的 `markInterrupted()` **全仓零调用**（grep 只有定义处）。
- 热重启的所有权收尾只收影片处理任务：`server/playerDataApiPlugin.mjs:2807-2812` 的 `dispose` 里只有 `mediaProcessingTaskManager.shutdown()` + `shutdownMediaProcessingRuntime()`；`httpServer.close` 分支（`:2817-2825`）同样不含 cleanup task。

**后果**：vite 热重启（改 `server/*.mjs` 或 vite 配置即触发）会在同一进程重建插件实例，旧实例的删除协程继续 `verifyEntry → removeFile`，而新实例的 `GET /api/media-roots/cleanup-task` 回 `{status:"idle"}`——**磁盘在被持续删除，界面上没有任何任务、没有暂停/取消入口**。这同时违反 AGENTS「同一进程里任务队列只能有一个所有者」与「破坏性操作必须有确认或就地撤销」。`httpServer.close` 之后同样不 abort，关停期间删除不受监督。

**整改方向**：把 cleanup controller 纳入 `claimMediaProcessingTaskOwnership` 的 `dispose`（abort 运行体 + `markInterrupted()`），并让 `markInterrupted` 真正停掉协程而不是只改状态字；`httpServer.close` 分支同步收掉。补测试：拿两次所有权后旧实例的任务必须停止且不再产生 `onEntryRemoved`。

### B. 数据库与持久化

#### B-1 `[P1]` `schema_version` 仍只写不读，`ensureColumn` 无条件执行（旧债 D-E 第 1 条）

**证据**：`server/sqliteStorage.mjs:7` `const schemaVersion = 10;`、`:652` `this.setMeta("schema_version", String(schemaVersion));`；全库无 `getMeta("schema_version")` 驱动的迁移分支，建表全部 `CREATE TABLE IF NOT EXISTS`，`:644-651` 七个 `ensureColumn` 无条件跑，`:680-687` 的 `dropObsoleteFeatureTables` 靠 `hasTable` 硬判。唯一测试 `tests/sqlite-storage.test.mjs:756` 只断言写入值。

**后果**：旧库升级不可控、不可回滚，也无法回答"这个库是哪一版"。**整改方向**：用 `getMeta` 驱动有序迁移步骤（`ensureColumn` 收进步骤内），配套"旧 schema 库升到新 schema"测试 + 备份/回滚脚本；作为独立提交（高风险，先备份）。

#### B-2 `[P1]` 非原子 JSON 写 + 读失败静默成"没有数据"（旧债 D-B10 / §2 F 第 5 条）

**证据**：`server/jsonFiles.mjs:4-15` —— `readJsonFile` 的 `catch { return fallback }` 把"损坏/权限不足"与"从没写过"合并；`writeJsonFile` 直接 `writeFile` 就地覆盖（对照 `server/mosaicStore.mjs:4-9` 已有正确的 temp+rename）。绕过它自己读改写一遍的还有 `server/playerDataApiPlugin.mjs:906-917` 的 `updateIndex`。

**后果**：`config/app.json`（媒体根配置）与 `index.json` 断电/并发写会损坏，且损坏后静默回落默认配置。**整改方向**：`writeJsonFile` 改 temp+rename；`readJsonFile` 区分 `ENOENT` 与其他错误（后者带 `error` 字段或上抛）。

#### B-3 `[P1]` 派生缓存清理出口不完整

- **刷片内存缓存不随清理失效**：`server/recommendationFeed.mjs:718,747-755` 的 `cachePromise ??=` 加载后永不重载；`server/sqliteStorage.mjs:170-185` 已把 `recommendation_segments` 标成可清，但没有任何地方让 `recommendationFeed` 丢缓存 → 用户在"本地缓存"里清掉片段池/反馈后，界面数字与候选集不变，下一次分析还会把内存数据写回库。
- **`media_scan_runs` 无保留上限**：写入 `server/sqliteStorage.mjs:2064-2088`，删除只能靠用户手动清分组（对照 `media_processing_tasks` 有 200 条上限）。
- **孤儿行无自愈**：`recommendation_feedback` 被定为 `clearable:false`（`server/sqliteStorage.mjs:178-185`），改名/重压制后旧行永久留存并被算进会话语义。

**整改方向**：`createRecommendationFeedService` 暴露 `resetCache()` 并在清缓存命中 `recommendation_*` 分组时调用；`media_scan_runs` 加保留上限；扫描提交时按当前 `scan.videos` 的 id 集合 GC 一次。

### C. 前后端"各写一份"的口径代码（旧债 D-B 主体，全部未修）

#### C-1 `[P1]` FNV-1a `hashString` 从 4 份涨到 **10 份**

**证据**（判据：同时出现 `2166136261` 与 `16777619`）：`src/playerLibraryUtils.ts:91`、`src/videoVersionRelations.ts:51`、`src/actorDiscovery.ts:7`、`src/videoGrowthRings.ts:69`、`src/HomeTagExplorerDialog.tsx:36`、`src/playerStorage.ts:1238/1253/1269`（同一文件 3 份）、`server/videoVersionRelations.mjs:20`、`server/recommendationFeed.mjs:46`。其中 `videoGrowthRings.ts` 与 `actorDiscovery.ts` 逐字相同，`playerLibraryUtils.ts` / `videoVersionRelations.ts` / `server/videoVersionRelations.mjs` 的 base36 版逐字相同。`server/hashUtils.mjs` 是 SHA-256，与这批无关，谁也没用它。

**整改方向**：`shared/hashUtils.mjs` 提供 `fnv1aNumber` / `fnv1aBase36` 两个导出，两侧 import。

#### C-2 `[P1]` 全局 `videoId` 的格式契约有 4 处定义

**证据**：`src/playerLibraryUtils.ts:82-84` ↔ `server/mediaRoots.mjs:414-416`（`createGlobalMediaId`）+ `:447-449` 包装 ↔ `server/highlightMontage.mjs:336` 内联拼串 ↔ `server/playerDataApiPlugin.mjs:669` 的校验正则 `/^[^|]+\|.+\|-?\d+(?:\.\d+)?\|-?\d+(?:\.\d+)?$/`。

**后果**：id 一旦不再匹配，播放进度、标签、收藏、时长全部错位。**整改方向**：`shared/mediaIdentity.mjs` 提供 `createGlobalVideoId` / `parseGlobalVideoId` / `isGlobalVideoId`，两侧只做薄包装。

#### C-3 `[P1]` `normalizeTagKey` / `normalizeActorKey` / 版本关系推断 / ffmpeg 进度解析仍是多份

| 口径 | 位置 A | 位置 B |
| --- | --- | --- |
| `normalizeTagKey` | `src/tagUtils.ts:147-157`（带 Map 缓存） | `server/sqliteStorage.mjs:31-37` |
| `normalizeActorKey` | `src/actorNfoCore.mjs:19` | `server/sqliteStorage.mjs:39-41`（**口径本就不同**，需产品确认） |
| 版本关系推断（11 个同名函数） | `src/videoVersionRelations.ts:35-237` | `server/videoVersionRelations.mjs`（整份） |
| `parseVideoVersion` | `src/videoVersionUtils.ts:40-45` | `server/videoVersionRelations.mjs:28-44` |
| ffmpeg 进度解析（**同端两份**） | `server/mediaCompatibility.mjs:415-446` | `server/highlightMontage.mjs:210-234` |
| 媒体扩展名 | `src/playerConstants.ts:9-10` | `server/mediaRoots.mjs:20-21` |
| 原子 JSON 写 | `server/mosaicStore.mjs:4-9` | `server/jsonFiles.mjs:12-15` |

版本关系那两份只由 `tests/video-version-relations.test.mjs:21-27` 做**同源互测**（两侧跑同一组断言）——只能证明"两边一致"，两侧同时写错时不报。

#### C-4 `[P1]` 版本常量双端各一个，且全仓零断言（旧债 D-B8）

**证据**：`src/playerConstants.ts:12` `playerDataStoreVersion = 6` ↔ `server/sqliteStorage.mjs:8` `playerStoreVersion = 6`（注释写"必须保持一致"）；`server/sqliteStorage.mjs:9` `photoAlbumStoreVersion = 1` 与客户端硬编码版本各自存在。`grep playerStoreVersion|playerDataStoreVersion` 在 `tests/` **0 命中**；阶段 1.3 计划的 `tests/store-version-contract.test.mjs` 不存在。

**整改方向**：常量进 `shared/mediaConstants.mjs`，两侧再导出；新增一致性断言测试。**这一条成本极低，建议作为第一批的第一个提交**（它是 C-1~C-3 搬迁的前置护栏）。

### D. 长任务与状态自检（对照 AGENTS 四条自检）

| 任务 | 进度可见 | 可暂停/取消/重试 | 命令总线 | 主要问题 |
| --- | --- | --- | --- | --- |
| 影片处理任务队列（马赛克/剪辑/高能） | ✅ 百分比 + 排队位置 + 等待原因 | ✅ 排队态移出 / abort / 置顶 / 重试 | ✅ `player.task.*` | 嗅探失败无退避（D-7 末条）；卡片与 plan 各算一遍"能否取消" |
| 刷片片段分析 / 全库升级 | ✅ 分子分母按扫描结果 | ✅ 暂停/继续/取消/重试失败项 | ✅ `feed.*` | 3s 轮询无可见性门控（D-5）；清缓存不失效内存（B-3） |
| **缩略图生成队列** | ❌ 只有转圈 | ❌ 无取消/重试 | ❌ 无 | **D-1** |
| 服务端媒体库扫描 | ✅ rootsCompleted/rootsTotal | ❌ 无取消路由 | ❌ 无 | **D-3** |
| 看图媒体库扫描（浏览器目录） | ❌ 只有"正在扫描…" | ❌ 无 signal | ❌ 无 | 见 D-3 合并项 |
| 库外文件清理 | ✅ done/total + 已释放字节 | ✅ 暂停/继续/取消/按失败项重试 | ✅ `cleanup.*` | 重扫轮询无失败出口（D-4）；所有权缺口（A-3） |
| 投屏与挂机连续流 | ✅ prepared/planned + 三种文案 | ✅ 断开/重试/跳过 | ⚠️ 只注册了失联会话断开与增强档 | **D-6** |
| 下载监控 | ✅ 进度/速度/ETA | — | ❌ 无 | 样板级实现；但"放弃下载"入口全仓没有（H-1） |
| AI 字幕/摘要/回顾 | ⚠️ 分段文字 | ❌ 无 signal / runId / 取消 | ⚠️ 有命令但守卫不看 loading | **D-2** |

#### D-1 `[P1]` 缩略图队列：无进度、无出口、失败不留痕（旧债未修）

**证据**：`src/useThumbnailQueueController.ts:47-144` 只有内部数组，无对外进度；失败出口 `:76-79` 只返回 `{ status: "failed" }`；`src/App.tsx:6322-6343` 把它写进 `playlistThumbnailStore`（该 store 只有 `setMany`/`clear`），`clear()` 仅在换库时触发。

**后果**：一批缩略图失败后只能看到空占位，没有"几个失败、为什么"、没有重试入口；违反四条自检的①与④。**整改方向**：控制器上报 `{done,total,failed[]}`，失败清单落到后台任务卡片那一行并提供重试，注册 `player.thumbnail.retry` + `disabledReason`。

#### D-2 `[P1]` AI 流没有 `signal`/`runId`/取消，且命令可并发重入（旧债未修）

**证据**：`src/aiStreamClient.ts:10-15` 不接收 `signal`；`src/useAiSubtitleController.ts:43-85/87-138/140-188` 三处都是 `setXxx("") → await readAiTextStream(onDelta: 追加)`，无 runId；`src/commandRegistry.ts:714-737` 四条 AI 命令的 `disabledReason` 只判"有没有字幕/API Key"，**不看生成中**；服务端 `server/playerDataApiPlugin.mjs:776-899` 不监听 `request` 的 close。

**后果**：连续两次触发同一入口（浏览器按钮 disabled，但命令面板与 AI 意图仍可）会让两段答案首尾相连写进同一个 state；关掉页面后服务端继续烧 token。**整改方向**：`readAiTextStream` 接 `signal`；三个入口各持 `runIdRef` 只接受当前 run 的 delta；服务端 `request.once("close", abort)`；命令补 `isAiLoading` 守卫。

#### D-3 `[P1]` 服务端媒体库扫描无取消路由，重启后 `running` 快照没有中断口径（旧债未修）

**证据**：`server/playerDataApiPlugin.mjs:1866-1876` 只有 `GET /scan-status`；`:1878-1908` 的 `/scan-cache` 只有 GET/PUT（**无 DELETE**）；`:1084-1179` 的 `scanMediaRootsOnce` 单飞且整条链路不接受 `signal`；`server/sqliteStorage.mjs:2064-2093` 的 `media_scan_runs` 在启动时没有任何"把上次 running 收成 interrupted"的逻辑。

**后果**：几十分钟的大库扫描无法中止；扫描期间服务重启后，任何按 `/scan-status` 判断进度的入口（例如库外清理页）会一直显示"扫描中"。看图扫描（`src/photoAlbumScan.ts:83-131`）无 `onProgress`、无 `signal`，只有一句"正在扫描看图媒体库…"。**整改方向**：扫描线程接 `AbortSignal` + 新增 `DELETE /api/media-roots/scan`；启动时把非终态 run 标 `interrupted` 并在 `scan-status` 里带出；看图扫描补 `onProgress`/`signal`。

#### D-4 `[P1]` 库外清理页"重新扫描"的轮询没有失败/超时出口（新债）

**证据**：`src/useLibraryCleanupPage.ts:374-400` —— `isScanning = scanProgress?.status === "running"`，1.2s `setInterval` 里 `.catch(() => undefined)`（:395）静默吞掉失败且不计次、不降频、不退出；配合 `src/LibraryCleanupSection.tsx:242,247` 的 `disabled={controller.isScanning}` 与"扫描中"文案。

**后果**：服务端重启或接口持续失败后，按钮永久显示"扫描中"并禁用，只能刷新页面。**整改方向**：对齐 `src/useMediaDownloadMonitor.ts:81-179` 的"失败计数 + 退避 + 连续失败给出口"，并给 `isScanning` 最长等待上限。

#### D-5 `[P1]` 三处轮询没有 `document.hidden` 门控（旧债 P2 未修）

**证据**：`src/App.tsx:1037-1049`（扫描进度 1.5s）、`src/App.tsx:1211-1225`（刷片分析 3s）、`src/RecommendationFeedSection.tsx:307-327`（3s）。对照样板：`src/useMediaDownloadMonitor.ts:82-91`、`src/useMediaProcessingTaskSync.ts:110,211-218`、`src/casting/useCastSessionsMonitor.ts:64-71,114-118`；`src/useIdleChannelController.ts:300-333,380-394` 的挂机轮询也没有门控（新债）。

**整改方向**：抽一个"可见性 + 活跃节奏 + 失败退避"的小工具（`useMediaDownloadMonitor` 就是现成模板），四处统一。

#### D-6 `[P1]` 投屏会话没有服务端回收者，且 `listSessions` 给断连会话续命（新债）

**证据**：`server/casting/castService.mjs:1846-1850`

```js
listSessions() {
  const active = [...sessions.values()];
  active.forEach((session) => gateway.extend(session.tokenId));   // 不看 state
  return { sessions: active.map(publicSession), updatedAt: Date.now() };
},
```

会话状态只在客户端轮询 `getSession` 时推进（`:1904-1910` 的 `failures >= 3 → disconnected`）；全文件只有挂机连续流用的 `session.idleTimer`，非挂机会话没有服务端定时器，`disconnected` 之后也不会自动 `sessions.delete`。

**后果**：网页异常中断（没有轮询）后会话状态永不推进、token 被持续续期，同一台电视永远 `deviceBusy`——与 AGENTS「持续失联后服务端自己收掉这条会话」相冲突。**整改方向**：`listSessions` 只对非 `disconnected` 会话续期；对 `disconnected` 或 `lastUpdatedAt` 超阈值的会话走 `closeIdleSession` 同一收尾。

#### D-7 `[P2]` 任务嗅探失败后没有退避

**证据**：`src/useMediaProcessingTaskSync.ts:106-114`（`schedule()` 只看 `hasActiveTask` 与 `isDocumentHidden`）与 `:191-205`（catch 只累加 `failureCount`、只把行标成"失去联系"，不改节奏）。**后果**：任务在跑时服务端退出，客户端以 1 秒一次一直重试（下载监控 3 次失败后降到 60s，投屏会话 30s）。**整改方向**：把 `failureCount` 纳入节奏计算，阈值口径留在 `src/mediaProcessingTaskSyncPlan.ts`。

### E. React 与异步状态

#### E-1 `[P1]` `isMainVideoLoading` 没有出口，缩略图队列被永久让路（新债）

**证据**：`src/App.tsx:6415-6419`（`useLayoutEffect`：`if (!element || !currentVideo) return;` → 置 true）；复位只有 `handleCanPlay`（`:6486-6487`）与 `handleError`（`:6491-6492`）；cleanup `:6514-6520` **不复位**。而 `currentVideo` 变 null 的真实路径存在：`:5101-5117`（删除当前影片且没有下一部）、`:4857`（路由里的影片已不在库中）。消费方 `src/useThumbnailQueueController.ts:55`：`if (isScanning || isMainVideoLoading || …) return;`。

**后果**：加载中删片/丢片后无人复位 → 缩略图队列停止产出，直到用户成功打开另一部影片触发 canplay（可自愈，故记 P1）。属 AGENTS「不能把 loading 当成可跳过的终态」的同类缺陷。**整改方向**：loading 改为按 videoId 登记的集合，或让 cleanup / 提前 return 分支无条件收掉本次登记。

#### E-2 `[P1]` render 期间写 ref 15 处 + revision 计数器（旧债 D-A8 未修，含 4 处新增）

**证据**：`src/App.tsx:832`、`:1320-1330`（11 行连续 ref 赋值）；**新增** `:1962-1971`（render 里写 `lastActorDataIdentityRef` 且 `actorMetadataVersionRef.current += 1`，只作缓存 key）、`:2035-2040`（`useMemo` 体内写 `seriesTitleByVideoIdRef`）、`:7840`。revision 计数器仍在：`:1001-1002` 的 `videoStatsRevision`/`watchActivityRevision` 被 6 个 `useMemo` 与 1 个 effect 当依赖。控制器同模式：`src/usePhotoAlbumRuntime.ts:90-108`、`src/usePlaybackSegmentController.ts:32-33`。

#### E-3 `[P1]` `setState` updater 内做副作用 7 处（旧债 D-A4 未修 + 4 处新增）

**证据**：`src/App.tsx:3288-3300`（updater 内写闭包变量 + `subtitlesRef`）、`:3795-3799`、`:4180-4197`、`:4262-4272`、`:4274-4284`（四处 `setVideos` updater 内写 `videosRef.current`，**均为新增**）、`src/useEmbeddedSubtitleController.ts:176-183`、`src/useManualSubtitleController.ts:44-52`（updater 内 `revokeObjectUrl`）。

**后果**：StrictMode 双调用或并发渲染丢弃结果时可能 revoke 掉仍在使用的 object URL（字幕/视频源失效），或把 ref 写成未提交的值。违反 AGENTS「React state updater 必须保持纯函数」。

#### E-4 `[P1]` `photoObjectUrls` ref + state 双份真相，且新增了第二个写者（旧债 D-A7 恶化）

**证据**：ref `src/App.tsx:714`、state `:842`，两者一起传给 hook（`:3200-3211`）；App 侧手工同步 4 组（`:1405-1411`、`:5620-5645`、`:5784-5809`、`:7082-7087`）；`src/usePhotoObjectUrls.ts:168,225,302-305` **hook 内部也写同一个 ref**（unmount 时 revoke 全部并清空 ref，但不调 `setPhotoObjectUrls({})`）。

**整改方向**：ref 私有化到 hook 内部，App 不再直接读写；对外只暴露 `releasePhotoObjectUrls(ids)`。

#### E-5 `[P1]` legacy→global 迁移写了两套共 11 段同构循环，且口径已漂移

**证据**：`src/App.tsx:3843-3949` 内 8 段同构循环（progress/favorites/videoTags/videoRatings/videoComments/videoStats/watchActivity/embeddedSubtitles）；`:6081-6096` 又内联 3 段（只迁 progress/ratings/comments）。**漂移点**：新增一类 store 时，走 `loadDirectoryMedia` 的路径会静默漏掉 5 类。**整改方向**：表驱动单一实现，两处共用。

#### E-6 `[P2]` 库外清理页 `loadInventory` 的 `silent` 是死分支

**证据**：`src/useLibraryCleanupPage.ts:303,306,320` 的 `!silent` 分支永不执行——5 个调用点全传 `{ silent: true }`（`:326,389,731,756,998`）；`isLoading` 实际只由 `loadBrowse`（`:256,296`）驱动，清单重载没有任何 loading 反馈（违反自检①）。

### F. `App.tsx` 结构与视图

#### F-1 `[P1]` `App.tsx` 10,003 行 / `App()` 9,417 行（旧债 D-C1，未拆且增长）

**证据**（TS Compiler API 实测 + 正则复核，两法一致）：`App()` 起 `:587`、止 `:10003`；`useState 186 / useRef 88 / useEffect 64 / useCallback 193 / useMemo 111 / useLayoutEffect 2`（上轮 200/88/61/174/111，`useCallback` +19）；`return (` 在 `:8644`，JSX 1,360 行。上一轮 §4 阶段 3 列的 11 个抽取候选**一个都没做**。

#### F-2 `[P2]` 巨型函数 10 个

`loadDirectoryMedia`（`:5988-6199`，212 行）、键盘 effect 匿名函数（`:7374-7586`，213 行，内含 `handleKeyDown` 176 行）、`confirmDeletePhotoAlbum`（`:5685-5850`，166）、`removeDeletedVideoFromState`（`:4871-5028`，158）、`confirmDeleteCurrentPhoto`（`:5553-5683`，131）、`confirmRenameVideo`（`:4498-4607`，110）、`importLegacyStoreForScannedRoot`（`:3843-3949`，107）、播放器 layout effect（`:6415-6521`，107）、`scanPhotoLibraryRoots`（`:1552-1648`，97）、`loadGlobalMediaLibrary`（`:4002-4095`，94）。>60 行 19 个。

#### F-3 `[P2]` 跨层职责与内联重复

- App 直接发 10 个 `fetchJson`（`:3390/3679/3752/4010/4149/4510/5087/6793/6826/6955`）+ 1 个裸 `fetch(`（`:4223`）+ 3 处把它当 DI 注入子模块。
- 布局几何算了两份且默认值不一致：`:3336-3353`（拖拽，`columnGap` fallback **12**）vs `:5902-5968`（自适应，fallback **16**）；`minPlayerWidth = 420` 两处魔法数；`ResizeObserver` 与 `window.resize` 双通道算同一函数（`:5973-5979`）；`:5920` `const controlsHeight = 0;` 恒零残留。
- ffmpeg 能力判断内联 7 处（`:3442,3449,3479,3527,6727,6819,6837`）。
- 权限/写入类提示语模板重复 9 处（`:5042,5047,5519,5586,5678,5735,5845,1660,1748`）。
- 同一段"赋值 refs + setVideos/setSubtitles/setMediaRootStatuses + applyPlayerDataStore + 选片"写了三份（`:4036-4077`、`:6163-6185`、`:3969-3972`）。

#### F-4 `[P2]` 3 个新出现的零引用符号

`src/App.tsx:1155` `refreshRecommendationBlocks`、`:3227` `findMatchedSubtitleForVideo`、`:3823` `clearLoadedMedia`（整文件全词命中数 = 1，跨 src/server/tests 复核同）。

#### F-5 `[P2]` 拖拽监听在 `pointercancel` 分支泄漏

`src/App.tsx:3361-3370`：`pointermove` 只在 `handlePointerUp` 内移除，`pointerup` 注册为 `{ once: true }`，没有 `pointercancel` 处理、没有卸载清理 → 触摸/笔输入被系统取消后监听永久留在 document 上并逐次叠加（与画中画那次"每开关一次多叠一层"同类）。

#### F-6 `[P2]` `App.tsx` 内 `libraryStats!` 三处非空断言

`:8757,8758,8775`。**实测当前不会为 null**（`:2666-2671` 与 `:8738` 在同一 render 内同源判断），故从上一轮的"最危险"降级；但仓库无错误边界，一旦分支条件分叉就整树卸载。`src/ladaPreferences.ts:63,65` 的 `source!.device!` 双断言更值得先处理。

### G. 样式与主题

#### G-1 `[P1]` 77% 的样式代码不在任何有效检查内（旧债 D-C3 未修）

**证据**：`scripts/check-style-contract.mjs:217-222` 只遍历 `styleModules`（9 个 feature 文件）；`:162-185` 的 `checkSelectorOwnership` 虽然读全部 src CSS，但只搜 13 个已登记前缀，而 `styles.css`(21,305 行) / `responsive.css`(644) / `idleChannel.css`(57) 里这些前缀命中 **0 次** → 该函数对这三个文件零产出。结果是：受检行 6,478 / 28,612 = **22.6%**（规则口径 20.9%）。

**整改方向**：给 `styles.css`/`responsive.css` 增加三类检查——`!important` 白名单（放行 `::cue` 与 reduced-motion）、硬编码色基线冻结（只减不增）、浅色双选择器成对性；`idleChannel.css` 登记进 `styleModules`。

#### G-2 `[P1]` 浅色/深色两条路径不成对（旧债 D-C3 未修）

**口径**：剥离开头的 `.app-shell[.state]*.theme-light` 或 `:root[data-theme="light"]` 作用域后比较键集合。结果：`.app-shell.theme-light` 出现 929 次 vs `:root[data-theme="light"]` 747 次；`styles.css` 中**仅一侧存在的选择器 272 个**（其中 197 个是"纯可镜像"），反向 54 个（上一轮 259/68）。漂移最严重：`styles.css:16501-16650`(61)、`14401-14550`(47)、`14651-14800`(46)、`15401-15550`(36，反向 root-only 的 `.home-tag-explorer-*`)、`14826-14975`(17)。

**具体后果**：`styles.css:14870-14885` 的浅色滚动条只挂 `.app-shell.theme-light *`，`:root[data-theme="light"] *` 缺失 → 定制画中画小窗（body 是 `.document-pip-body`，只设 `documentElement.dataset.theme`）在浅色下仍是深色轨道。`library-cleanup.css:1471-1486` 是仓库里唯一严格双写的样本，可作模板。

#### G-3 `[P1]` 60 个类名 / 239 条选择器行的死规则（新债）

**检测法**：CSS 提取 1,421 个唯一 `.class` → 在 `src/**/*.{ts,tsx,mjs}` 搜字面量 → 排除 53 个 `前缀-${}` 动态类名与 lucide 运行时类名 → 再核 `tests/`（0 命中）与 `index.html`（无 class）。确认实例：`.series-menu*`（已改 `.playlist-series-group`）、`.nfo-tag-candidate*`（已改 `.nfo-candidate-*`）、`.tag-all-toggle*`/`.tag-picker-*`（已改 `.tag-view-tabs`）、`.home-section-toggle*`（功能整体移除）、`.cache-status-summary*`（已改 `.cache-status-overview`）、`.episode-action-button`（已改 `.episode-action-menu`）、`.actor-dashboard-header`、`.player-mode-indicator`/`.mode-anime`/`.mode-special`、`.photo-immersive-exit`、`.home-library-stats-grid`、`.tag-actor-editor*`、`.document-pip-badge` 等。

#### G-4 `[P2]` 非 `::cue` 的 28 处 `!important` 是特异性对战

`styles.css` 共 56 处，其中 28 处在 `::cue` / `::-webkit-media-text-track-container`（AGENTS 明确要求，正当），另 28 处是深浅两侧对轰：`1313/1320/1321` ↔ `16137/16755-16792`（`video-search-comment`）、`13260-13311` ↔ `16792`（`cache-status-*`）、`9525-9529`、`5131`（`width:34px !important`）。

#### G-5 `[P2]` `src/idleChannel.css` 完全在治理之外（新债）

**证据**：57 行、20 处硬编码色（0.35 处/行，全仓最高），由 `src/IdleChannelSection.tsx:11` 单独 `import "./idleChannel.css"`；既不在 `src/styles/index.css` 的导入序列（`checkStyleEntry` 只校验那份清单），也未登记 `styleModules`（grep 0 命中）。好消息是它第 2 行是仓库里少见的正确成对写法。

#### G-6 `[P2]` 原生控件主题缺口

- 缺 `option` 覆盖：`.cast-enhancement-settings > select`（`styles.css:9643` ↔ `CastEnhancementSettings.tsx:84`，含 disabled option）、`.video-version-relation-row select`（`:1612` ↔ `VideoVersionRelationDialog.tsx:70-71`）→ 深色下展开项仍是 UA 白底。
- 全仓无 `input[type="checkbox"|"radio"]` 规则，只有 6 处容器级 `accent-color`；漏 `ActorEditDialog.tsx:70,82`、`LibraryCleanupBrowser.tsx:41,111`、`LibraryCleanupList.tsx:124`、`FolderAccessDialog.tsx:39`。
- `input[type="range"]` 在 `styles.css` 0 条规则（播放器音量/进度依赖 UA 默认）。

#### G-7 `[P2]` `responsive.css` 与 `styles.css` 的移动端规则互相覆盖

同选择器属性冲突 3 处：`.top-bar`（`styles.css:19064 align-items:flex-start` @1280 × 19064/19167 vs `responsive.css:219 stretch` @720）、`.top-actions`（`19069 flex-end` vs `231 flex-start`）、`.control-row`（`19167 stretch` @640 vs `402 start` @720）。`src/styles/index.css:2-3` 把 responsive 排在 styles 之后 → 同特异性下 responsive 永远赢。断点分裂：640px 块 117 条 vs 720px 块 23 条。641-720px 区间 `.top-actions` 无 `flex-wrap` 且 `body{overflow:hidden}` —— **可能被裁切，需浏览器实测确认**。

#### G-8 `[P2]` 硬编码色 2,859 处、token 采纳率低

`styles.css` 2,859 处硬编码色（2,181 hex + 678 rgb）、`var(--…)` 736 处；`color:#667085` 抄在 **31 个不同规则块**（最大一条 `:14401` 一个色值挂 36 个选择器）、`#f5f7fb` 出现 102 次（= `--color-text-primary`）、`border-radius:6px` 97 条（= `--radius-control`）。`foundations/tokens.css` 定义 57 个唯一 token，其中 5 个从未被 `var()` 使用，23 个浅色块未覆写。`check-style-contract.mjs:131` 的正则**不认 `hsl()`**，`growth-rings.css:290-296` 的 7 处 hsl 因此免检通过。

### H. 交互层与可访问性

#### H-1 `[P1]` 命令总线整类缺席（旧债 D-C6 只修了一半）

`createAppCommands` 现返回 **142 条**命令；上一轮点名的 3 条缺 `disabledReason` 已修（`photos.random`、`system.duplicate`、`player.cinema`），投屏补了 4 条画质增强。但下列子系统仍是 **0 命令**（约 120 个入口行）：

| 子系统 | UI 入口（示例） | 命令 |
| --- | --- | --- |
| 多路播放（进入/退出/布局/联动/全通道动作） | `PlayerViewControls.tsx:95`、`MultiViewPlayer.tsx:52,163-188,199,222,245-255,299,314` | **无** |
| 投屏（开面板/重搜设备/系统投屏/DLNA 设备/停止当前） | `casting/CastControl.tsx:50,66,86,93,108`、`BackgroundTasksCard.tsx:490,495` | **无**（只有失联会话断开与增强档） |
| 看图媒体库管理（新增/刷新全部/重新授权/**移除**） | `PhotoRootStatusCard.tsx:48,52,86,90` | **无** |
| 看图筛选/排序/顺序/刷新 | `PhotoAlbumToolbar.tsx:48,55,63,71,83` | **无** |
| 图集卡片（打开/从头/编辑标签/**删除整个图集**） | `PhotoAlbumCard.tsx:38,44,81,85,89,93` | **无** |
| 千图（洗牌/生成/**取消**/删除作品/换目标/4K/8K） | `MosaicStudioSection.tsx:577,578,581,589,592,632-634,647,680` | **无** |
| 演员视图（封面管理/纠正演员/待归档/换一批） | `ActorDashboardSection.tsx:333,340,341,386,411,442,457,463,468,478` | **无** |
| 片段面板（连播/筛选/**删除高能片段**） | `PlaybackSegmentPanel.tsx:110,119,135,165,258,261` | **无** |
| 刷片条目动作（收藏/静音/下一条/不感兴趣/恢复屏蔽标签） | `RecommendationFeedSection.tsx:613,618,864-946` | **无** |
| 任务取消类（取消重复检测/取消刷片分析/重试兼容 MP4/关闭留痕行） | `BackgroundTasksCard.tsx:586,590,607,621,623,630,631,657` | **无** |
| 下载（无出口） | `BackgroundTasksCard.tsx:312,534-668` | **无，且 UI 本身没有暂停/取消/重试** |

**取消类与破坏性入口缺席直接违反 AGENTS「长任务的暂停/继续/取消/重试入口必须同时注册到 `commandRegistry.ts`」。**

#### H-2 `[P1]` 没有"UI 入口 ↔ 命令"对账测试，缺口必然再长回来（旧债未修）

**证据**：`tests/command-registry.test.mjs` 全篇手搓 context，最弱断言是 `commands.length > 60`（`:281`），不读任何组件源码；全仓唯一把组件源码与注册表一起读的是 `tests/library-cleanup-chrome-contract.test.mjs:29-33`（只锁 `cleanup.selectPage`）。**本轮新增的多路播放、演员视图、片段面板、看图四类 0 命令，没有任何测试变红。**

#### H-3 `[P2]` 命令守卫与 UI 禁用条件 7 处不一致

| 命令 | 命令守卫 | UI 侧条件 | 方向 |
| --- | --- | --- | --- |
| `system.addLibrary` | 无 | `PlayerTopBar.tsx:299 disabled={isScanning}` | 命令更宽松 |
| `cast.stop.<id>` | 无 | `BackgroundTasksCard.tsx:517 disabled={isStopping}` | 命令更宽松 |
| `player.pip` | `videoDisabled` + 支持性 | `PlayerViewControls.tsx:78` 还判 `isCasting` | 命令更宽松 |
| `player.cast.enhance.*` | `castEnhancementDisabledReason` | `CastControl.tsx:43` 还判 `protocol === "native"` / `isEnhancementChanging` | 命令更宽松 |
| `feed.upgrade-library` | `outdated > 0` | `RecommendationFeedSection.tsx:452` 还要求无进行中分析 | 命令更宽松 |
| `feed.toggle-analysis` | `analyzing\|queued\|paused` | `:450` `analyzing\|queued\|upgrade` | 命令更严格 |
| `photos.favorite` 等 | `activeView === "photoViewer"` | 图集列表页 `PhotoAlbumCard.tsx:47` 收藏按钮可点 | 命令更严格 |

**正例**：`player.task.*` 用 `isActiveMediaProcessingTask`（"在跑"而不是"有没有记录"）判断，应作为口径模板；建议把 UI 的禁用条件提升为 context 字段，禁止注册表重写判断。

#### H-4 `[P1]` 非模态 popover 的 Escape 不 `preventDefault`，会顺带触发影院/隐私模式（旧债未修 + 1 处新增）

7 处只 `setIsOpen(false)`：`PlayerOptionControls.tsx:89-90`、`casting/CastControl.tsx:23-24`、`PlayerEditSegmentMenu.tsx:29-30`、`PlayerTimelineControls.tsx:139-140`、`PhotoDashboardSection.tsx:136-137`、`PhotoViewerHeader.tsx:95-100`、**`IdleChannelSection.tsx:34-35`（新）**。而 `src/App.tsx:7380-7396` 的 Escape 分支在 `isFormControl` 判定**之前**且不检查浮层状态。正确样板：`PlayerTopBar.tsx:173-178`、`PlayerTopBarTools.tsx:40-45`（`stopPropagation` + 归还焦点）。

#### H-5 `[P2]` 可访问性零散缺口

- `src/CommandPalette.tsx:84-97` 有 `aria-activedescendant` 但缺 `role="combobox"`/`aria-autocomplete`；`restoreFocusRef` 仍初始化为 `document.body`（`:53`）。
- `src/ShortcutDialog.tsx:61` + `src/useShortcutSettings.ts:80-95`：非录制态先 `preventDefault+stopPropagation` 再 return → 焦点在弹窗内时 Escape 被吞、弹窗关不掉。
- `role="tab"` 4 处无键盘实现：`PlaylistPanel.tsx:266-287`、`PlaylistArchiveTabs.tsx:25-38`、`PhotoAlbumTagDialog.tsx:140-143`、`SpecialInsightsCard.tsx:300-313`。
- 非模态浮层误用 `role="dialog"` 且无 `aria-modal`：`IdleChannelSection.tsx:116,166`（新）、`TagDialog.tsx:174`、`PlayerOptionControls.tsx:114`、`CastControl.tsx:63`。
- `MosaicStudioSection.tsx:592` 用 `span[role=button][tabIndex=0]` 但无 `onKeyDown`（Enter/Space 无效）。
- `library.search.clearHistory`（`commandRegistry.ts:566-574`）绕过 AGENTS 要求的"应用内就地确认"（UI 侧 `VideoSearchView.tsx:287-311` 有确认态）。

### I. 死代码、测试质量与工程化

#### I-1 `[P1]` 5 个孤立组件（333 行）+ 14 个真死导出（旧债 D-G，阶段 0.9 未做）

孤立组件：`RatingFilterCard.tsx`(129)、`PlayerEditSegmentMenu.tsx`(79)、`PlayerHighlightControls.tsx`(55)、`DuplicateVideoGroupCard.tsx`(38)、`HomeLibraryStats.tsx`(32)——每个在全仓只有自身一处引用。真死导出 14 个：`appConfig.ts:5 photoAlbumScanCacheStaleMs`、`appRoute.ts:111 ActorRoute`、`:112 CreativeRoute`、`appTypes.ts:124 AppTask`、`backgroundTasksSummary.ts:66 cleanupBackgroundTaskRowCount`、`browserMediaScan.ts:33 hasDirectoryReadPermission`、`commandRegistry.ts:923 getCommandIds`、`libraryCleanupTaskStore.ts:64,68 hasActiveCleanupTask/hasCleanupTaskContent`、`mediaProcessingTaskClient.ts:82 toMediaProcessingTaskStates`、`photoAlbumStorage.ts:520 clearCachedPhotoAlbumScan`、`playerStorage.ts:1425 savePlayerVideoTags`、`:1671 writePhotoAlbumFolderHandle`、`:1734 clearPhotoAlbumLibraryRoots`。另有 178 个"仅文件内使用却仍 export"（`playerStorage.ts` 19 个最多）。

#### `[P1]` I-2 59% 的 src 文件从未被测试 import；`App.tsx` 零执行覆盖

**口径**：只认 `import … from "../src/…"` 与 `importTsModule(new URL("../src/…"))` 两种真实加载（排除 `readFile` 源码文本读取），再沿 src 内相对 import 做传递闭包。结果：295 个 src 文件中 **176 个（59%）零加载**，合计约 3.9 万行；其中 `.tsx` 113 个、`use*` hook 49 个。最重的几个：`src/App.tsx`(10,003)、`src/useLibraryCleanupPage.ts`(1,029)、`src/MosaicStudioSection.tsx`(731)、`src/casting/useCastController.ts`(634)、`src/MosaicViewport.tsx`(524)、`src/TagDialog.tsx`(519)、`src/documentPipController.ts`(474)。对比上一轮直接 import 率 38% → 34%（分子涨、分母涨更多）。

#### I-3 `[P1]` 432 条断言依赖源码文本，其中 2 处依赖 `\n` + 缩进

**证据**：16 个测试文件读 `.tsx`/`.css` 原文并断言，合计 432 条 `assert`。脆弱定位：`tests/tech-debt-guard-contract.test.mjs:17` 用 `appSource.indexOf("if (\n        !currentVideo")`（8 空格缩进，且 AGENTS 已记录行尾被改写会让它失败）、`tests/library-cleanup-confirm-contract.test.mjs:14` 用 `indexOf("\n  }, [")`。**仓库没有任何 eslint/prettier 配置**，格式化即假失败或掩盖真回归。

**整改方向**：这两处改成 AST/函数体定位或稳定的 `data-*` 标记；把纯逻辑（快捷键守卫列表、分页边界）抽成可 import 的函数后写行为测试；补 prettier + `.gitattributes` 固定行尾。

#### I-4 `[P1]` 工程化卫生（旧债 D-H 未修）

- **双 lockfile 并存**且 `pnpm-workspace.yaml` 内容是一个坏占位符（`allowBuilds: esbuild: set this to true or false`），而 `start.cmd:46` / `README.md:89` 都用 `npm install`。
- `tsconfig.json:19` 仍只 `include: ["src", "vite.config.ts"]` 且 `allowJs:false` → `server/` 52 个 + `tests/` 192 个 `.mjs` 完全不受 `tsc --noEmit` 约束（上一轮 174 个文件，现 244 个）；无 `@types/node`，`src/vite-config.d.ts` 的手写声明仍在。
- `package.json:15-17,22-23` 把 `@vitejs/plugin-react`/`vite`/`typescript` 放在 `dependencies`，而 `esbuild` 正确在 `devDependencies`；9 个 `scripts/benchmark-*.mjs` 只有 1 个有入口。
- `vite.config.ts:29` 的 `id.includes("node_modules/react") || id.includes("node_modules/react-dom")` 冗余；缺 `chunkSizeWarningLimit`/`build.target`。

#### I-5 `[P1]` `logs/` 以新形态回归，且 dev server 仍在监听它

**证据**：`logs/` 208 个文件 / **25.3 MB**，含 22 个 `.mjs` 诊断脚本，全部被 `.gitignore:20 logs/*` 忽略（**不可评审**）；而 `vite.config.ts:14-22` 的 `server.watch.ignored` 列表**仍缺 `**/logs/**`** —— 正是 AGENTS 记录的 `EMFILE` / `FSWatcher` EBUSY 崩溃路径。

#### I-6 `[P2]` 文档与现实不符

`docs/superpowers/plans/` 下 9 份计划文档共 **125 个复选框全未勾选**（`2026-07-19-persistent-media-processing-task.md` 24 项、`2026-07-04-staged-app-refactor.md` 23 项全空但目标已回退，属误导性文档）。`README.md:195` 仍只列 `styles.css`/`responsive.css`（实际 `src/styles/` 有 11 个 css + `idleChannel.css`）；`README.md:170` 的 API 清单缺 `/api/cast`、`/api/recommendations`、`/api/idle`、`/api/local-config`、`/api/player-data`；`:192` 的 `server/` 示例列 11 个文件（实际 52 个）。

#### I-7 `[P2]` 组件级重复

分页 **5 套**（`PlaylistPagination.tsx`、`PhotoAlbumPagination.tsx`、`VideoSearchPagination.tsx`、`ActorDashboardSection.tsx:446,478` 手搓两处、`MosaicStudioSection.tsx`；`PlaybackSegmentPanel.tsx:4,223` 是唯一正确复用影片分页的）；进度条 **14 处**手写 `<span style={{width}}>`；统计条 2 份逐行相同（`HomeLibraryStats.tsx:10-31` 与 `PhotoAlbumStats.tsx:10-31`，前者同时是 I-1 的孤立文件）；确认弹窗 3 套；卡片下拉菜单 5 套（其中 4 套 `<details>` 已共用 `App.tsx:616-634` 的外点关闭逻辑，换壳成本低）。

#### I-8 `[P2]` 其他整洁度

- `src/ladaPreferences.ts:63,65` 双非空断言。
- `localStorage` key 现 **4 套命名**（`local-web-player-*`、`local-web-player:*`、裸 `homeSideColumnOrder`、裸 `library-cleanup-view`），`src/storageKeys.ts` 不存在；`src/useLibraryCleanupPage.ts:196` 在 `useState` 初始化器里裸调 `getItem` 无 `try/catch`（受限上下文会抛错挂组件）。
- `server/libraryCleanup.mjs:653-662` 的 `consume` 只标记不删除（靠 10 分钟 TTL 的 `prune` 兜底）。
- `server/requestUtils.mjs:24-40` `readBody` 超限后 `request.destroy()`，外层仍会向已销毁的 response 写 JSON（客户端可能只看到断开，且错误码从 413 变 500）。
- `server/mediaProcessingTaskSyncPlan.ts:210-227` 的等待原因文案与服务端 `mediaProcessingQueuePolicy.mjs:200-217` 是第二份实现，且客户端这份全仓无引用。
- `src/MediaProcessingTaskDialog.tsx:92-103` 结束态只有"关闭"没有"重试"（重试只在后台任务卡片行）。

## 4. 整改原则

1. **先护栏再搬迁**：口径类改造前先补"双端一致"断言（C-4 的成本几乎为零，应排第一）。
2. **先止血后重构**：P0 的安全、破坏性任务、数据库可迁移性各自独立提交、独立验证。
3. **一个阶段一个 commit、可单独回滚**；提交信息说明"改了什么结构、为什么行为不变"。
4. **口径类代码只允许一份实现**：跨端共享用 `shared/*.mjs` 承载纯逻辑，两侧各自加薄类型包装，配套等价性测试而不是注释约定。
5. **防回退靠源码/行为契约测试**，沿用 `tests/app-route-source-contract.test.mjs` 的范式；但**新写的契约优先断言可 import 的纯函数**，不要再加对源码文本与缩进的依赖（I-3）。
6. **不顺手改行为**：`/api/` 路径、方法、响应结构、hash 路由格式、持久化字段名、`playerDataStoreVersion` 语义一律不动。
7. **验证按项目规则**：默认只跑 `npm test` + `npm run build` + `npm run check:styles`；UI 改动默认只做静态自检，只有你明确要求时才做浏览器检查（含深浅两套主题）。

## 5. 分阶段整改计划

### 批次 0：护栏与止血（低风险，建议先做）

| # | 动作 | 关键文件 | 验证 |
| --- | --- | --- | --- |
| 0.1 | 新增双端一致断言：`playerDataStoreVersion === playerStoreVersion`、`photoAlbumStoreVersion`、扩展名/阈值常量、`schemaVersion` 写入契约 | 新增 `tests/store-version-contract.test.mjs` | 断言先失败再通过（拿掉一侧即红） |
| 0.2 | 修 A-1：`/api/*` 中间件补同源判定 + JSON 接口要求自定义头；`/api/media-roots/scan` 收口 | `server/playerDataApiPlugin.mjs:1343-1347`、`server/requestUtils.mjs` | 新增测试：伪造跨站 `Origin` 被 403；同源与本机 CLI 请求（无 Origin）放行；`/api/` 契约测试全绿 |
| 0.3 | 修 A-2：`upsertMediaRoot` 补 `stat` + `isDirectory`；`resolveMediaPath` 补 `realpath` 逃逸校验 | `server/mediaRoots.mjs:215-256,997-1018` | 新增测试：不存在目录被拒；symlink 指向根外被拒 |
| 0.4 | 修 A-3：cleanup controller 纳入所有权 `dispose` + `markInterrupted` 真正停协程；`httpServer.close` 同步收 | `server/libraryCleanupTask.mjs:74-133,253-262`、`server/playerDataApiPlugin.mjs:2804-2825` | 新增测试：二次认领后旧协程不再调 `onEntryRemoved` |
| 0.5 | 删死代码：5 个孤立组件 + 14 个真死导出 + `App.tsx` 3 个零引用符号 | I-1、F-4 列出的文件 | `npx tsc --noEmit` + `npm test` |
| 0.6 | 修 D-4/D-5：抽"可见性 + 节奏 + 失败退避"轮询工具，套到清理页重扫、扫描进度、刷片分析、挂机轮询 | `src/useLibraryCleanupPage.ts:374-400`、`src/App.tsx:1037-1049,1211-1225`、`src/RecommendationFeedSection.tsx:307-327`、`src/useIdleChannelController.ts:300-333` | 纯函数测试覆盖节奏与退避；清理页补失败出口 |
| 0.7 | 修 F-5：拖拽监听补 `pointercancel` 与卸载清理 | `src/App.tsx:3361-3370` | 源码契约或薄封装 + 纯函数测试 |
| 0.8 | 修 E-6、F-6：删 `silent` 死分支；`ladaPreferences` 双断言改局部默认值 | `src/useLibraryCleanupPage.ts:303,306,320`、`src/ladaPreferences.ts:63-65` | `npm test` |

### 批次 1：共享口径收敛（`shared/`）

1. **`shared/mediaConstants.mjs`**：扩展名集合、50MB 阈值、忽略文件名、`playerDataStoreVersion`/`photoAlbumStoreVersion`/`schemaVersion`；`src/playerConstants.ts` 与 `server/mediaRoots.mjs`、`server/sqliteStorage.mjs` 改为 import（保留再导出，不破坏现有 import 路径）。
2. **`shared/hashUtils.mjs`**：`fnv1aNumber` + `fnv1aBase36`；替换 C-1 的 10 处。
3. **`shared/mediaIdentity.mjs`**：`normalizeTagKey`/`normalizeActorKey`/`createGlobalVideoId`/`parseGlobalVideoId`/`isGlobalVideoId`；`src/` 侧保留带缓存的薄包装。`normalizeActorKey` 两侧口径本就不同，**需先确认产品期望（是否保留空格/标点）再统一，单独提交**。
4. **`shared/videoVersionRelations.mjs`**：整份 11 个函数搬移；`src/videoVersionRelations.ts` 与 `server/videoVersionRelations.mjs` 变薄包装；`tests/video-version-relations.test.mjs` 从"同源互测"改为对照写死的期望值 + 少量跨端一致性冒烟。
5. **服务端 ffmpeg 进度解析合一**（`mediaCompatibility.mjs` 与 `highlightMontage.mjs`）。
6. **`server/jsonFiles.mjs` 改 temp+rename**，`readJsonFile` 区分 `ENOENT`；`updateIndex` 改为复用它（B-2）。

**退出标准**：`grep` 证明每类口径只有一份实现；新增/改造后的测试对照固定期望值；`npm test` 全绿。

### 批次 2：长任务出口与状态自检

| # | 动作 | 关键文件 |
| --- | --- | --- |
| 2.1 | 缩略图队列上报 `{done,total,failed[]}` + 失败清单 + 重试 + `player.thumbnail.retry` | `src/useThumbnailQueueController.ts`、`src/BackgroundTasksCard.tsx`、`src/commandRegistry.ts` |
| 2.2 | `isMainVideoLoading` 改为按 videoId 登记，cleanup/提前 return 无条件收（E-1） | `src/App.tsx:6415-6520` |
| 2.3 | AI 流接 `signal` + `runId` + 服务端 `request.close → abort` + 命令守卫加 `isAiLoading` | `src/aiStreamClient.ts`、`src/useAiSubtitleController.ts`、`server/playerDataApiPlugin.mjs:776-899`、`src/commandRegistry.ts:714-737` |
| 2.4 | 服务端扫描接 `AbortSignal` + `DELETE /api/media-roots/scan` + 启动时把非终态 run 标 `interrupted` + 补 `/scan-cache` DELETE；看图扫描补 `onProgress`/`signal` | `server/mediaRoots.mjs`、`server/playerDataApiPlugin.mjs:1866-1908`、`server/sqliteStorage.mjs:2064-2093`、`src/photoAlbumScan.ts` |
| 2.5 | 投屏会话服务端回收：`listSessions` 只续非 `disconnected`，超阈值会话走 `closeIdleSession`（D-6） | `server/casting/castService.mjs:1846-1850,1392-1403` |
| 2.6 | 刷片派生缓存 `resetCache()` 并在清缓存时调用；`media_scan_runs` 加上限（B-3） | `server/recommendationFeed.mjs`、`server/playerDataApiPlugin.mjs:354-355`、`server/sqliteStorage.mjs:2064-2088` |
| 2.7 | 任务嗅探失败退避（D-7）；`MediaProcessingTaskDialog` 结束态补重试；删掉客户端重复的等待原因文案 | `src/useMediaProcessingTaskSync.ts:106-114,191-205`、`src/mediaProcessingTaskSyncPlan.ts:210-227` |

### 批次 3：`App.tsx` 拆分（每步一个 commit，先补测试）

顺序按"收益/风险比"（沿用上一轮，风险从低到高）：

1. **删除 render 期写 ref（15 处）+ revision 计数器**，ref 同步移入 effect 或在事件回调里读 state（E-2）。
2. **副作用移出 `setState` updater（7 处）**，`photoObjectUrls` ref 私有化到 hook（E-3、E-4）。
3. **抽 `useMediaScanTaskController`**：`isScanning`/`mediaScanStatus` + 轮询 + 三处扫描收尾，并把"赋值 refs + setVideos/setSubtitles/setMediaRootStatuses + applyPlayerDataStore + 选片"合并成一个 `applyLoadedLibrary`（F-3）。
4. **抽 `playerLayout.ts` 纯函数 + `useAdaptivePlayerLayout`**：合并 resize 与 ResizeObserver 双通道，统一 `columnGap` fallback 与 `minPlayerWidth`（F-3）。
5. **抽 `useVideoDeleteController` / `usePhotoDeleteController`**（跨 14 个 store 的级联删除）。
6. **抽 `usePlayerKeyboardShortcuts` + `shortcutIntent`**（227 行 effect → 解析 → 意图表 → 派发）。
7. **legacy→global 迁移改表驱动单一实现**（E-5）。
8. **抽 `AppLayoutNotice`**、`useDanmakuRuntime`、`usePhotoAlbumRuntimeState`、`useLibrarySearchState`。
9. **视图拆分**：沿已有 `LazyFeatureBoundary` 切出 `PlayerWorkspace` 与 `HomeDashboard`，`App.tsx` 先降到 6,000 行以内。

**每步要求**：先补/迁移对应纯函数测试 → 搬迁 → `npm test` + `npm run build` → 独立 commit。

### 批次 4：样式治理

1. **先补检查**（G-1）：给 `check-style-contract.mjs` 增加 `styles.css`/`responsive.css` 的 `!important` 白名单、硬编码色冻结（只减不增）、浅色双选择器成对性；把 `src/idleChannel.css` 登记进 `styleModules` 或并入 `styles/index.css`；修 `:131` 的正则不认 `hsl()` 的盲点。
2. **删死规则**：G-3 的 60 个类名 / 239 条选择器行，按族删、每族一次 `npm test`。
3. **修最严重的浅色漂移**（G-2）：先补 `*::-webkit-scrollbar*` 与 `scrollbar-color` 的 `:root[data-theme="light"]` 孪生，再按区块消 272 个单边选择器（以 `library-cleanup.css:1471-1486` 为模板）。
4. **原生控件主题缺口**（G-6）：两个 `<select>` 补 `option`/`option:disabled`；统一 checkbox/radio；range 至少统一尺寸与主题。
5. **清除非 `::cue` 的 28 处 `!important`**（G-4），改走 token + 提高一处特异性。
6. **解决 responsive 与 styles 的移动端冲突**（G-7），把两套断点（640/720）收敛为一套。
7. **按 feature 模块继续外移 `styles.css`**，每个模块同步登记 `styleModules` 与 `ownedSelectors`，并顺手把 `#667085` 这类高频硬编码色换成 token（G-8）。**不为拆样式改视觉。**

**退出标准**：`check:styles` 覆盖全部样式文件；新增/外移模块硬编码色为 0；`styles.css` 非空行降到 6,000 以内。

### 批次 5：交互层与可访问性

1. **补命令总线**（H-1）：看图四类、多路播放、片段面板、投屏停止/开面板、任务取消类、下载出口；每条按状态给 `disabledReason`，守卫口径从 context 取（不重写 UI 判断，H-3）。
2. **新增"UI 入口 ↔ 命令"对账测试**（H-2）：先覆盖视图级顶层入口，再逐步加子系统；同时把 `commands.length > 60` 换成按前缀的硬断言。
3. **修 popover Escape**（H-4）：7 处统一 `preventDefault + stopPropagation + 归还焦点`；`App.tsx` 的 Escape 分支补"有浮层/弹窗打开时不生效"。
4. **补 a11y 零散缺口**（H-5）：`role="combobox"`/`aria-autocomplete`、`ShortcutDialog` 只在录制态吞 Escape、4 处 `role="tab"` 键盘实现、非模态浮层改 `role="group"`、`span[role=button]` 改 `<button>`、清空搜索历史走就地确认。
5. **组件去重**（I-7）：抽 `<ProgressBar>`（14 处）、`<StatStrip>`、`<PageNav>`；把 3 套分页对齐到 `PlaylistPagination` 的交互。

### 批次 6：工程化与防线

1. **`logs/` 治理**（I-5）：22 个诊断脚本迁到 `scripts/audit/` 入 git（或删除），清理 25.3 MB 日志；`vite.config.ts` 的 ignored 补 `**/logs/**`。
2. **依赖与 tsconfig**（I-4）：`vite`/`typescript`/`@vitejs/plugin-react` 移入 `devDependencies`；删 `pnpm-lock.yaml`/`pnpm-workspace.yaml`（或反向统一到 pnpm）；补 `@types/node`，新增 `tsconfig.server.json`（`allowJs` + `checkJs`）并在 `build` 中执行，先纳入已稳定的 server 模块，删掉 `src/vite-config.d.ts` 的手写声明。
3. **测试防线**（I-2、I-3）：给 `src/casting/useCastController.ts`、`src/useMediaProcessingTaskSync.ts`、`src/usePhotoObjectUrls.ts`、`src/libraryCleanupTaskStore.ts` 补控制器级测试；把 `App.tsx` 的快捷键守卫、首页可见性门控抽成可测纯函数，替换源码文本契约；引入 prettier + `.gitattributes` 固定行尾。
4. **文档治理**（I-6）：9 份未勾选计划逐份标注状态或归档，避免再产生误导性文档；更新 `README.md` 的目录结构与 API 清单。
5. **其余整洁度**（I-8）：localStorage key 收敛到 `src/storageKeys.ts`（保留旧 key 读取兼容）；`consume` 直接删除；`readBody` 超限改 413 并排空请求。

## 6. 优先级总表

| 批次 | 条目 | 收益 | 风险 | 规模 |
| --- | --- | --- | --- | --- |
| 0 | A-1 `/api/*` 同源校验 | 高（安全） | 低（需保持 `/api/` 契约） | 小 |
| 0 | A-2 媒体根/路径校验 | 高（安全） | 低 | 小 |
| 0 | A-3 清理任务所有权 | **高（破坏性操作不可见）** | 中 | 小 |
| 0 | 双端一致断言 | 高（后续搬迁的护栏） | 极低 | 极小 |
| 0 | 死代码清理 | 中 | 极低 | 小 |
| 0 | 轮询出口与退避 | 中 | 低 | 小 |
| 1 | `shared/` 口径收敛 | 高 | 中（等价性） | 中大 |
| 2 | 长任务出口（缩略图/AI/扫描/投屏） | 高 | 中 | 中 |
| 3 | `App.tsx` 拆分 | 极高 | 中 | **很大** |
| 4 | 样式治理与契约补全 | 高 | 低 | 大 |
| 5 | 命令总线与 a11y | 高（规则落地） | 低 | 中 |
| 6 | 工程化与防线 | 中 | 低 | 中 |

**如果只能做三件事**：① A-3（破坏性任务在热重启/关停后仍在删盘且不可见）；② A-1 + A-2（两处安全口子）；③ 批次 0.1 的双端一致断言（它是后面所有口径搬迁的前提，成本几乎为零）。

## 7. 通用验收标准

每个批次提交前：

```powershell
npm test
npm run build
npm run check:styles
git diff --check
```

- `npm test`：**1249 项基线不减少**，新增测试覆盖本次修复；新写的契约优先是行为测试而不是源码文本断言。
- `npm run build`：`tsc --noEmit` 零错误、Vite 构建通过；记录 chunk 体积变化（批次 3/4 后应下降或持平）。
- `npm run check:styles`：通过；批次 4 之后覆盖全部样式文件。
- 每个批次独立 commit，提交信息说明"改了什么结构、为什么行为不变"。
- UI 改动按 AGENTS 默认只做静态自检；只有你明确要求时才起页面做浏览器检查（含深色/浅色两套主题）。

## 8. 非目标

- 不重写播放器、搜索、看图、刷片、千图、投屏、库外清理等任何既有功能，不顺手改 UI 文案与视觉。
- 不替换 React / Vite / Node test / 本地 API 形态。
- 不改任何 `/api/` 路径、HTTP 方法、响应结构、hash 路由格式、持久化字段名与 `playerDataStoreVersion` 语义。
- 不为消除 Vite chunk 警告而盲目拆包。
- 不在同一提交里混合"功能变更 + 结构搬迁 + 样式调整"。

## 附录 A：已检查且干净（不要误伤）

- **上一轮 5 个 P0 已全部修复**且多数有测试锁定：标签身份（D-A1）、刷片死锁（D-A2）、探测丢弃（D-A3）、海报 URL 泄漏（D-A5）、看图缓存串槽（D-A9）；`loadFileMedia` 的 `finally`（D-A6）也已对齐。
- **影片处理任务队列是标杆**：逐条任务计时落库（`server/mediaProcessingTask.mjs:109-118`）、整队列 + 200 条上限、排队行有位置与等待原因、排队态取消 = 直接移出、`interrupt` 按持久化 id 且不动有活运行体/外部所有者的任务、关停不写终态、所有权登记挂 `globalThis`、`kept` 非空的任务按 `externalOwner` 恢复。
- **客户端任务嗅探是常驻电平触发**：effect 依赖无 `task?.id`（`src/useMediaProcessingTaskSync.ts:226`）、空闲 5s/有任务 1s/隐藏不轮询/回可见补一次、连续失败 3 次标"失去联系"、结果按 id 集合去重且不自动弹窗。
- **轮询样板三处**：下载监控、投屏会话清单、任务嗅探（可见性门控 + 分级节奏 + 失败退避 + 卸载清理）；服务端三个下载缓存都有 prune。
- **库外清理**：done/total + 已释放字节 + 失败清单齐备，取消/暂停不记失败、"已消失"不算失败、请求断开只移除订阅、确认单 10 分钟 TTL + prune、下载保护 fail-closed。
- **投屏连续流**：`usableIndex` 换批闸门、failed 段不挡后续、换棒不立刻撤旧 URL/删旧批次（20s 宽限 + 收尾 flush）、SOAP 失联连续计数并留痕、三种情形文案分开、token 32 位随机 + 过期即 404。
- **口径单一实现的正例**：番号提取只有 `src/videoAvidCore.mjs` 一份（`src/playerSeriesUtils.ts`/`src/mediaPathUtils.ts` 只再导出，服务端直接 import）；库外清理分类与视频扩展名/50MB 阈值已收敛到 `src/libraryCleanupCore.mjs`，被 `src/playerConstants.ts` 与 `server/mediaRoots.mjs` 共同 import。
- **数据库缓存分组**：`databaseCacheGroupDefinitions` 已覆盖 `media_probe_cache`/`media_processing_tasks`/`recommendation_segments`/`recommendation_feedback`；`clearDatabaseCacheGroup` 只按组 id `DELETE FROM "table"` 且表名写死，绝不按 path 删库。
- **有界缓存正面样本**：`photoObjectUrlCache`(48/256MB)、`photoPreviewCache`(24/32MB)、`segmentThumbnailStore`(120 LRU)、`mosaicBitmapCache`(128MB)、`mediaByteOffset`(8)、`processRunner.activeChildProcesses`。
- **进程与安全**：全仓 0 处 `readFileSync`/`execSync`；`child_process` 只出现在 `server/processRunner.mjs` 且 `shell:false` + 参数数组；SQL 全部参数化；`explorer.exe /select` 已被禁用（有测试断言）。
- **前端约定**：`App.tsx` 内 0 处 `localStorage`/`indexedDB`/`createObjectURL`/`alert`/`confirm`/`prompt`/`webkitdirectory`/`autoFocus`/`console.*`/`TODO`；6 个 `React.lazy` 分区全部在用；定时器与 ResizeObserver 成对（唯一缺口是 F-5）。
- **`::cue` 字幕双下发达标**：字号同时下发 `::cue` 与 `::-webkit-media-text-track-container`（`styles.css:2086-2092`、`2108-2114`），与 AGENTS 的 Chromium UA 样式表结论一致。
- **确认弹窗全部走 `ModalDialog`**（含焦点陷阱、Escape 栈、初始焦点与焦点归还）；全仓唯一的模态 `role="dialog"` 就在 `ModalDialog.tsx:315`；`RatingDialog` 嵌套确认框有安全的初始焦点。
- **搜索历史**不逐条注册命令、清空有就地确认入口（UI 侧），符合 AGENTS 口径。

## 附录 B：本轮剔除 / 改写的误报

| 上一轮或子审计的结论 | 复核结果 |
| --- | --- |
| "46 处 `assert.match(x?.groups?.body ?? "", /…/)` 是永真断言" | **不成立**。`""` 匹配不上非平凡正则，断言会失败；只是错误信息差。阶段 0.10 加的 `assert.ok(rule?.groups?.body)` 守卫让这批断言实际安全。真正永真的是 `assert.doesNotMatch(... ?? "")` / `assert.ok(!/…/.test(... ?? ""))` 变体：`tests/video-metadata-style.test.mjs:10`、`tests/recommendation-feed-playback-contract.test.mjs:40`（后者有间接守卫）。**结论按此改写。** |
| "`PhotoAlbumPagination` 缺 `aria-current="page"`" | **不适用**。该组件只有"前 5 / 上一页 / 页码输入 / 下一页 / 后 5"，没有页码列表项，无对象可标。不要为它硬加。 |
| "`src/App.tsx` 三处 `libraryStats!` 会抛" | **降级为 P2**。`:2666-2671` 与 `:8738` 在同一 render 内同源判断，当前不会为 null；风险只在分支条件分叉时（无错误边界）。 |
| "`useLibraryCleanupPage` 的 `isLoading` 可能永久为真" | **不成立**。`:292-297` 的 `seq` 守卫虽然条件化，但被更新的请求会自己复位；`:324-331` 的两个 effect 分别发起 `loadBrowse`/`loadInventory`。已撤回，只保留 E-6 的"死分支 + 无 loading 反馈"。 |
| "`thumbnailMemoryCache.inFlightLoads` 是泄漏" | **不成立**。`:79-81` 的 `finally` 配对删除；真正的问题只是 `revisions` 淘汰后不回收（P2）。 |
| "`libraryCleanupTaskStore` 的 5 个调用点都传 `silent: true` 说明有别的 loading 路径" | 复核为：`loadInventory` 的 `!silent` 分支确实永不执行（E-6），但**不会**造成 loading 卡死。 |
| "上一轮 `styles.css` 20,930 行 → 现在 18,409 行，说明外移成功" | **口径错**。20,930 是总行数，18,409 是非空行数；同口径比较是 18,085 → 18,409，**`styles.css` 实际变大了**。 |
| "`cleanup.rescan` 命令与页面禁用条件不一致" | **待确认**。静态上命令用 `hasMediaRoots`、页面用 `inventory?.scan.rootsTotal`，需要运行时验证"配置有库但从未打开清单"的实际表现，暂不列入整改。 |
| "641-720px 区间 `.top-actions` 会被裁切" | **待确认**。静态推理成立（无 `flex-wrap` + `body{overflow:hidden}`），但需浏览器实测；本次按规则不做浏览器检查。 |
