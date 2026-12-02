# 书架（原「看图」）重做 · 设计稿

> 配套静态预览：`docs/design/photo-shelf-redesign.html`（双击打开；右上工具条切主题、宽度、视图）。
> 本轮只出稿：`src/` 里一行产品代码都不动。

## 0. 一句话

首屏从「一个文件管理器 + 一排操作按钮」变成「一个书架」：最上面说清存量（多少部、多少话、多少张），中间是「继续读」，下面是封面墙；路径、大小、标签编辑、库维护这类资料性内容从卡片表面退到右键菜单和右侧管理抽屉；系列与章节位置进 URL，刷新和后退都停在原处。

## 1. 怎么用这份稿

- 先看效果：打开 `photo-shelf-redesign.html`，右上角切主题（深/浅）、宽度（1440 / 1024 / 768）、视图（书架 / 空 / 加载 / 无权限 / 系列 / 章节 / 抽屉 / 菜单）。打开「标注」会在每个区域上方浮出它的类名，与本文第 4、8 节一一对应。
- 再对代码：第 8 节是「旧文件旧类名 → 新归宿」的一对一映射；第 9 节是分五步的落地顺序，每步都能单独提交、单独回滚。
- 拍板前请重点看第 10 节的 8 条取舍，尤其是封面 3:4 裁切横图那条。

## 2. 现状：十个问题

| # | 现象 | 证据 | 代价 |
| --- | --- | --- | --- |
| 1 | 首屏是一张控制台，不是书架 | `src/PhotoDashboardSection.tsx:153-192` 的渲染顺序是 工具条 → 搜索行 → 统计 → 两个工具面板 → 书架 header → 网格 | 1440×900 下第一张封面被推到约 420px 之后：要先读一遍按钮才能看到书 |
| 2 | 卡片在说「文件」而不是「书」 | `src/PhotoAlbumCard.tsx:57-96`：路径（57-60）、标签三枚（61-70）、大小+更新时间（71-74）、四个动作按钮（80-96） | 卡高 ≈ 219（16:9 封面）+ 190（文字），一屏装不下几本 |
| 3 | 网格列宽被 390 写死，而且写了两处 | `src/styles.css:3881-3894`（`--photo-album-card-width: 390px` + `flex-wrap`）；`src/PhotoDashboardSection.tsx:122` 用同一个 390 反算列数 | 按公式 `floor((1120+12)/(390+12))`，1440 宽的内容区只有 **2 列**：一次只能看见两本书 |
| 4 | 筛选只有「全部 / 收藏」两档 | `src/PhotoAlbumToolbar.tsx:6`；`src/photoAlbumStorage.ts:91-138` 只认这两个值 | 书架最该有的问题「哪些还没读」根本问不出来 |
| 5 | 导航全靠 `useState`，URL 只有 `#/photos` | `src/appRoute.ts:65`（解析不带参数）、`:103-104`（序列化只写 `#/photos`）；`src/App.tsx:2965`（`photoSeriesId`）、`:787`（`photoAlbumPage`）、`:784`（`photoAlbumFilter`） | 刷新回根；「我在看第 3 话」不能分享；浏览器后退直接退出看书 |
| 6 | 系列层是临时态，没有面包屑 | `src/App.tsx:7412-7425`：一个「全部作品」按钮 + 标题；同时工具条仍写「图集工作台 / 本地相册」（`src/PhotoAlbumToolbar.tsx:42-43`） | 用户不知道自己在第几层，标题还在说另一件事 |
| 7 | 三个名字指同一件事 | 「看图」`src/PlayerTopBar.tsx:194`、「打开看图模式」`src/commandRegistry.ts:287`、「图集工作台 / 本地相册」`src/PhotoAlbumToolbar.tsx:42-43` | 入口叫什么、页面叫什么、命令叫什么，三处各说各的 |
| 8 | 续读能力只长在首页 | `src/App.tsx:2996-3004` + `:8151`（`HomePhotoResumeCard`） | 进了书架还得自己找上次读到哪本 |
| 9 | 设置项占了首屏主位 | `src/PhotoRootStatusCard.tsx`（103 行）把新增/刷新/移除/重新授权摊在首屏；`src/PhotoDashboardSection.tsx:135-151` 还有两个互斥浮层 | 维护动作和阅读动作混在同一视觉层 |
| 10 | 空态不可执行 | `src/PhotoAlbumEmptyState.tsx:21-32` 只分「扫描中 / 没有图集」，把「没加库」「库没授权」「筛选太窄」「搜不到」混成一句，按钮永远是「新增看图媒体库」 | 用户看到「还没有可显示的图集」时不知道下一步该点哪 |

## 3. 新的信息架构

```
书架  #/photos
├─ 页头        书架 · 12 部系列 · 348 话 · 12,480 张              [管理]
├─ 继续读带    横向 3–5 本「第 6 话 · 看到 37 / 180 页」          [继续]
├─ 筛选轨      [全部 348][未读 21][在读 3][已读 324][收藏 12] │ [来源 ▾][标签 ▾][排序 ▾]  [搜索]
├─ 书架网格    系列卡与单本卡混排，1440 下 8 列，一屏 8 本 + 第二行露出
└─ 分页        第 1–12 本 / 共 348 本

系列  #/photos?series=<seriesId>
├─ 面包屑      书架 / 夜行列车
├─ 系列条      夜行列车 · 24 话 · 已读 5 话 · 4,180 张            [继续读第 6 话]
└─ 章节网格    同一套格子，卡换成「话」

章节  #/photos/viewer?album=<albumId>&image=<n>
└─ 现有阅读器（本轮不动）
```

管理抽屉不占路由：它是书架的维护动作，不是一层位置。

## 4. 组件规格

### 4.1 页头 `.photo-shelf-header`

- 左：kicker「LIBRARY」（`--font-data` 11px，字距 .18em，`--color-text-muted`）→ h1「书架」（`--font-reading` 26px，`--color-text-primary`）→ 计数行（13px `--color-text-secondary`）：`12 部系列 · 348 话 · 12,480 张`。
- 右：`[管理]` 次按钮（`.secondary-button`，图标 `SlidersHorizontal`），`aria-haspopup="dialog"`，点击开抽屉。
- 计数口径：**永远是全量**，不随筛选变化；每个 chip 自带自己的计数（见 6.3）。这是「数字不撒谎」的落地方式。
- 高度预算：14 + 34 + 20 + 24（padding）= 约 92px。现状「工具条 + 搜索行 + 统计」约 208px，省一半以上。

### 4.2 继续读带 `.photo-resume-band`

- 数据：`buildPhotoResumeItems(photoAlbums, photoAlbumProgress, 5)`（`src/photoShelf.ts:130-156`，已有函数，第二个参数就是上限）。返回空则**整条不渲染**，不占位、不留白。
- 结构：`.photo-resume-rail` 横向 `scroll-snap-type: x mandatory`，隐藏原生滚动条（沿用项目自定义滚动条样式）；卡 `.photo-resume-card` 宽 268 高 96：左 64×85 的 3:4 封面，右侧四行 —— 书名（14px/1.4，两行截断）、话名（12px muted）、进度文案（12px）、`.photo-resume-meter`（3px 条）。
- 交互：整卡可点 = 续读，走 `openPhotoAlbum(item.album)`（与首页最近在读同一行为，`src/App.tsx:7343-7346`）。右侧「继续」只是视觉锚点，不绑第二个动作 —— 一张卡只有一个意思。
- 带标题行 `.photo-resume-head`：「继续读」+ 右端「全部在读 →」（点了设 `status=reading` 并滚回网格顶部）。
- 只出现在书架根层。系列层由系列条的「继续读第 6 话」承担，不重复出现。

### 4.3 筛选轨 `.photo-shelf-filter-track`

单行不换行（超宽横向滚动），三组分面之间用 `.photo-filter-divider`（1×16，`--color-border-subtle`）。

- **状态分面**（互斥单选，`role="radiogroup"`）：`全部 / 未读 / 在读 / 已读 / 收藏`，每片 `label + 计数`。选中态 `.is-active`：`--color-surface-accent` 底 + `--color-text-primary`。取值 `all | unread | reading | done | favorite` —— 原来的「收藏」筛选并入这里，`photoAlbumFilter` 这个二值 state 删除。
- **来源分面**：未设置时「来源：全部库 ▾」；设置后 chip 自己显示值「来源：写真 2024」，右侧出现独立的 `×`（`.photo-shelf-chip-clear`，`aria-label="清除来源筛选"`）。点 chip 主体展开 `.photo-filter-popover`（列表项带计数）。
- **标签分面**：同上，未设置「标签 ▾」，设置后「标签：夏日 ×」。
- **排序分面**：「排序：最近更新 ▾」「方向：降序 ▾」，选项来自 `photoAlbumSortOptions`（`src/photoAlbumStorage.ts:9-16`）。
- **搜索** `.photo-shelf-search`：左端放大镜 + input（占位「搜书名、话名、路径」）+ 有命中时右侧 `.photo-shelf-search-count`「12 命中」。输入 300ms 防抖只更新本地草稿，回车才提交进 URL 的 `q`（避免每敲一个字压一条历史）。
- 键盘：Tab 遍历 chip；`Enter`/`Space` 切换或展开；`Esc` 收起 popover 且焦点回到 chip。

### 4.4 书架网格与卡片

**网格**（替换 `src/styles.css:3881-3894`）：

```css
.photo-shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--shelf-card-min, 156px), 1fr));
  gap: 20px 16px;
  align-content: start;
}
```

列数不再由 JS 写 `--photo-album-card-width`；JS 只在 ResizeObserver 里按同一公式算列数**给分页用**（见 4.7）。

**卡片**（`.photo-album-card` 骨架保留，内部重写）：

- 封面 `.photo-album-cover`：`aspect-ratio: var(--photo-cover-ratio, 3 / 4)`，`object-fit: cover`。这是本轮最大的视觉变化 —— 16:9 横版读起来像视频缩略图，3:4 竖版才像一本书立在架子上。
- 左上角标 `.photo-book-badge`：系列「12 话」/ 单本「348 张」（替代 `.photo-album-count`，语义更明确）。
- 右上状态 `.photo-book-state`：在读「37%」（`.is-reading`，`--color-action-primary` 描边）/ 已读「✓ 已读」（`.is-done`，`--color-state-success`）。**未读不显示标记** —— 空着就是未读，最安静。
- 悬停或键盘聚焦：封面底部浮出 `.photo-book-hover`（系列「继续读」/ 单本「打开」），卡片整体 `translateY(-2px)`、边框转 `--color-border-strong`。
- 卡内只有两行：
  - `.photo-book-title`：`--font-reading` 14px/1.4，两行 `-webkit-line-clamp` 截断。
  - `.photo-book-line`：12.5px `--color-text-secondary`，单行省略。系列「第 6 话 · 看到 37 / 180 页」；单本「看到 37 / 180 页」；未读「未读 · 348 张」；已读「已读 · 348 张」。
- 卡高：1440 下卡宽 158 → 封面 211 + copy（标题两行 38 + 一行 17 + padding 20）≈ 291。首屏能看到 8 本整，第二行露出上半。
- 系列卡与单本卡**尺寸完全一致**，同一套格子，不再有「系列卡更高」的视觉噪音。

**系列层**（`#/photos?series=X`）复用同一网格，卡换成章节：

- 面包屑 `.photo-shelf-crumbs` 取代 `.photo-series-header`（`src/App.tsx:7412-7425` 整段作废）：`书架 / 夜行列车`，前段是 `<a href="#/photos">`。
- 系列条 `.photo-series-summary`：56×75 封面 + 标题 + 「24 话 · 已读 5 话 · 4,180 张」+ 右端「继续读第 6 话」主按钮。
- 章节卡：同结构，标题 = `chapterTitle`，一行写法「第 6 话 · 看到 37 / 180 页」；角标显示页数「180 张」；已读章节封面加 `.is-read`（`opacity: .62`）—— 已读的卡片不该比在读的更抢眼。
- 系列层不出现继续读带（系列条已经说了「继续读第 6 话」）。

### 4.5 卡片菜单 `.photo-book-menu`

触发三路：卡片右上 `⋯` 按钮（`.photo-book-more`，悬停/聚焦出现，兼作触摸入口）、鼠标右键、`Shift+F10` / 菜单键。

- 定位：`position: fixed` 贴着触发点，越界自动翻转；`z-index` 高于网格、低于抽屉。
- 结构：
  - 只读头区 `.photo-book-menu-head`（不可聚焦）：书名 → 「媒体库 · 相对路径」（`--font-data` 12px）→「348 张 · 412 MB · 3 天前」→ 标签 chips `.photo-book-menu-tags`（最多 6 枚 + 「+N」）。
  - 分隔线。
  - 动作：打开 / 从头开始读 / 收藏（★，显示当前态）/ 编辑标签 / 在文件夹中显示 / 删除…（`.is-danger`，走现有应用内确认弹窗）。
- 键盘：打开后焦点进第一项；`↑↓` 移动、`Enter` 触发、`Esc` 关闭并把焦点还给触发元素、`Tab` 关闭菜单（不把整页 tab 顺序吞进去）。
- 系列卡菜单：打开系列 / 继续读第 6 话 / 收藏 / 编辑标签。**不给「删除系列」** —— 一次删掉 24 话，这个按钮的风险和收益不成比例。

### 4.6 管理抽屉 `.photo-manage-drawer`

右侧抽屉，宽 420（768 下 92vw），`--color-surface-1` 底、左边框 hairline、向左的 `box-shadow`。

- 头 `.photo-manage-head`：h2「书架管理」+ 关闭按钮（`aria-label="关闭管理"`）。
- 三段 `.photo-manage-section`：
  1. **概览**：2×2 `.photo-manage-stat` —— 系列 / 话 / 张数 / 已读话数（口径同页头）。
  2. **标签**：覆盖率条 + top 12 chips；点 chip = 关抽屉 + 设 tag 筛选 + 写 URL。
  3. **看图库**：每库一行 `.photo-root-library-row`（类名原样复用 `src/PhotoRootStatusCard.tsx`），状态点（`is-ready` / `is-needsAccess` / `is-error`）+ label + 路径 + 「重新授权」「移除」；底部「新增看图媒体库」+「刷新全部」。
- 行为：`role="dialog"` `aria-modal="true"`；打开淡入 scrim、焦点进抽屉；`Esc` 关；关闭后焦点回「管理」按钮；抽屉内滚动 `overscroll-behavior: contain`，不出现原生滚动条。

### 4.7 分页

沿用 `PhotoAlbumPagination`（`src/PhotoAlbumPagination.tsx`）。唯一改动：`pageSize = 列数 × 行数`，列数改按 4.4 的公式算 —— `Math.max(2, Math.floor((width + 16) / (156 + 16)))`，行数继续用 `photoAlbumPageRowCount`。`src/App.tsx:3047-3051` 的「旧页首项」换算逻辑保留：列数变化时按旧页首项落到新页，不跳页。

### 4.8 五种态

| 态 | 标题 | 说明 | 主按钮 | 次按钮 |
| --- | --- | --- | --- | --- |
| 从未添加库 | 书架还是空的 | 选一个放写真集或漫画的文件夹：里面的一级目录会变成系列，二级目录或一个 `.zip`/`.cbz` 会把一话。 | 选择文件夹 | 打开管理 |
| 已添加但扫到 0 本 | 这个库没找到图 | 支持 jpg / png / webp / avif / gif / bmp；一话放在根下第二级目录，或一个 `.zip` / `.cbz` 里。 | 重新扫描 | 换个文件夹 |
| 需要重新授权 | 3 个库需要重新授权 | 浏览器重启后要再确认一次访问权限，已读进度和标签都还在。 | 重新授权 | 查看库列表 |
| 搜索无结果 | 没有匹配「猫」的书 | 当前还有 2 个筛选在生效。 | 清除搜索 | 查看全部 |
| 筛选无结果 | 当前筛选下没有书 | 比如「未读 0 本」意味着全读完了。 | 清除筛选 | 看已读 |
| 加载中 | —（骨架 6 张卡，`aria-busy`） | 有真实进度才写「正在扫描 2 / 3 个库」，没有就只说「正在扫描」。 | — | 取消（仅当扫描可中断） |

「取消」按钮的前提是现有扫描真能中断；不能中断就不给按钮，不放一个点了没反应的控件。

## 5. 三层导航与 URL 契约

### 5.1 路由形状

```
#/photos
#/photos?status=reading&root=<rootId>&sort=name&dir=asc&q=<query>&page=2
#/photos?series=<encodeURIComponent(seriesId)>
#/photos/viewer?album=<albumId>&image=<index>&from=<encodeURIComponent(上一层 hash)>
```

「章节层」沿用现有 `photoViewer` 路由，不新增路由类型。

### 5.2 参数表

| 参数 | 取值 | 默认 | 省略规则 | 非法值回退 |
| --- | --- | --- | --- | --- |
| `status` | `all` `unread` `reading` `done` `favorite` | `all` | 等于默认则省略 | 未知值按 `all` |
| `root` | rootId | 全部库 | 空则省略 | 指向不存在的库 → 忽略该参数 |
| `tag` | 归一化后的 tag key | 无 | 空则省略 | 指向不存在的 tag → 忽略 |
| `sort` | `updated` `folderModified` `name` `count` | `updated` | 等于默认则省略 | 未知值按 `updated` |
| `dir` | `asc` `desc` | `desc` | 等于默认则省略 | 未知值按 `desc` |
| `q` | 搜索词（trim 后） | 空 | 空则省略 | 原样保留，交由匹配函数处理 |
| `page` | 正整数 | `1` | 等于 1 则省略 | 越界收敛到 `pageCount`（`src/App.tsx:3044` 已有 clamp） |
| `series` | seriesId（`encodeURIComponent`） | 无 | 空则省略 | 指向不存在的系列 → 回退书架根，保留其余参数 |

### 5.3 序列化规则

- 参数顺序固定：`status, root, tag, sort, dir, q, page, series`，便于人工比对与 diff。
- 统一用 `URLSearchParams`。`|` 和中文会被百分号编码，`series` 值形如 `...%7Cseries%3A...`，可读性一般但唯一稳定；要人眼友好得另立 slug，本轮不做。
- 历史栈策略：筛选 / 排序 / 搜索 / 翻页用 `replace: true`（不污染历史）；进系列、进阅读器用 push（后退能回去）。
- 落点：`src/appRoute.ts:14-31` 的 `photos` 分支加字段，`:65` 解析，`:103-104` 序列化。

### 5.4 面包屑与「阅读器不动」的边界

- 面包屑到系列层为止：`书架 / 夜行列车`。
- 第三段「话名」按 `docs/agents/ui.md` 的沉浸规则**不在阅读器内显示**（阅读页顶部不显示图集名/路径）。话名这一层由三样东西承载：URL（`?album=&image=`）、浏览器前进后退、退出后回到 `#/photos?series=`。
- 因此预览里的「章节层」样张只是 URL 层的示例条（三段面包屑的**样式样张**），不代表阅读器要加顶栏。阅读器的手势、控件、布局本轮一律不动。
- 迁移期不需要重定向表：旧的 `#/photos`（无参数）等价于 `status=all`。

## 6. 状态口径：未读 / 在读 / 已读

新增 `src/photoShelfState.ts`（纯函数、不依赖 React、不 import 任何 UI），作为**唯一判定处**（AGENTS：同一判定只写一份）。

```ts
export type PhotoShelfStatus = "all" | "unread" | "reading" | "done" | "favorite";
export type PhotoReadState = "unread" | "reading" | "done";

// 单本：completed 优先，其次看有没有进度
export function describePhotoReadState(
  progress: PhotoAlbumProgress | undefined,
  imageCount: number,
): PhotoReadState;

// 系列：全部读完 → done；有一章有进度 → reading；否则 unread
export function describePhotoSeriesReadState(
  chapters: PhotoAlbum[],
  progressById: Record<string, PhotoAlbumProgress>,
): { state: PhotoReadState; readChapters: number; totalChapters: number };

// 分面匹配：收藏是正交维度，不参与读状态
export function matchesPhotoShelfStatus(
  state: PhotoReadState,
  isFavorite: boolean,
  status: PhotoShelfStatus,
): boolean;
```

### 6.1 单本口径（裁决表）

| 情况 | 判定 | 依据 |
| --- | --- | --- |
| `progress.completed === true` | `done` | 阅读器读完会写 `completed` |
| `imageIndex > 0` 且未 completed | `reading` | 与 `buildPhotoResumeItems` 的入选条件一致（`src/photoShelf.ts:130-156` 跳过 `!completed && imageIndex <= 0`），两者互为补集 |
| 无进度记录，或 `imageIndex === 0` 且未完成 | `unread` | 同上 |
| `imageCount === 0`（空目录 / 坏包） | `unread`，且卡上不给「继续读」 | 空包只写 `scanIssues`，不进进度 |

### 6.2 系列口径

| 章节情况 | 系列状态 |
| --- | --- |
| 全部 `completed` | `done` |
| 至少一章 `completed` 或 `imageIndex > 0` | `reading` |
| 一章都没有进度 | `unread` |

### 6.3 筛选与计数

- 页头计数：全量，不随筛选变。
- 状态 chip 的计数：在全量上按状态算（不含 root / tag / q 的过滤）—— 「未读 21」应该是「库里还有 21 本没读」，不是「当前搜索结果里 21 本」。
- 来源 / 标签 chip 的计数：在当前其余分面生效的前提下算，也就是「互斥组合下真实可选的数量」。这条最容易偷懒成「永远显示全量」，实现时要单独写测试。
- 网格结果数不另写：分页左侧的「第 1–12 本 / 共 348 本」已经在说了。

## 7. 视觉规格

### 7.1 网格与三档宽度

| 视口 | 内容区（视口 − 64） | 列数 | 卡宽 | 封面高 | 卡高 | 一屏可见 |
| --- | --- | --- | --- | --- | --- | --- |
| 1440 | 1376 | 8 | 158 | 211 | ~291 | 8 本整 + 第二行露出 |
| 1024 | 960 | 5 | 179 | 239 | ~319 | 5 本整 + 第二行露出 |
| 768 | 704 | 4 | 164 | 219 | ~299 | 8 本（两行） |

列数公式 `floor((内容宽 + 16) / (156 + 16))`；`--shelf-card-min: 156px`；`gap: 20px 16px`。封面 `aspect-ratio: 3 / 4`。

### 7.2 token 映射（不新增颜色）

| 元素 | token |
| --- | --- |
| 页头 h1 | `--color-text-primary` / `--font-reading` 26px |
| kicker | `--color-text-muted` / `--font-data` 11px / letter-spacing .18em |
| 计数行 | `--color-text-secondary` 13px |
| chip | 底 `--color-surface-2`、边 `--color-border-subtle`、字 `--color-text-secondary`；选中 `--color-surface-accent` + `--color-text-primary` |
| chip 计数 | `--color-text-muted` / `--font-data` |
| 卡片 | 底 `--color-surface-2`、边 `--color-border-hairline`、圆角 `--radius-panel` |
| 封面底 | `--color-media-stage` |
| 书名 | `--color-text-primary` / `--font-reading` 14px |
| 一行进度 | `--color-text-secondary` 12.5px |
| 角标 | `rgba(17, 24, 32, .72)` 底 + `--color-text-primary`（与现有 `.photo-album-count` 同款） |
| 在读态 | `--color-action-primary` |
| 已读态 | `--color-state-success` |
| 收藏 | `--color-favorite` |
| 菜单危险项 | `--color-state-danger` |
| 抽屉底 | `--color-surface-1`，分隔 `--color-border-hairline` |
| 继续读进度条 | `--color-action-primary`（槽 `--color-surface-3`） |

### 7.3 深浅主题

每个新类都要有成对规则，照 `src/styles.css` 现有写法双写：`.app-shell.theme-light .xxx` 与 `:root[data-theme="light"] .xxx`。预览 HTML 里所有区域两种主题都跑过。

### 7.4 动效与可访问性

- 卡片悬停 120ms `translateY(-2px)`；抽屉 180ms `translateX`；chip 切换零动效（防抖）。
- `prefers-reduced-motion: reduce` 关掉所有位移，只留颜色变化。
- 焦点环 `--color-focus-ring` 2px、offset 2px；网格支持 `↑↓←→` roving tabindex 移动焦点，`Enter` 打开。
- 容器 `role="list"`、卡 `role="listitem"`；每张卡给完整 `aria-label`：「傀儡之国的爱丽丝，12 话，在读，第 6 话看到 37 / 180 页」。

## 8. 与现有实现的映射表

| 现有（文件:行 / 类名） | 新归宿 | 动作 |
| --- | --- | --- |
| `src/PhotoDashboardSection.tsx:153-192` `.photo-dashboard` | `.photo-shelf` | 容器重写，顺序改为 页头 → 继续读 → 筛选轨 → 网格 → 分页 |
| `src/PhotoAlbumToolbar.tsx:40-45` `.photo-toolbar`、kicker「图集工作台」、h2「本地相册」 | `.photo-shelf-header`（kicker 改「LIBRARY」，h1 改「书架」） | 组件改名 `PhotoShelfHeader.tsx` |
| `.playlist-filter`（`src/PhotoAlbumToolbar.tsx:47-62`，全部/收藏） | 状态分面 `.photo-shelf-chip`，新增未读/在读/已读 | 二值筛选升成五档 |
| `ControlSelect` 排序/顺序（`:63-78`） | 排序 chip + `.photo-filter-popover` | 组件保留，外观换成 chip |
| 随机一本 / 刷新（`:79-86`） | 移入管理抽屉；「随机一本」仍留在命令面板 `photos.random`（`src/commandRegistry.ts:759`） | 首屏不再放 |
| `src/PhotoAlbumSearchRow.tsx`（123 行） | 并进筛选轨右端 `.photo-shelf-search` | 保留输入与提交，结果列表交给网格，命中数写右侧 |
| `src/PhotoAlbumStats.tsx`（30 行） | 页头计数行 `.photo-shelf-counts` + 抽屉概览 `.photo-manage-stat` | 拆两处，口径同源 |
| `src/PhotoTagStats.tsx`（41 行） | 抽屉第 2 段 | 搬移 |
| `src/PhotoRootStatusCard.tsx`（103 行） | 抽屉第 3 段 | 搬移，类名原样复用 |
| `src/PhotoDashboardSection.tsx:135-151` 两个互斥浮层 | `.photo-manage-drawer` 单例 | Esc / scrim 关闭 |
| `src/PhotoAlbumCard.tsx:57-96` 路径、标签、大小、更新时间、四个动作 | `.photo-book-menu` 的头区与动作 | 从卡面移出 |
| `src/PhotoAlbumCard.tsx:40` `.photo-album-count` | `.photo-book-badge` | 语义改名 |
| `src/PhotoSeriesCard.tsx:44-71` `.photo-series-meta`、`.photo-album-path`、`.photo-series-next-hint`、两个按钮 | `.photo-book-line` 一行 + 菜单 | 两卡组件合并为 `PhotoBookCard.tsx`（一个组件，两种 `item`） |
| `src/App.tsx:7412-7425` `.photo-series-header`（「全部作品」按钮） | `.photo-shelf-crumbs` 面包屑 | 整段作废 |
| `src/styles.css:3881-3894` `.photo-album-grid`（flex-wrap + 390） | `.photo-shelf-grid`（grid auto-fill 156） | 整块替换 |
| `src/PhotoDashboardSection.tsx:114-133` ResizeObserver 写 `--photo-album-card-width` | 只算出列数交给分页 | 删掉写宽度的部分 |
| `src/App.tsx:784-786` `photoAlbumFilter: "all" \| "favorites"` | `status: PhotoShelfStatus`（`favorite` 吸收 `favorites`） | `defaultPhotoAlbumPreferences.favoritesOnly` 映射成 `status=favorite` |
| `src/PhotoAlbumToolbar.tsx:6` `PhotoAlbumViewFilter` | `src/photoShelfState.ts` 的 `PhotoShelfStatus` | 类型搬家 |
| `src/photoAlbumStorage.ts:91-138` `getVisiblePhotoAlbums({ filter })` | 参数换 `status`，内部调用 `matchesPhotoShelfStatus` | 禁止复制判定逻辑 |
| `src/appRoute.ts:65` / `:103-104` | 带 query 的解析与序列化 | 见第 5 节 |
| `src/PlayerTopBar.tsx:194` `label: "看图"` | `"书架"` | 图标不变 |
| `src/commandRegistry.ts:287` `title: "打开看图模式"` | `"打开书架"` | keywords 已含 书架/shujia/漫画/manhua，再补 `shelf`、`book`；保留「看图」「kantu」作别名 |
| `src/PhotoAlbumEmptyState.tsx:21-32` | `.photo-shelf-empty`，五种态 | 见 4.8 |

## 9. 落地顺序（五步，每步可独立提交、可单独回滚）

1. **数据层**：新增 `src/photoShelfState.ts` + 单测（三态 × 单本/系列 × 收藏正交）；`getVisiblePhotoAlbums` 增加 `status`。此步 UI 不变，只多出能力。
2. **路由层**：扩展 `src/appRoute.ts` 的 `photos` 分支（解析 / 序列化 / 回退）+ 单测；把 `photoSeriesId`、`photoAlbumFilter`、`photoAlbumPage`、`sortMode`、`sortDirection`、`searchQuery`/`appliedSearchQuery`、`tagFilter` 从 `useState` 改成「从 URL 派生 + setter 写 URL」。此步 UI 仍是旧的，但刷新 / 分享 / 后退已经能留住位置 —— 这一步单独就值一次发版。
3. **网格与卡片**：新增 `.photo-shelf-grid` 与 `PhotoBookCard`，替掉 `.photo-album-grid` 与两张卡组件；封面转 3:4；菜单（含键盘）。视觉变化最大，单独提交便于回滚。
4. **首屏骨架**：页头 + 继续读带 + 筛选轨上线，删旧工具条 / 搜索行 / 统计 / 两个浮层；抽屉接入（内容沿用三个小组件）。
5. **收尾**：命名与命令文案、空态五种、分页列数公式、清理遗留类与死代码，`docs/agents/ui.md` 补「书架」章节与 URL 契约。

每步验收：`node --test` 全量通过，手动走一遍「刷新停在原层 / 后退不被踢出 / 筛选进 URL / 键盘能开菜单」。

## 10. 风险与取舍（开工前要拍板）

1. **卡片变小，预取变多**：一屏从 2 张变 8 张（含第二行 16 张），`usePhotoObjectUrls` 的 `pagedPhotoAlbums` 必须按新 `pageSize` 算，否则封面会「先空后跳」。每页 8–16 张 cover 的 object URL 生命周期要跟着页走，别整库常驻。
2. **3:4 裁切横图**：写真集多数是横构图，`object-fit: cover` 会切掉两侧。三个选项 —— ①`cover` 硬裁（最像书，但可能切掉主体）②`contain` + 模糊底（不切，但卡片会花）③封面保持 16:9、卡片压扁（不像书）。建议 ①，并在预览里放一张 16:9 源图样例对照确认；若不可接受，退回「3:4 框 + 模糊铺底 + contain」。
3. **`src/styles.css` 是 19246 行单文件、CRLF/LF 混合**：删旧类要连浅色覆盖一起删，整文件重写会把 CRLF 统一，触发 `tech-debt-guard-contract.test.mjs` 里按 `\n` 字面量的断言。做法：只做分段 `edit`，不整文件重写；改完跑全量 `node --test`。
4. **URL 与偏好记忆谁说话**：现在筛选 / 排序是持久化偏好（`defaultPhotoAlbumPreferences`）。定规则：**URL 有值以 URL 为准，URL 无值才读偏好**；用户改筛选时同时写 URL（replace）与偏好。否则「分享出去的链接」和「我的默认」会打架。
5. **`series` 进 URL 的值不好看**：`seriesId = <rootId>|series:<系列名>`（`shared/photoBookModel.mjs:100`），编码后是一长串 `%7C`。唯一稳定但人眼不可读；要好看得另立 slug，本轮不做。
6. **右键不是唯一入口**：笔记本触摸板、触屏、纯键盘都要能用，所以必须有 `⋯` 按钮和 `Shift+F10`。
7. **扫描能否取消**：空态 / 加载态若要「取消」，得先确认现有扫描可中断；不可中断就不给按钮，别放假控件。
8. **不给「删除系列」**：一次删 24 话，收益远小于风险。删除单话沿用现有应用内确认弹窗。

## 11. 验收清单

- [ ] 1440 八列、1024 五列、768 四列；1440 首屏 8 本整 + 第二行露出
- [ ] 卡面只有：封面、角标、状态、书名、一行进度
- [ ] 右键 / `⋯` / `Shift+F10` 都能开菜单，`↑↓` / `Enter` / `Esc` / `Tab` 行为符合 4.5
- [ ] 继续读带只在书架根层出现，点整卡即续读
- [ ] 状态 chip 五档可选，选中态与计数正确；来源 / 标签 chip 设置后自带独立 `×`
- [ ] 抽屉三段齐全，`Esc` 与 scrim 都能关，关闭后焦点回「管理」
- [ ] 五种空态都有可执行按钮
- [ ] 深 / 浅主题下无低对比文字，无新增颜色
- [ ] 刷新页面停在原层（含 `series` / `status` / `q` / `sort` / `page`）
- [ ] 阅读器 UI 与交互和改动前完全一致

## 12. 本轮不做

阅读器交互模型（手势 / RTL / 双页 / 预加载 / 连读）不改；不做系列「有更新」标记；不做系列独立详情页（系列是书架内的一个层级，不是新页面）；不做图片级搜索；不做批量标记已读；不做幻灯片与投屏。

## 13. 落地记录（2026-12-02）

设计稿已按 §9 五步全部落进主干，代码是最终口径；文档保留设计理由，与实现有出入时以本节为准。

| 步骤 | 提交 | 落点 |
| --- | --- | --- |
| 1 数据层 | `2d89968` | 新增 `src/photoShelfState.ts`（三态唯一判定）；`src/photoShelf.ts` 增 `buildPhotoShelfView` 与 `sortPhotoShelfItems`，过滤在聚合之后；`src/photoAlbumStorage.ts` 拆出 `matchesPhotoAlbumQuery` / `parsePhotoAlbumQueryTokens` / `parsePhotoAlbumSortMode` / `parsePhotoAlbumSortDirection` |
| 2 路由层 | `5426810` | `src/appRoute.ts` 增 `PhotosRoute` / `defaultPhotosRoute` / `createPhotosRoute` / `serializePhotosRoute`；`src/App.tsx` 里筛选、排序、搜索、页码、层级全部改由 `navigatePhotosRoute` 写进 `#/photos?...` |
| 3 卡片 | `64c2ee3` | 新增 `src/PhotoBookCard.tsx`（一个组件两种 item + 门户菜单）；删除 `PhotoAlbumCard` / `PhotoSeriesCard`；网格换 `.photo-shelf-grid` |
| 4 首屏 | `597b8b7` | 新增 `PhotoShelfSection` / `Header` / `ResumeBand` / `FilterTrack` / `Crumbs` / `ManageDrawer` / `EmptyState`；删除 `PhotoAlbumToolbar` / `Stats` / `SearchRow` / `EmptyState` / `PhotoDashboardSection` |
| 5 收尾 | `597b8b7` | 32 条死样式清掉；顶栏、命令面板、文案与 ARIA 统一成「书架」；`docs/agents/ui.md` 改写 |

### 与设计稿不同的三处

- **4.5 的「在文件夹中显示」没做**：`/api/media-roots/reveal` 只认 `config` 里的媒体库根（`server/playerDataApiPlugin.mjs:1104-1123`），书架媒体库是浏览器选的目录、服务端没有它的路径，放上去必然点完报错。等有服务端可定位的根路径再补，菜单里不留空格。
- **4.3 的筛选轨不横向滚动**：真机上 `overflow-x: auto` 会把 `ControlSelect` 的浮层一起裁掉，改成 `flex-wrap: wrap`，窄视口折成两行。
- **4.8 的空态是六种**：设计稿列了五种，「加载中」单独成一种（骨架屏 + `aria-busy`），因为它不是「没有书」而是「还不知道有没有书」。

### 上线后按真机反馈追加的四条（2026-12-02 晚）

- **4.4 封面不再用原图**：40 张几千万像素的封面一起解码会把主线程拖死，滚动必然掉帧。现在一律走 `src/photoCoverThumbs.ts` 的 `usePhotoCoverThumb`（`createImageBitmap` 缩到 360px + `toBlob` webp），未就绪画占位底、失败才回退原图；`PhotoBookCard` 同时改成 `memo`。滚动容器 `overflow-y` 从 `auto` 改 `scroll`：常驻滚动条，宽度不再来回抖，列数也就不会跟着跳。
- **4.7 的分页换成增量加载 + 可调密度**：一页 40 本既拖慢滚动又让人找不到位置。现在每批 = 当前实际列数 × 固定 3 行，`.photo-shelf-sentinel` 进入视口自动再铺一批，地址里的 `page` 记「铺到第几批」，按钮保留作键盘与兜底；`PhotoAlbumPagination` 与 `.photo-pagination` / `.photo-page-jump` 样式一并删除。密度调的是**列数**（本机偏好 `shelfColumns`，4–10，默认 6，书架管理抽屉的「书架密度」里改，改动即时写回），实际列数 = `min(偏好, 屏宽 ÷ --shelf-card-min 116px)`，由 `PhotoShelfSection` 写进 `--shelf-columns`；密度不进地址，换设备看同一本书密度按各自习惯来。
- **4.3 的分面前缀进 `ControlSelect.prefix`**：前缀原本写在选项 label 里，列表项和触发器都被拖宽、把箭头挤到第二行。现在前缀只在触发器里显示，触发器是三列栅格（前缀 / 值 / 箭头），选项里不重复。
- **4.6 的抽屉不再套壳**：`PhotoTagStats` / `PhotoRootStatusCard` 新增 `variant="embedded"`，自己不再渲染标题与折叠开关，抽屉只给一段小标题 —— 原来靠后代选择器隐藏，真实优先级打不过组件自身规则，于是出现两层标题与错位按钮。
- **4.4 的等高网格换成瀑布流**（对应 §10 风险 2 的最终解）：横图被 3:4 硬裁太伤，改成卡片高度跟着封面原图比例走。封面 `aspect-ratio: var(--photo-cover-ratio, 0.75)`，比例取自 `src/photoCoverThumbs.ts` 解码时量到的 `ratio`（收敛 0.5–1.8）。**分列由 JS 做而不是 CSS 多列**：`column-count` 在追加内容时会整块重新平衡、已画出的卡片集体换位置，滚到底加载时页面剧烈抖动；改成 `PhotoShelfSection` 按估算高度挑最矮的一列追加（`.photo-shelf-column`），并在第一次见到某本书时把比例存成本次会话的快照，之后缩略图陆续解码也不会触发重排。`--shelf-card-min` 随瀑布流从 116px 提到 140px（高度不定之后，卡太窄读不了标题）。

### 待观察

- 一屏 8 本后 `usePhotoObjectUrls` 的封面并发：目前 `pagedPhotoAlbums` 跟页走，滚动翻页时旧页 object URL 会释放；若出现「翻回上一页封面闪一下」，再调分页预取窗口。
- 3:4 封面裁横图的观感（§10 风险 2）：已按「瀑布流 + 原图比例」解决（见上），不再硬裁；剩下要观察的是缩略图量到比例前的那一次重排会不会晃眼，若明显就改成先按批次等比例占位。
