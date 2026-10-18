# 影片元数据自动刮削与路径整理：可行性与接入方案调研

> 调研日期：2026-10-18  
> 调研范围：影片 NFO、海报、剧照、缩略图、预告片的生成，以及刮削成功后的文件路径整理；不涉及播放器、检索和推荐。  
> 调研方式：只读 MDCx / Amane 源码与发行说明，读取本机 MDCx 配置、日志和一部已刮削样本；**没有启动 MDCx / Amane，没有改动影片文件和 MDCx 配置**。  
> 结论先行：**需求本身可行，但“接入 MDCx”不是一条可交付的产品路径**——MDCx 已宣布停止维护并归档，发行版是纯 GUI，没有可编程入口；源码里的 FastAPI 服务端是开发态，单文件刮削必须提供详情页 URL，且没有任务查询、取消和并发保护。建议以**影片**为单位（不按目录限制）接入 Amane：Amane 负责抓取、改名和移动，本应用负责任务、状态、NFO/图片识别，以及移动后的影片身份对账。

---

## 1. 结论摘要

### 1.1 三句话

1. **“打开 MDCx 点开始”这件事，当前形态下无法被本应用可靠地代劳。** MDCx 的发行版 exe 只启动 PyQt 主窗口，不读命令行参数、不暴露本地 API；源码里的 `server.py` 需要 Python 3.13.4+、`uv`、额外依赖和自行构建的前端目录，而且只提供“整库刮削”和“带详情页 URL 的单文件刮削”。
2. **真正值得做的是“按影片刮削/重新刮削”和“移动后的数据对账”。** 本应用已经能读 NFO、识别 `<视频名>-poster/-fanart/-thumb` 图片、重命名影片；缺的是任务化触发、已识别 NFO 的重新刮削、Amane 改名/移动后的 `video.id` 迁移，以及文件夹级 `poster.jpg` 的识别。
3. **引擎用 Amane，不限制影片路径。** 每个应用媒体根映射到一个 Amane 库；库里任何一部影片，不论有没有 NFO，都可以单独“刮削”或“重新刮削”。Amane 负责抓取、写 NFO/图片、改名和移动；本应用只负责提交任务、显示状态，并在文件被移动后把旧影片的进度、标签、评分等迁移到新路径。

### 1.2 关键判断

| 判断 | 依据 | 影响 |
| --- | --- | --- |
| MDCx 已停止维护 | 2026-08-23 发布停止维护/归档公告，仓库将转为只读；最后一个带二进制的版本是 2025-09-07 的 `220250909` | 不建议在其上做长期集成 |
| 发行版没有自动化入口 | `main.py` 只创建 `QApplication` 和主窗口；`scripts/build.py` 只打包 `main.py`；Release 只有 `.exe` / `.dmg` | 无法从本应用“调用”用户现有的 MDCx |
| 源码服务端是开发态 | `server.py` 挂载不存在的 `ui/dist` 才能启动；`web` 是可选依赖；无任务查询/取消路由 | 接入门槛高，能力也不完整 |
| 单文件刮削必须给 URL | `POST /api/v1/legacy/scrape/single` 的 body 是 `{path, url}`，`deal_url()` 只认站点域名 | 不能只给影片路径就让 MDCx 自己搜番号 |
| MDCx 默认会移动/改名 | `success_file_move`、`success_file_rename` 默认 `true`；成功/失败目录默认在 `media_path` 下 | 盲触发会把文件搬走、把失败项移进 `failed`，必须显式约束 |
| Amane 能力覆盖本需求 | 刮削按 `media_id`、任务队列、取消/重试、NFO 写入、图片复制、路径模板、移动/复制/硬链接/软链接 | 是当前最省力的外部引擎 |
| 本应用的 `video.id` 含相对路径 | `shared/mediaIdentity.mjs`：`rootId + relativePath + size + mtime` | Amane 改名/移动后必须迁移进度、标签、评分等，否则等于换了一部新片 |
| 按影片而不是按目录 | 每部影片独立任务；同一个库里的影片可随时刮削/重刮 | 任务、状态和失败重试都以 `videoId` 为主键，不用“待整理”目录做前置条件 |

### 1.3 建议落地顺序

```text
P0（2–3 人日）  产物接管：NFO 状态识别、文件夹级图片 fallback、缺口视图
P1（5–7 人日）  元数据任务框架 + 移动后的身份对账（本需求必做）
P2（6–8 人日）  Amane 按影片适配（所有媒体根、重新刮削、延迟整理）
P3（5–7 人日）  自有整理器（预览、冲突处理、撤销）+ 自写 NFO/图片（可选）
P4（15–20 人日）自研抓取源（仅在不接受外部服务时）
```

推荐 **P0 → P1 → P2**，合计 **13–18 人日**。  
P1 不再是可选项：既然允许 Amane 对任何已入库影片改名/移动，就必须先把 `video.id` 迁移做对，否则重新刮削一次就可能丢标签/进度。P3 只在需要“应用内预览/撤销”时再做；P4 只在“零外部依赖”是硬要求时再评估。

---

## 2. 需求拆解

### 2.1 用户现在的工作流

```text
下载/收集影片
  -> 放进 E:\学习资料\待整理（MDCx 的 media_path）
  -> 手动打开 D:\MDCX\MDCx-220250909-...exe
  -> 在 GUI 点“开始”
  -> MDCx 按番号搜索、下载 poster/thumb/fanart、写 NFO
  -> 成功后按命名规则移动/改名到“成功输出目录”
  -> 用户再把产物挪进最终媒体库
  -> 本应用重新扫描才能看到
```

本机 MDCx 配置（`D:\MDCX\config.json`）里与本需求直接相关的字段：

| 配置 | 当前值 | 含义 |
| --- | --- | --- |
| `media_path` | `E:/学习资料/待整理` | 待刮削入口 |
| `success_output_folder` | `JAV_output` | 相对 `media_path`，即 `待整理\JAV_output` |
| `failed_output_folder` | `failed` | 相对 `media_path`，失败文件会被移进去 |
| `success_file_move` | `true` | 成功后移动文件 |
| `success_file_rename` | `true` | 成功后按规则改名 |
| `failed_file_move` | `true` | 失败后也移动 |
| `del_empty_folder` | `true` | 删除空目录 |
| `folder_name` | `actor/number title` | 目录：`演员/番号 标题` |
| `naming_file` | `number` | 文件名：`番号.ext` |
| `pic_simple_name` | `false` | 图片用 `番号-poster.jpg`，不是文件夹级 `poster.jpg` |
| `download_files` | 含 `poster/thumb/fanart/extrafanart/trailer/nfo` | 需要的产物类型 |
| `thread_number` | `50` | 并发数 |
| `use_proxy` / `proxy` | `true` / `http://127.0.0.1:7897` | 源站访问依赖代理 |
| `site_configs.dmm.use_browser` | `true` | DMM 需要浏览器 |
| `switch_on` | 含 `timed_scrape`，`timed_interval=PT30M` | GUI 开着时可能每 30 分钟自动开刮 |

本机 2026-09-12 的日志显示：`待整理` 下有 **237 个影片**，并发 50，20:35 开始，直到次日 02:17 才手动停止；大量失败项被移进 `failed`，失败原因包括“未匹配到番号”“不在官网番号前缀列表中”。这说明两件事：

- **批量刮削是长任务**，需要可见的分子/分母、失败原因和重试出口；
- **失败项会被 MDCx 搬走**，如果本应用只是“触发后不管”，用户会以为文件消失了。

### 2.2 目标状态

```text
在应用里选中一部 / 多部影片（不限制在哪个媒体库、哪个目录）
  -> 已识别 NFO 的显示“重新刮削”，没有 NFO 的显示“刮削”
  -> 显示将要做的事（抓取、覆盖哪些 NFO/图片、可能被 Amane 移动）
  -> 执行并显示 done/total、当前番号、阶段（搜索/下载/整理/迁移）
  -> 失败有原因、可重试、可取消；冲突不覆盖
  -> Amane 改名/移动后，本应用自动把进度、标签、评分、收藏、片段迁到新路径
  -> 完成后重扫受影响目录，海报/NFO 立即生效
```

### 2.3 明确不做

- 不在扫描阶段自动把 NFO 的 `tag/genre` 写进用户标签（现有规则：候选，用户确认后才导入）。
- 不静默覆盖用户已经编辑过的 NFO/图片；重新刮削前必须应用内确认，并说明影片可能被移动。
- 不在用户没确认的情况下移动/删除影片文件；Amane 的移动由本应用显式提交，不做后台自动整理。
- 不把“全库自动刮削”做成默认行为；可以多选，但首次必须由用户显式发起。
- 不把外部刮削器当作唯一真相：本应用的标签、进度、评分仍以自己的数据库为准。

---

## 3. 本应用现状

### 3.1 已经具备的能力

| 能力 | 位置 | 与本需求的关系 |
| --- | --- | --- |
| 读取 NFO 的演员、`tag`、`genre`、发行日期 | `src/actorNfoCore.mjs`、`src/browserMediaScan.ts`、`server/mediaRoots.mjs` | 已有解析器，限 2 MiB、拒绝 `DOCTYPE/ENTITY`、支持 BOM |
| 识别同目录 `-poster/-fanart/-thumb` | `src/playerLibraryUtils.ts::findVideoArtworkName`、`server/mediaRoots.mjs` | 只认 `<视频名>-poster.jpg`，不认文件夹级 `poster.jpg` |
| 目录级扫描缓存与指纹 | `server/mediaRoots.mjs`、`mediaScanDirectoryCacheVersion` | 指纹覆盖目录内全部普通文件（含 `.nfo` 与图片）；识别规则变化要 bump 缓存版本 |
| 全局扫描缓存 | `src/playerStorage.ts`、`mediaRootScanCacheVersion` | `nfoMetadata`、`posterUrl/fanartUrl/thumbUrl` 会随缓存恢复 |
| 同目录重命名 + id 迁移 | `server/playerDataApiPlugin.mjs::renameMediaVideo`、`src/App.tsx::confirmRenameVideo`、`src/playerLibraryUtils.ts::migrateVideoDataById` | 已有“改名后迁移进度/标签/评分/收藏/片段”的完整样例 |
| 长任务队列 | `server/mediaProcessingTask.mjs`、`server/mediaProcessingQueuePolicy.mjs`、`src/mediaProcessingTaskSyncPlan.ts` | 有持久化、排队、取消、置顶、失败留痕；但面向 ffmpeg/lada，不适合直接复用 |
| 库外清理保护 | `server/libraryCleanup.mjs`、`src/libraryCleanupCore.mjs` | `.nfo` 与 `-poster/-fanart/-thumb` 已列入保护，不会被误删 |
| 命令总线与后台任务卡 | `src/commandRegistry.ts`、`src/backgroundTasksSummary.ts` | 新入口必须注册命令，并计入后台任务 |

### 3.2 关键缺口

1. **没有“刮削任务”概念**：现有 `mediaProcessingTask` 的 `kind` 只有马赛克修复、剪辑拼接、高能识别，进度语义也是 ffmpeg 阶段；网络抓取需要独立的队列与状态。
2. **没有文件夹级图片识别**：Amane 默认写 `poster.jpg / thumb.jpg / fanart.jpg`，MDCx 打开 `pic_simple_name` 时也这样写；当前扫描器会完全看不到。
3. **没有跨目录移动**：`renameMediaVideo` 只改同目录文件名，`path.join(path.dirname(sourcePath), newName)`；整理到 `演员/番号 标题/` 需要新接口。
4. **没有路径变更对账**：现在只有“主动重命名”一条路会迁移 id；外部工具（MDCx/Amane/资源管理器）移动文件后，旧 id 的数据会变成孤儿。
5. **没有外部服务配置**：`config/app.json` 只有媒体库、看图库和服务端端口；`.env.local` 有代理和 AI key，但没有“刮削器地址/token”这一层。
6. **没有按影片的刮削状态**：只能从“有没有 NFO / 有没有 poster”推断，无法表达“刮削成功但整理失败”“源站超时”“文件不在外部库里”。

### 3.3 一个已验证的兼容点

本机 `E:\学习资料\<演员>\<番号 标题>\` 下抽样验证到的真实产物：

```text
SNOS-177.mp4
SNOS-177.nfo
SNOS-177-poster.jpg   (2184×1468)
SNOS-177-thumb.jpg    (2184×1468)
SNOS-177-fanart.jpg
```

- 文件名与视频主干一致，**本应用现有的 `<视频名>-poster` 识别能直接命中**；
- NFO 是 UTF-8、标准 `<movie>`，包含 `actor/name`、`tag`、`genre`、`releasedate`、`num`、`runtime` 等字段，**现有解析器能正常解析（未消费的字段会被忽略，不会报错）**；
- NFO 的 `tag` 里混有 `H264`、`1080P`、`SNOS`、`片商: ...` 这类技术/来源标签，导入候选时要过滤或分组，不能让它们淹没用户标签。

---

## 4. MDCx 实测与硬约束

### 4.1 项目状态

- 仓库：<https://github.com/sqzw-x/mdcx>
- 归档公告：2026-08-23 的 Release `220260823`，正文明确“停止维护并归档”“不再新增功能、不再修复缺陷”，仓库将转为只读。
- 最后一个带二进制的版本：`220250909`（2025-09-07），Windows `.exe` 约 146 MB，macOS `.dmg` 约 127 MB；归档公告那个 Release **没有二进制资产**。
- 官方公告中的替代项目：Amane（<https://github.com/sqzw-x/amane>），2026-10-17 发布 `v0.22.0`，Windows/macOS 桌面版 + Docker。

### 4.2 发行版没有可编程入口

| 事实 | 位置/证据 |
| --- | --- |
| 入口只启动 GUI | `main.py`：`QApplication(sys.argv)` → `MyMAinWindow()` → `app.exec_()`；没有 `argparse`、没有 `--cli`、没有 `--server` |
| 构建只打包 GUI 入口 | `scripts/build.py` 的 `required_files` / PyInstaller 入口是 `main.py`；CI 的 `release.yml` 也调用它 |
| Release 只有桌面安装包 | GitHub Releases API：`220250909` 资产为 `MDCx-...-windows-x86_64-....exe` 与 macOS `.dmg` |
| `crawl` 只是开发用 CLI | `pyproject.toml` 的 `[project.scripts]` 有 `crawl`，但只有从源码 `pip/uv install` 后才有；它只输出 JSON，不写 NFO/图片、不整理文件 |

结论：**用户现在双击的那个 exe，外部没有任何办法让它“开始刮削”或“查进度”**。Windows UI 自动化（模拟点击、读窗口）不算可交付方案：MDCx 的按钮状态、弹窗、日志排版一变就失效，而且无法可靠取消。

### 4.3 源码服务端：能力与缺口

`server.py` 确实提供了 FastAPI 服务：

```text
POST /api/v1/legacy/scrape          整库刮削（读配置里的 media_path）
POST /api/v1/legacy/scrape/single   单文件刮削（body: {path, url}）
GET  /api/v1/config/                读取完整配置
PUT  /api/v1/config/                写回完整配置
GET  /api/v1/files/list?path=...    文件浏览（受 SAFE_DIRS 限制）
GET  /api/v1/ws/                    WebSocket：日志/进度/连接状态
GET  /api/v1/ws/connections         连接列表
```

但要跑起来，需要同时满足：

- Python **3.13.4+**；
- `uv sync --extra web`（`fastapi`、`uvicorn` 是可选依赖）；
- 构建前端（仓库里 **没有** `ui/dist`；`server.py` 启动时 `StaticFiles(directory="ui/dist")` 要求该目录存在，否则启动失败）；
- 设置 `MDCX_API_KEY`、`MDCX_SAFE_DIRS`；
- 用 `uvicorn server:app` 或 `fastapi dev server.py` 启动。

更关键的是能力缺口：

| 需求 | MDCx 源码服务端 | 影响 |
| --- | --- | --- |
| 按影片路径刮削 | 只有 `scrape/single`，**必须同时给详情页 URL**；`deal_url()` 只按站点域名识别，不能只给路径让它自己搜 | 本应用无法“点一部刮一部”，除非另外实现“番号 → 详情页 URL”的搜索 |
| 任务状态 | 没有 REST 状态接口；只有 WebSocket 日志和 0–100 的整批进度 | 刷新页面就丢进度；失败/成功只能从日志文本猜 |
| 取消 | 没有 API；`signal.stop` 只由 GUI 的“停止”按钮置位 | 只能杀进程，无法优雅取消 |
| 并发保护 | `start_new_scrape()` 没有“已有任务在跑”检查；每次开始都 `Flags.reset()` | 两个请求同时来会互相清空计数，甚至同时写同一目录 |
| 单文件失败处理 | 仍按 `failed_file_move` 移动文件 | 失败项会被搬进 `failed`，用户找不到 |
| 认证/安全 | `X-API-KEY` + `SAFE_DIRS`；默认只监听 localhost | 本机可用，但没有细粒度权限 |

源码里能确认的细节：

- `start_new_scrape()` 只做 `signal.change_buttons_status.emit()`、`Flags.start_time`、`executor.submit(scraper.run(...))`，没有互斥。
- `FileMode.Single` 只是把 `Flags.appoint_url` 塞进 `optional_data["appoint_url"]`；如果 URL 为空，理论上会退回按番号搜索，但 API 的 Pydantic 模型要求 `url: str`，且 `deal_url("")` 返回 `(None, "")` 后直接 400。
- 进度通过 `exec_set_processbar` 广播 `progress`（整批 0–100），日志通过 `log_text` / `detail_log` 广播；没有“第几部、成功几部、失败几部”的结构化字段。

### 4.4 文件与命名行为（会直接影响本应用）

`server/mediaRoots.mjs` 与 `src/playerLibraryUtils.ts` 目前只认：

```text
<视频名>-poster.jpg / <视频名>-fanart.jpg / <视频名>-thumb.jpg
```

MDCx 默认（`pic_simple_name=false`）正好产出这种命名；但如果用户打开 `pic_simple_name`，或使用 Amane 默认模板，就会变成：

```text
poster.jpg / fanart.jpg / thumb.jpg   （文件夹级）
```

本应用会**完全看不到**这些图。这是一个必须先补的兼容点。

另外，MDCx 的 NFO 写入位置是 `naming_rule + ".nfo"`（默认 `番号.nfo`），与本应用“同主干 `.nfo`”的匹配规则一致；图片尺寸实测为 2184×1468（≈3:2 横图），本应用的海报容器与缩略图选择逻辑能正常使用。

### 4.5 本机日志告诉我们的现实

2026-09-12 的那次运行：

```text
Found (237)!
并发数（50）
20:35:44 开始刮削：1/237 ...
...
🔴 Move file to the failed folder!
🔴 [Failed] Reason: 搜索结果: 未匹配到番号！
🔴 [Failed] Reason: 不在官网番号前缀列表中
...
02:17:22 已手动停止！
```

由此可以确定：

- 用户的实际批量是 **237 部**，不是几部；一次跑几小时；
- 失败原因高度分散，必须有“失败清单 + 重试”，不能只给一个“完成”；
- 失败文件被移动，用户需要知道它们去哪了；
- 50 并发对源站和本机都是压力，接入时应默认更低（2–4），并允许用户调整。

### 4.6 如果仍然要接 MDCx：只能这样

**定位：高级用户的“批处理桥”，不是产品主路径。**

```text
用户自行：
  1. 安装 Python 3.13.4+ 与 uv
  2. 在 MDCx 源码目录 uv sync --extra web
  3. 构建 ui/dist（或至少创建空目录让 StaticFiles 通过）
  4. 设置 MDCX_API_KEY / MDCX_SAFE_DIRS，uvicorn server:app
  5. 关闭 GUI，避免两个进程共用 config.json
本应用：
  - 配置 baseUrl + apiKey
  - 只调用 POST /legacy/scrape（整库）
  - 用 WebSocket 日志显示“正在刮削 x/y”
  - 完成后重扫 + 路径对账
  - 取消 = 提示用户去杀进程（不提供假取消）
```

这条路的验收上限就是“把 GUI 的‘开始’按钮搬到应用里”，**不能单部、不能可靠取消、没有结构化失败**。考虑 MDCx 已停止维护，不建议把它作为长期方案。

---

## 5. 可选抓取引擎对比

### 5.1 方案 A：MDCx 源码服务适配

- **能做的**：整库触发、通过 WS 看日志、完成后重扫；NFO/图片/整理都由 MDCx 完成。
- **不能做的**：单部触发（除非另找详情页 URL）、结构化进度、取消、失败清单、并发保护。
- **代价**：用户要维护 Python 环境和 MDCx 源码；应用要处理“服务不在”“版本不对”“配置被 GUI 改掉”。
- **结论**：只适合已经这么跑的用户；**不作为推荐方案**。

### 5.2 方案 B：Amane 适配（推荐）

Amane 是 MDCx 官方公告中的替代项目，核心能力正好覆盖本需求：

| 需求 | Amane 能力 |
| --- | --- |
| 单部刮削 | `POST /api/tasks`，`{"type":"scrape","media_id": 123}`；也可只给 `number` |
| 重新刮削 | 同一个 `scrape` 接口，`use_cache: []` 强制重爬全部来源 |
| 批量刮削 | `POST /api/tasks/batch/submit`，最多 1000 条，自动去重 |
| 任务状态 | `GET /api/tasks`、`GET /api/tasks/{id}`、`/children`；有 `queued/running/done/failed`、`started_at/finished_at`、错误 |
| 取消/重试 | `POST /api/tasks/batch`，`action: cancel / retry / delete` |
| NFO | 整理时按库设置写 `{video_name}.nfo` |
| 图片 | 整理时复制 `poster.jpg / thumb.jpg / fanart.jpg`，也支持 extrafanart、trailer |
| 路径整理 | 库路径模板 `{studio}/{number}/{number}.{ext}` 等；`MoveMode` 支持 move/copy/hardlink/symlink |
| 整理触发 | 建议库设 `auto_organize=false`，由本应用在刮削完成后显式提交 `organize`；这样能延迟正在播放/被占用的影片 |
| 库映射 | 每个应用媒体根对应一个 Amane 库；两边路径必须完全一致（Windows → POSIX、NFC、大小写归一） |
| 认证 | `Authorization: Bearer <token>`；token 在数据目录 `token` 文件或 `AMANE_TOKEN` |
| 部署 | Windows/macOS 桌面版、Docker；默认端口 8000（可用 `AMANE_PORT`） |

**推荐的理由**：它把最难的部分（多源抓取、浏览器、翻译、图片物化、代理、站点维护）都做完了，且仍在活跃维护；本应用只需要做“选择目标、提交任务、显示状态、完成后对账”。

**必须接受的代价**：

- 用户要多装一个服务（桌面版即可，不必 Docker）；
- 每个应用媒体根都要在 Amane 里建一个同路径的库，否则无法保证“移动后仍在媒体库内”；
- 同一个媒体目录会有两个系统在看；必须约定 **Amane 负责移动，本应用只做对账**（见 6.2）；
- 首次索引一个几万文件的根会比较慢，之后可以只刷新影片所在目录；
- 它的默认整理模板与 MDCx 不同；重新刮削可能把已有影片移到新结构，需要先拿样本确认；
- 它的图片默认是文件夹级 `poster.jpg`，本应用要先补识别（P0）；
- 重新刮削会覆盖现有 NFO/图片，且可能移动文件；必须有应用内确认；
- 它的整理没有 dry-run/撤销接口，预览和撤销只能由本应用自己做（P3）。

### 5.3 方案 C：自研抓取源

如果“不装外部服务”是硬要求，只能自己做。最小闭环：

```text
番号识别（已有 extractFilenameAvid / normalizeAvidKey）
  -> 源站搜索（JavDB / JavBus / Jav321 等）
  -> 详情页解析（标题、演员、片商、发行日期、时长、标签、简介、图片 URL）
  -> 图片下载（poster/thumb/fanart，必要时 ffmpeg 裁剪）
  -> NFO 写入（Kodi 兼容）
  -> 路径整理（模板、冲突、移动、字幕跟随）
  -> 重扫 + id 迁移
```

工作量与风险：

- 源站 HTML 解析、Cloudflare/年龄验证、域名轮换、代理，都是长期维护项；
- 本机对 JavDB/JavBus 的直连超时、必须走 `127.0.0.1:7897`（已有磁力调研的实测），所以**代理感知 HTTP 客户端必须先做**；
- DMM 一类需要浏览器的源，要么接 Playwright/Chromium（体积和稳定性成本），要么放弃；
- 图片裁剪/水印/翻译要与 MDCx 对齐，否则用户会觉得“不如原来的”；
- 不能复制 MDCx 的 GPLv3 代码进本项目；只能参考接口/行为，独立实现。

**结论**：约 15–20 人日，适合作为 P4；如果 P2 的“多装一个 Amane”不可接受，再启动。

### 5.4 方案 D：只做“产物接管 + 日志桥”

如果暂时不想选引擎，可以先做两个低风险能力：

1. **产物接管**：扫描 NFO/图片、补文件夹级图片识别、标记“缺 NFO/缺海报”、完成后重扫；
2. **MDCx 日志桥**：只读 `D:\MDCX\Log\*.txt`，解析 `Found (N)`、`开始刮削：x/N`、`刮削完成`、`Failed`、`已停止`，在后台任务卡显示进度；检测到结束时自动重扫 + 对账。

它**不能**替用户点“开始”，但能让“MDCx 在跑”这件事在本应用里可见，并把“跑完还要手动刷新”这一步去掉。适合作为 1–2 人日的过渡能力，不替代引擎选型。

### 5.5 对比表

| 维度 | A. MDCx 源码服务 | B. Amane | C. 自研 | D. 日志桥 |
| --- | --- | --- | --- | --- |
| 单部触发 | ❌ 需详情页 URL | ✅ `media_id` | ✅ | ❌ |
| 批量 | ✅ 整库 | ✅ 批量提交 | ✅ | 仅 MDCx 自己跑的 |
| 结构化进度 | ❌ 只有 WS 日志 | ✅ 任务字段 | ✅ 自建 | ⚠️ 解析日志 |
| 取消 | ❌ | ✅ | ✅ | ❌ |
| 失败重试 | ❌ | ✅ | ✅ 自建 | ❌ |
| NFO + 图片 | ✅ | ✅ | ✅ 自写 | ✅（MDCx） |
| 路径整理 | ✅ 但会移动失败项 | ✅ 模板/移动方式 | ✅ 自写 | ✅（MDCx） |
| 外部依赖 | Python + 源码 + 前端 | 安装 Amane 服务 | 无 | MDCx GUI 必须开着 |
| 维护风险 | 高（已停止维护） | 低（活跃） | 高（源站） | 中（日志格式） |
| 估算 | 3–5 人日 | 6–8 人日 | 15–20 人日 | 1–2 人日 |
| 建议 | 高级用户备选 | **推荐** | 去依赖备选 | 过渡 |

---

## 6. 推荐架构与关键设计

### 6.1 分层

```text
┌─ UI ────────────────────────────────────────────────────────────┐
│ 影片详情「刮削/重新刮削」/ 播放列表卡片菜单 / 跨库缺口筛选        │
│ 批量选择、确认、进度、取消、失败重试、冲突处理                    │
├─ MetadataTaskQueue（新，持久化，按影片）─────────────────────────┤
│ 任务：scrape / organize / migrate / rescan                         │
│ 状态：queued → scraping → scraped → organizing → migrating → done  │
│ 字段：provider、rootId、videoId、新旧路径、external_media_id      │
├─ IdentityReconciler（只对账，不移动）────────────────────────────┤
│ media_id → 新路径、video.id 迁移、重扫、冲突/歧义清单              │
├─ ScraperProvider（接口）─────────────────────────────────────────┤
│  ├─ AmaneProvider（HTTP，推荐）                                   │
│  ├─ MdcxProvider（源码服务，整库，实验）                          │
│  └─ NativeProvider（后续）                                        │
└──────────────────────────────────────────────────────────────────┘
```

### 6.2 单一写入者（最重要的一条）

外部引擎和本应用**不能同时移动文件**，否则会出现：

- 本应用按旧路径迁移 id，外部引擎已经把文件搬走；
- 外部引擎的数据库还指向旧路径，下次扫描把同一部片当新片；
- 两边的 NFO/图片互相覆盖。

本需求采用“**Amane 移动，本应用只对账**”的单一写入者模型：本应用永远不移动、不改名影片文件；所有移动都由 Amane 的 `organize` 任务完成。为了让“移动”可控，**不要打开库的 `auto_organize`**，而是由本应用在刮削完成后显式提交 `organize`：

```text
scrape 完成
  -> 元数据已更新（Amane DB），但文件还没动
  -> 如果影片不在播放器里：提交 organize（Amane 改名/移动/写 NFO/图片）
  -> 如果影片正在播放器里：先停在“已刮削，待整理”，等切换影片后再提交
  -> organize 完成：读取新的 MediaFile.path，迁移 video.id，重扫
```

这样做的好处：

- 正在播放的影片不会被 Amane 改名/移动，避免 Windows 文件占用和播放中断；
- 重新刮削可以先只更新元数据，用户确认后再整理；
- 仍然由 Amane 执行移动，符合“交给 Amane 进行”的要求。

两种可选所有权：

| 模式 | 谁刮削 | 谁移动 | 优点 | 缺点 |
| --- | --- | --- | --- | --- |
| **引擎所有权（推荐）** | Amane | Amane（本应用显式提交 `organize`，`auto_organize=false`） | 移动逻辑复用 Amane 的冲突/字幕/模板；本应用只做身份迁移，代码少 | 无预览/撤销；移动后必须可靠对账 |
| 应用所有权（P3，可选） | Amane 只刮削（`auto_organize=false`，`write_nfo=false`） | 本应用 | 可预览目标路径、可撤销、模板在本应用里统一 | 要自写 NFO/图片/移动/字幕；还要同步 Amane 的索引 |

**当前播放的影片**：只要它还是播放器里的 `currentVideo`，就不提交 `organize`。Windows 对打开中的文件做 rename/move 会失败，强行做只会留下半移动状态；界面标“已刮削，待整理”，并给“切换到其他影片后可整理”的说明。刮削本身可以照常做，因为它不改文件。

**建议**：MVP 用“引擎所有权”，把“预览 + 撤销”留给 P3；不要一上来就做双写。

### 6.3 任务与状态

新增独立表（不要复用 `media_processing_tasks`，它的队列策略是 CPU/GPU 口径）。任务以**影片**为单位，不以目录为范围：

```sql
CREATE TABLE metadata_scrape_tasks (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,              -- amane / mdcx / native
  root_id TEXT NOT NULL,               -- 发起时的媒体根
  relative_path TEXT NOT NULL,         -- 发起时的相对路径
  video_id TEXT NOT NULL,              -- 发起时的 video.id
  nfo_status TEXT,                     -- none / parsed / invalid / tooLarge
  is_rescrape INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,                 -- queued/scraping/scraped/organizing/organized/migrating/done/failed/cancelled/interrupted/deferred
  phase TEXT NOT NULL,                 -- scrape/organize/migrate/rescan
  done INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  current_label TEXT,
  external_media_id INTEGER,           -- Amane MediaFile id
  external_scrape_task_id INTEGER,
  external_organize_task_id INTEGER,
  new_relative_path TEXT,              -- Amane organize 后的路径
  new_video_id TEXT,
  migration_state TEXT,                -- pending / done / failed
  error_code TEXT,
  error_message TEXT,
  started_at INTEGER,
  updated_at INTEGER,
  finished_at INTEGER,
  payload_json TEXT
);
```

约束：

- 新表必须登记到 `server/sqliteStorage.mjs` 的 `databaseCacheGroupDefinitions`，否则“本地缓存”页会漏掉它；
- 客户端轮询口径放 `src/metadataTaskSyncPlan.ts`，不要在组件里各写一份；
- 任务行进入 `backgroundTasksSummary`，首页/顶栏/后台卡三处同源；
- 任务状态只由服务端回答，前端不猜“看起来像完成了”；
- 重启恢复：任务停在 `organizing/migrating` 时，先用 `external_media_id` 问 Amane 当前 `path`，再决定是继续迁移、标中断还是重试；不要直接把“文件已移动、迁移未完成”的任务标成失败。

### 6.4 单部流程（引擎所有权）

```text
用户点「刮削元数据」或「重新刮削」
  -> 前置检查：媒体根已映射到 Amane 库；文件存在；provider 已配置且可达
  -> 确保已索引：
       GET /api/media?search=<文件所在目录>&library_id=...
       没有 -> POST /api/tasks {type:"refresh", library_id, path:父目录, scan:["add"], scrape:[]}
       仍没有 -> 报告“被库规则过滤/不支持”，不猜
  -> 判定 is_rescrape：nfoMetadata.status === "parsed" 时为重新刮削；
       invalid / tooLarge 也算重新刮削，但要明确提示“会覆盖现有 NFO/图片”
  -> 用户确认：列出将被覆盖的文件，提示 Amane 可能改名/移动
  -> POST /api/tasks {
       type:"scrape", media_id, number?, 
       use_cache: is_rescrape ? [] : ["metadata","trans"]
     }
  -> 轮询 scrape 任务；失败按“0 结果 / 源站超时 / 认证 / 番号无法识别”分开显示
  -> scrape 成功：state = scraped
       若当前影片正在播放器里 -> state = deferred，
         提示“已刮削，切换影片后可整理”，结束（不提交 organize）
       否则 -> POST /api/tasks {
         type:"organize", library_id, media_file_ids:[id]
       }
  -> 轮询 organize；冲突/失败 -> 文件留在原地，state = scraped + organize 错误
  -> organize 成功：GET /api/media/{id} 取 new path
       与 old path 不同 -> POST /api/player-data/migrate-video-id（服务端原子）
       迁移完成 -> 重扫旧/新目录，更新 currentVideo、缩略图、版本关系
```

关键点：

- **不是按目录刮削**：`media_id` 指向具体影片；文件在哪个演员目录、有没有“待整理”都不影响。
- **已识别 NFO 的影片**：`is_rescrape=true`，`use_cache=[]`，强制重爬；NFO 里的 `tag/genre` 会变化，但用户标签仍独立。
- **没有 NFO / NFO 无效的影片**：同样走 `scrape`，只是确认文案不同；无效 NFO 会在覆盖前明确提示。
- **当前播放的影片**：只刮削、不整理，避免 Windows 文件占用导致移动失败；切换影片后由任务行提供“整理”按钮。
- **Amane 把文件移到哪**：只要目标仍在同一个媒体根内，本应用就能通过 `media_id` 拿到新路径；如果目标跑到媒体根外，任务标失败并提示“整理模板超出了媒体库”，不做迁移。

失败分支必须区分：

| 情况 | 文案/出口 |
| --- | --- |
| provider 未配置 | “尚未配置刮削服务”，给配置入口 |
| 401 | “Token 无效或已更换”，给重新填写入口 |
| 媒体根未映射 | “这个媒体库还没绑定 Amane 库”，给映射入口 |
| 文件不在外部库 | “先让刮削服务索引这个目录”，给“刷新索引” |
| 源站 0 结果 | “未找到这个番号的元数据”，保留文件，可重试 |
| 图片下载失败 | “元数据已写入，图片失败”，可只重试图片 |
| 整理冲突 | 显示目标路径和冲突文件；不覆盖；可改名/跳过 |
| 整理目标出库 | “整理模板把文件移出了媒体库”，任务失败；改模板后重试 |
| 身份迁移失败 | “文件已移动，但进度/标签迁移失败”，保留旧数据，给重试/手动关联 |
| 文件被占用 | “文件正在使用”，正在播放时停在 `deferred`，切换影片后整理 |

### 6.5 批量流程

- 选中 N 部（可以跨媒体根、跨演员目录）→ 每部生成一条独立任务；
- 预检逐部列出：没有番号、所在根未映射 Amane 库、文件不存在、provider 不可达、目标已存在；
- 有 NFO 的显示“重新刮削”，没有的显示“刮削”，同一个按钮可以混合提交，但确认文案分开统计；
- 默认并发 1（刮削）+ 1（整理），设置里可调到 2；不要沿用 MDCx 的 50；
- 当前正在播放的那部只刮削、不整理，标 `deferred`；切换影片后可在任务行手动整理；
- 每部独立状态，不能因为第 3 部失败就整批停；
- 支持“暂停提交”（不再发新任务）和“取消未开始”（provider 的 queued 任务）；
- 失败清单留在后台任务卡，可单条/全部重试；
- 完成后按媒体根统一重扫一次（不是每部都全库扫）；
- 不提供无确认的“全库一键刮削/整理”：多选可以，但必须显示“将处理 N 部、其中 M 部可能被移动”，用户确认后再提交。

### 6.6 路径对账与 `video.id` 迁移

`video.id` 的构成决定了“移动 = 换身份”：

```text
video.id = rootId | relativePath | size | mtime
```

整理/外部移动后必须做：

```text
本应用发起的移动（主流）：
  任务里有 media_id
  -> GET /api/media/{id} 取 new path
  -> 与 old path 比较
  -> 不同就精确迁移（不靠标题、不靠番号猜）

外部移动（资源管理器 / Amane 手动整理）：
  旧扫描结果（缓存里的 videos）+ 新扫描结果
  -> 旧路径消失、新路径出现
  -> 按 avid + size（+ duration）唯一匹配
  -> 唯一匹配：迁移
  -> 多个候选：标记歧义，不迁移，列给用户
  -> 没有匹配：保留旧数据（可能是文件被删）
```

迁移范围（复用 `migrateVideoDataById`，但要做批量版）：

- `progress`、`favorites`、`videoTags`、`videoActorOverrides`、`videoRatings`、`videoComments`；
- `videoHighlights`、`videoEditSegments`、`watchActivity`、`embeddedSubtitles`；
- `videoVersionRelations` 的成员 id；
- 扫描缓存里的 `videos`、`subtitles`、`thumbnails`（缩略图缓存键含 videoId，必须失效/重生成）；
- 当前播放的 `currentVideoId`、播放队列、路由里的 `videoId`。

写入方式：

- 单部：沿用现在的 `migrateVideoDataById` + `saveCurrentPlayerDataStore`；
- 批量：新增服务端原子接口 `POST /api/player-data/migrate-video-id`（或 batch），在 SQLite 事务里改所有表；不要用客户端“整份 PUT”去覆盖并发写入（另一个标签页/播放心跳可能同时写）；
- 任务行本身就是迁移日志：提交前写 `old_path/old_video_id`，organize 后写 `new_path/new_video_id`；应用重启时按未完成的 `organizing/migrating` 行恢复，不要只靠内存；
- 如果 `GET /api/media/{id}` 仍返回旧路径、但旧路径已不存在：说明文件被移动而索引没更新，退回“外部移动”的 avid+size 匹配，不要直接判失败；
- 迁移失败：文件已经移动的情况下，至少保留旧数据并在任务里标“身份迁移失败”，提供重试；不要静默丢掉。

### 6.7 NFO 与图片

**读取**：现有 `parseVideoNfoBytes()` 不变；新增字段只在有明确消费方时加。`nfoMetadata.status` 直接用来区分“已识别 / 无效 / 过大 / 没有”：

```text
parsed      -> 显示“已刮削”，动作是“重新刮削”
invalid     -> 显示“NFO 无效”，动作是“重新刮削”，提示会覆盖
tooLarge    -> 显示“NFO 过大未解析”，动作是“重新刮削”，提示会覆盖
none        -> 显示“未刮削”，动作是“刮削”
```

**重刮覆盖**（引擎所有权下由 Amane 写，本应用负责确认）：

- 重新刮削前列出会被覆盖的文件：`<主干>.nfo`、`-poster/-fanart/-thumb`、文件夹级 `poster/thumb/fanart`；
- 应用内确认，文案包含“元数据会重新抓取、文件可能被 Amane 改名/移动”；
- 可选“备份当前 NFO/图片到 `.local-web-player-data/metadata-backups/`”（默认开启，保留最近一次），给破坏性操作一个撤销出口；
- 用户标签/进度/评分不在覆盖范围，始终以本应用数据库为准。

**写入**（仅 P3 应用所有权时需要；引擎所有权下由 Amane 的 `organize` 写）：

- 文件：`<视频主干>.nfo`，UTF-8，`<?xml ...?>`，`<movie>`；
- 必写：`num`、`title`、`originaltitle`、`releasedate`/`premiered`、`runtime`、`actor/name`、`tag`、`genre`、`studio`、`publisher`、`series`、`poster`、`cover`；
- 不写：用户标签、播放进度、评分（这些是本应用数据）；
- 覆盖：默认不覆盖已有 NFO；用户明确“重新刮削”时先备份 `.nfo.bak`；
- 转义：所有文本按 XML 实体转义；需要 CDATA 时按 Kodi 兼容规则处理；禁止拼接未转义文本；
- 标签：`tag` 与 `genre` 去重后写一份，不要让 MDCx 那种 `H264/1080P/SNOS/片商:` 技术标签进入用户标签候选的主列表。

**图片**：

- 引擎所有权下由 Amane 的 `organize` 复制/覆盖，本应用只读；重新刮削会替换同名图，确认文案里要说明；
- 命名：优先 `<视频主干>-poster.jpg` / `-fanart.jpg` / `-thumb.jpg`（与现有识别一致）；
- 兼容：新增文件夹级 `poster.jpg` / `fanart.jpg` / `thumb.jpg` / `folder.jpg` 的 fallback；
- 触发条件：没有同名图；且文件夹只有一部影片，或该文件夹内所有影片的 `normalizeAvidKey` 相同（多 CD 同片）；
- 指纹：目录指纹已覆盖全部普通文件；新增图片识别规则后要 bump `mediaScanDirectoryCacheVersion`，让旧目录缓存重新解析并写入 `posterUrl/fanartUrl/thumbUrl`；
- 缩略图：海报变化后调用 `invalidateThumbnailUrls()`，否则客户端还拿旧图；
- 尺寸：沿用现有 ffmpeg 偶数尺寸规则；海报裁切用 ffmpeg，不引入 sharp 等原生依赖。

### 6.8 配置与安全

配置分层：

```text
config/app.json
  metadataScraping: {
    provider: "amane" | "mdcx" | "none",
    enabled: true,
    organizeMode: "provider" | "app",
    concurrency: 1,
    libraries: { "<app mediaRootId>": 1 }
  }

.env.local（只给服务端读，不下发前端）
  AMANE_BASE_URL=http://127.0.0.1:8000
  AMANE_TOKEN=...
```

`libraries` 是“应用媒体根 → Amane library id”的映射；保存前必须校验两边路径完全一致（Windows → POSIX、NFC、大小写归一），否则不保存并说明差异。

安全要求：

- token 只存服务端，接口只回 `{configured, reachable, version?}`，不回 token；
- provider 地址默认只允许 `http://127.0.0.1` / `http://localhost` 和私网；允许远程时必须显式勾选并提示风险；
- 所有路径先 `realpath`，必须落在媒体根内；拒绝 `..`、符号链接逃逸；
- 文件移动/改名：目标存在就报冲突，不覆盖；Windows 长路径用 `\\?\` 前缀；
- 跨盘移动：`rename` 抛 `EXDEV` 时走“复制 → 校验大小 → 删除源”，并显示进度；
- 不把影片标题、番号、路径写进第三方日志；不把整库清单发给 provider。

### 6.9 UI 入口

| 入口 | 行为 |
| --- | --- |
| 播放列表卡片菜单 | 按影片显示“刮削元数据 / 重新刮削”；若该片停在 `deferred`（已刮削待整理），第二项是“立即整理” |
| 影片信息面板 | 显示 `未刮削 / NFO 无效 / 已刮削 / 已刮削待整理 / 整理失败 / 身份迁移失败`，并给对应动作 |
| 首页「待整理」视图 | 这是一个**筛选**（缺 NFO/缺图片/整理未完成），不是目录或路径限制；可以跨媒体根多选 |
| 后台任务卡 | 每部一行；显示 `done/total`、当前番号、阶段（刮削/整理/迁移）、`deferred` 原因、失败原因、取消/重试/立即整理 |
| 命令总线 | `player.metadata.scrape`、`player.metadata.rescrape`、`player.metadata.organize`、`player.metadata.retry`；按状态给 `disabledReason` |

UI 规则（沿用项目现有约束）：

- 不用原生 `alert/confirm/prompt`；移动/覆盖用应用内确认；
- 进行中只更新进度，不反复弹提示；
- 隐私模式隐藏片名，只显示番号/数量；
- 深浅主题、自定义滚动条、移动端按钮换行都要覆盖；
- 失败任务行留痕到用户关闭，不自动消失。

### 6.10 长任务自检

| 要求 | 做法 |
| --- | --- |
| 看得到在动 | `已完成 12/237 · 正在刮削 ABP-123 · 阶段：下载图片`；整理阶段显示“正在移动/写 NFO”；总工作量未知时显示“已处理 N，当前 …” |
| 能自己退出 | 取消刮削（provider 的 queued/running）、取消整理、暂停提交、单条重试、全部重试；命令总线同步注册 |
| 数字不撒谎 | “刮削成功”只算 Amane 的 scrape 任务成功；“整理成功”单独算；`deferred`（正在播放）不算完成；`冲突` 不算成功；“未找到”不算“已刮削” |
| 异常有出口 | provider 未配置、401、文件不在库、0 结果、图片失败、整理冲突、目标在媒体库外、身份迁移失败、磁盘满、文件被占用，各有原因和重试/跳过 |

---

## 7. 风险与规避

| 风险 | 后果 | 规避 |
| --- | --- | --- |
| 双写入者 | 文件被两边搬来搬去、索引错乱 | Amane 是唯一移动者；本应用只做迁移，不移动/不改名 |
| `video.id` 变化 | 进度/标签/评分/收藏/片段丢失 | 任务记录 old/new；服务端原子迁移；歧义不迁移 |
| 重新刮削移动已入库影片 | 已积累的标签/进度跟着旧路径变孤儿 | 移动后立刻按 `media_id` 精确迁移；迁移失败保留旧数据并报错 |
| 当前播放的影片被移动 | Windows 文件占用导致移动失败/播放中断 | 只刮削、不整理，标 `deferred`；切走后再整理 |
| Amane 模板把文件移出媒体根 | 本应用认不出，等于丢片 | 校验 new path 在旧 root 内；出库则任务失败、不迁移、提示改模板 |
| 覆盖用户 NFO/图片 | 手工修改丢失 | 重新刮削前应用内确认；可选备份到 `.local-web-player-data/metadata-backups/` |
| 多库映射不一致 | 找不到 `media_id`，或移到别的库 | 保存映射时校验两边路径完全一致；不按名字猜库 |
| MDCx 默认移动失败项 | 用户以为文件消失 | 仅在使用 MDCx 源码服务时相关；默认不用它 |
| 文件夹级图片识别错配 | 多部影片共用一张海报 | 只在单影片或同番号文件夹 fallback |
| NFO 技术标签污染 | 用户标签候选被 `H264/1080P` 淹没 | 导入候选过滤/分组，保持“用户确认才写入” |
| 外部服务不可达 | 功能像坏了 | 配置页 + 健康检查 + 明确错误；不无限 loading |
| 源站反爬/改版 | 自研路线频繁失效 | 只做 MVP 源；加超时/重试/缓存；接受维护成本 |
| GPLv3 | 代码/分发合规 | 只做进程/API 集成，不复制代码；不捆绑二进制 |
| 隐私/合规 | 第三方知道用户在刮什么 | 只发选中的番号；不落搜索历史；本地优先 |
| Windows 长路径 | 移动/写入失败 | `\\?\` 前缀；目标路径长度检查；失败可读原因 |

---

## 8. 工作量与里程碑

| 阶段 | 内容 | 人日 | 完成条件 |
| --- | --- | --- | --- |
| P0 | 产物接管：NFO 状态、文件夹级图片 fallback、缺口筛选、NFO 技术标签过滤 | 2–3 | 现有 MDCx 产物 100% 能被识别；缺 NFO/图能筛出来 |
| P1 | 元数据任务表 + 队列 + 轮询/取消/重试 + 移动后身份对账 + 批量 id 迁移 | 5–7 | 任意影片被 Amane 移动后，标签/进度不丢；任务可取消、可重试 |
| P2 | Amane 按影片适配：所有媒体根映射、重新刮削、延迟整理、确认/备份、任务卡、命令总线 | 6–8 | 单部/批量刮削与重刮可用；移动后自动迁移；失败原因可读 |
| P3 | 自有整理器（预览/冲突/撤销）+ 自写 NFO/图片 | 5–7 | 目标路径可预览；可撤销；不覆盖 |
| P4 | 自研抓取源（JavDB/JavBus 等）+ 代理 HTTP | 15–20 | 无外部服务也能完成主流程；覆盖主流番号 |
| 备选 | MDCx 源码服务适配（整库） | 3–5 | 仅高级用户；明确不支持单部/取消 |

推荐路径：**P0 → P1 → P2**，合计 **13–18 人日**。  
如果 P2 的“安装 Amane”不可接受，再评估 P4；不要先做 P4 再做 P1，否则路径对账会返工。

---

## 9. 验收标准

### 9.1 功能

- [ ] 任意媒体根里的任意影片都能触发刮削，不要求在“待整理”目录。
- [ ] 已识别 NFO 的影片显示“重新刮削”，没有 NFO 的显示“刮削”；两者都能成功。
- [ ] 重新刮削前有应用内确认，说明会覆盖 NFO/图片并可能移动文件。
- [ ] 单部影片能触发刮削，成功后同目录出现 `.nfo` 和 `-poster/-fanart/-thumb`（或文件夹级图片）。
- [ ] Amane 改名/移动后，本应用能定位新路径，进度、标签、评分、收藏、片段仍跟着影片。
- [ ] 正在播放的影片只刮削、不整理；切换影片后可以继续整理。
- [ ] 整理目标跑出媒体根时任务失败并提示，不做身份迁移。
- [ ] 批量任务显示 `done/total`、当前影片、阶段；可取消、可重试失败项。
- [ ] 目标路径已存在时报告冲突，不覆盖；失败原因可读。
- [ ] provider 未配置/401/不可达/媒体根未映射时有明确文案和配置入口。
- [ ] 文件夹级 `poster.jpg` 能被识别；多影片文件夹不会错配。
- [ ] NFO 技术标签不自动进入用户标签；候选仍需用户确认。

### 9.2 兼容

- [ ] 浏览器媒体库与服务端媒体库行为一致（都有 `localPath` 时）。
- [ ] 旧扫描缓存因版本升级被安全丢弃并重建。
- [ ] 旧 `video.id` 的数据在迁移后仍可读；迁移失败不丢原数据。
- [ ] 现有重命名、删除、清理保护不被破坏。
- [ ] 命令总线、后台任务卡、首页侧栏计数一致。

### 9.3 质量

- [ ] 纯逻辑（路径归一、avid 匹配、模板、冲突、迁移计划）有单测。
- [ ] provider 适配器用夹具测试，不依赖实时网络。
- [ ] 整理失败/冲突时文件留在原路径，任务可重试，不留半移动状态。
- [ ] 不把 token/完整路径写日志；前端不出现 `/api/` 字面量（按项目现有约定）。

---

## 10. 待确认问题

### 10.1 推荐答案（如果由我拍板）

| 问题 | 建议 | 理由 |
| --- | --- | --- |
| 引擎 | **Amane**，所有媒体根按影片接；MDCx 源码服务仅高级用户备选；自研暂缓 | 抓取/源站维护交给活跃项目；你的 MDCx 配置有 18 个源、DMM 浏览器、翻译和水印，自研对齐成本过高 |
| 整理 | **Amane 执行 `organize`**；本应用显式提交（`auto_organize=false`），当前播放的影片延迟整理 | 满足“交给 Amane 改名/移动”，同时避免播放中文件被占用；移动后必须按 `media_id` 迁移 |
| 范围 | **所有已映射的媒体根、任意影片**；有 NFO 的“重新刮削”，没有的“刮削”；不做目录限制 | 以影片为单位；只要目标仍在同一个媒体根内，移动后都能识别 |

**v1 具体配置（Amane）**：

- **每个应用媒体根对应一个 Amane 库，两边路径必须完全一致**；不要用父目录/子目录代替，否则“移动后仍在媒体库内”不成立；
- `automation = none`（先关闭自动监听/自动刮削，所有任务由本应用发起）；
- `auto_organize = false`；本应用在 scrape 成功后显式提交 `organize`，正在播放的影片先停在 `deferred`；
- `write_nfo = true`、`move_mode = move`、不建链接；
- 首次索引可以按需：先 `refresh` 影片所在目录，命中后直接 scrape；也可以后台整库扫一次；
- 模板按现有 `actor/number title` 结构：视频 `{actor}/{number} {title}/{number}[-CD{cd?}][-{sub?}][-{def?}].{ext}`、NFO `{link_dir}/{video_name}.nfo`、图片 `{link_dir}/{video_name}-poster.jpg` 等；**必须拿一部已整理的影片试跑**，确认不会把现有目录改成别的样子，再批量；
- 试跑必须覆盖带版本标记的样本：`-C`（中字）、`-U`（无码/破解）、`4K/1080p`、分集；模板里保留 `{sub?}`、`{def?}`、`{mosaic?}` 等占位符，避免重刮后文件名丢掉这些标记；
- 试跑 20 部混合样本：5 部已刮削/已整理、5 部无 NFO、FC2/分集/长标题各若干，验证重新刮削、移动、标签/进度迁移、当前播放延迟整理；
- 重新刮削前应用内确认，可选备份现有 NFO/图片。

**为什么不是另外两条**：

- **MDCx 源码服务**：能力上限是“整库开始按钮”，没有单部/取消/结构化失败，且已停止维护；
- **自研**：15–20 人日只是“能跑”，还要长期追源站改版/反爬；你的 MDCx 配置里 DMM 浏览器、翻译、水印这些都要重做，v1 不值得。

**这个建议下的工期**：P0（2–3）+ P1（5–7）+ P2（6–8）≈ **13–18 人日**。

1. **重新刮削覆盖**：默认备份现有 NFO/图片吗？备份保留最近一次还是 N 次？
2. **当前播放的影片**：接受“只刮削、延迟整理”（推荐），还是直接禁止对正在播放的影片刮削？
3. **整理模板**：保持现有 `actor/number title` 结构，还是接受 Amane 默认的 `studio/number`？这决定重新刮削会不会大范围改目录。
4. **图片命名**：继续用 `番号-poster.jpg`，还是接受文件夹级 `poster.jpg`？两者可以都支持。
5. **批量上限**：一次最多选多少部？是否允许“按当前筛选全选”（可能上千部）？
6. **迁移歧义**：同一番号+同一大小出现多个候选时，宁可不迁移并报错，还是让用户手动指定？
7. **失败策略**：Amane 不会像 MDCx 那样把失败项移进 `failed/`；需要在应用里单独筛出“刮削失败/整理失败”吗？
8. **合规**：只自己用，还是未来分发？这决定能否内置公共站抓取器。

---

## 11. 附录

### 11.1 本机 MDCx 配置摘要（已脱敏）

```json
{
  "media_path": "E:/学习资料/待整理",
  "success_output_folder": "JAV_output",
  "failed_output_folder": "failed",
  "success_file_move": true,
  "success_file_rename": true,
  "failed_file_move": true,
  "folder_name": "actor/number title",
  "naming_file": "number",
  "pic_simple_name": false,
  "thread_number": 50,
  "use_proxy": true,
  "proxy": "http://127.0.0.1:7897",
  "timed_interval": "PT30M"
}
```

> 提示：如果继续用 MDCx，把 `success_output_folder` 改成最终媒体库根（如 `E:/学习资料`），并关闭 `failed_file_move`，可以少一步手工搬运、并让失败文件留在原处可见。这是零代码改进，但需要用户确认后再改配置。

### 11.2 日志样本（只保留结构，不含片名）

```text
Found (237)!
🕷 20:35:44 开始刮削：1/237 <file>
🕷 ... 刮削完成！用时 x 秒
🔴 Move file to the failed folder!
🔴 [Failed] Reason: 搜索结果: 未匹配到番号！
⛔️ 已手动停止！
```

### 11.3 Amane API 调用示例

```http
GET /api/health
Authorization: Bearer <token>

GET /api/media?search=<url-encoded-path>&library_id=1
Authorization: Bearer <token>

POST /api/tasks
Authorization: Bearer <token>
Content-Type: application/json

{"type":"refresh","library_id":1,"path":"E:/学习资料/某目录","scan":["add"],"scrape":[]}

POST /api/tasks
Authorization: Bearer <token>
Content-Type: application/json

{"type":"scrape","media_id":123,"number":"ABP-123","use_cache":[]}

POST /api/tasks
Authorization: Bearer <token>
Content-Type: application/json

{"type":"organize","library_id":1,"media_file_ids":[123]}

GET /api/media/123
Authorization: Bearer <token>

POST /api/tasks/batch
Authorization: Bearer <token>
Content-Type: application/json

{"action":"cancel","task_ids":[456]}

GET /api/tasks/456
Authorization: Bearer <token>
```

### 11.4 本应用相关文件

| 文件 | 作用 |
| --- | --- |
| `src/actorNfoCore.mjs` | NFO 解析（演员、tag/genre、发行日期） |
| `src/playerLibraryUtils.ts` | `findVideoArtworkName`、`migrateVideoDataById` |
| `server/mediaRoots.mjs` | 服务端扫描、目录缓存、poster/fanart/thumb URL |
| `server/playerDataApiPlugin.mjs` | `renameMediaVideo`、player-data 接口 |
| `server/mediaProcessingTask.mjs` | 现有长任务队列（可参考，不建议复用） |
| `src/backgroundTasksSummary.ts` | 后台任务计数口径 |
| `src/commandRegistry.ts` | 命令总线 |
| `src/playerStorage.ts` | 扫描缓存序列化/解析 |

### 11.5 参考链接

- MDCx 仓库：<https://github.com/sqzw-x/mdcx>
- MDCx 归档公告：<https://github.com/sqzw-x/mdcx/releases/tag/220260823>
- MDCx 最后二进制版本：<https://github.com/sqzw-x/mdcx/releases/tag/220250909>
- Amane：<https://github.com/sqzw-x/amane>
- Amane 用户文档：<https://sqzw-x.github.io/amane/>
- Amane 媒体库/路径模板：<https://sqzw-x.github.io/amane/user/libraries/>
- 本仓库既有网络实测：`docs/magnet-link-acquisition-feasibility.md`（JavDB/JavBus 直连超时，需 `127.0.0.1:7897` 代理）

---

**一句话结论：**  
“接 MDCx”这件事的障碍不在代码，而在 MDCx 的交付形态——**已宣布停止维护、发行版没有接口、源码服务端只够做整库批处理**。把需求拆成“产物接管 + 路径对账 + 可插拔抓取引擎”，先用 Amane 把闭环跑通，再决定是否自研；这样既能在 2–3 周内交付可用版本，也不会把长期维护押在一个已经停止维护的工具上。
