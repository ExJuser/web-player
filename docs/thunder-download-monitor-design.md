# 迅雷下载中影片监测：整体架构与实现方案

> 面向实现者：GPT-5.6 Luna
> 文档性质：实现规格；本文件不直接修改业务代码。
> 目标：将保存到已配置本机影片媒体库中的迅雷未完成任务，以符合当前首页媒体库管理区域视觉语言的方式展示，并在下载完成后安全纳入现有媒体库。
> 当前验证环境：迅雷运行于 `D:\Thunder Network\Thunder`，目标媒体库为 `E:\学习资料\待整理`。

## 1. 结论与推荐方案

本需求可做，且应以**迅雷本地任务库**为唯一真实进度来源，而不是监听下载文件长度。

已在当前机器只读验证到：

- 迅雷进程正在运行，任务库为 `D:\Thunder Network\Thunder\Profiles\TaskDb.dat`，其格式为 SQLite。
- 下载中的 BT 临时文件使用 `.bt.xltd` 后缀；迅雷可能预分配文件，因此文件逻辑长度不能代表已下载字节。
- `TaskBase` 表提供任务保存路径、总资源大小、已接收大小、状态、完成时间等字段；`BtFile` 表提供每个 BT 子文件的总大小、已接收大小和是否选中下载。
- `TaskSpeedInfo\TaskInfoEx_<taskId>.txt` 是可选 JSON 辅助信息，包含任务进度与历史/平均速度；它不是本期判断任务和进度的唯一依赖。

推荐方案如下：

```text
迅雷 TaskDb.dat（只读 SQLite，短轮询）
  -> 迅雷适配器：读取、过滤、归一化、按媒体根归属
  -> GET /api/media-roots/downloads
  -> App 中独立的下载任务状态
  -> 首页“媒体库”展开面板中的“下载中”分组
  -> 下载完成稳定确认
  -> 仅刷新受影响媒体根 / 目录的既有扫描索引
  -> 正式影片进入现有 videos、搜索、播放列表
```

不建议本期使用 `fs.watch` 作为进度来源。目录监听可以发现 `.xltd` 的创建、重命名和完成落盘，但无法提供准确百分比，且会受到迅雷预分配、临时重命名和 Windows 目录事件丢失影响。目录变化只适合做“完成后触发增量扫描”的补充信号。

## 2. 需求范围

### 2.1 本期必须完成

1. 仅处理 `source === "local"` 或已配置、且服务端可访问 `localPath` 的影片媒体库。
2. 自动发现保存路径位于这些媒体根中的迅雷下载任务。
3. 展示每个下载中影片/文件的真实状态、百分比、已下载大小/总大小、实时速度、剩余时间（可计算时）及所属媒体库。
4. BT 多文件任务按已选择下载的媒体文件拆分展示；非视频、未选中和项目既有“小视频/特殊文件名过滤规则”不作为待入库影片展示。
5. 下载完成后，不把 `.xltd` 临时文件写进现有 `videos`；待迅雷落盘并稳定后，刷新对应媒体根，使最终文件走现有扫描、缓存、ID 迁移和播放逻辑。
6. 允许用户在首页查看状态；不提供暂停、删除、重试等控制迅雷任务的能力。
7. 迅雷不存在、数据库不可读、数据库结构变化或读取失败时，应用其他媒体库功能不受影响，并在下载区域就近说明原因。

### 2.2 本期明确不做

- 不控制迅雷，不写入其 SQLite/WAL/配置文件，不调用未公开的迅雷控制协议。
- 不上传任务名称、下载 URL、CID/GCID、Tracker、账号、Cookie 或任何迅雷配置到前端、日志或应用数据库。
- 不把浏览器目录句柄当作可监听的本机目录；没有服务端真实路径的 browser 根不参与。
- 不支持其他下载器。后端接口和领域模型需可扩展，但本期只实现 `thunder` provider。
- 不在全局扫描时对所有文件运行 `ffprobe`/`ffmpeg`，不放宽现有小文件过滤规则。
- 不为下载中项目创建播放进度、标签、缩略图、收藏、AI 元数据或正式 `video.id`。
- 不新增常驻播放器顶部入口，也不在播放器画面上覆盖下载进度。

## 3. 当前实现与约束

### 3.1 现有媒体库数据流

当前本机媒体根由 `config/app.json -> media.roots` 配置，并经 `server/mediaRoots.mjs -> normalizeMediaRoots()` 归一化。服务端扫描由 `server/playerDataApiPlugin.mjs` 的 `scanMediaRootsOnce()` 调用 `scanConfiguredMediaRoots()`；扫描结果再由 `src/App.tsx -> loadGlobalMediaLibrary()` 写入前端状态、SQLite 应用数据和媒体扫描缓存。

现有视频 ID 包含 `mediaRootId`、相对路径、文件大小和修改时间。因此下载期间文件大小/时间会变，**下载任务绝不能使用 `video.id` 作为身份**。

现有扫描会：

- 只接受 `.mp4`、`.webm`、`.ogg`、`.mov`、`.m4v`、`.mkv` 视频扩展名；
- 过滤小于 50 MiB 的视频，以及 `theme_video`、`trailer`；
- 用目录指纹和 SQLite 目录缓存避免重复遍历。

下载监测必须复用这些“可入库视频”的判断，防止 UI 显示一个最终不会进入媒体库的任务。

### 3.2 现有首页 UI 入口

首页已通过 `src/HomeMediaLibraryCard.tsx` 展示可折叠媒体库卡片：顶行显示当前模式媒体库与可用数量，第二个按钮为“刷新全部媒体库”，展开后用 `.media-library-panel` 与 `.media-library-row` 展示每个根的状态和配置入口。

下载中状态应嵌入此卡片的展开内容，而非新建首页大区块：它属于“媒体库即将新增的内容”，也避免与“继续观看”“最近观看”等消费内容竞争视觉层级。

### 3.3 重要项目约束

1. `label` 是重复的显示元数据；关联必须用 `mediaRootId` 和相对路径。
2. 浏览器来源根的 `path` 不是服务端绝对路径；只有验证过的 `localPath` 可由服务端读取。
3. 不使用原生 `alert`、`confirm`、`prompt`；异常展示使用卡片内状态或既有应用内提示。
4. `isScanning` 只能代表媒体扫描；不得借用它遮挡下载轮询或禁用下载信息展示。
5. 项目要求首页/全局扫描避免批量 ffprobe/ffmpeg；本功能只读迅雷数据库及最小必要的文件状态。

## 4. 领域模型与身份规则

### 4.1 服务端内部原始模型

新增 `server/thunderDownloadMonitor.mjs`。该文件集中迅雷特有字段、路径处理和 SQLite 读取，其他模块不得直接查询迅雷数据库。

```ts
type ThunderTaskRow = {
  taskId: number;
  type: number;
  status: number;
  savePath: string;
  totalReceiveValidSize: number;
  resourceSize: number;
  completionTime: number;
  name: string;
};

type ThunderBtFileRow = {
  taskId: number;
  fileIndex: number;
  status: number;
  download: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  receivedSize: number;
};
```

字段名必须经过清理：迅雷数据库字符串可能含尾部 `\0`，读取后统一移除 NUL、trim，并拒绝空路径和非法相对路径。

### 4.2 对前端公开的稳定模型

在 `src/mediaRootScanCache.ts` 或新建 `src/mediaDownloadTypes.ts` 定义前后端共用的序列化结构。推荐独立文件，避免把迅雷运行态误并进扫描缓存类型。

```ts
export type MediaDownloadState = "downloading" | "queued" | "paused" | "finishing" | "failed";

export type MediaDownloadItem = {
  id: string;                 // 仅会话级稳定键，例如 thunder:<taskId>:<fileIndex>
  provider: "thunder";
  mediaRootId: string;
  relativePath: string;
  displayName: string;
  state: MediaDownloadState;
  receivedBytes: number;
  totalBytes: number;
  progress: number;           // 0..1，totalBytes > 0 时存在；否则 null
  speedBytesPerSecond: number | null;
  etaSeconds: number | null;
  updatedAt: number;
};

export type MediaDownloadsResponse = {
  provider: "thunder";
  available: boolean;
  items: MediaDownloadItem[];
  updatedAt: number;
  error?: "notInstalled" | "notReadable" | "unsupportedSchema";
};
```

公共响应中不得包含迅雷绝对数据库路径、下载 URL、哈希、任务原名称之外的敏感字段，也不得暴露未位于媒体根中的任务。

### 4.3 身份与路径归属

下载项的稳定键为 `thunder:<taskId>:<fileIndex>`；它只用于 React key、速度采样和本次会话中的完成确认。

媒体归属按以下顺序计算：

1. 读取并规范化 `TaskBase.SavePath`，删除 NUL，使用 `path.resolve()`。
2. 对 BT 子文件拼接 `FilePath`（若存在）与 `FileName`，但拒绝绝对片段和 `..` 越界片段。
3. 在所有服务端可读根中寻找最长前缀匹配的根路径。Windows 上比较时大小写不敏感，并以真实路径边界判断，不能用裸 `startsWith()`。
4. 生成根内 POSIX 风格的 `relativePath`。若不属于任何根，完全丢弃。
5. 同一任务下只选择 `Download === 1` 的子文件；调用既有视频扩展名与小文件过滤策略。若是单文件非 BT 任务，使用 `TaskBase.Name` 与 `ResourceSize` 生成同样的候选。

不要用根 `label`、迅雷任务显示名或文件名做去重身份。

## 5. 服务端设计

### 5.1 SQLite 读取策略

在 Node 24 环境优先使用内置 `node:sqlite` 的 `DatabaseSync`，仅以只读模式打开：

```js
const database = new DatabaseSync(taskDbPath, { readOnly: true });
```

每次采样都新建并关闭连接；不要长时间持有连接，也不要缓存 statement 跨连接使用。迅雷运行中会写 `TaskDb.dat-wal`，短生命周期只读连接可读取一致快照并减少锁冲突。

实现细节：

- 迅雷目录不是固定在 `C:`。默认探测候选路径（包括当前验证路径 `D:\Thunder Network\Thunder\Profiles\TaskDb.dat`）即可；更稳妥的第二期可将路径作为本地配置项。
- 找不到文件返回 `available: false, error: "notInstalled"`，HTTP 仍返回 200。
- 遇到 `SQLITE_BUSY`、权限拒绝、数据库损坏或 schema 缺表时关闭连接、记录不含任务细节的服务端诊断日志，并返回 `notReadable` 或 `unsupportedSchema`。
- 读取前先检查所需 `TaskBase`、`BtFile` 表及最小字段。不能假设迅雷版本永远不变。
- SQL 仅 `SELECT`，参数化 taskId；禁止 `PRAGMA` 写入、`VACUUM`、迁移及任何 DDL/DML。

### 5.2 查询与状态映射

查询只取需要的字段：

```sql
SELECT TaskId, Type, Status, SavePath, TotalReceiveValidSize,
       ResourceSize, CompletionTime, Name
FROM TaskBase;

SELECT BtTaskId, FileIndex, Status, Download, FilePath, FileName,
       FileSize, ReceivedSize
FROM BtFile
WHERE BtTaskId IN (...);
```

将迅雷数值状态收敛到应用状态。迅雷状态码语义可能随版本变化，故实现必须把映射置于单独的 `mapThunderTaskState()` 并有 fixture 测试；未知状态不要假装已完成。

建议初始策略：

| 判断 | 应用状态 | UI 行为 |
| --- | --- | --- |
| `CompletionTime > 0` 或所有选中视频文件 `received >= size` | 不返回到下载中列表 | 进入完成确认流程 |
| 有接收字节增长或迅雷状态为活动下载 | `downloading` | 正常彩色进度条 |
| 已排队但尚未接收 | `queued` | 灰色进度条，文案“等待下载” |
| 迅雷状态明确为暂停 | `paused` | 灰色进度条，文案“已暂停” |
| 迅雷状态或文件状态明确失败 | `failed` | 暖色状态点与“下载失败” |
| 任务数据 100% 但临时文件/最终文件尚未稳定 | `finishing` | 进度 100%，文案“正在整理文件” |

总进度优先采用子文件 `ReceivedSize / FileSize`；任务总进度仅用于没有子文件记录的普通任务。所有数值强制 clamp 到有效范围，且 `totalBytes <= 0` 时 `progress` 为 `null`、不渲染伪百分比。

### 5.3 实时速度与 ETA

迅雷任务表不保证提供可直接消费的瞬时速度，故服务端维护一份**纯内存**采样表：

```ts
Map<string, { receivedBytes: number; sampledAt: number; smoothedSpeed: number | null }>
```

每次 API 调用时按下载项 ID 比较上一样本：

```text
rawSpeed = max(0, currentReceived - previousReceived) / elapsedSeconds
smoothedSpeed = 0.65 * previousSmoothed + 0.35 * rawSpeed
eta = (total - received) / smoothedSpeed
```

规则：

- 首次采样、采样间隔小于 800 ms、字节倒退、速度为 0 或暂停时，速度/ETA 返回 `null`。
- `finishing` 与 `failed` 不显示 ETA。
- 速度格式由前端统一转换为 `MB/s`；ETA 使用“约 2 分钟”“约 1 小时”等中文短格式。
- `TaskSpeedInfo` 可作为诊断或回退平均速度来源，但不应覆盖通过最新 receivedBytes 差值计算出的实时速度。
- 服务重启后速度会在下一次有效采样后出现，这是正常行为。

### 5.4 API

新增：

```http
GET /api/media-roots/downloads
```

服务端处理顺序：

1. `loadAppConfig()` 并取可被服务端读取的影片媒体根。
2. 无符合条件根时直接返回 `{ provider: "thunder", available: false, items: [], updatedAt }`，可选错误码为 `notReadable`；不探测整个磁盘。
3. 调用 `listThunderMediaDownloads({ roots, now })`。
4. 以 JSON 返回公开字段。

响应示例：

```json
{
  "provider": "thunder",
  "available": true,
  "updatedAt": 1788527100000,
  "items": [
    {
      "id": "thunder:143531113:0",
      "provider": "thunder",
      "mediaRootId": "media-pending",
      "relativePath": "080826-001-C/489155.com@080826-001-C.mp4",
      "displayName": "489155.com@080826-001-C.mp4",
      "state": "downloading",
      "receivedBytes": 1514633665,
      "totalBytes": 1523074778,
      "progress": 0.9945,
      "speedBytesPerSecond": 5236872,
      "etaSeconds": 2,
      "updatedAt": 1788527100000
    }
  ]
}
```

不得在该接口内调用 `scanConfiguredMediaRoots()` 或 `ffprobe`。下载轮询必须轻量、无扫描副作用。

### 5.5 完成确认与入库

迅雷进度达到 100% 不等于最终文件已可播放。新增服务端完成候选的短期内存状态：

```ts
Map<downloadId, { firstCompletedAt: number; lastObservedPath: string; stableSamples: number }>
```

确认条件必须同时满足：

1. 任务/子文件表明已完成，或下载项连续两轮为 100%。
2. `.bt.xltd` 不再是最终候选，或对应最终视频路径存在。
3. 最终文件连续两次（间隔至少 3 秒）`size` 和 `mtimeMs` 不变。
4. 文件符合既有扩展名与最小大小规则。

确认成功后：

- 将该根 ID 写入去抖的 `pendingRootRefreshIds`；同一根 10 秒内只调度一次刷新。
- **第一阶段可调用既有 `scanMediaRootsOnce({ force: true })`**，但必须说明它会刷新所有根，且只在确认完成时调用一次。
- **推荐第二阶段**：为 `scanConfiguredMediaRoots()` / 扫描 API 增加可选 `rootIds`，仅失效并扫描受影响根；保持目录缓存机制，不能为单个文件重扫全盘。
- 扫描完成后由现有 App 数据流合并 `videos`、迁移旧 ID 关联并保存缓存。下载监测不自行构造 `VideoItem`。

前端在轮询结果中不再看到该下载项后，仍应等待下一次已完成的媒体库刷新结果；不要乐观插入影片卡片。

## 6. 前端设计

### 6.1 状态与请求生命周期

新增一个小型 hook，例如 `src/useMediaDownloadMonitor.ts`：

```ts
type UseMediaDownloadMonitorArgs = {
  enabled: boolean;
  mediaRoots: LocalMediaRoot[];
  isPanelOpen: boolean;
  fetchJson: <T>(url: string, init?: RequestInit) => Promise<T>;
};
```

返回：

```ts
{
  downloads: MediaDownloadItem[];
  monitorStatus: "idle" | "loading" | "ready" | "unavailable" | "error";
  lastUpdatedAt: number | null;
  refreshNow: () => Promise<void>;
}
```

轮询规则：

1. 仅当存在可读本机媒体根、首页媒体库卡片展开、页面可见（`document.visibilityState === "visible"`）时启用。
2. 首次立即请求；有活动 `downloading` / `finishing` 项时每 2 秒轮询。
3. 只有 `queued` / `paused` / `failed` 项时改为 15 秒；没有项时为 30 秒。
4. 卡片收起、离开首页或页面隐藏时清除 timer 和未完成请求。重新展开时立即刷新。
5. 使用 `AbortController`、runId 或取消标记丢弃旧响应；不要把 `loading` 当作不可重新请求的终态。
6. 连续三次失败后退避到 60 秒，并保留最后一次成功内容；下次手动展开或 `refreshNow` 立即重试。
7. React state updater 必须纯粹，不在 updater 中修改 timer/ref。

该 hook 不应复用 `isScanning`，也不应让下载 API 失败调用全局 `setMessage` 打断用户正在进行的操作。

### 6.2 UI 信息架构

修改 `HomeMediaLibraryCard`，在现有媒体根列表之后追加一个条件分组：

```text
当前模式媒体库                              1 / 1 可用   ▾
[刷新全部媒体库]

待整理                                      已就绪
本机路径：E:\学习资料\待整理                 [编辑]

下载中（1）                                  更新于 刚刚
┌ 489155.com@080826-001-C.mp4        99%
│ 待整理 · 1.41 GiB / 1.42 GiB · 5.0 MB/s · 约 2 秒
│ ████████████████████████████████████████░
└
```

设计原则：

- 仅在当前首页媒体模式包含的媒体根内展示任务；切换 Anime / 特殊模式时同步过滤，全部模式展示全部可读根。
- 分组标题使用“下载中（N）”，不是“迅雷任务”，以用户目标而非实现来源组织；如无下载项不渲染该区，避免常驻空白。
- 标题右侧显示相对更新时间；不要塞入刷新、暂停等额外图标。
- 单项主行显示文件名与整数百分比（`Math.floor(progress * 100)`；99.45% 显示 99%，100% 只用于 `finishing`）。
- 次行按 `媒体库名 · 已下载/总大小 · 速度 · ETA` 排列。宽度不足时整体自然换行，单个 token 使用 `min-width: 0`、`overflow-wrap: anywhere`，不可制造水平滚动。
- 未知总大小时显示“已下载 1.41 GiB”，不显示 `0%`；未知速度不显示占位 `0 B/s`。
- 状态转换文案：`queued` 为“等待下载”、`paused` 为“已暂停”、`finishing` 为“正在整理文件”、`failed` 为“下载失败”。状态文案替换速度/ETA 的位置，而不是另占一整行。
- 失败项保留到迅雷任务消失或用户切换页面；不得把错误详情、URL 或数据库路径暴露到 UI。

### 6.3 视觉与交互规范

新增语义类而非给全局 `progress` 覆盖默认样式，例如：

```text
.media-library-downloads
.media-library-downloads-heading
.media-download-row
.media-download-title
.media-download-meta
.media-download-progress-track
.media-download-progress-fill
.media-download-state
```

视觉应继承现有 `.media-library-card` / `.media-library-row`：

- 外层继续使用卡片正文背景、已有边框半径和分隔线，不新引入渐变面板、霓虹描边或大面积品牌色。
- 下载分组和根列表间使用轻量顶部分隔线与既有间距；它是次级信息，不压过媒体根配置。
- 进度轨高度 4px，圆角胶囊，宽度填满行内容；填充色使用项目当前强调色 token/现有主操作色，不硬编码另一套紫色。
- `queued` / `paused` 使用中性弱化轨道和填充；`failed` 仅使用项目既有警告/错误语义色；`finishing` 可使用强调色但不做闪烁。
- 不使用原生浏览器滚动条。下载列表超过 5 项时复用项目自定义滚动区域样式，最大高度约 320px；列表本身不分页（任务通常少且轮询频繁）。
- 不要使用原生 `title` 承载必要信息。对被截断文件名，采用现有应用内可访问文本或完整换行；`aria-label` 包含文件名、状态和百分比。
- 深浅色必须同时覆盖 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。优先复用已存在 CSS 变量，只有缺失时新增最少的 `--media-download-*` 语义变量。
- 移动端保持与现有卡片一致：元数据允许换行，文件名与百分比可在小宽度下分两行，但百分比不可被挤出容器。

不要将任务项放进播放器顶部栏、侧边播放列表或视频画面。播放器视图可不显示下载状态；首页是本期唯一入口。

### 6.4 可访问性

- 下载区标题使用适当的 `h3` 或与当前卡片一致的语义标题层级，不能只用视觉 `span`。
- 进度条使用 `role="progressbar"`，已知总量时给 `aria-valuemin="0"`、`aria-valuemax="100"`、`aria-valuenow` 和包含文件名的 `aria-label`；未知进度使用文字状态，避免不正确的 determinate progressbar。
- 请求刷新时不反复触发屏幕阅读器通知。仅从“无下载”变为“有下载”、任务完成确认或监测不可用时，以简短 `aria-live="polite"` 提示一次。
- 所有文字、进度颜色和状态色需要有非颜色文本辅助。

## 7. 错误、边界与安全

| 场景 | 行为 |
| --- | --- |
| 未配置可读本机媒体根 | 不请求或返回空；不显示下载分组 |
| 未安装/未运行迅雷 | 展开面板可显示一行弱化说明“未检测到迅雷下载任务”；不显示错误弹窗 |
| 迅雷目录存在但任务库无法读取 | 下载分组显示“暂时无法读取迅雷下载状态”，保留重试机会；媒体库正常可用 |
| 迅雷升级后 schema 不兼容 | 以 `unsupportedSchema` 处理，服务端日志记录表/字段缺失而非任务内容 |
| 数据库被写锁定 | 保留上次成功项目，下一轮重试；不把短暂 `SQLITE_BUSY` 显示成下载失败 |
| 任务保存路径不在媒体根 | 丢弃，不在 UI 暴露 |
| 多个根路径嵌套 | 取最长匹配根，确保归属最具体的媒体库 |
| `.bt.xltd` 存在但任务库没有对应任务 | 不展示为进度任务；完成扫描时仍由既有过滤规则排除 |
| 迅雷已 100% 但正在移动/改名 | 显示“正在整理文件”，不立即加入视频列表 |
| 完成文件扫描失败 | 保留服务端完成候选以带退避重试；前端不显示伪完成影片 |
| 完成后视频 ID 改变 | 交给现有 `mergeVideoRuntimeState()`、旧 ID 导入和迁移逻辑；下载层不持久化关联 |

隐私要求：所有数据库查询限定到必要字段；禁止打印 `Url`、`ReferenceUrl`、CID、GCID、Tracker、账号或 Cookie。测试 fixture 也必须使用虚构路径和片名。

## 8. 实现文件与最小改动范围

### 8.1 新增文件

| 文件 | 职责 |
| --- | --- |
| `server/thunderDownloadMonitor.mjs` | SQLite 只读适配、schema 验证、路径归属、任务状态归一化、速度采样与完成候选 |
| `src/mediaDownloadTypes.ts` | 下载任务公开类型、状态联合类型 |
| `src/useMediaDownloadMonitor.ts` | 首页可见状态下的请求、轮询、取消、退避 |
| `tests/thunder-download-monitor.test.mjs` | 服务端适配器及安全边界测试 |
| `tests/media-download-ui-state.test.mjs`（可选） | 前端过滤、文案和格式化纯函数测试 |

### 8.2 修改文件

| 文件 | 最小修改 |
| --- | --- |
| `server/playerDataApiPlugin.mjs` | 注册只读 `GET /api/media-roots/downloads`；不要改动既有扫描接口语义 |
| `src/App.tsx` | 调用 hook；按当前 `homeMediaMode` 的根 ID 过滤；向首页媒体库卡片传入任务与监测状态 |
| `src/HomeMediaLibraryCard.tsx` | 在展开内容追加下载中分组；不改现有根编辑/刷新行为 |
| 当前承载该组件样式的 CSS 文件 | 增加局部下载分组样式与双主题覆盖 |
| `server/mediaRoots.mjs`（推荐第二阶段） | 抽出或导出既有“视频是否应过滤”的纯判断，供迅雷映射复用；不得改变过滤规则 |

实施前先用 `rg` 定位 `HomeMediaLibraryCard` 对应 CSS 定义和已有字节/ETA 格式化工具；若已有通用工具，直接复用，避免新建重复格式化函数。

## 9. 分阶段实施计划

### 阶段 A：后端纯适配器与测试

1. 创建 `server/thunderDownloadMonitor.mjs`，注入 `databaseFactory`、`now`、`taskDbPathResolver`，使其脱离真实迅雷环境可测。
2. 实现路径清理、根匹配、BT 文件选择、状态映射、进度 clamp 和速度采样。
3. 用临时 fixture SQLite 数据库测试；不要对用户真实 `TaskDb.dat` 写任何测试数据。
4. 验证以下场景：单文件任务、BT 多文件任务、未选中子文件、根外任务、大小写路径、NUL 字符串、未知状态、0 总大小、读取错误与数据库锁错误。

阶段产物：后端函数输入 task rows 与根，输出公开下载项；尚未接 API/UI。

### 阶段 B：API 与前端轮询

1. 在 API 插件注册 `GET /api/media-roots/downloads`。
2. 增加共享类型与 `useMediaDownloadMonitor`。
3. 在 `App.tsx` 根据当前首页媒体模式传入/过滤根，生命周期严格清理 timer、AbortController 和旧结果。
4. 在 `HomeMediaLibraryCard` 添加下载分组；先完成文本、进度、loading/unavailable 状态，再补 CSS。

阶段产物：首页展开卡片能显示真实迅雷数据；现有手动刷新媒体库行为不改变。

### 阶段 C：完成确认与最小刷新

1. 实现两次稳定采样的完成确认。
2. 第一版使用去抖后的既有扫描入口；如果全根扫描对大媒体库不可接受，再按推荐方案增加受影响根的定向扫描能力。
3. 确保扫描完成之前不把任务乐观替换为正式视频。
4. 任务消失、刷新失败和重复完成事件都必须幂等。

阶段产物：下载完成后影片能自动、可靠地出现在既有媒体库中。

### 阶段 D：真实环境验证与收口

1. 用当前 `E:\学习资料\待整理` 的活跃迅雷任务仅做只读验证，核对 API 的收到字节、总大小与迅雷 UI 一致。
2. 在迅雷暂停、恢复、完成移动文件时观察状态转换；不操作或删除用户任务。
3. 静态检查深浅主题、移动端换行和无原生滚动条。
4. 只运行新增/相关测试；不要默认跑全量测试、全量 lint 或构建。

## 10. 验收标准

### 功能

- [ ] 当前示例任务可在 API 中返回主视频的真实总大小、已下载大小和约 99% 的进度。
- [ ] API 只返回位于已配置可读媒体根中的视频候选，不泄露其它迅雷任务。
- [ ] `.bt.xltd` 的文件逻辑长度即使已预分配，也不会影响显示的真实进度。
- [ ] 多文件 BT 只展示选中下载、最终符合媒体库过滤规则的视频文件。
- [ ] 折叠/隐藏/离开首页后不继续 2 秒高频请求；重新展开会立即更新。
- [ ] 迅雷不存在或短暂无法读取时，媒体库扫描、播放和编辑功能保持可用。
- [ ] 任务完成后仅在最终文件稳定且扫描成功后出现在正式媒体库中。

### UI

- [ ] 下载中列表在首页媒体库展开区，未下载时不占空间。
- [ ] 进度、大小、速度、ETA、所属媒体库与状态文本完整可读，窄屏无横向溢出。
- [ ] 深色和浅色主题下轨道、文字、禁用/失败状态均符合现有设计 token。
- [ ] 无进度条覆盖播放器画面、播放器顶栏或首页其它入口。
- [ ] 无原生 alert/confirm/prompt，无原生滚动条暴露。

### 质量与安全

- [ ] 所有迅雷访问均为只读 `SELECT`；代码审查确认没有任何数据库写操作。
- [ ] 单元测试涵盖路径边界、NUL 清理、状态映射、进度/速度计算和错误回退。
- [ ] 日志、错误响应和前端状态不包含下载 URL、哈希、Tracker、账号、Cookie 或绝对迅雷数据库路径。
- [ ] 未对下载中视频执行 ffprobe、ffmpeg、缩略图生成或写入媒体扫描缓存。

## 11. 给实施者的执行顺序

严格按“阶段 A → B → C”落地。先让适配器针对 fixture SQLite 库给出可验证的纯结果，再接入 UI；不要从 `App.tsx` 直接读取迅雷文件，也不要为了 UI 把迅雷数据库细节扩散到组件层。

本需求的关键质量点不是画出一条进度条，而是：**准确地从迅雷任务记录取进度、只展示归属当前媒体库的视频、并在最终文件真正稳定后才交给已有扫描系统。**

## 12. 增强：新任务入库查重提示

> 需求：检测到新的迅雷后台下载任务开始时，提取其番号，检查当前媒体库内是否已有同名影片；
> 若有则给出提示，并比较文件信息（大小、时长等）。场景前提是**下载时不会主动去检查是否已经入库**。

### 12.1 番号口径必须前后端只有一份

番号提取原先只在 `src/playerSeriesUtils.ts`（浏览器侧），而判定发生在服务端。
两边各写一份必然漂移（同一个文件在播放列表能分组、在后台任务里认不出番号），
所以纯字符串口径搬到 **`src/videoAvidCore.mjs`**（前后端共用，类型见 `videoAvidCore.d.mts`）：

- `extractFilenameAvid(name)` / `normalizeAvidKey(name)` / `baseNameWithoutExtension(name)`；
- `playerSeriesUtils` 与 `mediaPathUtils` 只做再导出，不保留第二份实现；
- 提取前先做 NFKC 归一，否则全角写法（`ＡＢＰ－１２３`）会出现"比较键认得、番号提取认不得"的自相矛盾状态。

### 12.2 同名判定：番号优先，退回归一文件名

`server/downloadLibraryMatch.mjs` 的 `createLibraryMatchKey`：

- 取到番号 → 键为归一后的番号（`ABP-123`）；
- 取不到番号 → 键为"去扩展名的文件名"把分隔符（空格/点/下划线/连字符）统一折成 `-` 后大写。

退回那一路必须做分隔符归一：番号规则不能为了 `ABP 123.mp4` 放宽（那会把 `Movie.2019` 认成番号），
但"库里叫 `ABP-123.mp4`、迅雷任务叫 `ABP 123.mp4`"是同一个作品的常见情况。

### 12.3 判定的时机与缓存

- 判定在下载条目**第一次被采样到**时做一次，结果按条目 id 缓存在服务端内存（`createDuplicateCheckCache`）；
  任务从迅雷列表消失后清理，同一个任务被重新添加会重新判定。
- 库内影片索引（`getLibraryVideoIndex`）在一次采样里只建一次；插件侧按 60 秒 TTL 做"缓存 + 后台刷新"，
  因为采样发生在同步逐条目循环里，不能 `await` 换索引。
- **读不到媒体库索引时返回 null，既不判定也不缓存**：不能把"查不了"当成"库里没有"，
  否则媒体库首屏扫描完成前建立的任务永远不会被提示。

### 12.4 比较什么

- **体积**：比的是任务的**最终体积**（迅雷在建任务时已从种子拿到），不是已下载字节——
  拿已下载字节会永远显示"比库里那份小得多"。结论取"与这次下载最接近的那一份"，
  不是库内最大的那份（库里有 100 MiB 与 400 MiB、这次正好下 100 MiB 时，正确答案是"一致"）。
  阈值 1 MiB / 1%（取更宽者）内算同一份，超出算不同版本。
- **时长**：库内文件的时长来自媒体库扫描缓存（影片被播放或生成过缩略图后，客户端会把 ffprobe
  结果写回缓存）。没探过的影片就没有时长，**不为了这条提示去跑 ffprobe**；
  下载中的文件本身还没有时长可比。
- 文案里"体积一致"这类结论必须与展示的那一份对齐：结论依据那一份标"参照这一份"，
  其余标"库里还有"，否则会出现把结论挂到另一份文件上的误导句。

### 12.5 提示的出口

- 全局提示条：`useMediaDownloadMonitor` 的 `onNewDownloadMatches` 只上报**本轮首次出现**且命中的条目，
  提示一次；多条命中时其余只报条数。
- 后台任务卡片：下载行下面单独一行 `.media-download-library-match`（警示色 + 警示图标），
  常驻显示番号、体积比对、库内文件名/体积/时长/所在媒体库。

### 12.6 验收标准

- [ ] 迅雷里新建一个库里已有番号的任务，第一次轮询就能在提示条与任务卡片上看到命中信息。
- [ ] 同一个任务不会重复提示；库里没有同名影片时不提示、不误报。
- [ ] 媒体库索引读不到时不判定，索引可读之后能补上判定。
- [ ] 命中判定不触发任何 ffprobe/ffmpeg，不写迅雷任务库，不写媒体库缓存。
- [ ] 库里有多份时体积结论与标出的"参照这一份"一致。

## 13. 增强：拉起迅雷前先查重

> 需求：点击"交给迅雷"前先查库，命中就提示"库里疑似已有（ABP-123）"，
> 避免下完几 GB 才发现媒体库里早就有同一部。

### 13.1 判定位置与数据来源

- 判定放在服务端 `POST /api/thunder/links/open` 内、**调用 `openThunderLinks` 之前**：
  前端自己查一遍不能算闸门，别的客户端/脚本直接调接口时仍然会重复下载。
- 磁力链接的 `dn`、ed2k 链接的文件名就是任务名，`server/thunderLinkDuplicateCheck.mjs` 用
  `src/thunderLinkCore.mjs` 的 `describeThunderLink` 取展示名，再走与下载监测、
  播放列表完全相同的 `server/downloadLibraryMatch.mjs`（底层是 `src/videoAvidCore.mjs`）。
  番号优先，取不到番号时退回"归一后的同名文件"。
- 索引来源是 `refreshLibraryVideoIndex()`（媒体库扫描缓存的 60 秒 TTL 缓存）。
  拉起是用户点击后的单次判定，可以 `await` 一份索引，不会出现"服务刚启动、索引还没读就被当成没命中"。
  索引为空/读不到时**放行**：没有库可查不该拦住下载，也不能谎报"库里没有"。

### 13.2 命中后的交互

- 服务端返回 `409` + `code: "LIBRARY_DUPLICATE"` + `duplicates`（每条含 `kind`、`id`、
  `displayName`、`sizeBytes`、番号 `avid`、以及完整的 `libraryMatch`），**不会启动迅雷**。
  ed2k 自带文件体积，`libraryMatch.sizeComparison` 是真实结论；磁力在拉起前拿不到体积，保持 `null`。
- 界面把库内那份摆出来（文件名、体积、时长、所在媒体库），按钮从"拉起迅雷"变成
  "仍然拉起迅雷"；用户再点一次才带 `allowDuplicates: true` 放行。
- 确认只对**同一组链接**有效（`duplicateWarningKey` 比较排序后的链接集合）：
  改了勾选或手动粘贴内容会重新查重，不会拿上一次的确认去跳过一次新的检查。
- 多选里只有一部分命中时提供"只下载另外 N 个"，不用用户逐个取消勾选。
- 隐私模式下弹窗不展示磁力任务名与库内文件名，只说明"库里疑似已有同名影片"。

### 13.3 边界

- 拉起重试/失败保留同一份弹窗；查重命中不是错误，不用错误提示条收尾。
- 命中判定只读扫描缓存，不触发 ffprobe/ffmpeg，不写迅雷任务库，不写媒体库缓存。
- 已经在迅雷任务库里的同一任务不在本闸门范围内：这里只查媒体库，下载中的重复任务仍由
  第 12 节的监测提示兜底。

### 13.4 验收标准

- [ ] 库里已有 `ABP-123` 时，把同番号磁力链接交给迅雷会先弹提示，不启动迅雷。
- [ ] 粘贴 `ed2k://|file|…|/` 也会被识别为下载链接，按 ed2k 协议关联交给迅雷并走同一套查重。
- [ ] 在提示里再点"仍然拉起迅雷"后才真正启动迅雷；取消则什么都不发生。
- [ ] 多选里部分重复时，"只下载另外 N 个"只拉起未命中的链接。
- [ ] 改了勾选或粘贴内容后重新查重，不会沿用上一次的确认。
- [ ] 媒体库索引读不到时不误报、也不拦住正常下载。
