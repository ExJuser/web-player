# 媒体库信息编辑：架构设计与实现方案

> 面向实现者：GPT-5.6 Luna  
> 目标需求：支持修改已有影片媒体库的信息，包括显示名称、对应的本机真实路径等。  
> 文档依据：当前仓库截至 2026-08-30 的实际实现。

## 1. 结论与推荐方案

本需求不应复用现有“新增媒体库”接口。推荐新增一个以 `mediaRoot.id` 为唯一定位依据的编辑接口，并在前端把现有“配置本机路径”弹窗升级为“编辑媒体库”弹窗。

实现时必须遵守以下原则：

1. `mediaRoot.id` 永久不变。它已经参与视频全局 ID、进度、收藏、标签、缩略图、扫描索引、版本关系等持久化关联。
2. 名称只是显示元数据，不能继续承担 Anime / 特殊模式分类职责。编辑名称前应把当前由 `label` 推断出的模式写入独立字段。
3. 浏览器目录名 `path` 与服务端可访问的真实绝对路径 `localPath` 是两种不同信息，不能互相覆盖。
4. 修改真实路径只修改“目录映射”，不移动文件、不改相对路径、不迁移视频 ID。
5. 路径修改后不自动触发全库扫描。保存后将该库标记为“待刷新”，由用户点击现有“刷新全部媒体库”；这样避免一次普通信息编辑隐式遍历全部大目录。
6. 本期只处理影片媒体库 `config/app.json -> media.roots`。看图媒体库有独立的数据模型和目录授权机制，不能直接套用本方案。

推荐新增接口：

```http
PATCH /api/local-config/media-root
Content-Type: application/json

{
  "id": "media-6c25a75803",
  "label": "我的番剧",
  "serverPath": "G:\\番剧"
}
```

其中 `serverPath` 是前端统一概念：

- `source === "browser"` 时映射到配置的 `localPath`；允许为空，表示清除服务端真实路径映射。
- `source === "local"` 时映射到配置的 `path`；不能为空。

## 2. 需求范围

### 2.1 本期支持

- 修改影片媒体库显示名称 `label`。
- 修改浏览器媒体库的服务端真实绝对路径 `localPath`。
- 修改本地媒体库的实际根路径 `path`。
- 清除浏览器媒体库的 `localPath`，使其回到仅浏览器授权可用、服务端工具不可用的状态。
- 保持媒体库 ID、视频相对路径及所有用户数据关联不变。
- 保存后立即刷新前端配置、名称展示和模式归属。
- 路径变化后明确提示需要刷新媒体库。
- 保留旧接口 `PUT /api/local-config/media-root/local-path`，避免已有调用或未同步代码立即失效；内部可委托给新的更新函数。

### 2.2 本期不支持

- 不移动、复制、重命名任何本地文件或目录。
- 不修改 `mediaRoot.id`。
- 不允许直接输入文本来修改浏览器目录句柄。
- 不实现影片媒体库移除。
- 不自动扫描所有媒体库。
- 不把看图媒体库合并到影片媒体库配置。
- 不重构整个 `App.tsx` 或配置存储架构。

## 3. 当前实现梳理

### 3.1 服务端配置模型

影片媒体库定义在 `config/app.json`：

```json
{
  "id": "media-6c25a75803",
  "label": "Anime",
  "path": "番剧",
  "source": "browser",
  "localPath": "G:\\番剧"
}
```

字段语义如下：

| 字段 | 当前含义 | 是否允许编辑 |
| --- | --- | --- |
| `id` | 媒体根稳定身份 | 否 |
| `label` | UI 显示名称，同时被错误地用于首页模式分类 | 是 |
| `source` | `browser` 或 `local` | 否 |
| `path` | browser：浏览器目录名称；local：真实绝对路径 | local 可编辑，browser 本期只读 |
| `localPath` | browser 根对应的服务端本机绝对路径 | 是，可清除 |
| `basename` | `normalizeMediaRoots()` 运行时派生字段 | 否，不写回配置 |

相关实现：

- `server/mediaRoots.mjs`
  - `normalizeMediaRoots()`：归一化配置。
  - `upsertMediaRoot()`：新增或按 `path` 覆盖媒体根。
  - `updateMediaRootLocalPath()`：只修改 `localPath`。
  - `serverPathForRoot()`：browser 使用 `localPath`，local 使用 `path`。
  - `createGlobalVideoId()`：视频 ID 包含 `root.id`。
- `server/localConfig.mjs`
  - `createPublicLocalConfig()`：把媒体库配置暴露给前端。
- `server/playerDataApiPlugin.mjs`
  - `POST /api/local-config/media-root`：新增。
  - `PUT /api/local-config/media-root/local-path`：更新 browser 本机路径。

当前不能用 `upsertMediaRoot()` 做编辑：它按 `path` 查找已有项；一旦修改路径，会被视为新增媒体库并生成新 ID，导致用户数据身份断裂。

### 3.2 前端现状

- `src/HomeMediaLibraryCard.tsx` 展示媒体库及路径。
- `src/useMediaRootLocalPathDialog.ts` 调用旧的 local-path 接口。
- `src/MediaRootPromptDialogs.tsx` 只有“配置本机路径”表单，没有名称编辑。
- `src/playerUiState.ts -> getMediaRootLocalPathAction()`：已配置 `localPath` 后直接禁用按钮，所以当前用户实际上不能更改已配置路径。
- `src/App.tsx -> ensureMediaRootForDirectory()`：新增 browser 根时以目录名匹配已有媒体根。
- `src/mediaRootScanCache.ts -> alignCachedMediaRootScanWithConfig()`：能用当前配置覆盖缓存中的 root 名称，并按 root ID 丢弃已移除项。

### 3.3 当前最危险的隐式耦合

`src/playerUiState.ts -> isMediaRootInHomeMode()` 直接用 `label` 分类：

- 名称严格等于 `Anime`（忽略大小写）时进入追番模式。
- 名称以 `AV` 结尾时进入特殊模式。

如果只实现名称编辑，用户把 `Anime` 改为“我的番剧”后，这个媒体库会从追番模式消失；把 `JAV` 改为“日系影片”后，也会从特殊模式消失。因此“名称可编辑”必须同时解除名称与业务分类的耦合。

### 3.4 缓存与数据身份

当前至少存在以下与媒体根相关的持久化数据：

- SQLite `media_scan_directories` / `media_scan_entries`：以 `root_id` 和相对路径建立扫描索引。
- SQLite `media_root_scan_caches`：保存全局扫描 JSON。
- SQLite `media_roots`：从全局 metadata 派生的状态镜像，目前只写不读。
- 视频及字幕 ID：`rootId|relativePath|size|lastModified`。
- 进度、收藏、标签、评价、评论、片段、版本关系等：以视频 ID 关联。
- 缩略图、探测和兼容播放缓存：直接或间接包含 root ID / 视频 ID。

只要编辑过程中保持 `root.id` 不变，并且新路径下的文件相对路径、大小和修改时间不变，这些关联无需迁移。

## 4. 目标数据模型

### 4.1 增加独立模式字段

建议在 `media.roots[]` 增加可选持久化字段：

```ts
type MediaRootHomeMode = "anime" | "special" | null;
```

完整运行时类型：

```ts
type LocalMediaRoot = {
  id: string;
  label: string;
  basename: string;
  path: string;
  source: "browser" | "local";
  localPath?: string;
  homeMode?: "anime" | "special" | null;
};
```

兼容策略：

1. 配置已有合法 `homeMode` 时直接使用。
2. 老配置没有 `homeMode` 时，仅在归一化阶段按旧规则推断：
   - label 为 Anime -> `anime`
   - label 以 AV 结尾 -> `special`
   - 其他 -> `null`
3. 第一次编辑该媒体库时，将推断结果与其他字段一起写回配置。
4. `isMediaRootInHomeMode()` 优先使用 `homeMode`；只有旧对象没有该字段时才回退到旧 label 规则。

本期弹窗不提供修改模式归属的控件。它只保证“改显示名称不会改分类”。将来若需要调整分类，可在同一接口扩展，但应单独定义产品交互。

### 4.2 可编辑 DTO

不要把整个 `LocalMediaRoot` 原样传回服务端，避免客户端修改只读字段。

```ts
type UpdateMediaRootRequest = {
  id: string;
  label: string;
  serverPath: string;
};

type UpdateMediaRootResponse = LocalConfig & {
  mediaRoot: LocalMediaRoot;
  changes: {
    labelChanged: boolean;
    serverPathChanged: boolean;
    rescanRequired: boolean;
  };
};
```

`serverPath` 是表单概念，不直接写入配置：

```ts
const originalServerPath = root.source === "browser"
  ? root.localPath ?? ""
  : root.path;
```

## 5. 后端设计

### 5.1 新增 `updateMediaRootInfo()`

文件：`server/mediaRoots.mjs`

函数签名建议：

```js
export async function updateMediaRootInfo(configPath, payload) { /* ... */ }
```

处理步骤：

1. 读取并裁剪 `id`、`label`、`serverPath`。
2. 校验 `id` 非空；通过 `id` 在归一化后的 roots 中查找目标。
3. 找不到目标时抛出 `Unknown media root.`。
4. 校验名称：
   - 去除首尾空格后不能为空。
   - 建议最大 80 个 Unicode 字符；超过后返回明确错误。
   - 允许重名。当前配置已有多个 `Anime`、`JAV`，不能新增唯一性约束。
5. 根据 `source` 解释 `serverPath`：
   - browser：空字符串表示删除 `localPath`；非空必须是存在的绝对目录。
   - local：不能为空，必须是存在的绝对目录，并写入 `path`。
6. 路径存在性使用 `stat()`；要求 `isDirectory()`。
7. Windows 下比较路径变化时应忽略大小写和末尾分隔符；写入值继续使用 `path.resolve()`，不强制用 `realpath()` 替换用户可读路径。
8. 可选但推荐：阻止两个不同 root 指向同一服务端有效路径。比较所有 root 的 `serverPathForRoot()`，Windows 下大小写不敏感。错误应明确说明已被哪个媒体库使用。
9. 推导并持久化 `homeMode`，保持编辑前业务分类不变。
10. 更新原始 roots 数组中 `id` 相同的对象；应保留未识别字段，避免未来字段被编辑操作意外删除。
11. 写回 `config/app.json`，返回新配置、更新后的 root 和变更摘要。

更新原始项时建议采用以下结构，而不是重新构造一个只有已知字段的对象：

```js
const nextRawRoot = {
  ...rawRoot,
  id: existing.id,
  label,
  source: existing.source,
  path: existing.source === "local" ? normalizedServerPath : existing.path,
  homeMode: existing.homeMode ?? inferMediaRootHomeMode(existing.label),
};

if (existing.source === "browser") {
  if (normalizedServerPath) nextRawRoot.localPath = normalizedServerPath;
  else delete nextRawRoot.localPath;
}
```

注意：browser root 的 `path` 不能被 `serverPath` 覆盖。项目规则明确要求 browser 目录句柄和相对路径不等于本机绝对路径，补本机路径只能写 `localPath`。

### 5.2 API 路由

文件：`server/playerDataApiPlugin.mjs`

新增：

```http
PATCH /api/local-config/media-root
```

路由职责：

1. 若 `mediaRootsScanPromise` 正在运行，返回 `409`，提示“媒体库正在扫描，请扫描完成后再修改信息”。
2. 解析 JSON 并调用 `updateMediaRootInfo()`。
3. 调用 `invalidateMediaRootsScanSnapshot()`。
4. 返回 `createPublicLocalConfig(result.config, ...)`、`mediaRoot` 和 `changes`。

不要删除 SQLite 或内存中的全局扫描缓存。名称变化会由 `alignCachedMediaRootScanWithConfig()` 用当前配置覆盖；路径变化后仍保留旧视频列表作为“待刷新”缓存，符合项目启动时先展示缓存、再由用户决定何时扫描的现有策略。

建议状态码：

| 场景 | 状态码 |
| --- | --- |
| 参数缺失、名称非法、路径不是绝对路径或不是目录 | 400 |
| root ID 不存在 | 404 |
| 正在扫描、真实路径与其他 root 冲突 | 409 |
| 配置读写失败 | 500 |

当前 `classifyClientRequestError()` 主要按错误文本映射，不适合表达 409。推荐在路由中把这些错误转换为已有 `ApiError`，或让更新函数抛出带状态的领域错误。不要把预期的表单校验错误返回为 500。

### 5.3 旧接口兼容

保留：

```http
PUT /api/local-config/media-root/local-path
```

它可以：

1. 先加载目标 root；
2. 使用现有 label 和 payload.localPath 调用新函数；
3. 保持原响应格式。

前端新代码不再使用旧接口。确认没有其他调用后，可在后续独立任务中移除。

### 5.4 扫描并发策略

不能允许配置编辑与正在运行的扫描并发：扫描开始时捕获旧配置，结束时可能重新写入旧 root 状态和旧内存快照。最小且可靠的方案是：

- UI 在 `isScanning` 时禁用编辑按钮；
- API 再以 409 做服务端兜底。

不要在本需求中引入配置 revision、取消扫描或复杂锁。

## 6. 前端设计

### 6.1 入口调整

文件：`src/HomeMediaLibraryCard.tsx`

每个媒体库行增加始终可见的“编辑信息”按钮：

- 使用 `Pencil` 或 `Settings2` 图标。
- `isScanning` 时禁用。
- 不再使用“路径已经配置，因此按钮禁用”的逻辑。
- browser 行继续分别显示：
  - `浏览器目录：{root.path}`
  - `本机路径：{root.localPath ?? "未配置"}`
- local 行显示：
  - `本机路径：{root.path}`

`getMediaRootLocalPathAction()` 可以删除，或改成通用 `getMediaRootEditAction()`。如果只剩该组件使用，优先直接简化组件，不额外保留无意义抽象。

### 6.2 编辑状态 Hook

建议新建 `src/useMediaRootEditDialog.ts`，替代 `useMediaRootLocalPathDialog.ts`。

状态：

```ts
type MediaRootEditDialog = {
  root: LocalMediaRoot;
  label: string;
  serverPath: string;
  error: string;
  isSaving: boolean;
};
```

职责：

- 打开时从 root 初始化名称和有效服务端路径。
- 本地校验名称、local 根路径非空、是否发生变化。
- 调用 PATCH 接口。
- 成功后同时更新 `localConfig` state 和 `localConfigRef.current`。
- 用纯函数更新 `mediaRootStatuses` 中同 ID 项的 label；不要在 React state updater 内修改 ref。
- 返回 `changes` 给调用方设置准确消息：
  - 仅名称变化：“已更新媒体库名称。”
  - 路径变化：“已更新媒体库信息，请刷新媒体库以确认新路径内容。”
- 失败时保留表单并显示应用内错误。

不要保存成功后自动调用 `loadGlobalMediaLibrary()`。该函数会扫描全部媒体库，可能遍历大目录，与项目现有“避免隐式批量扫描”规则冲突。

### 6.3 弹窗

文件：`src/MediaRootPromptDialogs.tsx`、`src/MediaRootDialogsGroup.tsx`

将 `MediaRootLocalPathDialogView` 替换为 `MediaRootEditDialogView`。

弹窗内容：

1. 标题：“编辑媒体库”。
2. 媒体库名称输入框。
3. 只读信息：
   - 媒体库 ID。
   - 来源类型。
   - browser 根显示“浏览器目录：root.path”。
4. “本机真实路径”输入框：
   - browser 占位可为空，并解释为空时服务端扫描、ffmpeg、删除/重命名等能力不可用。
   - local 必填。
5. 当路径与原值不同时显示就近提示：
   - “这里只修改路径映射，不会移动文件；请确保新目录保留原相对目录结构。”
6. 错误显示在弹窗内，不使用原生 `alert`。
7. 保存按钮在以下情况禁用：
   - 正在保存；
   - 名称为空；
   - local 根路径为空；
   - 所有字段均未变化。

路径必须用文本框输入。浏览器 File System Access API 不会可靠暴露 Windows 绝对路径，因此不能用 `showDirectoryPicker()` 代替服务端真实路径输入。

### 6.4 App 接线

文件：`src/App.tsx`

最小接线调整：

- 把 `useMediaRootLocalPathDialog()` 替换为 `useMediaRootEditDialog()`。
- 将 `openMediaRootLocalPathDialog` 替换为 `openMediaRootEditDialog`。
- `HomeSideColumn -> mediaLibrary` 增加 `isScanning` 下的禁用语义并传入 `onEdit`。
- `MediaRootDialogsGroup` 传入新的 edit dialog props。
- 成功后更新：
  - `localConfig`
  - `localConfigRef.current`
  - `mediaRootStatuses[].label`
- 不修改视频数组、视频 ID、进度或收藏。

## 7. 缓存与刷新策略

### 7.1 名称变化

名称变化不需要扫描：

- 卡片、搜索来源文字和首页视频卡片通过 `localConfig.mediaRoots` 的 ID -> label 映射即时更新。
- `alignCachedMediaRootScanWithConfig()` 已能在下次读取缓存时用当前配置覆盖缓存状态名称。
- 当前会话应同步更新 `mediaRootStatuses` 的 label，避免扫描进度或状态视图继续携带旧名称。

不需要遍历并重写每个视频，因为视频对象不存储媒体库显示名称。

### 7.2 路径变化

保存路径后：

- 服务端的文件访问接口会立即通过新路径解析同一 `rootId + relativePath`。
- 当前视频列表仍来自上一次扫描，可能与新目录内容不一致。
- UI 必须提示用户刷新；不应假装已经完成内容校验。
- 下一次扫描继续使用同一个 root ID。目录指纹不同的目录会重扫；不存在的旧目录记录会在成功提交该 root 扫描结果时删除。

建议在前端增加内存态：

```ts
const [staleMediaRootIds, setStaleMediaRootIds] = useState<Set<string>>(new Set());
```

但这不是完成需求的硬性条件。若加入：

- 路径修改成功后加入 root ID。
- 媒体库行显示“路径已更改，待刷新”。
- `loadGlobalMediaLibrary()` 成功后清空。
- 该状态无需持久化；刷新页面后配置与缓存对齐逻辑仍可工作。

若为了最小修改不增加该状态，至少必须给出明确的成功消息。

### 7.3 不做视频数据迁移的条件

路径变化后，只有以下条件成立时原视频 ID 才继续完全一致：

- `root.id` 不变；
- 文件的 `relativePath` 不变；
- 文件大小不变；
- `lastModified` 不变。

如果新目录是重新复制而导致修改时间变化，扫描会生成新视频 ID；现有 `migrateMovedVideoData()` 可能按内容特征迁移部分数据，但本需求不应承诺跨文件身份自动迁移。弹窗应提示“建议选择原媒体库移动后的根目录，并保持目录结构”。

## 8. 看图媒体库为何不在本期合并

当前“看图媒体库”至少有两类来源：

1. 浏览器看图库：`PhotoAlbumLibraryRoot[]` 保存在 IndexedDB，包含不可 JSON 化传给服务端的 `FileSystemDirectoryHandle`。
2. 服务端看图库：`config.app.json -> photoAlbums.roots`，由服务端扫描，在没有 browser roots 时作为回退。

browser 看图库没有可获得的“本机真实绝对路径”；浏览器只提供目录句柄和目录名。因此不能将影片库的 `serverPath` 编辑接口直接用于它。

如果后续单独要求看图库信息编辑，应分别实现：

- browser 看图库：编辑 label；更换目录必须通过重新选择句柄并用 `isSameEntry()` 做确认或显式“重新绑定”。
- server 看图库：单独为 `photoAlbums.roots` 增加按 ID 编辑的服务端接口。

不要在本任务中扩展，否则会把一个影片库表单需求变成两套持久化模型的统一改造。

## 9. 错误与边界场景

实现时至少覆盖：

1. root 在弹窗打开后被外部修改或删除：保存返回 404，弹窗保留输入。
2. 用户只修改路径大小写：Windows 下视为未变化；其他平台按平台规则比较。
3. browser 根清空 `localPath`：允许保存，之后服务端工具入口按现有 `supportsServerFileAccess()` 自动禁用。
4. local 根清空路径：前端禁用保存，后端仍返回 400。
5. 目标路径不存在或是文件：返回 400，不能写入配置。
6. 目标路径与其他 root 的有效服务端路径相同：返回 409，避免同一影片以两个 root ID 重复进入全局库。
7. 扫描中提交：前端禁用，绕过前端时服务端返回 409。
8. 名称重名：允许。
9. 名称包含前后空格：保存裁剪后的值。
10. 名称修改后分类不变：通过独立 `homeMode` 保证。
11. browser 的 `path` 与新 `localPath` basename 不一致：允许。前者是浏览器目录标识，后者是服务端映射，不能仅凭 basename 判定错误。
12. 新路径内容不同：保存允许，但提示刷新；不在保存接口中递归扫描或运行 ffprobe/ffmpeg。

## 10. 预计修改文件

### 必改

- `server/mediaRoots.mjs`
  - homeMode 兼容推断与归一化。
  - 新增按 ID 更新信息函数。
  - 旧 localPath 更新函数委托新逻辑。
- `server/localConfig.mjs`
  - 公共配置返回 `homeMode`。
- `server/playerDataApiPlugin.mjs`
  - 新增 PATCH 路由、扫描并发保护、缓存失效、错误状态码。
- `src/mediaRootScanCache.ts`
  - 扩展 `LocalMediaRoot`、请求/响应类型。
- `src/playerUiState.ts`
  - 首页模式优先使用 `homeMode`，保留旧 label 回退。
- `src/HomeMediaLibraryCard.tsx`
  - 增加“编辑信息”入口，移除已配置后禁用限制。
- `src/MediaRootPromptDialogs.tsx`
  - 新增/替换编辑弹窗。
- `src/MediaRootDialogsGroup.tsx`
  - 接入编辑弹窗。
- `src/App.tsx`
  - Hook、props、保存后状态同步。
- `src/useMediaRootEditDialog.ts`
  - 新的表单与 API 状态逻辑。

### 可删除或后续删除

- `src/useMediaRootLocalPathDialog.ts`
  - 新 Hook 接管后删除，避免两套编辑状态并存。

### 测试

- 建议新增 `tests/media-root-config.test.mjs`。
- 扩展 `tests/media-root-scan-cache.test.mjs`。
- 扩展 `tests/player-ui-state.test.mjs`。

不要顺手修改无关样式、格式化 `App.tsx` 或重构其他媒体库逻辑。

## 11. 推荐开发顺序

### 第 1 步：稳定领域模型

1. 在服务端增加 `inferMediaRootHomeMode()`。
2. 扩展 `normalizeMediaRoots()` 和公共配置。
3. 扩展前端 `LocalMediaRoot` 类型。
4. 修改 `isMediaRootInHomeMode()`，验证改名后模式不变的兼容逻辑。

### 第 2 步：实现后端编辑事务

1. 新增 `updateMediaRootInfo()`。
2. 实现字段校验、路径映射、冲突检查和变更摘要。
3. 保持 root ID 和未知原始字段。
4. 接入 PATCH 路由。
5. 保留旧 local-path 路由兼容。

### 第 3 步：实现统一编辑弹窗

1. 新建 `useMediaRootEditDialog.ts`。
2. 将现有路径弹窗替换为名称 + 真实路径表单。
3. 媒体库行改为始终显示编辑入口。
4. 保存后同步配置 ref、React state 和状态 label。

### 第 4 步：补充最小范围验证

按项目规则，仅运行直接相关测试，不运行全量 build/test：

```powershell
node --test tests/media-root-config.test.mjs tests/media-root-scan-cache.test.mjs tests/player-ui-state.test.mjs
```

UI 修改默认做静态自检，不打开浏览器，除非用户另外要求。

## 12. 测试设计

### 12.1 服务端配置单测

至少包含：

- label-only 更新保持 `id/source/path/localPath` 不变。
- browser `serverPath` 写入 `localPath`，不覆盖 `path`。
- browser 空 `serverPath` 删除 `localPath`。
- local `serverPath` 写入 `path`，不额外写 `localPath`。
- 不存在、非绝对、非目录路径被拒绝。
- unknown id 被拒绝。
- 重名 label 被允许。
- 未知配置字段被保留。
- 更新前按旧 label 推断并持久化 homeMode。
- 名称改为任意值后 homeMode 不变。
- 不同 root 的有效路径冲突被拒绝。

测试使用临时目录和临时 config，不读取或覆盖仓库真实 `config/app.json`。

### 12.2 前端纯函数单测

- 有 `homeMode` 时不再依赖 label。
- 无 `homeMode` 的旧对象继续按旧规则分类。
- `alignCachedMediaRootScanWithConfig()` 使用新名称覆盖缓存名称，保留同 ID 视频。
- root ID 不变时视频列表不被过滤。

### 12.3 静态 UI 自检

- browser 已配置路径时编辑按钮仍可点击。
- local root 也显示编辑按钮。
- browser 的目录名和真实路径分别显示。
- 保存中关闭和重复提交被禁用。
- 清空 browser 真实路径可保存，清空 local 路径不可保存。
- 原生 `alert/confirm/prompt` 未被引入。
- 深浅主题继续使用现有弹窗样式体系。

## 13. 验收标准

1. 用户能从首页媒体库卡片打开任意影片媒体库的“编辑信息”弹窗。
2. 用户能修改媒体库名称，刷新页面后仍保留。
3. 名称修改不会让媒体库从原来的 Anime / 特殊模式意外消失。
4. 已配置本机真实路径的 browser 媒体库仍能再次修改路径。
5. 用户能清除 browser 媒体库真实路径；相关服务端能力随后按现有规则不可用。
6. local 媒体库可修改实际根路径，但不允许空路径。
7. 路径校验失败时配置文件不发生变化，错误显示在应用内弹窗。
8. 修改前后 root ID 不变；同相对路径且文件身份不变的视频，其进度、收藏、标签等不丢失。
9. 路径修改不会触发隐式全库扫描，UI 会明确提示需要刷新。
10. 扫描进行中不能提交修改，前后端都有保护。
11. 旧 local-path API 仍可用。
12. 不影响看图媒体库现有的新增、重新授权、刷新和移除流程。

## 14. Luna 实施注意事项

- 严格按上述文件范围做最小修改，不重构 `App.tsx`。
- 修改配置时按 `id` 定位，绝不能按 label、basename 或 path 定位。
- `label` 可重复，不得新增唯一约束。
- browser 真实路径只能写 `localPath`，不能覆盖 `path`。
- 不在 React state updater 中修改 ref。
- 不在保存接口里扫描目录、运行 ffprobe/ffmpeg 或迁移媒体数据。
- 不用原生浏览器提示框。
- 完成后只运行第 11 节列出的最小相关测试，并按项目规则提交 Git。
