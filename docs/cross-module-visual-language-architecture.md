# 跨模块视觉语言统一：架构设计与实施方案

## 1. 文档目的

本文面向负责实际开发的 5.6 Luna，解决播放器、播放列表、千图成像、影像年轮、演员视图这五个区域像独立产品的问题。目标不是把所有页面涂成同一种颜色，而是建立一套稳定的“私人媒体放映台”视觉骨架：相同的几何、字体、边框、层级和交互状态；专题差异只在确有业务含义的位置出现。

本文是 `docs/style-token-architecture.md` 的后续实施文档。前一份文档中的 token 基座、单一样式入口、创意工坊样式所有权和静态检查已经落地，本次不重复建设，也不推翻已经确定的扁平 archive 方向。

## 2. 结论先行

推荐方向如下：

1. 产品母题统一为“私人媒体放映台”，而不是播放器、档案馆、实验室、森林和演员刊物并列。
2. 全局 UI chrome 使用石墨画布、青灰表面、细边框和青色操作信号；默认卡片不使用渐变、玻璃拟态或外发光。
3. 以 3px 垂直“信号轨”作为唯一的跨模块签名元素。它来自胶片定位标记和播放头，只表达当前对象或当前工作区，不作为装饰到处重复。
4. 琥珀、紫色、人物玫红只作为专题语义色：年轮数据、千图生成内容、演员身份标识。它们不得决定通用按钮、焦点环、面板背景和页面级 hero。
5. 所有操作状态重新归一：可点击/选中/焦点使用青色，警告/评分/收藏使用琥珀，成功使用绿色，危险使用红色。专题色不能替代状态色。
6. 采用按模块迁移、唯一 CSS 所有权、每阶段单独提交的方式实施，不全局替换颜色，不同时重构 React 数据流。

## 3. 当前代码基线

### 3.1 行号提示

问题描述中的 `styles.css:16837` 已随代码演进失效；当前该行是移动端缓存分页规则。后续定位必须使用选择器和文件所有权，不把行号当作稳定接口。

截至本文编写时，关键位置是：

| 视觉域 | 当前入口/选择器 | 主要代码位置 |
| --- | --- | --- |
| 全局 token | `:root`、主题根 | `src/styles/foundations/tokens.css` |
| 播放器顶部工具轨 | `.player-top-rail` | `src/styles.css` 约 1248 行起 |
| 播放列表 | `.playlist-panel`、`.playlist-*`、`.episode-*` | `src/styles.css` 约 9020 行起 |
| 演员旧样式 | `.actor-dashboard`、`.actor-*` | `src/styles.css` 约 14944 行起 |
| 千图成像 | `.mosaic-*` | `src/styles.css` 约 17227 行起 |
| 影像年轮 | `.growth-ring-*`、`.growth-rings-*` | `src/styles.css` 约 17474 行起 |
| 演员 archive 覆盖 | `.actor-archive ...` | `src/styles.css` 约 18474 行起 |

演员旧样式前还有一条跨探索页的关键规则：`.special-view-switch button.active` 使用紫—玫红渐变。它同时影响概览、演员和创意工坊入口，必须由探索页公共壳统一处理；否则即使子页面完成迁移，顶部导航仍会制造“进入另一个产品”的观感。

### 3.2 已有基础，不要重复实现

当前仓库已经具备：

- `src/styles/index.css` 单一入口；
- `src/styles/foundations/tokens.css` 基础 surface、text、action、state、radius token；
- `src/styles/features/creative-workshop.css` 作为已迁移参考模块；
- `scripts/check-style-contract.mjs` 静态所有权检查；
- `primary-button`、`secondary-button`、`ControlSelect`、tag、rating、pagination 等事实上的共享控件。

因此下一步应扩展已有系统，而不是新建第二套 token 或引入 CSS-in-JS、Tailwind、组件库。

### 3.3 样式漂移的源码证据

以下是对当前相关区段的启发式统计，只用于说明治理优先级，不是 CSS AST 精确结果：

| 区域 | 区段行数 | 硬编码颜色出现 | 不同硬编码颜色 | `var()` 使用 | 圆角声明 / 不同值 | 阴影声明 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 播放器顶部工具轨 | 97 | 19 | 17 | 0 | 3 / 3 | 2 |
| 播放列表 | 1863 | 261 | 174 | 40 | 53 / 15 | 15 |
| 演员旧样式 | 637 | 73 | 57 | 12 | 15 / 7 | 4 |
| 千图成像 | 247 | 174 | 131 | 4 | 27 / 17 | 16 |
| 影像年轮 | 772 | 107 | 83 | 8 | 11 / 9 | 7 |
| 演员 archive 覆盖 | 867 | 0 | 0 | 142 | 13 / 4 | 5 |

这组数据揭示三个不同问题：

1. 千图和年轮仍把专题美术直接写进 UI chrome，token 使用极少。
2. 播放列表不是单纯“琥珀色太多”，而是 170 余种局部颜色、15 种圆角值和旧 archive 别名共同造成的系统性漂移。
3. 演员主档案已经做过一次 token 化，但旧紫色样式仍然存在，继续影响演员编辑弹窗、来源标签、滚动条和部分基础规则；当前结果依赖后置覆盖。

### 3.4 五个视觉域的冲突

| 维度 | 播放器 | 播放列表 | 千图 | 年轮 | 演员 |
| --- | --- | --- | --- | --- | --- |
| 表面 | 紧凑青灰工具轨 | 深色档案板 | 紫色渐变/玻璃 | 棕金渐变/深色森林 | archive 覆盖 + 旧紫色基础 |
| 圆角 | 5–8px | 3–10px 为主但混杂 | 8–28px | 10–26px | 3–18px |
| 字体 | UI 字体 | UI + data | UI 大标题 | UI 大标题 | reading serif + data + UI |
| 层级 | 细边框、小阴影 | 左侧内嵌线、少量投影 | 大投影、blur、发光 | 大投影、纹理、发光 | 扁平档案卡 + hover 大投影 |
| 强调 | 青色 | 琥珀/青色/历史字面别名混用 | 紫到青渐变 | 琥珀 + 青 | 紫、琥珀、青并存 |

根因不是某个色值错误，而是“模块自己定义了完整品牌”。只替换几个颜色不会解决字体、半径、阴影、控件状态和层级规则的分裂。

## 4. 设计母题与边界

### 4.1 产品、用户和单一任务

- **产品**：本地私人媒体放映台。
- **用户**：长期维护本地影片和图集、频繁播放、筛选、整理和回顾的单人重度用户。
- **单一任务**：让用户始终知道“我正在看什么、操作什么、它在我的媒体档案中处于什么位置”。

这一定义允许千图和年轮拥有内容个性，但它们首先仍是同一放映台中的工具，不是跳转到另一个品牌网站。

### 4.2 核心调色板

核心 chrome 只使用六个基准色，浅色主题提供同语义映射：

| 名称 | 深色基准 | 用途 |
| --- | --- | --- |
| 夜幕画布 | `#14161a` | 应用背景 |
| 放映台面 | `#151f28` | 一级面板 |
| 器材抽屉 | `#1a2630` | 二级卡片、控件 |
| 片纸白 | `#f5f7fb` | 主文字 |
| 信号青 | `#2bb8d6` | 操作、选中、焦点、播放进度 |
| 钢灰边线 | `#293743` | 默认边框和分隔 |

专题色不是第二套 palette，而是受限扩展：

- `--color-topic-history`：琥珀；只用于年轮数据、评分、收藏、时间沉淀和警告。
- `--color-topic-creative`：紫色；只用于千图生成过程、像素/素材来源提示和创意图形。
- `--color-topic-person`：低饱和玫红；只用于演员身份、人物标签和无封面人物占位。

专题色不得用于页面大背景、通用按钮、通用 hover、键盘焦点、普通边框或正文。一个视口内，专题色承载的 chrome 面积应保持很小；大面积专题色只能出现在内容画布或数据图形本身。

### 4.3 共同签名：信号轨

保留并规范当前播放器标题轨和播放列表活动项已有的左侧细线，将其定义为统一签名：

```css
--signal-rail-width: 3px;
--signal-rail-color: var(--color-action-primary);
--signal-rail-radius: 0 3px 3px 0;
```

使用规则：

- 当前播放项、当前详情对象或页面主工作区最多出现一条；
- 使用操作青，不跟随专题色；
- 不发光，只有播放器播放头等实时状态允许非常轻的光晕；
- 不能同时在 hero、toolbar、card 和内部列表重复出现。

这是本方案唯一刻意保留的强识别元素。其余装饰保持克制。

## 5. 统一视觉契约

### 5.1 几何

| 对象 | token | 目标值 | 说明 |
| --- | --- | ---: | --- |
| 小标签/缩略图内角 | `--radius-compact` | 4px | 时间码、状态块 |
| 按钮/输入/选择器 | `--radius-control` | 6px | 所有通用控件 |
| 卡片/缩略图 | `--radius-card` | 8px | 列表项、内容卡 |
| 主面板/hero/弹窗 | `--radius-panel` | 10px | 不再使用 20–28px 页面级圆角 |
| 药丸 | `--radius-pill` | 999px | 只给计数、筛选 chip、圆形按钮 |

禁止把 `17px`、`20px`、`23px`、`24px`、`25px`、`26px`、`28px` 逐一改成同名私有变量；应直接归并到上述语义级别。图像本身需要保留完整画幅的规则不受此处影响。

### 5.2 间距和密度

增加有限间距尺度：

```css
--space-1: 4px;
--space-2: 6px;
--space-3: 8px;
--space-4: 12px;
--space-5: 16px;
--space-6: 24px;
--space-7: 32px;
```

模块允许选择不同密度，但不能发明不同几何语言：

- 播放器、播放列表使用 compact 密度，控件高度以 28/32/34px 为主。
- 千图、年轮、演员页面使用 standard 密度，控件高度 36/40px，面板 padding 16/24px。
- 移动端可压缩间距，不能改变圆角体系或换一套颜色。

### 5.3 字体

| 角色 | 字体 | 目标规格 |
| --- | --- | --- |
| 页面标题 | `--font-ui` | 28–32px / 700，紧凑字距 |
| 区块标题 | `--font-ui` | 20–24px / 700 |
| 卡片标题 | `--font-ui` | 14–18px / 650–700 |
| 正文 | `--font-ui` | 14px / 1.5–1.65 |
| 辅助文字 | `--font-ui` | 11–12px / 1.4–1.5 |
| 时间、计数、技术信息 | `--font-data` | 10–13px，tabular nums |

`--font-reading` 只保留给真正的长文阅读场景，不再用于演员 hero、演员名、影片标题。演员档案的“文化感”由内容、图像比例和信息编排表达，不通过独立衬线品牌表达。

英文 eyebrow 可以保留，但必须满足：11px、统一字重、统一字距，并且真的提供信息；纯装饰英文应改为中文功能说明或删除。

### 5.4 表面和层级

| 层级 | token | 用途 | 阴影 |
| --- | --- | --- | --- |
| L0 | `--color-canvas` | 页面画布 | 无 |
| L1 | `--color-surface-1` | 主面板、侧栏、hero | 默认无 |
| L2 | `--color-surface-2` | 卡片、工具条、输入 | 默认无 |
| L3 | `--color-surface-3` | hover、选中底色、嵌套面板 | 无 |
| L4 | `--color-overlay` | popover、modal | 允许 `--shadow-overlay` |
| Media | `--color-media-stage` | 视频、千图画布、原图预览 | 无；固定近黑/黑 |

`backdrop-filter` 只允许出现在浮动 popover、进度浮层和媒体上的临时工具条。普通 hero、sidebar、card、toolbar 禁止玻璃拟态。

外阴影只表达“浮在其他内容之上”，不能表达专题。普通卡片 hover 使用边框和轻微背景变化，不使用 16–70px 大投影。

### 5.5 边框与状态

- 默认边框：1px `--color-border-subtle`。
- 强边框：1px `--color-border-strong`，只用于 hover/分隔重点。
- 键盘焦点：2px `--color-focus-ring` + 2px offset；所有模块一致。
- 当前项：青色信号轨，必要时叠加低强度青色 surface mix。
- 禁用：降低文字和边框对比，不改变布局，不使用专题色。
- 危险：红色只用于删除、不可逆操作和失败。

### 5.6 状态色优先级

发生冲突时按以下优先级决定颜色：

```text
危险/失败 > 警告 > 成功 > 当前操作/选中 > 专题身份 > 默认 chrome
```

示例：千图中的“删除作品”必须是 danger 红，不是紫；年轮中的“播放当前影片”必须是 action 青，不是棕金渐变；演员卡被键盘聚焦时必须是 focus 青，人物玫红只保留在身份 chip。

## 6. Token 扩展方案

在现有 `tokens.css` 上增量补充，不改变已有变量含义：

```css
:root {
  --color-surface-3: #20303a;
  --color-overlay: #111820;
  --color-media-stage: #07090c;
  --color-border-strong: #3a4a58;
  --color-focus-ring: #43c8df;

  --color-topic-history: #d39a4b;
  --color-topic-creative: #9a86d8;
  --color-topic-person: #d18fb5;

  --radius-compact: 4px;
  --radius-panel: 10px;
  --shadow-overlay: 0 18px 42px rgba(0, 0, 0, 0.42);

  --signal-rail-width: 3px;
  --signal-rail-color: var(--color-action-primary);

  /* spacing scale */
  --space-1: 4px;
  --space-2: 6px;
  --space-3: 8px;
  --space-4: 12px;
  --space-5: 16px;
  --space-6: 24px;
  --space-7: 32px;
}
```

浅色主题必须在同一选择器组中覆盖全部新增颜色 token：

```css
:root[data-theme="light"],
.app-shell.theme-light {
  --color-surface-3: #edf3f6;
  --color-overlay: #ffffff;
  --color-border-strong: #b7c5d1;
  --color-focus-ring: #117f99;
  --color-topic-history: #a96c20;
  --color-topic-creative: #7258ae;
  --color-topic-person: #a64d78;
  --shadow-overlay: 0 18px 42px rgba(15, 23, 42, 0.16);
}
```

以上数值是实施起点。Luna 可以在视觉验收时微调对比度，但不得改变 token 语义或为单个模块复制一套浅色值。

### 6.1 旧 archive 别名处理

当前 `--archive-amber` 和 `--archive-cyan` 都映射到 `--accent-primary`，变量名称已不再反映实际语义；同时局部仍有硬编码琥珀，导致源码很难判断状态含义。

迁移时按用途替换：

| 旧变量/值 | 新语义 |
| --- | --- |
| 活动项、focus、播放进度中的 `--archive-amber` | `--color-action-primary` |
| 评分、收藏、warning 中的琥珀值 | `--color-topic-history` 或 `--color-state-warning` |
| 普通 cyan 交互 | `--color-action-primary` / `--color-action-hover` |
| 档案背景 `--archive-night/shelf/card` | `--color-surface-1/2/3` |
| 档案文字 `--archive-paper` | `--color-text-primary` |

完成播放列表和演员迁移后删除 `--archive-*` 兼容别名。不要长期保留“名字是琥珀、值是青色”的变量。

## 7. CSS 架构与所有权

### 7.1 目标目录

```text
src/styles/
  index.css
  foundations/
    tokens.css
    base.css                  # 后续从 legacy 迁移，不要求首阶段完成
  shared/
    controls.css              # button、ControlSelect、input、range
    metadata.css              # tag、rating、status、pagination
    overlays.css              # modal、popover 的稳定公共层
  features/
    explore-shell.css          # 探索页导航、内容槽位和公共密度
    creative-workshop.css     # 已落地参考模块
    player-shell.css
    player-controls.css
    playlist-panel.css
    actor-archive.css
    growth-rings.css
    mosaic-studio.css
  ../styles.css               # 未迁移 legacy，暂时保留
  ../responsive.css           # 未迁移响应式，暂时保留
```

### 7.2 所有权边界

| 文件 | 最终拥有 | 明确不拥有 |
| --- | --- | --- |
| `explore-shell.css` | `.explore-*`、`.special-view-switch*` 的导航和槽位 | actor、mosaic、growth 内部外观 |
| `player-shell.css` | `.player-column`、`.player-frame`、`.player-viewport`、`.player-top-rail` 的壳层和外观 | timeline、播放逻辑状态、playlist |
| `player-controls.css` | `.control-bar`、`.control-row`、`.timeline-*`、播放器 popover | 全局 `ControlSelect`、playlist |
| `playlist-panel.css` | `.playlist-*`、`.episode-*`、只服务播放列表的 archive tab | 通用 tag/rating/button 定义 |
| `actor-archive.css` | 全部 `.actor-*`，包括编辑弹窗和响应式 | 通用 modal、tag 基础 |
| `growth-rings.css` | `.growth-ring-*`、`.growth-rings-*` | 创意工坊入口卡、全局 button |
| `mosaic-studio.css` | `.mosaic-*` | 创意工坊入口卡、全局 modal |
| `shared/*.css` | 真实被多个模块复用的稳定组件类 | 页面父选择器和功能前缀 |

父容器只控制槽位。比如 `.creative-feature-shell` 可以决定千图可用高度，但不能设置 `.mosaic-panel` 的背景；`.explore-dashboard` 可以决定滚动方式，但不能设置年轮卡片颜色。

### 7.3 导入顺序

```css
@import "./foundations/tokens.css";
@import "../styles.css";
@import "../responsive.css";
@import "./shared/controls.css";
@import "./shared/metadata.css";
@import "./shared/overlays.css";
@import "./features/explore-shell.css";
@import "./features/creative-workshop.css";
@import "./features/player-shell.css";
@import "./features/player-controls.css";
@import "./features/playlist-panel.css";
@import "./features/actor-archive.css";
@import "./features/growth-rings.css";
@import "./features/mosaic-studio.css";
```

顺序不能替代唯一所有权。某前缀迁入 feature 文件后，必须同时从 `styles.css` 和 `responsive.css` 删除对应基础、主题和媒体查询规则。

### 7.4 共享组件策略

首轮不新建 React 设计系统组件，也不为了统一外观大改 DOM。先迁移已有事实共享组件：

- `.primary-button`、`.secondary-button`、`.icon-button`；
- `ControlSelect` 的 `.control-*`；
- 通用 input/search/range 的视觉 token；
- `.tag-chip`、`.rating-chip`、`.pagination-controls`；
- modal/popover 的表面、边框、阴影和 focus。

千图和年轮当前使用原生 `select`。第一轮只统一其视觉，不立即替换成 `ControlSelect`，因为年轮面板的 `overflow: hidden` 会影响自定义 listbox，替换会引入行为和裁切风险。控件替换应作为单独交互任务。

探索页顶部 `.special-view-switch` 应在 shared chrome 之后、子功能之前完成迁移：使用标准 segmented-control 几何，active/focus 统一为操作青，删除紫—玫红渐变。它属于导航状态，不应使用任何专题色。

## 8. 各模块目标设计

### 8.1 播放器：作为密度参考，不作为独立主题

保留：

- 42px 左右的紧凑顶部信息轨；
- 视频舞台黑色背景；
- 时间、分辨率、进度使用 data 字体；
- 当前播放状态使用信号青。

调整：

- `player-top-rail` 的背景、边框、圆角改用 surface/border/radius token；
- 删除普通容器的青色发光，信号轨仅保留极轻实时光效或完全取消；
- 标题、按钮、元数据卡统一到共享字号和控件高度；
- 播放器工具按钮不再自己硬编码 `#222a33`、`#384452` 等局部色；
- hover、focus、active 使用共享状态规则。

播放器的“紧凑”是密度，不是另一套视觉语言。播放列表和其他页面可以更宽松，但必须看得出使用同一套器材。

### 8.2 播放列表：从“琥珀档案产品”收口为播放器侧栏

保留：

- 现有 460px 默认宽度和可调整宽度逻辑；
- 影片缩略图、分页、筛选、标签和操作能力；
- 当前播放项左侧信号轨；
- 收藏和评分的琥珀语义。

调整：

- 面板、tab、列表项、分页、筛选全部映射到共享 surface/border/radius；
- active tab、当前项、滚动条 hover、定位按钮统一使用操作青；
- 琥珀只保留给收藏、评分、警告和历史时间语义；
- 删除 `--archive-night/shelf/card/paper/amber/cyan`；
- 列表项圆角归一为 8px，控件 6px，面板 10px；
- 取消“档案”风格的大量字距和垂直文字装饰，折叠按钮可以保留图标与短标签，但不再以琥珀块制造第二品牌；
- tag 的 actor/system/rating 色保留语义，但其几何、字号、边框强度统一。

### 8.3 千图成像：创意发生在画布，不发生在 chrome

保留：

- 千图画布纯黑/近黑舞台；
- 像素高亮、素材来源定位、生成进度等内容级视觉；
- 紫色用于 Sparkles、生成过程、创意数据提示；
- 浮动素材详情可以使用 overlay shadow 和有限 blur；
- 当前布局高度、侧栏和主舞台不超过可用视口的既有规则。

调整：

- hero 从紫青复合渐变、网格纹理、28px 圆角改为标准 page header：surface-1、10px、细边框、无外阴影；
- sidebar panel 从 20px 渐变卡改为 surface-1/2、10px；
- main stage 外壳 10px，内部画布可以 0–6px；
- 通用生成按钮仍是 action 青，不能使用紫青渐变；紫色只用于按钮图标或局部生成状态；
- 普通项目卡 8px，hover/active 使用操作青，不使用紫色大面积底；
- picker/modal 统一 overlay 契约；
- `backdrop-filter` 仅保留在素材浮层和进度浮层；
- 深浅主题只改 token，不能维护两套千图 chrome。

### 8.4 影像年轮：年轮是数据可视化，不是页面皮肤

保留：

- SVG 年轮的动态 hue、层级路径、完成结节和发射光点；
- 琥珀表示时间沉淀，青色表示交互选中/发射等已有数据语义；
- 中心缩略图和环形结构；
- 年轮数据图形允许局部 glow，因为它是可视化内容。

调整：

- hero 去掉棕金复合渐变和年轮纹理背景，改用标准 page header；
- forest panel、detail panel 改为统一 surface、10px 面板圆角；
- 搜索、排序、加载更多、播放按钮使用共享控件语言；
- “播放”按钮必须是 action 青，不再使用棕金到青色渐变；
- 卡片 active 使用操作青；琥珀只留在 SVG、历史指标和必要标签；
- 普通卡片不因 hover 上浮并产生专题投影，只做边框/背景反馈；
- `--growth-ring-hue` 和 `--growth-ring-cool-hue` 属于数据图形例外，必须保留邻近 `token-lint-allow` 说明。

### 8.5 演员视图：合并双重所有者，身份色不等于主题

保留：

- 800:538 演员封面容器；
- 同名图/独立演员封面完整显示，影片生成缩略图 `cover` 裁切；
- 演员、影片、统计、来源和纠正能力；
- 人物标签可以使用受限的 `--color-topic-person`。

调整：

- 把约 14944 行起的旧 `.actor-*` 和约 18474 行起的 `.actor-archive ...` 合并到一个 `actor-archive.css`；
- 每个选择器只保留最终规则，不复制旧块再追加覆盖；
- 演员名、hero、影片标题改用 UI 字体；data 字体只给索引、时间和统计；
- 删除旧紫色人物来源、选择标签、滚动条和封面占位硬编码，映射到 person/action/state token；
- actor edit dialog 使用共享 overlay、control 和 focus 契约；
- 页面 active/focus 使用操作青，人物色只用于身份 chip、头像占位和人物来源提示；
- light theme 同时覆盖 `.app-shell.theme-light` 与 `:root[data-theme="light"]` 的 token，不新增逐组件浅色规则。

## 9. 分阶段实施计划

每阶段独立提交。不要一次性生成五个巨型 feature 文件后再调样式。

### 阶段 0：冻结静态基线

改动：无产品代码。

任务：

1. 读取本文、`AGENTS.md`、`style-token-architecture.md`、tokens、style contract 和五个相关组件。
2. 用固定字符串搜索相关前缀，记录 `styles.css`、`responsive.css` 中的所有权位置。
3. 记录深浅主题下预期不变的布局约束：播放器高度、播放列表宽度、千图可用高度、演员封面比例、年轮响应式列数。
4. 不打开浏览器，除非用户明确要求视觉基线截图。

### 阶段 1：扩展 foundation 和静态契约

文件：

- `src/styles/foundations/tokens.css`
- `scripts/check-style-contract.mjs`
- 必要时 `src/styles/index.css`

任务：

1. 增加 surface-3、overlay、media stage、strong border、focus、专题色、panel radius、overlay shadow、spacing、signal rail token。
2. 将 style checker 从单个 creative 文件改为 feature contract 清单。
3. 清单至少包含文件、允许前缀、legacy 禁止前缀、允许例外类型。
4. 保留 `token-lint-allow` 邻近注释机制；例外必须说明是媒体内容、数据可视化或动态颜色，不能写“暂时允许”。
5. 不在本阶段替换五个模块颜色，避免基础设施和视觉 diff 混在一起。

建议提交：`refactor(styles): extend shared visual language tokens`

### 阶段 2：共享 chrome 与播放器参考

文件：

- `src/styles/shared/controls.css`
- `src/styles/shared/metadata.css`
- `src/styles/features/player-shell.css`
- `src/styles/features/player-controls.css`
- `src/styles/features/explore-shell.css`
- `src/styles.css`
- `src/responsive.css`
- `src/styles/index.css`

任务：

1. 搬移并合并共享按钮、ControlSelect、tag、rating、pagination 的最终规则。
2. 搬移探索页导航和内容槽位规则，删除 `.special-view-switch` 的紫—玫红 active 渐变。
3. 搬移播放器壳层和控制层规则；布局/交互保持不变。
4. 用播放器顶部轨确定 compact 密度、边框、focus 和信号轨基线。
5. 删除 legacy 中已迁移规则。

建议拆成两个提交，避免共享控件与播放器迁移过大：

- `refactor(styles): centralize shared chrome controls`
- `refactor(styles): align explore navigation with shared chrome`
- `refactor(styles): align player chrome with shared tokens`

### 阶段 3：播放器与播放列表配对统一

文件：

- `src/styles/features/playlist-panel.css`
- `src/PlaylistPanel.tsx`、`src/PlaylistVideoList.tsx` 仅在需要增加语义 class 时修改
- legacy 样式文件

任务：

1. 先迁移 panel、header、tabs、tools，再迁移 list item、episode metadata、pagination。
2. 逐用途替换 archive 别名，不做全局字符串替换。
3. 验证当前项、tab、收藏、评分、危险操作颜色没有语义串位。
4. 完成后删除 archive 别名中已无引用的变量。

建议提交：`refactor(styles): unify playlist and player chrome`

### 阶段 4：演员双层样式合并

文件：

- `src/styles/features/actor-archive.css`
- `src/ActorDashboardSection.tsx`、`src/ActorEditDialog.tsx` 仅允许增加语义 class
- legacy 样式文件

任务：

1. 先列出同名基础选择器和 `.actor-archive` 覆盖选择器的最终计算意图。
2. 在新文件中直接写最终结果；不要保留两套规则。
3. 同时迁移编辑弹窗，否则紫色主题会继续残留。
4. 保留封面 object-fit 业务规则。

建议提交：`refactor(styles): give actor archive one visual owner`

### 阶段 5：影像年轮 chrome/数据分离

文件：

- `src/styles/features/growth-rings.css`
- `src/VideoGrowthRingsSection.tsx` 仅在需要语义 class 时修改
- legacy 样式文件

任务：

1. 先迁移页面 chrome，保持 SVG 图形规则原样。
2. 将 SVG 动态 hue、knot、core 规则标为数据可视化例外。
3. 再统一按钮、搜索、排序、卡片状态和响应式。
4. 不在此阶段重写年轮算法或 SVG DOM。

建议提交：`refactor(styles): separate growth data art from app chrome`

### 阶段 6：千图成像收口

文件：

- `src/styles/features/mosaic-studio.css`
- `src/MosaicStudioSection.tsx`、`src/MosaicViewport.tsx` 仅在需要语义 class 时修改
- legacy 样式文件

任务：

1. 按 hero → sidebar → stage shell → project list → picker → source popover → progress overlay 的顺序迁移。
2. 每迁一组就区分 chrome 和 media content；只有后者可申请专题例外。
3. 保留视口高度、旋转、缩放、高清细节和素材定位规则。
4. 普通按钮、select、input 不得使用紫色皮肤。

建议提交：`refactor(styles): contain mosaic theme to creative content`

### 阶段 7：删除兼容层和收尾

任务：

1. 删除无引用的 `--archive-*`、旧模块私有颜色和重复 light theme 规则。
2. 检查五个 feature 前缀在 legacy 中为零。
3. 检查 migrated feature 文件不存在其他功能前缀。
4. 评估是否把 `styles.css` 更名为 `legacy.css`；如果仍很大，本轮不强制改名。

建议提交：`chore(styles): remove obsolete visual theme aliases`

## 10. 静态契约检查设计

将当前脚本泛化为配置驱动，而不是复制五组函数：

```js
const featureContracts = [
  {
    file: "src/styles/features/player-shell.css",
    prefixes: [".player-", ".app-shell"],
    forbiddenPrefixes: [".playlist-", ".mosaic-", ".growth-ring-", ".actor-"],
  },
  {
    file: "src/styles/features/playlist-panel.css",
    prefixes: [".playlist-", ".episode-"],
    forbiddenPrefixes: [".mosaic-", ".growth-ring-", ".actor-"],
  },
  // actor, growth, mosaic...
];
```

检查规则：

1. 已迁移前缀不得留在 `styles.css` / `responsive.css`。
2. feature 文件不得拥有其他 feature 前缀。
3. UI chrome 不得新增硬编码 hex/rgb/rgba。
4. `border-radius`、`box-shadow` 必须消费 token，内容图形例外需注释。
5. 禁止 `!important`。
6. `tokens.css` 只允许 root/theme token 选择器。
7. `main.tsx` 仍只有一个 CSS 入口。
8. 同一迁移前缀的基础选择器不应跨多个文件出现。

脚本不要尝试用复杂正则实现完整 CSS parser。选择器重复检查只处理项目当前常见的简单规则；无法可靠识别的情况应输出提示而不是误报阻断。

## 11. 实施中的 React 约束

默认不改 DOM。只有以下情况允许为现有节点增加语义 class：

- 同一 `.primary-button` 在模块内确实需要 `is-danger`、`is-generating` 等状态语义；
- 当前选择器依赖 `nth-child` 才能区分结构；
- feature root 缺少可靠 token 继承边界；
- 辅助技术需要明确的 aria 状态。

禁止在视觉迁移中：

- 改播放器、千图、年轮的数据流和异步状态；
- 更换列表分页、滚动和缩放实现；
- 把原生 select 换成自定义控件；
- 重排演员卡片数据或修改封面生成逻辑；
- 引入全新的 React UI 框架。

## 12. 验收标准

### 12.1 源码验收

- `npm run check:styles` 通过；
- 每个迁移前缀在 legacy 文件中无结果；
- feature CSS 只有一个所有者；
- 普通 chrome 无未获例外的硬编码颜色；
- 页面级圆角不再出现 20–28px；
- 普通 card/hero 无大面积渐变、blur 和外投影；
- actor 主视图与编辑弹窗不再残留紫色主题；
- `--archive-*` 在播放列表和演员迁移完成后无引用；
- light theme 新增颜色只在 token 根覆盖。

### 12.2 视觉验收矩阵

仅在用户明确要求浏览器检查时执行：

| 页面 | 深色 | 浅色 | 桌面 | 移动/窄屏 | 关键状态 |
| --- | --- | --- | --- | --- | --- |
| 播放器 + 播放列表 | 是 | 是 | 是 | 是 | 当前播放、折叠、focus、disabled |
| 千图 | 是 | 是 | 是 | 是 | 空态、生成中、已保存、素材浮层 |
| 年轮 | 是 | 是 | 是 | 是 | 空态、筛选、active ring、layer focus |
| 演员 | 是 | 是 | 是 | 是 | 列表、详情、待归档、编辑弹窗 |

跨页面对比时，应同时满足：

1. 同一层级的 panel/card/control 圆角和边框一致。
2. 同一交互状态颜色一致。
3. 页面标题、区块标题、正文和 data 字体角色一致。
4. 千图和年轮仍能一眼辨认，但辨认来源是内容图形，不是整页皮肤。
5. 播放器和播放列表看起来是一个工作区，而非两个并排产品。

### 12.3 可访问性验收

- 所有 button/input/select/listbox 的 `:focus-visible` 可见；
- 颜色不是当前/危险/完成的唯一提示，保留图标、文字或结构状态；
- `prefers-reduced-motion: reduce` 下取消非必要位移和 reveal；
- disabled 不仅改变颜色，还保留 `disabled` / `aria-disabled` 语义；
- 深浅主题正文、辅助文字、边框和 focus 对比可辨。

### 12.4 项目业务规则回归

- 播放器常驻顶部控件不覆盖视频；
- 标准与放大画面继续 `contain`，不裁切字幕；
- 播放器底边继续与播放列表对齐；
- 演员封面继续遵守 800:538 和不同来源的 object-fit 规则；
- 千图页面总高度不超过可用视口，状态提醒不覆盖舞台；
- 千图旋转、缩放、素材详情定位不受 CSS 迁移影响；
- 浅色规则同时支持 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。

## 13. 验证命令与执行边界

每个阶段至少运行：

```text
npm run check:styles
```

仅当样式入口、导入路径或构建相关配置发生变化时，在运行前说明原因并执行：

```text
npm run build
```

不默认运行全量 `npm test`、全量浏览器检查或视觉截图。若只修改 CSS 且静态契约足以判断完成，遵循项目的最小验证规则。

## 14. 风险与控制

### 14.1 “统一”变成“失去专题辨识度”

控制：只统一 chrome。千图画布、年轮 SVG、演员封面和视频舞台属于内容层，保留其业务视觉。专题色有明确允许清单，而不是全部删除。

### 14.2 token 只是硬编码改名

控制：只创建跨模块稳定语义和模块内重复语义。禁止 `--mosaic-purple-1`、`--mosaic-radius-17` 这类值导向命名。

### 14.3 迁移后仍靠导入顺序覆盖

控制：已迁移选择器必须从 legacy 删除；静态脚本检查前缀所有权。新 feature 文件不能以更高特异性压旧规则来“暂时完成”。

### 14.4 演员样式合并遗漏弹窗

控制：`.actor-*` 作为一个完整所有权域迁移，主档案和 `ActorEditDialog` 同批处理。不能只迁 `.actor-archive ...` 后宣布完成。

### 14.5 千图/年轮例外成为逃生口

控制：例外注释必须写明“数据可视化/媒体内容/动态颜色”的具体用途；普通 panel、button、input、text、border 不接受例外。

### 14.6 共享控件改动影响全站

控制：共享控件迁移单独提交，只改外观契约，不改交互；先用播放器和创意工坊静态复核，再让其他模块消费。

## 15. 完成定义

只有同时满足以下条件，跨模块视觉统一才算完成：

1. 五个模块的 chrome 使用同一组 surface、text、border、radius、focus 和 state token。
2. 播放器与播放列表共享同一操作语言，不再有独立琥珀档案皮肤。
3. 千图紫色只存在于创意内容和生成语义，不控制普通页面表面。
4. 年轮棕金只存在于历史数据图形和相关语义，不控制普通页面表面。
5. 演员主视图、详情和编辑弹窗只有一个 CSS 所有者，不再依赖旧紫色规则和后置 archive 覆盖。
6. 页面 hero、panel、card、control 的几何和字体角色一致。
7. 所有迁移前缀从 legacy 清除，静态契约检查通过。
8. 交互、路由、媒体比例、视口高度和持久化行为没有变化。

## 16. 给 5.6 Luna 的执行约束

1. 先读根目录 `AGENTS.md`、本文、`docs/style-token-architecture.md`、`tokens.css` 和 `check-style-contract.mjs`。
2. 每阶段只读取该模块组件和对应 CSS 区段；使用固定字符串搜索前缀，不先扫描全仓。
3. 使用 `apply_patch` 编辑文件。
4. 严格按阶段小步提交；保留用户已有改动，只提交本任务文件。
5. 不复制旧样式再追加覆盖，直接合并为唯一最终规则。
6. 不把专题色用于通用交互状态。
7. 不修改 React 逻辑，除非增加语义 class 是唯一可靠的样式边界；出现这种情况时保持改动最小。
8. 每阶段运行 `npm run check:styles`；只有入口/构建相关变更才在说明后运行 `npm run build`。
9. 未得到用户明确要求，不打开浏览器、不跑全量测试。
10. 每阶段完成后简要报告修改文件、迁移前缀、保留的专题例外和提交号。
