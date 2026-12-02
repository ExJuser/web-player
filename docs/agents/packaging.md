# 打包为可执行程序

改 `scripts/package-exe.mjs`、`launcher/`、`server/standaloneMain.mjs`、`server/staticSite.mjs` 之前先读本文。

- `npm run package:exe` 必须走 `scripts/package-exe.mjs`：`scripts/build.mjs` → esbuild 把 `server/standaloneMain.mjs` 打成 CJS → `dist/**` 与 `assets/shaders/**` 作 SEA assets → postject 注入 `node.exe` 副本得 `release/LocalWebPlayer.Server.exe` → `csc.exe` 编译 `launcher/LocalWebPlayerLauncher.cs` 得 `release/LocalWebPlayer.exe`。`release/` 已忽略，不提交。
- 便携版是目录：`LocalWebPlayer.exe`（WinForms 托盘壳，GUI 子系统）+ `LocalWebPlayer.Server.exe`（SEA，Console 子系统）+ `config/`。不要改 PE 子系统去掉控制台（会失去托盘、退出入口与错误提示）。
- SEA 入口只支持 CJS：`server/standaloneMain.mjs` 依赖图不能有顶层 `await`，不用 `import.meta.url`/`import.meta.dirname`（打包后为空）；项目根从 `runStandalone` 传下去，`server/processRunner.mjs` 用 `setProcessDefaultCwd()`/`LOCAL_WEB_PLAYER_PROJECT_ROOT` 兜底。
- 静态资源口径只有 `server/staticSite.mjs`（磁盘与 SEA 共用）：`assets/` 长缓存、其余 `no-cache`、ETag/304、拒绝目录穿越、只接受 GET/HEAD。dist 从 SEA 资源表按需读入内存，不复制到数据目录；着色器仍解压到 `<root>/assets/shaders`（`server/casting/castEnhancementShaders.mjs` 硬读），标记 `.local-web-player-data/runtime-shaders.json` 按 buildId 失效。
- 独立服务与 dev server 挂同一份 `playerDataApiPlugin`（`server/standaloneServer.mjs` 只提供 `{ middlewares.use, httpServer }` 假 server）；关停走插件自己的 `httpServer.once("close")` 收尾（任务所有权、ffmpeg 子进程、投屏），不 `process.exit`。
- 托盘启动器只做隐藏启动（`UseShellExecute=false`、`CreateNoWindow=true`）、轮询 `/api/local-config`、托盘菜单、转发退出，不在启动器里复制 API/扫描/清理逻辑。服务端退出接口 `POST /api/standalone/shutdown`（仅回环 + `X-Standalone-Token`）；token 由启动器随机生成经 `LOCAL_WEB_PLAYER_CONTROL_TOKEN` 传入，服务端读完立即从 env 删除（避免 ffmpeg 子进程继承），再走同一条 `close + 300ms` 收尾。
- 默认数据目录只在启动器 `ResolveDefaultRoot()` 判定：向上最多 4 层找 `.local-web-player-project`，找到用它，否则用启动器目录；`--root` 最高优先。打包脚本必须写这个标记。不按 `package.json` 名或 `config/` 是否存在猜。
- .NET Framework 的 `ProcessStartInfo.EnvironmentVariables` 在 `NO_PROXY` 与 `no_proxy` 并存时抛"已添加项"：改用父进程 `Environment.SetEnvironmentVariable` 后立即 `Process.Start`，`finally` 恢复。
- 便携版启动把 `<root>/tools/ffmpeg/bin` 排到 `process.env.PATH` 最前（`prependBundledToolPath`），探测与子进程共用这一份，不另写工具路径解析。
- 打包最后把 `release/` 设为 High 完整性（`icacls <release> /setintegritylevel High /T`）：否则继承仓库根的 Low 标签，启动器无法注册 `NotifyIcon`（进程在跑、`NotifyIcon.Visible` 为 true，但托盘无图标）。High 不提权；`setReleaseIntegrity()` 失败只告警不中断打包。
- 冒烟测试：`release/LocalWebPlayer.exe --root <临时目录> --smoke-test`（隐藏启动 → 就绪 → 优雅退出，不写进用户文档）；`release/LocalWebPlayer.Server.exe --root <临时目录> --port 0 --no-open`（API、静态资源、重复实例检测）。不要占用用户的 3001。
- **每次提交后都重打一次包，不要只交源码**。固定四步：① `Get-Process -Name 'LocalWebPlayer*' -ErrorAction SilentlyContinue | Stop-Process -Force`（正在跑的实例占着 `release/LocalWebPlayer.Server.exe`，不先停就是 `[package] 失败：EPERM: operation not permitted, unlink …`）；② `npm run package:exe`；③ `Start-Process release\LocalWebPlayer.exe`，轮询 `http://127.0.0.1:3001/api/local-config` 直到 200；④ 汇报两个 exe 的字节数与 SHA-256、新的 PID。重打包只证明「能出包、能起来」，不等于跑过 UI；不要顺手编一句「已验证界面正常」。
