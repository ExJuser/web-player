# 开发服务器与 API 热加载

改 `vite.config.ts`、`scripts/devApiRuntime*.mjs` 或排查"改一行就整页刷新""端口被占却显示别人的页面"之前先读本文。

- `vite.config.ts` 不得静态 import `server/playerDataApiPlugin.mjs`（改 `server/**`、`shared/**`、服务端用的 `src/*Core.mjs` 会重启 vite → 断 WS → 整页 `location.reload()`）。`scripts/devApiRuntimePlugin.mjs` 把这些文件移出 `configFileDependencies`，同进程换 API 运行时：不关 http server、不断 WS、不刷新页面。
- 判定口径只有 `scripts/devApiRuntimePlan.mjs`：运行时模块范围（`server/**`、`shared/**`、真进服务端依赖图的 `src/*.mjs`）、变更合并窗口、能否换运行时。`src/` 不整目录监听（前端改动不该换掉服务端运行时、收掉正在跑的任务）。
- 换代在 `scripts/devApiRuntimeReload.mjs`：用 `module.registerHooks()` 按代次给依赖图加查询串，只重 import 入口会命中上一代缓存。运行时只拿到假 server（`middlewares.use()` 与 `httpServer.once("close")`），收尾走它自己挂在 close 上的那段（交接任务所有权、杀子进程、关投屏），不另开收尾路径。
- 换前用 `describeDevRuntimeWork` 看事实：影片任务在跑/取消、库外清理删文件中 → 排队等空闲后自动补；投屏不阻塞（可能连数小时），只在日志说明会断开电视。装载失败（半截语法错误）保留上一份运行时继续服务，失败写日志与状态接口，改好自动恢复。
- 壳文件（`scripts/devApiRuntime*.mjs`、`vite.config.ts`）仍走 vite 整机重启，这是有意的：壳没法热加载自己。
- 同一 `dataRoot` 的 `LocalDataSqliteStore` 进程内只留一份（`resolveProcessLocalDataStore`）；跨代登记表挂 `globalThis`（换代后 `server/*.mjs` 是另一份模块实例）。
- 热加载状态查 `GET /api/dev/runtime-status`（仅回环）：代次、上次换代时间与耗时、在等什么、上次失败原因。
- `npm run dev` / `preview` 启动前必须用 `server/portGuard.mjs`（`scripts/devServerPortGuard.mjs` 只再导出）探测 `127.0.0.1:<server.port>`，被占就打印冲突状态码并退出。只能 connect 试连、不能试绑（`SO_REUSEADDR` 下二次 bind 也会成功）；Windows 上别人只绑 `127.0.0.1` 时 vite 仍能"成功"绑 `0.0.0.0`，用户会点到别人的服务（首页显示 426 Upgrade Required）。
- Vite dev server 必须忽略 `.local-web-player-data`、`dist` 等生成目录（避免 `EMFILE`）与 `.文件名.<pid>.<uuid>.tmpdir/`（`**/*.tmpdir{,/**}`，连目录本身一起匹配），否则 Windows 上 `fs.watch` 抛 `EBUSY` 且没人接管 error 事件会崩 dev server。
