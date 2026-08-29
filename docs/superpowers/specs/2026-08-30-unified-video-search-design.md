# 首页与播放器统一影片搜索：架构设计与实现方案

> 面向实现模型：GPT-5.6 Luna
> 文档日期：2026-08-30
> 目标：统一首页搜索与播放器侧栏搜索的搜索范围、结果项、分页、提交、键盘和打开行为。

## 1. 背景与问题定义

当前项目表面上存在两套影片搜索：

- 首页顶部搜索位于 `src/PlayerTopBar.tsx`，使用带浮层的 combobox/listbox，一次只取前 8 条结果。
- 播放器侧栏搜索位于 `src/PlayerSearchInput.tsx`，输入框只负责过滤，结果继续由播放列表、播放列表卡片和播放列表分页展示。

两处已经共享 `App.tsx` 中的 `playlistSearchQuery`、`useLibrarySearch` 和 `playerPlaylistSearch.ts`，因此底层匹配算法大体一致；真正分裂的是搜索会话、结果呈现和动作协议。当前差异包括：

| 维度 | 首页 | 播放器侧栏 |
| --- | --- | --- |
| 范围 | 聚焦或输入时调用 `resetHomeSearchScope()`，主动退出收藏、系列、重复、版本、评分、标签等上下文 | 直接搜索当前 `playlistScopeVideos`，会受收藏、系列、重复、版本、评分、标签等上下文限制 |
| 结果项 | `HomeSearchResultItem`，大缩略图、路径、标签、评分、备注、匹配原因 | `PlaylistItemCard`，播放列表样式、操作菜单、观看状态等 |
| 分页 | `visibleVideos.slice(0, 8)`，无翻页 | 沿用播放列表页码和用户配置的每页数量 |
| Enter | 打开当前高亮项，否则打开第一项 | 单结果时播放；多结果时跳到第一页并把焦点移到第一张播放列表卡片 |
| Escape | 关闭首页结果浮层但保留查询 | 第一次清空查询，空查询时再失焦 |
| 方向键 | 支持上下、Home、End 和活动项 | 输入框不支持结果导航 |
| 打开结果 | 直接 `selectVideo(videoId, { syncSeriesMode: false })` | 根据当前重复、版本、评分等列表状态选择不同打开参数 |
| 范围提示 | 只显示结果数 | `aria-label/title` 包含结果数和范围总数，但视觉上仍只显示结果数 |

这会导致相同关键词在两个入口得到不同数量、不同结果、不同分页和不同 Enter 结果。用户无法把“影片搜索”理解为一个稳定能力。

## 2. 设计目标

### 2.1 必须实现

1. 两个入口使用同一个搜索会话和同一份结果集合。
2. 搜索范围统一为“当前媒体模式内的全局影片集合”：
   - 追番模式只搜索 Anime；
   - 特殊模式只搜索特殊库；
   - 全部模式搜索全部影片；
   - 收藏、系列、标签、重复、版本、评分等播放列表上下文不缩小搜索范围。
3. 两处使用同一个结果项组件和相同字段顺序。
4. 两处使用同一分页状态和固定的搜索页大小。
5. 两处的 Enter、Escape、方向键和结果打开行为一致。
6. 搜索期间明确显示“范围标签、范围总数、匹配总数”。
7. 从首页打开结果进入播放器后，查询、页码和结果集合保持不变，播放器侧栏继续显示同一搜索页。
8. 清空搜索后恢复搜索前的播放列表上下文，而不是永久改写用户的收藏、系列或其他筛选状态。
9. 保持现有 worker、主线程降级、繁简归一化、排除标签、评分条件、OR 查询、匹配原因等底层搜索能力。

### 2.2 非目标

- 不修改搜索排序或相关性算法；当前结果顺序继续继承搜索范围视频的既有顺序。
- 不引入服务端搜索、模糊拼写纠正、搜索历史或查询建议。
- 不统一看图搜索、演员搜索、千图素材搜索等非影片搜索。
- 不重构整个 `App.tsx` 或播放列表架构。
- 不在本需求中改变播放列表非搜索态的卡片、分组和分页。

## 3. 核心产品契约

### 3.1 搜索范围

搜索范围只由 `homeMediaMode` 决定，数据源应为现有 `modeFilteredVideos`，不能继续使用 `playlistScopeVideos`。

```text
videos
  └─ modeFilteredVideos       ← 统一搜索范围
       ├─ 普通浏览上下文       → playlistScopeVideos
       └─ 文本搜索会话         → searchResult.videos
```

`playlistScopeVideos` 仍负责非搜索态的收藏、系列、标签、重复、版本和评分列表。文本查询非空时，展示数据切换为搜索结果；查询清空后，再切回原来的 `playlistScopeVideos`。

不得通过首页输入框的 `focus` 事件重置范围。聚焦是 UI 行为，不应改变业务状态。应删除 `onFocusHomeSearch/resetHomeSearchScope` 这条链路。

### 3.2 查询与标签列表解耦

当前 `openTagPlaylist()` 会把 `formatTagExplorerSearchQuery(selection)` 写入 `playlistSearchQuery`，同时又用 `tagPlaylistSelection` 令 `effectivePlaylistSearchQuery` 变为空字符串。这让“输入框文字”和“实际查询”不是同一个概念。

实现时必须拆开：

- `videoSearchQuery`：只代表用户输入的文本查询。
- `tagPlaylistSelection`：只代表标签组合列表。
- 标签列表标题继续从 `formatTagExplorerSearchQuery(tagPlaylistSelection)` 计算，但不得回填搜索输入框。

这一步是统一模型的前置条件，否则无法可靠判断搜索是否激活，也无法正确保存/恢复页码。

### 3.3 搜索分页

定义单独的搜索分页，不复用普通播放列表分页：

```ts
export const VIDEO_SEARCH_PAGE_SIZE = 8;

type VideoSearchPagination = {
  page: number;
  pageCount: number;
  pageSize: 8;
  startIndex: number;
  startLabel: number;
  endLabel: number;
};
```

规则：

- 首页和播放器共享 `searchPage`。
- 每页固定 8 条；本需求不提供每页数量选择，避免同一会话在两个入口出现不同切页结果。
- 查询文本、媒体模式或搜索范围身份变化时回到第 1 页。
- 从首页第 N 页打开影片后，播放器侧栏仍停留第 N 页。
- 普通播放列表的 `playlistPage`、`playlistPageSize` 和滚动位置不受搜索翻页影响。
- 分页控件在结果总数大于 8 时显示；不足 9 条时只显示 `1–N / N` 状态，不显示不可用按钮。

### 3.4 统一结果项

新增共享结果项 `VideoSearchResultItem`，首页浮层和播放器搜索态都直接使用。字段顺序固定为：

1. 16:9 缩略图；
2. 影片文件名；
3. 相对路径；
4. 标签、演员系统标签和评分；
5. 备注（存在时）；
6. 非标题字段的匹配原因，最多显示 2 条，其余显示 `+N`。

结果项的主按钮语义始终是“打开并播放该影片”。搜索态不要复用带大量管理操作的 `PlaylistItemCard`，否则首页与播放器仍不是同一结果项。管理菜单、完成状态、重复组元数据等保留在普通播放列表态，不进入统一搜索卡片。

可以用 CSS 在窄侧栏中缩小缩略图和字号，但 DOM 结构、字段、点击目标和无障碍名称必须一致。建议只通过容器类控制响应式布局，不给组件增加首页/播放器两套行为分支。

### 3.5 统一范围提示

输入框下方或结果面板头部始终保留一行搜索摘要：

```text
范围：追番 · 1,248 部影片    找到 36 个结果
```

建议数据模型：

```ts
type VideoSearchScope = {
  key: HomeMediaMode;
  label: string;      // “全部影片”“追番”“特殊影片”
  totalCount: number;
};
```

展示规则：

- 空查询：显示 `范围：{label} · {totalCount} 部影片`。
- 搜索中：显示范围，结果区域显示 `正在搜索…`。
- 完成：显示 `找到 {resultCount} 个结果`。
- 无结果：显示 `在“{scope.label}”的 {scope.totalCount} 部影片中没有找到…`。
- 输入框右侧的紧凑数字可保留，但它只是摘要，不能替代范围提示。

`aria-live="polite"` 只放在结果状态文本上，避免范围标签和每个结果重渲染时重复播报。

### 3.6 统一提交、键盘和焦点

两个入口都遵循以下协议：

| 操作 | 统一行为 |
| --- | --- |
| 输入 | 即时搜索，页码重置为 1；IME composition 期间不提交或导航 |
| ArrowDown / ArrowUp | 在当前页可见结果中循环移动活动项 |
| Home / End | 输入框拥有活动项时跳到当前页第一项/最后一项；没有活动项时保留浏览器的文本光标语义 |
| Enter | 打开活动项；没有活动项时打开当前页第一项；pending 或无结果时不动作 |
| Escape | 查询非空时清空查询并保持输入框焦点；查询为空时让输入框失焦 |
| Tab / Shift+Tab | 正常离开控件，不截获 |
| 点击结果 | 与 Enter 调用同一个 `onOpenResult(videoId)` |
| 点击清空 | 清空查询、搜索页回到 1，并把焦点还给输入框 |
| 点击外部 | 首页浮层关闭但不清空查询；重新聚焦时恢复同一页结果 |

首页和播放器都使用 combobox + listbox 模式：输入框持有 DOM 焦点，结果项通过 `aria-activedescendant` 表达活动项。不要把 Enter 后的焦点移到结果卡片，也不要再保留播放器“多结果时仅聚焦第一张卡片”的特殊逻辑。

翻页后活动项重置为当前页第一项；若翻页来自鼠标点击，可设为 `-1`，随后 Enter 仍打开当前页第一项。活动索引只对应当前页，不能使用全局结果下标。

### 3.7 统一打开行为

新增唯一入口：

```ts
const openVideoSearchResult = useCallback((videoId: string) => {
  selectVideo(videoId, {
    syncSeriesMode: false,
    keepDuplicatePlaylist: true,
    keepVersionPlaylist: true,
    keepRatingPlaylist: true,
  });
}, [selectVideo]);
```

该回调供首页和播放器共同使用。行为契约：

- 导航到 player route 并自动播放；
- 保留 `videoSearchQuery` 和 `searchPage`；
- 不因打开结果改变搜索前保存的播放列表上下文；
- 不根据调用入口选择不同打开参数；
- 当前结果即使已经在播放，点击仍视为幂等操作，可不重复重载；共享组件应传入 `currentVideoId` 并禁用无意义的二次打开，或由回调短路，两处保持一致。

如果实现中发现三个 `keep*` 参数仍会遗漏未来新增的列表上下文，建议给 `useVideoSelectionController` 增加单一的 `preservePlaylistContext?: boolean`，内部统一跳过所有播放列表上下文重置。不要在两个调用点继续复制越来越长的参数组合。

## 4. 建议架构

### 4.1 状态归属

搜索业务状态继续由 `App.tsx` 持有，以确保首页切换到播放器时会话不中断；交互态由共享搜索视图组件持有。

```ts
// App 级业务状态
videoSearchQuery: string
videoSearchPage: number

// 从业务状态派生
videoSearchScope: VideoSearchScope
videoSearchResult: ReturnType<typeof useLibrarySearch>
pagedVideoSearchResults: VideoSearchResultViewModel[]
isVideoSearchActive: boolean

// VideoSearchView 内部交互态
isFocused: boolean
activeIndex: number
isComposingRef: Ref<boolean>
```

不要把 `loading` 作为 effect 的可跳过终态；继续依赖 `useLibrarySearch` 的 request id 丢弃旧结果。查询或范围更新必须发起或接管新请求。

### 4.2 数据流

```text
homeMediaMode + modeFilteredVideos + metadata stores
                      │
                      ▼
              search records / worker
                      │
videoSearchQuery ─────┼──► useLibrarySearch
                      │          │
                      │          ▼
                      │   ordered ids + matches
                      │          │
videoSearchPage ──────┴──► paginate + project view models
                                 │
                      ┌──────────┴──────────┐
                      ▼                     ▼
             首页 VideoSearchView   播放器 VideoSearchView
                      └──────────┬──────────┘
                                 ▼
                     openVideoSearchResult(videoId)
```

搜索记录的构建范围也必须改成 `modeFilteredVideos`。`videoActorSearchMetadata` 和 `PlaylistSearchRecord[]` 不应再从 `playlistScopeVideos` 派生，否则展示范围虽然改了，索引仍会漏掉被当前播放列表上下文排除的影片。

### 4.3 新增模块建议

#### `src/videoSearchModel.ts`

放置不依赖 React 的纯函数和类型：

- `VIDEO_SEARCH_PAGE_SIZE`；
- `VideoSearchScope`；
- `VideoSearchResultViewModel`；
- `createVideoSearchScope(mode, label, videos)`；
- `createVideoSearchPagination(total, page)`；
- `paginateVideoSearchResults(videos, page)`；
- 必要时放置页面 clamp 和结果范围标签格式化。

纯函数便于沿用当前 `node --test` + `importTsModule` 的测试方式。

#### `src/VideoSearchView.tsx`

共享输入框、摘要、结果列表、空态、pending、分页和键盘协议。建议接口：

```ts
type VideoSearchViewProps = {
  className?: string;
  currentVideoId: string | null;
  isPending: boolean;
  isPopup?: boolean;
  isVisible: boolean;
  page: number;
  pageCount: number;
  query: string;
  resultCount: number;
  results: readonly VideoSearchResultViewModel[];
  scope: VideoSearchScope;
  playlistThumbnailStore: PlaylistThumbnailStore;
  onChangeQuery: (query: string) => void;
  onClear: () => void;
  onOpenResult: (videoId: string) => void;
  onRequestPage: (page: number) => void;
  onThumbnailError: (videoId: string) => void;
};
```

`isPopup` 只控制容器定位、聚焦/失焦后的可见性，不得改变结果、键盘、分页或打开语义。`isVisible` 用于播放器面板在无查询时只显示输入框、隐藏结果区。

#### `src/VideoSearchResultItem.tsx`

从 `HomeSearchResultItem` 提取缩略图订阅、字段渲染和匹配原因。`HomeSearchMatchReasons` 与 `PlaylistItemCard` 中的 `SearchMatchReasons` 合并到这里或再提取为 `VideoSearchMatchReasons`。

组件只接收完整 view model，不要在首页和播放器分别组装 tags/actors/rating/comment，从而避免字段再次漂移。

#### `src/VideoSearchPagination.tsx`

搜索专用轻量分页：上一页、`start-end / total · 第 page/pageCount 页`、下一页。首页浮层和播放器完全复用。不要直接复用 `PlaylistPagination`，后者含跳页输入、前后 5 页和每页数量选择，会把普通播放列表偏好重新带入搜索会话。

若产品希望支持任意页跳转，可在共享搜索分页中一次性加入，两个入口必须同时出现。

### 4.4 现有组件调整

#### `src/App.tsx`

最小但完整的调整顺序：

1. 将 `playlistSearchQuery` 重命名为 `videoSearchQuery`，或至少先保证它只代表文本查询。
2. 新增 `videoSearchPage`，查询或 `homeMediaMode` 变化时重置到 1。
3. 搜索索引输入从 `playlistScopeVideos` 改为 `modeFilteredVideos`。
4. 保留 `playlistScopeVideos` 作为非搜索态数据。
5. 定义：

   ```ts
   const displayedPlaylistVideos = isVideoSearchActive
     ? videoSearchResult.videos
     : playlistScopeVideos;
   ```

   普通播放列表分页只作用于非搜索态；搜索态使用 `pagedVideoSearchResults`。
6. 构造一次 `VideoSearchResultViewModel[]`，同时传给两个入口。
7. 删除 `homeSearchResultVideos = visibleVideos.slice(0, 8)`。
8. 删除 `changeHomeSearch()` 中的 `resetHomeSearchScope()`，并移除 `onFocusHomeSearch`。
9. `openTagPlaylist()` 不再写搜索 query。
10. 新增统一 `openVideoSearchResult()`，首页与播放器共同传入。
11. 搜索 tab 的身份判定优先于重复/版本/评分等隐藏的浏览上下文；搜索 tab 只保存 query/page，不覆盖搜索前的浏览 tab 快照。

注意：当前变量 `visibleVideos` 同时承担“搜索结果”和“播放队列”语义。建议在本次改动中至少拆成：

- `searchResultVideos`；
- `displayedPlaylistVideos`；
- `playbackQueueVideos`。

播放队列是否随搜索结果变化应保持现有行为：查询激活时，上一部/下一部和自动连播继续以搜索结果为队列；查询清空后恢复普通上下文队列。

#### `src/PlayerTopBar.tsx`

- 删除本地 `HomeSearchResult` 类型、`HomeSearchResultItem`、`HomeSearchMatchReasons` 和整套独立键盘逻辑。
- 首页分支改为渲染 `VideoSearchView isPopup`。
- 保留顶部最大宽度 1150px 和当前浮层不受父容器裁切的布局要求。
- 首页结果浮层应包含共享范围摘要和共享分页。

#### `src/PlayerSearchInput.tsx`

该组件不应继续存在为另一套搜索协议。建议删除，由 `PlaylistPanel` 直接渲染共享 `VideoSearchView`。如果为了渐进迁移暂时保留，只能作为对 `VideoSearchView` 的无状态薄包装，不能保留独立 onSubmit/Escape 逻辑。

#### `src/PlaylistPanel.tsx`

- 查询为空：维持现有 `PlaylistVideoList + PlaylistPagination`。
- 查询非空：渲染共享 `VideoSearchView` 的 inline 结果区，不渲染普通 `PlaylistVideoList` 和 `PlaylistPagination`。
- 删除当前 `onSubmit` 中“单结果直接打开、多结果聚焦第一张卡片”的分支。
- 搜索结果打开统一调用 `onOpenVideoSearchResult`。

#### `src/PlaylistItemCard.tsx`

- 保留普通播放列表用途。
- 将通用匹配原因组件移出，避免与共享结果项重复实现。
- 搜索态不再依赖此组件，因此 `searchMatch/searchTerms` 可在确认无其他调用后移除；若标签组合列表仍需要标题高亮，则保留到后续清理，不扩大本次修改。

#### `src/styles.css`

- 新建统一 `.video-search-*` 命名空间。
- 合并 `.home-top-search-*` 与 `.player-search-*` 的输入框、动作、loading、结果项和亮色主题规则。
- 只保留首页浮层定位和播放器 inline 容器布局的少量 surface 规则。
- 同时覆盖 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- 结果区域继续使用项目自定义滚动条，不暴露原生默认滚动条。
- 窄播放器侧栏使用响应式 grid，例如缩略图降到 112–144px；不得删除路径、标签、评分或匹配原因来制造另一种结果项。

## 5. 搜索前上下文的保存与恢复

推荐把文本搜索视为覆盖在普通播放列表上下文之上的临时会话，而不是通过一组 `setX(false)` 破坏上下文。

### 5.1 状态转换

```text
空查询 + 普通列表上下文 A
  └─ 输入首个有效字符 → 保存 A 的 page/scroll，仅激活搜索
       ├─ 输入变化/翻页/打开结果 → 保持 A 不变
       └─ 清空查询 → 恢复 A 的 page/scroll
```

可以新增：

```ts
type PlaylistBrowseSnapshot = {
  page: number;
  scrollTop: number;
};

const searchReturnSnapshotRef = useRef<PlaylistBrowseSnapshot | null>(null);
```

收藏、系列、标签等状态本身无需复制，因为搜索期间不再修改它们；只需保存普通播放列表页码和滚动位置。首次从空查询进入非空查询时保存，连续输入不能覆盖。清空后双 `requestAnimationFrame` 恢复滚动，与现有 archive tab 恢复方式一致。

从首页开始搜索时没有可见的播放器侧栏，但仍可保存当前普通列表页码；打开结果后清空搜索，应回到此前上下文，而不是强制“全部片库第一页”。

### 5.2 搜索 tab

现有 `PlaylistArchiveTabState` 可以继续保留“搜索”tab，但需要避免把隐藏的浏览上下文伪装成搜索范围：

- 搜索 tab label：`搜索 · {query}`；
- 搜索 tab 保存 `query`、`searchPage`；
- 关闭搜索 tab 等价于清空查询并恢复进入搜索前的 active tab；
- 普通 library/favorites/tag/... tab 在搜索期间不被搜索页码和滚动覆盖；
- 激活历史搜索 tab 时，恢复 query 和 searchPage，并按当前媒体模式重新计算结果，不缓存过期结果 id。

如果本轮实现 archive tab 的交互成本过高，最低可接受方案是查询非空时不更新普通 tab，只显示临时 search tab；但不能继续让 query 同时写入 favorites/duplicate 等 tab。

## 6. 异步与性能约束

### 6.1 延续现有 worker 模型

`useLibrarySearch` 已经具备：

- 首次激活时懒加载 worker；
- request id 丢弃旧查询结果；
- worker 不可用时动态导入并在主线程降级；
- 搜索记录身份缓存。

本需求无需替换这些能力。实现时重点避免以下回退：

- 不要因首页和播放器各渲染一个共享组件而各自调用一次 `useLibrarySearch`；hook 只在 `App.tsx` 调用一次。
- view model 只构建当前搜索页 8 条，不要为全部搜索结果创建缩略图订阅或 blob URL。
- `PlaylistSearchRecord[]` 仅在查询激活时构建的优化继续保留。
- 范围变为 `modeFilteredVideos` 后，确认 records 和 videos 使用同一集合身份。
- deferred query 与 worker result query 不一致时继续显示 pending，不能短暂显示旧查询结果。

### 6.2 缩略图

共享结果项继续使用 `PlaylistThumbnailStore` 的按 video id 订阅方式。只渲染当前页，因此最多产生 8 个订阅。缩略图失败统一调用现有失败标记回调；首页和播放器不要分别维护失败状态。

## 7. 无障碍细节

1. 输入框使用 `role="combobox"`、`aria-autocomplete="list"`、`aria-controls`、`aria-expanded`、`aria-activedescendant`、`aria-busy`。
2. 首页和播放器的 DOM id 前缀通过 `useId()` 生成，避免两个视图短暂同时存在时冲突。
3. 结果容器使用 `role="listbox"`，结果按钮使用 `role="option"` 和 `aria-selected`。
4. 结果项保持 `tabIndex={-1}`，焦点留在输入框。
5. active item 改变后使用 `scrollIntoView({ block: "nearest" })`，只滚动结果容器。
6. IME 期间忽略 Enter、Escape 和导航键，同时兼容 `event.nativeEvent.isComposing`、本地 composing ref 和 `event.key === "Process"`。
7. pending 和结果数使用一个 `aria-live="polite"` 区域，避免重复播报。
8. 清空按钮必须有 `aria-label="清空搜索"`；分页按钮必须包含目标页含义。

## 8. 分阶段实现步骤

### 阶段 1：建立纯模型与单一数据源

涉及：`src/videoSearchModel.ts`、`src/App.tsx`、`tests/video-search-model.test.mjs`。

1. 新增 scope、分页和 view model 类型/纯函数。
2. 拆分 `videoSearchQuery` 与 `tagPlaylistSelection`。
3. 搜索范围和 records 切换到 `modeFilteredVideos`。
4. 新增 `videoSearchPage` 和当前页结果派生。
5. 先保持旧 UI 接口可编译，用 adapter 把统一模型传给旧入口。

验收点：两个入口收到的 `scope/resultCount/currentPageResults` 引用同一模型；收藏或系列上下文不再改变同一关键词的结果数。

### 阶段 2：提取共享结果项与结果面板

涉及：`src/VideoSearchResultItem.tsx`、`src/VideoSearchPagination.tsx`、`src/VideoSearchView.tsx`、`src/PlayerTopBar.tsx`、`src/PlaylistPanel.tsx`。

1. 从首页提取缩略图和结果字段。
2. 合并匹配原因组件。
3. 实现共享输入、摘要、状态、listbox、分页和键盘逻辑。
4. 首页替换为 popup surface。
5. 播放器查询非空时替换为 inline surface；查询为空仍显示普通播放列表。
6. 删除播放器独立提交逻辑。

验收点：同一页在两个入口显示相同 8 个 id、相同字段、相同顺序；Enter 和点击调用同一回调。

### 阶段 3：上下文恢复与搜索 tab

涉及：`src/App.tsx` 及现有 archive tab 状态。

1. 输入首字符时捕获普通列表 page/scroll。
2. 清空或关闭 search tab 时恢复。
3. 搜索期间避免覆盖普通 tab 快照。
4. 历史搜索 tab 恢复 query/searchPage，但结果按当前范围重新计算。

验收点：从收藏第 3 页开始搜索、打开结果、再清空，能够回到收藏第 3 页原滚动位置。

### 阶段 4：样式合并与清理

涉及：`src/styles.css`、`src/PlayerSearchInput.tsx`、可能的旧 props/types。

1. 引入 `.video-search-*` 共享样式。
2. 覆盖深色、两套亮色选择器、窄侧栏和移动端。
3. 删除无引用的 `.home-top-search-*` / `.player-search-*` 规则。
4. 删除或变薄 `PlayerSearchInput.tsx`。
5. 清理 `PlayerTopBarProps` 中旧 home search props 和重复类型。

验收点：不存在两套业务键盘处理函数、两套结果项或两套搜索分页。

## 9. 测试方案

实现阶段应优先运行最小范围测试，不默认执行全量测试。

### 9.1 纯函数测试

新增 `tests/video-search-model.test.mjs`：

- 0、1、8、9、17 条结果的页数、页边界和标签；
- page 超界 clamp；
- 查询或 scope key 变化后回到第一页；
- scope 标签和数量来自媒体模式集合；
- 当前页 id 顺序稳定。

继续扩展 `tests/playlist-search.test.mjs` 或 `tests/library-search-index.test.mjs`：

- 相同 query 在首页/播放器 adapter 下得到相同 ids；
- 收藏/系列等 browse context 不参与搜索 scope；
- 追番、特殊、全部模式之间不会串结果；
- 繁简、OR、排除标签、评分条件行为不回退。

建议命令：

```powershell
node --test tests/video-search-model.test.mjs tests/playlist-search.test.mjs tests/library-search-index.test.mjs
```

### 9.2 静态契约测试

可增加一个小型源码契约测试，防止重新分叉：

- `PlayerTopBar.tsx` 和 `PlaylistPanel.tsx` 都引用 `VideoSearchView`；
- 不再定义 `HomeSearchResultItem`；
- `PlayerSearchInput.tsx` 被删除或只包装共享组件；
- 搜索 records 使用 `modeFilteredVideos`，不是 `playlistScopeVideos`；
- `openTagPlaylist` 不写 `videoSearchQuery`。

### 9.3 手工交互检查清单

只有用户明确要求浏览器验证时再打开浏览器；默认完成静态自检和最小测试即可。需要手工检查时覆盖：

1. 首页输入 9 条以上结果的关键词，翻到第 2 页，Enter 打开第 2 页第一项；播放器仍显示第 2 页。
2. 首页用上下键选中非第一项并 Enter，打开项与高亮项一致。
3. 播放器执行同样操作，结果一致。
4. 中文输入法 composition 过程中按 Enter 不误开影片。
5. Escape 第一次清空，第二次失焦。
6. 从收藏、系列、标签、重复、版本和评分列表分别进入搜索，结果数只取决于媒体模式。
7. 清空后分别恢复原列表、页码和滚动位置。
8. 切换追番/特殊/全部后，范围标签、总数和结果同步更新，页码回 1。
9. pending 期间不打开旧结果；快速连续输入不会闪回旧查询。
10. 深色、`.app-shell.theme-light` 和 `:root[data-theme="light"]` 均可读，窄侧栏无横向溢出。

## 10. 迁移风险与防护

### 风险 A：搜索范围看似改了，索引记录仍是旧范围

防护：`useLibrarySearch(videos, records, query)` 的 `videos` 和 `records` 必须都从 `modeFilteredVideos` 构建，并以测试断言 id 集合一致。

### 风险 B：搜索 query 仍被标签列表复用

防护：以 `videoSearchQuery.trim()` 作为唯一 `isVideoSearchActive` 来源；任何非文本列表不得写该状态。

### 风险 C：打开结果破坏搜索前上下文

防护：所有入口只调用 `openVideoSearchResult`；优先采用 `preservePlaylistContext` 单参数，避免遗漏后续新增上下文。

### 风险 D：两个 surface 又产生键盘差异

防护：键盘处理只能存在于 `VideoSearchView`，调用方不再传 `onSubmit` 或自行处理 Arrow/Enter/Escape。

### 风险 E：共享页码与普通播放列表页码互相污染

防护：明确使用 `videoSearchPage` 与 `playlistPage` 两个状态；不要复用 `visiblePlaylistPage` 作为搜索页。

### 风险 F：播放器侧栏变窄后结果字段被裁切

防护：允许布局变紧凑，但字段语义不删减；检查 `min-width: 0`、文本省略、换行、行高和纵向裁切，自定义结果容器内部滚动。

### 风险 G：`visibleVideos` 改名导致播放队列行为变化

防护：显式定义 `displayedPlaylistVideos` 和 `playbackQueueVideos`，用测试锁定查询激活时自动连播基于搜索结果、清空后基于普通上下文。

## 11. 完成定义

满足以下条件才算完成：

- 两个入口对同一媒体模式、同一 query 显示相同总数、相同分页和相同当前页 ids。
- 两个入口直接复用同一输入/结果/分页组件，不只是在视觉上仿制。
- 搜索范围仅由当前媒体模式决定，范围提示可见且准确。
- Enter、Escape、方向键、点击和 IME 行为完全一致。
- 打开结果统一走一个回调，首页到播放器的搜索会话不中断。
- 清空搜索恢复搜索前的普通播放列表上下文。
- 标签组合列表不再占用文本 query。
- 旧的首页结果项、播放器独立提交逻辑和重复 CSS 已清理。
- 最小相关测试通过，TypeScript 静态检查无新增错误。

## 12. Luna 实施边界

实现时按上述四个阶段逐步提交，优先保证每阶段可编译。除本文列出的文件和为测试新增的文件外，不要主动重构其他页面或搜索。若现有 archive tab 结构使“恢复原 tab”必须显著扩张修改范围，应先完成统一 scope、结果、分页、键盘和打开行为，再以独立提交完成 tab 恢复；不要用重新引入 `resetHomeSearchScope()` 的方式规避该问题。
