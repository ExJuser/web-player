# 长任务、队列与本地缓存

新增或修改"长任务 / 批处理 / 缓存 / 筛选"类功能、动服务端任务队列或本地缓存清单之前先读本文。

## 状态自检四问

逐条自检，这几条来自多次返工：

- **能否看到它在动**：要有 `done/total`，不是只转圈；总量未知给"当前在做什么 + 已处理多少"，不要恒为 0% 的假百分比；让路、暂停、空转、失败、缺条件（如目录未绑定本机路径）分别说明原因，不合并成"处理中"。
- **能否自己退出**：暂停/继续/取消/重试入口并注册 `commandRegistry.ts`、按状态给 `disabledReason`；中断（暂停、取消、用户操作打断）不记失败、不写退避；失败项留痕可重试，不只弹一次提示。
- **数字会不会撒谎**："已完成"只算当前版本产出；分母覆盖"从没处理过"的对象，不只遍历缓存行；数据源变了重新对齐（如按当前媒体库扫描结果统计）。
- **异常有没有出口**：读不到/解析失败/权限失效/文件消失要可见、可重试、可恢复，不显示成"没有数据"或永远"加载中"；被静默丢弃或屏蔽的东西（下载条目、屏蔽标签、失败任务）能查出来并撤销；派生缓存（失败标记、曝光记录）有清理或自愈路径。

## 服务端任务队列

服务端长任务（高能识别等）走同一条队列，不退回"单槽 + 已有任务正在运行"：

- 任务状态落库并带 `startedAt/updatedAt/finishedAt/attempt`，整条队列一起落（`saveMediaProcessingTaskQueue`/`loadMediaProcessingTaskQueue`，表 `media_processing_tasks` 上限 200）：只写当前那条，排队任务重启后没身份；只留 20 条会删掉还没跑的任务。
- 调度口径只有 `server/mediaProcessingQueuePolicy.mjs`：默认串行；`availableParallelism >= 4` 且内存足够、用户并发上限 > 1 才放行第二个重任务；高能识别不占重额度。核数/内存只拦"再来一个并发"、不能拦第一个任务（否则永远"排队中"而用户毫无办法）。
- 排队任务也要有出口：取消（排队态直接移出队列，不是 abort）、置顶（`POST /api/media/processing-task/priority`），并注册 `commandRegistry.ts`（`player.task.priority`）；禁用口径按 `isActiveMediaProcessingTask`（`running/cancelling`），不要看"有没有任务记录"（上次失败的行没关掉就永远跑不了）；发起方也不因"已有任务在跑"被拦。
- 重启后未完成任务标 `interrupted`（不是 `failed`/完成），残留清扫结果写进原因；只按持久化的那批 id 收尾，用户重启后立刻又发起的新任务不一起标，有 `activePromise`/`externalOwner` 的不动。
- 同进程队列只能有一个所有者：dev 重建插件实例（整机重启或 `server/*.mjs` 热加载）时旧实例的任务、定时器、ffmpeg 都还活着；新实例先用 `server/mediaProcessingTaskOwnership.mjs` 收掉上一个（`manager.shutdown()` 中止运行体、停回写、不放行新任务，再 `terminateActiveChildProcesses` 杀进程树）并 `await` 后才清扫残留。登记表挂 `globalThis`（模块级变量挡不住换代）。否则出现"任务跑到 7.9GB、界面却显示已中断 0%"的假失败。
- 关停不写终态：留 `running`/`queued`，下一个实例才认得出"上次没跑完"（`loadUnfinishedMediaProcessingTaskSnapshots` 只认未完成态）；写 `failed`/`cancelled` 会让几 GB 僵尸目录永远留在媒体库。
- 清扫残留逐条任务做（`sweepMediaTaskArtifacts` 只认同名产物，按目录去重会漏同目录另一部影片）；`kept`（文件被活进程占着）表示另一个进程正在跑它，这类任务按外部任务恢复（`externalOwner`，保持 `running`、进度从库刷新、取消说明去那个进程取消），绝不标 `interrupted`。
- 落库节流按每条任务各自计时，共用一份时间戳会让一个任务挡掉另一个的进度（重启后只剩很旧的百分比）。

## 客户端嗅探

- 客户端嗅探拿整条队列（响应 `tasks`，`task` 保留为"主要那条"以兼容旧调用方）；排队行要有自己的行、排队位置与等待原因；去重记录（结果/提示只交付一次、关过的行不再出现）按 id 集合存，只记"上一条 id"会让并发第二条的结果再弹一次。口径集中在 `src/mediaProcessingTaskSyncPlan.ts`。
- 嗅探必须常驻电平触发（`useMediaProcessingTaskSync` 的轮询循环不许把 `task?.id` 放进 effect 依赖），否则请求往返里刷新、或任务由另一个标签页发起，界面永远发现不了它在跑。
- 节奏/阈值在 `src/mediaProcessingTaskSyncPlan.ts`：有任务 1 秒、空闲 5 秒、页面不可见不轮询（回可见立刻补一次）、连续失败 3 次标"失去联系"（读不到状态必须说出来，不能让进度条挂旧百分比装作在跑）；结果与提示只交付一次，失败/取消/中断的行留痕到用户关闭（关过的 id 记 localStorage）。
- 嗅探到的任务只进后台任务列表，不自动弹详情（`resolveSniffedMediaProcessingTaskDialogOpen`），只有本次主动发起的才弹（`mergeMediaProcessingTaskState`）；否则刷新后会像连弹三个弹窗（详情弹窗一次只显示第一条 `isDialogOpen` 的任务）。
- 破坏性或难察觉的操作（删除、全局屏蔽、覆盖、放弃下载）必须有应用内确认或就地撤销。

## 本地缓存状态

- 清单要完整：每类真正落盘/落库的缓存（磁盘目录、sqlite 表分组、浏览器内存）都列条目，没有内容也显示 0（否则用户分不清"没缓存"和"没这个缓存"）；未归类文件保留"其他本地数据"兜底。
- 每条带 `note`（是什么、清了会怎样）、落点（磁盘/数据库/浏览器内存）、数量口径（文件/记录/内存条目）；体积只报实测值，不按表估算字节数。
- sqlite 分组定义集中在 `server/sqliteStorage.mjs` 的 `databaseCacheGroupDefinitions`（表名写死，不拼外部输入）；新增表要么进已有分组，要么新建分组。
- 清除数据库分组只能走 `clearDatabaseCacheGroup`，绝不按 path 删（`storage === "database"` 的 path 是 sqlite 本体，rm 会把整库删掉）。
- 磁盘总量与文件数用 `dataRoot` 真实统计；数据库分组只贡献逻辑记录数，`sqlite-database` 物理文件不重复计；无独立文件的项（如看图扫描缓存）只做只读汇总。
- 一次性迁移产物（旧版遗留 JSON）导入后删除，否则一直算"其他本地数据"。
