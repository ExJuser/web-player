# NFO 元数据增强架构与实现方案

## 1. 文档目标

本文用于指导 5.6 Luna 在现有媒体扫描、标签管理和播放列表架构内，继续利用影片同路径、同文件名主干的 `.nfo` 文件，完成以下能力：

1. 读取 NFO 中的 `tag`、`genre`，但只把它们作为待选候选，不在扫描时自动写入影片标签。
2. 在用户编辑单部影片标签时展示 NFO 候选，由用户主动勾选并确认添加。
3. 读取 `releasedate`、`release` 等发行日期字段，在“影片信息”中展示。
4. 在播放列表中增加“发行日期”排序口径。
5. 保持现有演员识别、人工标签、系统标签、搜索、缓存和浏览器/服务端双扫描链路兼容。

本文是实现规格，不直接修改业务代码。

## 2. 需求边界

### 2.1 本期必须完成

- 同时支持服务端本机目录扫描和 File System Access API 浏览器目录扫描。
- 单个 NFO 只读取、解码和解析一次，再同时产出演员提示和新增元数据。
- `tag` 与 `genre` 在 UI 中保留来源提示，按归一化 key 去重。
- NFO 候选只有经过用户勾选、点击“添加已选”后，才进入现有 `videoTags`。
- NFO 候选导入后与人工标签完全一致，继续参与标签展示、搜索、筛选、统计和推荐等既有链路。
- 发行日期是扫描得到的只读元数据，不写入人工标签数据库。
- 缺少或无法识别发行日期的影片仍能正常展示和排序。
- NFO 文件发生变化时，服务端目录扫描缓存必须失效并重新解析。

### 2.2 本期明确不做

- 不在扫描时自动把 NFO 标签写入 `videoTags`。
- 不做全库“一键全部导入”或后台批量导入。
- 不把演员识别改成手动模式；现有演员 NFO 行为保持不变。
- 不修改 NFO 文件，不向影片目录回写标签或日期。
- 不把 `studio`、`director`、`country`、`plot`、`rating` 等更多字段顺带纳入本期。
- 不把未导入的 NFO 候选加入全局标签统计、标签筛选或搜索索引。
- 不新增第二套持久化标签表，也不记录“这个标签最初来自 NFO”的永久来源。
- 不做发行日期筛选、日期范围查询或首页按年份聚合。

这些边界很重要：NFO 是外部只读事实源，`videoTags` 是用户已经确认的应用内标签源。候选与正式标签在用户确认前不能混合。

## 3. 现状分析

### 3.1 当前 NFO 数据流

当前实现已经具备完整的双端 NFO 读取能力：

```text
同目录文件枚举
  -> createMatchingNfoNameLookup() 按文件名主干匹配
  -> 读取最大 2 MiB 的 NFO
  -> parseActorNfoBytes()
  -> video.actorHints
  -> 演员解析/展示
```

涉及的主要文件：

- `src/actorNfoCore.mjs`：编码识别、XML 实体解码、演员解析、NFO 文件名匹配。
- `src/actorNfoCore.d.mts`：JavaScript 模块的 TypeScript 声明。
- `src/browserMediaScan.ts`：浏览器目录扫描并给 `VideoItem` 写入 `actorHints`。
- `server/mediaRoots.mjs`：服务端目录扫描并给 `VideoItem` 写入 `actorHints`。
- `src/actorUtils.ts`：按人工覆盖、NFO、演员标签的优先级解析演员。

现有解析器已经具备本需求需要延续的安全边界：

- NFO 最大 2 MiB。
- 支持 UTF-8、UTF-16LE、UTF-16BE BOM。
- 拒绝 `DOCTYPE` 和 `ENTITY`。
- 解码 XML 实体和 CDATA。
- 对名称做 NFKC、空白压缩、长度限制和归一化去重。

### 3.2 当前扫描缓存

服务端存在两层与本需求直接相关的缓存：

1. `server/mediaRoots.mjs` 的目录级缓存。目录指纹已经包含 `.nfo` 的文件名、大小和修改时间，因此 NFO 变化能触发目录重扫；但目录缓存版本当前需要在数据结构变化时升级。
2. `src/playerStorage.ts` 的全局媒体扫描缓存。它显式序列化、解析允许保留的 `VideoItem` 字段，新增元数据如果不补充到这里，会在刷新页面后丢失。

因此只改 NFO 解析器和扫描器不够，还必须同步修改目录缓存版本、全局缓存版本、缓存解析和序列化。

### 3.3 当前标签数据流

人工标签的唯一持久化入口是 `VideoTagStore`：

```ts
type VideoTagStore = Record<string, string[]>;
```

`useVideoTagController.ts` 已经实现：

- 标签输入解析与归一化。
- 与全库既有标签对齐显示名称。
- 重复标签消除。
- 离线/AI 相似标签合并建议。
- 更新 React state/ref。
- 调用 `savePlayerVideoTags(videoId, tags)` 持久化。
- 维护最近使用标签。

服务端最终通过 `replaceVideoTags("global", videoId, tags)` 写入 SQLite `video_tags`。因此 NFO 候选被用户确认后，应复用这条链路，而不是新建 `nfo_video_tags` 或把 NFO 标签直接混入 `systemVideoTags`。

### 3.4 当前影片信息与排序

- `src/playerUiState.ts` 的 `createVideoMetadataRows()` 生成顶部“影片信息”详情行。
- `src/playerTypes.ts` 的 `PlaylistSortMode` 定义可持久化的排序枚举。
- `src/playerConstants.ts` 的 `playlistSortOptions` 提供 UI 选项，同时也被偏好解析用于校验合法值。
- `src/playerMediaUtils.ts` 的 `compareVideos()`、`getSortedVideos()`、`getFirstSortedVideo()` 实现排序和初始影片选择。
- `src/PlaylistTools.tsx` 使用 `ControlSelect` 展示排序选项。

发行日期必须贯穿以上链路，不能只加一个下拉选项。

## 4. 核心设计决策

### 4.1 扫描元数据和用户数据分离

```text
NFO 文件
  -> VideoItem.nfoMetadata（只读、可随重扫变化）
       |- tags / genres：候选
       `- releaseDate：展示与排序

用户勾选候选
  -> useVideoTagController
  -> VideoTagStore / SQLite video_tags（用户确认、持久化）
```

这样可以保证：

- NFO 更新不会静默覆盖用户标签。
- 用户删除一个已导入标签后，后续扫描不会自动加回来。
- 未导入候选不会污染标签统计与搜索。
- NFO 文件消失时，只读候选和发行日期消失，但已经由用户确认的标签仍保留。

### 4.2 保留 `actorHints`，新增 `nfoMetadata`

不直接把现有 `actorHints` 替换成一个全新的大对象。演员链路已经稳定，强行替换会扩大回归范围。建议新增：

```ts
export type VideoNfoStatus = "parsed" | "invalid" | "tooLarge";
export type VideoNfoTagSource = "tag" | "genre";
export type VideoNfoReleaseDateSource = "releasedate" | "release" | "premiered" | "year";
export type VideoNfoDatePrecision = "day" | "month" | "year";

export type VideoNfoReleaseDate = {
  value: string;       // 规范值：YYYY、YYYY-MM 或 YYYY-MM-DD
  sortKey: number;     // YYYYMMDD；月/日缺失时使用 01，仅用于排序
  precision: VideoNfoDatePrecision;
  source: VideoNfoReleaseDateSource;
};

export type VideoNfoMetadata = {
  fileName: string;
  status: VideoNfoStatus;
  tags: string[];
  genres: string[];
  releaseDate?: VideoNfoReleaseDate;
};

export type VideoItem = {
  // 既有字段省略
  actorHints?: VideoActorHints;
  nfoMetadata?: VideoNfoMetadata;
};
```

`actorHints.status` 继续保留 `noActors`，因为它表达的是“合法 NFO 但没有演员”；`nfoMetadata.status` 只表达整个文件是否成功解析。不要用“没有标签”误判整个 NFO 无效。

### 4.3 单次解析，多份投影

在 `src/actorNfoCore.mjs` 内新增 `parseVideoNfoBytes()`，返回：

```ts
type VideoNfoParseResult = {
  actorHints: VideoActorHints;
  metadata: VideoNfoMetadata;
};
```

`parseActorNfoBytes()` 暂时保留为兼容包装：

```js
export function parseActorNfoBytes(input, fileName = "") {
  return parseVideoNfoBytes(input, fileName).actorHints;
}
```

浏览器和服务端扫描器改为调用 `parseVideoNfoBytes()` 一次，并分别赋给 `video.actorHints`、`video.nfoMetadata`。本期不重命名 `actorNfoCore.mjs`，避免为了文件命名做无关迁移；后续若继续扩展大量 NFO 字段，再单独重构为 `videoNfoCore`。

### 4.4 NFO 候选导入不保存来源

用户确认后的标签仍保存为普通字符串。原因：

- 现有标签身份由归一化 key 决定，显示 label 可重复，不应把来源当唯一标识。
- “来自 NFO”只对导入前的决策有意义；导入后用户应能像普通标签一样编辑和删除。
- 不保存来源能避免数据库迁移和所有标签消费者的结构升级。

UI 中候选来源由当前 `VideoItem.nfoMetadata` 即时派生，不从数据库反查。

## 5. NFO 解析规格

### 5.1 支持字段与优先级

字段名按 XML 标签名大小写不敏感处理。

| 目标数据 | NFO 字段 | 规则 |
| --- | --- | --- |
| 演员 | 多个 `actor/name` | 保持现有逻辑 |
| 普通候选 | 多个 `tag` | 保持文件出现顺序 |
| 类型候选 | 多个 `genre` | 保持文件出现顺序 |
| 发行日期 | `releasedate` | 第一优先级 |
| 发行日期 | `release` | 第二优先级，满足用户给出的字段变体 |
| 发行日期 | `premiered` | 第三优先级，兼容常见 Kodi NFO |
| 发行年份 | `year` | 最后回退，只在前三者均无有效日期时使用 |

同一个字段出现多次时，取第一个能通过严格日期校验的值，而不是取第一个原始值。

### 5.2 标签归一化和限制

解析阶段不要调用带业务语义的 `normalizeTagKey()` 来改写 label，只做输入安全清洗：

- XML 实体/CDATA 解码。
- NFKC。
- 连续空白压缩为一个空格。
- trim。
- 空值丢弃。
- 单项最大 120 字符，超过则丢弃。
- `tag` 最多 100 项，`genre` 最多 100 项，合并候选最多 200 项。
- 各字段内部按 `normalizeTagKey()` 等价规则去重；UI 合并时再跨 `tag/genre` 去重。

不要按 `/`、`,`、`、` 拆分单个元素。NFO 标准语义是“一项一个元素”，擅自拆分会破坏诸如 `Sci-Fi & Fantasy`、`剧情/爱情` 等原始标签。若真实样本未来证明某个生成器把多项塞进单元素，再用独立兼容规则扩展。

### 5.3 避免误读嵌套字段

读取 `tag`、`genre`、日期前，应先取得影片根节点（常见为 `movie`、`episodedetails`、`musicvideo`）内容，并排除 `actor` 块，再匹配白名单元素。不能直接在整份 XML 上无约束匹配所有 `<tag>`，以免未来把演员或其他嵌套结构中的同名字段当成影片标签。

本项目当前没有 XML 依赖，且 NFO 已限制为 2 MiB。为保持前后端同构和最小依赖，本期继续采用受限白名单解析，不引入通用 XML 库。解析器不是通用 XML 解析器，只承诺上述字段。

### 5.4 日期规范化

接受以下输入：

- `YYYY-MM-DD`
- `YYYY/MM/DD`
- `YYYY.MM.DD`
- `YYYY-MM`
- `YYYY/MM`
- `YYYY`
- 以上日级日期后带时间部分，例如 `2026-08-30T00:00:00`

校验规则：

- 年必须是 4 位且在 `1000..9999`。
- 月必须是 `1..12`。
- 日必须通过真实公历校验，包括闰年。
- 不调用 `Date.parse()` 做宽松解析，避免不同运行时和时区产生差异。
- 原始值无法识别时忽略该字段，继续尝试低优先级字段。

规范结果：

```text
2026/8/3            -> value=2026-08-03, sortKey=20260803, precision=day
2026-08             -> value=2026-08,    sortKey=20260801, precision=month
2026                -> value=2026,       sortKey=20260101, precision=year
2025-02-29（非法）  -> 忽略并尝试下一个字段
```

`sortKey` 只用于比较，不用于伪造展示精度。只有年份时，UI 必须显示“2026”，不能显示“2026-01-01”。

### 5.5 状态映射

| 场景 | `actorHints` | `nfoMetadata` |
| --- | --- | --- |
| 文件过大 | `tooLarge` | `tooLarge`，空数组 |
| 空文件/DOCTYPE/ENTITY/结构不可解析 | `invalid` | `invalid`，空数组 |
| 合法但无演员、标签、日期 | `noActors` | `parsed`，空数组 |
| 合法且有字段 | 依演员结果 | `parsed` |

异常不能中断整个目录扫描。扫描器继续沿用当前 try/catch，失败时给两个投影写入一致的失败状态。

## 6. 标签候选交互设计

### 6.1 入口与位置

继续复用现有“视频标签”弹窗 `TagDialog`。在“当前标签”区域之后、“影片演员”折叠区之前增加独立的“NFO 标签候选”区块。这样用户先看到当前状态，再决定是否导入，且不会把 NFO 候选误认为已生效标签。

建议抽取新组件 `src/NfoTagCandidatePicker.tsx`，避免继续扩大 `TagDialog.tsx`。

### 6.2 候选视图模型

在 `src/tagUtils.ts` 增加纯函数：

```ts
export type NfoTagCandidate = {
  key: string;
  label: string;
  sources: Array<"tag" | "genre">;
  isAlreadyAdded: boolean;
};

export function createNfoTagCandidates(input: {
  metadata?: VideoNfoMetadata;
  currentTags: string[];
  systemTags: string[];
}): NfoTagCandidate[];
```

派生规则：

1. 先遍历 `metadata.tags`，再遍历 `metadata.genres`。
2. 用现有 `normalizeTagKey()` 生成 key。
3. 同 key 同时来自 `tag` 和 `genre` 时只显示一项，label 取首次出现值，`sources` 合并。
4. 与当前人工标签同 key 时标记 `isAlreadyAdded`。
5. 与只读系统标签同 key 时也标记已存在，禁止重复导入。
6. 不与演员名单自动合并；NFO tag/genre 统一按普通标签处理。

### 6.3 控件行为

候选项使用原生 checkbox，不能使用点击即写入的 tag chip：

- 未导入项：可勾选，显示来源徽标“TAG”“类型”或“TAG · 类型”。
- 已存在项：保持禁用状态，显示“已添加”或“系统已有”。
- 区块操作：`全选未添加`、`清空`、`添加已选（N）`。
- 初始状态不默认勾选任何项，确保用户有明确选择动作。
- 选择状态只存在于弹窗内，不持久化。
- 切换影片或关闭后重新打开弹窗时清空选择。
- 添加过程中复用 `isTagSuggestionLoading`，按钮显示动态图标和“处理中”，防止重复提交。
- 没有候选、NFO 无效或文件过大时默认不显示区块；本期不额外展示解析错误，避免在常用标签编辑流程中制造噪音。

### 6.4 提交行为

在 `useVideoTagController` 暴露语义明确的包装方法：

```ts
const addNfoTagsToCurrentVideo = useCallback((tags: string[]) => {
  return addTagsToCurrentVideo(tags, {
    skipActorMatch: true,
    markAsActor: false,
  });
}, [addTagsToCurrentVideo]);
```

必须复用 `createTagAdditionPlan()`，从而继续获得：

- 与全库既有标签的 label 对齐。
- 已有标签去重。
- 用户既有的标签合并决策。
- 相似标签提示。
- 最近使用记录。
- SQLite 持久化。

但必须设置 `skipActorMatch: true`。NFO `<tag>` 或 `<genre>` 即使恰好与演员名相同，也不能静默改写演员人工覆盖。

提交后的候选状态由新的 `currentVideoTags` 反推：已写入项自动变成“已添加”，本地临时选择集合删除这些 key。用户要移除导入后的标签，仍通过上方“当前标签”的删除按钮完成。

### 6.5 为什么不提供“取消勾选即删除”

NFO 候选与人工标签可能归一化为同一个 key，应用无法可靠判断现有标签最初是手工输入还是 NFO 导入。把已存在项做成可取消 checkbox，可能误删用户原先手工添加的标签。因此候选区只负责“添加”，删除统一走当前标签区。

## 7. 发行日期展示与排序

### 7.1 影片信息展示

在 `src/playerUiState.ts` 增加：

```ts
export function formatNfoReleaseDate(date?: VideoNfoReleaseDate): string;
```

建议显示：

- 日精度：`2026年8月30日`
- 月精度：`2026年8月`
- 年精度：`2026年`

`createVideoMetadataRows(video)` 在存在有效日期时插入：

```ts
["发行日期", formatNfoReleaseDate(video.nfoMetadata?.releaseDate)]
```

建议位置在“时长”之后、“分辨率”之前。缺少日期时不显示该行，而不是显示“未知”，避免绝大多数无 NFO 影片都多出无效信息。

现有顶部信息卡支持多行 wrapping，原则上不需要改布局；若静态检查发现小屏高度溢出，只针对 `.video-metadata-details` 做最小调整，并同时覆盖深浅主题。

### 7.2 排序枚举与选项

在 `PlaylistSortMode` 增加：

```ts
| "releaseDate"
```

在 `playlistSortOptions` 增加：

```ts
{ value: "releaseDate", label: "发行日期" }
```

由于 `playerStorage.ts` 通过 `playlistSortOptions` 派生合法的已存排序值，不需要单独写新的偏好迁移。旧偏好继续有效，新值会被自动接受。

### 7.3 排序规则

发行日期的默认方向为新到旧，与当前“修改时间”语义一致：

```text
默认：2026-08-30, 2025-12, 2024, 无日期
反向：2024, 2025-12, 2026-08-30, 无日期
```

无日期项无论正序还是反向都放在末尾，内部按自然相对路径排序。不能简单对完整结果调用 `.reverse()`，否则无日期项会跑到最前面。

建议在 `src/playerMediaUtils.ts` 增加专用排序路径：

```ts
function getReleaseDateSortKey(video: VideoItem) {
  return video.nfoMetadata?.releaseDate?.sortKey ?? null;
}

function sortVideosByReleaseDate(videos: VideoItem[], isReversed: boolean) {
  const dated: VideoItem[] = [];
  const undated: VideoItem[] = [];
  // 分组后，dated 按 sortKey 排序，undated 按自然路径排序；仅反转 dated 的日期方向。
}
```

同一天的影片按自然相对路径稳定排序。反向时日期方向反转即可，同一天内部仍保持自然路径，减少方向切换造成的视觉抖动。

`getFirstSortedVideo()` 必须有对应分支：

- 有至少一部带日期的影片时，从带日期集合选最大/最小日期。
- 全部缺少日期时，回退自然路径第一项。
- 不允许反向排序时因为缺失值而选中无日期影片。

系列模式当前强制使用 `name` 排序，保持现状；只有普通播放列表模式使用用户选择的发行日期排序。

## 8. 缓存、持久化与兼容策略

### 8.1 目录扫描缓存

`server/mediaRoots.mjs`：

- 将 `mediaScanDirectoryCacheVersion` 从 `2` 升到 `3`。
- 目录指纹已经包含 `.nfo`，无需改变指纹算法。
- 缓存版本升级后，旧目录记录不会被复用，首次扫描会重新解析 NFO 并写入 `nfoMetadata`。

这是必要升级；否则未修改过的目录会持续返回只有 `actorHints` 的旧视频对象。

### 8.2 全局扫描缓存

`src/playerStorage.ts`：

- 将 `mediaRootScanCacheVersion` 从 `3` 升到 `4`。
- `serializeCachedMediaRootScan()` 增加 `nfoMetadata`。
- `parseCachedServerVideo()` 增加严格的 `parseVideoNfoMetadata()`。
- 不直接信任缓存里的 `sortKey`，解析时应根据规范化 `value` 重算或至少验证一致性。
- 标签数组执行类型、长度、数量和去重校验。

旧缓存因版本不匹配被安全丢弃，应用随后使用现有扫描流程重建，不需要写迁移代码。

### 8.3 浏览器扫描

`src/browserMediaScan.ts`：

- 仍只在匹配到同主干 NFO 时读取文件。
- 保持现有 2 MiB 预检查。
- 调用一次 `parseVideoNfoBytes()`。
- 同时写 `video.actorHints` 和 `video.nfoMetadata`。
- 不向 IndexedDB 另存候选选择。

### 8.4 服务端扫描

`server/mediaRoots.mjs` 做与浏览器扫描完全一致的投影。不要只在服务端实现新字段，否则浏览器来源媒体库行为会不一致。

### 8.5 人工标签持久化

无需调整：

- `playerDataStoreVersion`
- SQLite schema
- `PlayerDataStore.videoTags`
- `/api/player-data/tags/:videoId`

NFO 候选确认后走现有接口。只有扫描缓存版本需要升级，不要误升玩家数据存储版本。

### 8.6 影片身份变化

当前 `video.id` 包含文件大小和修改时间；NFO 变化本身不会改变视频 id。候选和日期随扫描对象更新，人工标签仍关联原视频 id，符合预期。视频文件本身发生变化导致 id 改变时，继续沿用项目既有迁移逻辑，本需求不另建映射。

## 9. 文件级实施清单

### 9.1 必改文件

| 文件 | 修改内容 |
| --- | --- |
| `src/playerTypes.ts` | 新增 NFO 元数据/日期类型、`VideoItem.nfoMetadata`、`PlaylistSortMode.releaseDate` |
| `src/actorNfoCore.mjs` | 新增 tag/genre/date 解析和 `parseVideoNfoBytes()`；保留演员兼容包装 |
| `src/actorNfoCore.d.mts` | 补充新常量、类型引用和函数声明 |
| `src/browserMediaScan.ts` | 单次解析并写入演员提示与 NFO 元数据 |
| `server/mediaRoots.mjs` | 同步服务端扫描；升级目录缓存版本 |
| `src/playerStorage.ts` | 升级扫描缓存版本；序列化和严格解析 `nfoMetadata` |
| `src/tagUtils.ts` | 增加 NFO 候选派生纯函数 |
| `src/NfoTagCandidatePicker.tsx` | 新增候选 checkbox 组件 |
| `src/TagDialog.tsx` | 接入候选组件及相关 props |
| `src/useVideoTagController.ts` | 增加 NFO 普通标签批量添加包装 |
| `src/App.tsx` | 派生当前影片候选、连接弹窗回调 |
| `src/playerUiState.ts` | 日期格式化和影片信息行 |
| `src/playerConstants.ts` | 增加“发行日期”排序选项 |
| `src/playerMediaUtils.ts` | 增加缺失值稳定置底的日期排序与首项选择 |
| `src/styles.css` | NFO 候选区、来源徽标、禁用态、loading、深浅主题样式 |

### 9.2 建议改动的测试文件

| 文件 | 覆盖内容 |
| --- | --- |
| `tests/actor-nfo.test.mjs` | 扩展为通用 NFO 解析测试，保留演员回归 |
| `tests/actor-scan.test.mjs` | 服务端扫描结果包含 `nfoMetadata` |
| `tests/browser-media-scan.test.mjs` | 浏览器扫描结果包含 `nfoMetadata` |
| `tests/media-root-scan-cache.test.mjs` | NFO 变化失效、目录缓存版本升级、新字段复用 |
| `tests/player-storage-tags.test.mjs` 或新文件 | NFO 元数据缓存序列化/解析，不改变人工标签格式 |
| `tests/tag-utils.test.mjs` | tag/genre 跨来源去重、已存在识别、系统标签冲突 |
| 新增 `tests/player-media-release-sort.test.mjs` | 日期正反排序、缺失置底、同日路径、全缺失、首项选择 |
| 相关 UI/样式测试 | checkbox、已添加禁用态、深浅主题、loading 按钮 |

### 9.3 不应修改的区域

- 演员资料库数据结构和演员封面逻辑。
- 系统自动标签生成逻辑。
- 搜索 worker 协议；用户确认后的标签本来就会进入现有搜索记录。
- SQLite schema 和玩家数据版本。
- 首页标签统计和推荐算法；确认后的标签会自然进入。

## 10. 推荐实施顺序

### 阶段 A：纯解析与类型

1. 在 `playerTypes.ts` 定义 NFO 元数据类型。
2. 在 `actorNfoCore.mjs/.d.mts` 实现 `parseVideoNfoBytes()`。
3. 保持 `parseActorNfoBytes()` 的输入输出完全兼容。
4. 先完成解析单元测试。

阶段完成条件：旧演员测试全部保持通过，新字段在纯函数测试中正确输出。

### 阶段 B：扫描与缓存

1. 修改浏览器扫描。
2. 修改服务端扫描。
3. 升级目录缓存版本。
4. 修改全局扫描缓存的序列化、解析并升级版本。
5. 补充扫描缓存测试。

阶段完成条件：冷扫描、目录缓存复用、页面刷新后的全局缓存三条路径都能得到相同 `nfoMetadata`。

### 阶段 C：发行日期展示和排序

1. 增加日期格式化。
2. 加入影片信息行。
3. 增加排序枚举和选项。
4. 实现专用日期排序和首项选择。
5. 补充排序测试。

阶段完成条件：有日期和无日期混排时，两个方向都把缺失值放末尾。

### 阶段 D：候选导入 UI

1. 增加候选派生纯函数。
2. 新建 `NfoTagCandidatePicker`。
3. 在 `TagDialog` 接入。
4. 在 `useVideoTagController` 增加跳过演员识别的导入包装。
5. 在 `App.tsx` 连接当前编辑影片和保存行为。
6. 增加必要样式和静态 UI 测试。

阶段完成条件：未点击确认前 `videoTags` 不变；确认后走既有标签保存，并立即参与现有展示和搜索。

### 阶段 E：最小集成验证

建议 Luna 在每阶段只运行相关测试，最终再运行 TypeScript 构建检查。不要默认打开浏览器做人工检查，除非用户另行要求。

推荐命令应在执行前向用户说明：

```powershell
node --test tests/actor-nfo.test.mjs tests/actor-scan.test.mjs tests/browser-media-scan.test.mjs
node --test tests/media-root-scan-cache.test.mjs tests/tag-utils.test.mjs tests/player-media-release-sort.test.mjs
npm run build
```

如果样式测试有独立相关文件，只追加相关样式测试，不默认运行全量 `npm test`。

## 11. 关键伪代码

### 11.1 单次 NFO 解析

```js
export function parseVideoNfoBytes(input, fileName = "") {
  const bytes = toBytes(input);
  if (bytes.byteLength > maxActorNfoBytes) return createTooLargeResult(fileName);

  const xml = decodeNfoBytes(bytes).replace(/^\uFEFF/u, "");
  if (!isSafeNfoXml(xml)) return createInvalidResult(fileName);

  const actorHints = parseActorsFromXml(xml, fileName);
  const movieBody = readSupportedRootBody(xml);
  if (movieBody === null) {
    return { actorHints, metadata: createInvalidMetadata(fileName) };
  }

  const metadataBody = removeActorBlocks(movieBody);
  return {
    actorHints,
    metadata: {
      fileName,
      status: "parsed",
      tags: readElementTexts(metadataBody, "tag", maxNfoTags),
      genres: readElementTexts(metadataBody, "genre", maxNfoGenres),
      releaseDate: readReleaseDate(metadataBody),
    },
  };
}
```

实现时复用现有 decode/read/normalize 辅助函数，不复制第二份 XML 解码器。

### 11.2 扫描器投影

```ts
const parsedNfo = parseVideoNfoBytes(bytes, nfoName);
video.actorHints = parsedNfo.actorHints;
video.nfoMetadata = parsedNfo.metadata;
```

异常分支也用统一工厂创建结果，避免浏览器和服务端手写出不同状态。

### 11.3 候选导入

```tsx
const nfoTagCandidates = createNfoTagCandidates({
  metadata: tagEditorVideo?.nfoMetadata,
  currentTags: tagEditorTags,
  systemTags: tagEditorSystemTags,
});

<NfoTagCandidatePicker
  candidates={nfoTagCandidates}
  isPending={isTagSuggestionLoading}
  onAdd={(labels) => void addNfoTagsToCurrentVideo(labels)}
/>
```

### 11.4 日期排序

```ts
if (mode === "releaseDate") {
  return sortVideosByReleaseDate(videos, isReversed);
}

const sorted = [...videos].sort(existingComparator);
return isReversed ? sorted.reverse() : sorted;
```

日期模式独立处理是为了保持“缺失值永远置底”，不要为它改写全部既有排序比较器。

## 12. 边界场景与预期结果

| 场景 | 预期 |
| --- | --- |
| 没有同名 NFO | 不显示候选和发行日期，其他行为不变 |
| NFO 超过 2 MiB | 扫描不中断，不显示新增元数据 |
| NFO 含 DOCTYPE/ENTITY | 判 invalid，不解析实体，不中断扫描 |
| NFO 只有演员 | 演员行为不变，候选区不显示 |
| NFO 只有 tag/genre | 正常显示候选，演员状态为 noActors |
| tag 与 genre 同名但大小写/全半角不同 | 合并为一个候选，显示两个来源 |
| 候选与人工标签同 key | 标记已添加，不允许重复选择 |
| 候选与系统标签同 key | 标记系统已有，不写入人工标签 |
| 候选恰好等于演员名 | 作为普通标签导入，不修改演员覆盖 |
| 用户删除已导入标签 | 标签被删除；NFO 候选下次仍可重新选择，不会自动恢复 |
| NFO 删除标签 | 未导入候选消失；已确认人工标签保留 |
| NFO 日期非法、year 合法 | 回退 year |
| 只有年份 | 详情只显示年份，排序按该年第一天比较 |
| 两部影片日期相同 | 按自然相对路径稳定排序 |
| 日期反向排序且部分缺失 | 缺失值仍在列表末尾 |
| 目录缓存来自旧版本 | 不复用，重新扫描生成新结构 |
| 全局扫描缓存来自旧版本 | 安全丢弃并重建，不出现半新半旧对象 |

## 13. 验收标准

### 13.1 功能验收

- [ ] 同名 NFO 的 `tag`、`genre` 能在标签弹窗显示为候选。
- [ ] 打开弹窗或完成扫描不会自动改变 `videoTags`。
- [ ] 候选初始均未勾选，用户可多选后一次提交。
- [ ] 已存在的人工/系统同名标签不会重复导入。
- [ ] 确认导入后标签立即出现在当前标签、影片卡片和既有搜索结果中。
- [ ] NFO 候选导入不会创建演员人工覆盖。
- [ ] `releasedate` 和 `release` 至少按规定优先级正确解析。
- [ ] 发行日期按实际精度显示在影片信息中。
- [ ] 播放列表存在“发行日期”排序选项。
- [ ] 日期排序两个方向都把无日期影片放末尾。
- [ ] 系列模式仍保持名称排序。

### 13.2 兼容验收

- [ ] 既有演员 NFO 测试和演员来源优先级不变。
- [ ] 浏览器目录与服务端目录行为一致。
- [ ] NFO 修改能使目录缓存失效。
- [ ] 页面刷新后从全局扫描缓存恢复时新增元数据不丢失。
- [ ] 旧扫描缓存被版本门控安全丢弃。
- [ ] 旧的 `playlistSortMode` 偏好继续加载。
- [ ] 不修改 SQLite schema 和玩家数据版本。

### 13.3 质量验收

- [ ] React state updater 内没有修改 ref 或其他外部状态。
- [ ] 新增候选列表使用项目自定义滚动条，不暴露原生滚动条。
- [ ] 原生 button/checkbox 的禁用态在深浅主题下均明确。
- [ ] 涉及 AI 合并请求时，就近按钮显示 loading 状态和动态图标。
- [ ] 没有对每部影片新增额外文件 I/O；仍只读取原本已经读取的 NFO。
- [ ] 没有在渲染阶段反复解析 XML或日期原始字符串。

## 14. 风险与规避

### 风险一：把候选直接合并到 `effectiveVideoTags`

后果是未确认的 NFO 候选会参与统计、搜索和筛选，等同于自动导入。规避：只有 `videoTags`、演员标签和既有系统标签进入 `effectiveVideoTags`；`nfoMetadata.tags/genres` 只传给候选组件。

### 风险二：新增字段只存在于冷扫描结果

刷新后会从缓存恢复旧结构，表现为日期和候选随机消失。规避：同时升级并修改目录缓存、全局扫描缓存的版本和序列化/解析。

### 风险三：复用普通添加路径时误识别演员

现有控制器会把命中的已知演员名写入演员人工覆盖。规避：NFO tag/genre 导入固定 `skipActorMatch: true`。

### 风险四：日期模式直接 `.reverse()`

无日期影片会在反向排序时跑到最前。规避：日期已知/未知先分组，只反转已知日期的方向。

### 风险五：宽松 `Date.parse()`

不同浏览器、Node 版本和时区可能给出不同结果。规避：纯数字拆分、严格公历校验、生成稳定整数 sortKey。

### 风险六：候选取消勾选误删手工标签

相同 key 无法判断来源。规避：候选区只做添加，删除走现有当前标签区。

## 15. 后续可扩展方向（不纳入本期）

完成本方案后，`VideoNfoMetadata` 可以继续承载 `studio`、`country`、`director`、`plot`、外部 id 等字段。但每个字段仍应先明确：

- 是只读展示数据、待确认候选，还是用户持久化数据；
- 是否参与搜索/筛选；
- NFO 更新与用户覆盖冲突时谁优先；
- 是否需要独立的数据身份和迁移。

不要因为通用解析器已经存在，就在本次实现中顺带读取和展示未定义交互语义的字段。
