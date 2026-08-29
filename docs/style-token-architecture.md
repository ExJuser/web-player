# 样式 Token 与模块所有权：架构设计及实施方案

## 1. 文档目的

本文面向后续实际编码的 5.6 Luna，目标是在不重写现有 UI、不一次性迁移全部样式的前提下，解决以下两类问题：

1. `src/styles.css` 根部虽已定义颜色、字体和少量语义 token，但大量组件仍直接声明十六进制色、`rgba()`、圆角和阴影，主题与组件之间没有稳定契约。
2. 同一模块的基础样式、改版覆盖和浅色主题覆盖按时间追加在一个大文件中，最终外观依赖源代码顺序。例如创意工坊先声明渐变、大圆角和投影，之后又覆盖为扁平卡片；旧浅色规则位于覆盖规则之后，又把浅色主题恢复成渐变和投影。

本文只设计样式架构、迁移策略、约束和验收方式，不要求在一个提交中清理整个 `styles.css`。

### 1.1 文档基线与当前实施状态

问题描述中的 `styles.css:1`、`styles.css:17840`、`styles.css:17976` 是提出问题时的历史行号。CSS 在后续提交中已发生移动；当前 `styles.css:17840` 和 `styles.css:17976` 已属于影像年轮规则，不能再用这些行号定位创意工坊。Luna 必须以固定字符串搜索选择器，不能以旧行号直接编辑。

截至 2026-08-30 当前分支，参考迁移已经落地，后续开发应在该基础上继续，而不是重复创建同名文件：

| 能力 | 当前状态 | 权威位置 |
| --- | --- | --- |
| 全局语义 token | 已落地第一批 | `src/styles/foundations/tokens.css` |
| 唯一样式入口 | 已落地 | `src/styles/index.css`，由 `src/main.tsx` 单独导入 |
| 创意工坊唯一所有权 | 已落地 | `src/styles/features/creative-workshop.css` |
| 探索壳唯一所有权 | 已落地 | `src/styles/features/explore-shell.css` |
| 影像年轮唯一所有权 | 已落地 | `src/styles/features/growth-rings.css` |
| 创意工坊静态契约 | 已落地 | `scripts/check-style-contract.mjs`、`npm run check:styles` |
| 其余模块 token 化 | 未完成 | 仍主要位于 `src/styles.css` / `src/responsive.css` |
| 通用所有权清单与可扩展检查器 | 已落地第一版 | `scripts/style-contract.config.mjs`、`scripts/check-style-contract.mjs` |

因此本文同时承担两个用途：旧基线分支可按阶段 0-4 完成参考迁移；当前分支已完成阶段 5A、`explore-shell` 和 `growth-rings` 迁移，下一步进入 `mosaic-studio` 的阶段 5B 工作包。若代码事实与文档状态冲突，以代码和 `git log` 为准，先更新本文状态再开发。

## 2. 现状调查

### 2.1 当前入口和作用域

- `src/main.tsx` 当前只导入 `src/styles/index.css`；后者按 token → legacy 主样式 → legacy 响应式 → 已迁移 feature 的顺序加载。
- `src/styles.css` 当前 20,382 行，仍混合基础规则、播放器、首页、看图、探索页、千图成像、影像年轮及各自主题；`src/responsive.css` 仍是独立的 legacy 响应式覆盖层。
- 创意工坊结构由 `src/CreativeWorkshopSection.tsx` 拥有，但其容器 `.creative-feature-shell` 和返回按钮由 `src/App.tsx` 渲染。因此该功能的样式边界应覆盖这三个前缀：`.creative-feature-*`、`.creative-workshop*`，以及只在创意子路由使用的父级状态。
- 千图成像由 `src/MosaicStudioSection.tsx` 拥有，使用 `.mosaic-*` 前缀。
- 影像年轮由 `src/VideoGrowthRingsSection.tsx` 拥有，使用 `.growth-ring-*` / `.growth-rings-*` 前缀。

### 2.2 Token 层实际能力不足

历史基线中的 `styles.css:1-23` 主要只定义：

- 6 个强调色/状态色；
- 3 个字体族；
- 正文基础字号与行高。

这不足以构成完整设计 token 层。第一批 surface、content、action/state、radius、shadow token 现已迁入 `tokens.css`，但 legacy 组件尚未普遍消费它们。大量浅色样式仍通过 `.app-shell.theme-light …` 和 `:root[data-theme="light"] …` 逐组件覆写，说明“token 文件存在”尚未转化为“主题只改 token”的系统约束。

对当前文件的启发式统计如下，仅用于判断问题规模，不作为精确 CSS AST 结果：

| 项目 | legacy `styles.css` | 已迁移创意工坊文件 |
| --- | ---: | ---: |
| 十六进制颜色出现次数 | 1,951 | 0 |
| `rgb()` / `rgba()` 出现次数 | 828 | 0 |
| `var(--...)` 使用次数 | 550 | 45 |
| `border-radius` 声明次数 | 379 | 5，全部消费 token |
| `box-shadow` 声明次数 | 147 | 2，全部消费 token |
| `!important` 出现次数 | 26 | 0 |

创意工坊证明该方法可行，但 legacy 数字也证明治理还只是参考实现。不能通过再增加几个全局颜色变量解决，必须同时扩展分层 token、模块边界和防止回退到硬编码的检查机制。

### 2.3 创意工坊的具体级联冲突

历史基线中相关规则大致位于当时的 `styles.css:18178-18498`。关键冲突如下：

| 选择器 | 早期规则 | 后期规则 | 当前结果 |
| --- | --- | --- | --- |
| `.creative-workshop-hero` | `28px` 圆角、复合渐变、外投影、`190px` 高 | `8px` 圆角、纯色表面、左侧内嵌强调线、`170px` 高 | 深色采用后期扁平规则 |
| `.creative-workshop-hero::after` | 显示网格纹理 | `display: none` | 深色不显示纹理，但无效旧声明仍保留 |
| `.creative-feature-card` | `24px` 圆角、渐变、外投影、`310px` 高 | `8px` 圆角、纯色、无阴影、`270px` 高 | 深色采用后期扁平规则 |
| `.feature-mosaic` / `.feature-rings` | 分别使用紫色和琥珀渐变 | 统一为纯色 | 变体信息被后期规则完全抹除 |
| `.creative-feature-visual` | `94px` 圆形视觉容器 | `72px`、`8px` 圆角矩形 | 深色采用后期扁平规则 |
| 浅色主题 hero/card | 旧规则重新设置渐变和外投影 | 位于扁平覆盖之后 | 浅色重新回到旧视觉语言 |

`git blame` 进一步说明了意图：华丽渐变规则来自 2026-07-24；扁平规则与 “Shared archive treatment” 来自 2026-08-28。本文因此把较新的扁平 archive 语言视为创意工坊的权威方向。当前实现已将最终扁平规则合并到 `creative-workshop.css`，旧渐变和浅色回漂规则已移除；这张表保留为后续模块做“级联考古”的示例。

### 2.4 当前剩余脱节点

参考迁移完成后，问题转化为以下可验证的剩余工作：

1. **覆盖面不足**：`tokens.css` 已提供核心语义，但 legacy 仍有 1,951 个十六进制值和 828 个 `rgb/rgba()` 调用。
2. **主题所有权仍分散**：legacy 中存在大量成对的 `.app-shell.theme-light` / `:root[data-theme="light"]` 组件规则，主题继续认识具体组件。
3. **所有权检查不可扩展**：`check-style-contract.mjs` 只知道创意工坊路径和前缀；每迁移一个模块都继续堆条件会形成新的脚本债务。
4. **响应式所有权仍分裂**：`responsive.css` 在主样式之后加载，部分组件基础规则、主题规则和断点规则仍可能分属两个文件。
5. **视觉值与数据值尚未区分**：千图成像和影像年轮包含大量图形表达色。若无分类就禁止所有硬编码，会把主题 chrome 与数据可视化语义错误合并。

### 2.5 根因

这不是单个重复选择器问题，而是四个架构问题叠加：

1. **Token 不完整**：组件没有可表达 surface、border、text、radius、shadow 的语义变量。
2. **主题在组件规则中实现**：每个组件通过更高特异性的浅色选择器重写具体属性，导致主题规则复制和遗漏。
3. **文件所有权不清楚**：同一选择器可在功能初始区段、全局改版区段、主题区段和媒体查询区段分别出现。
4. **没有自动约束**：新增硬编码值或跨模块选择器不会在提交前被发现。

## 3. 设计目标与非目标

### 3.1 设计目标

- 主题只负责给语义 token 赋值，普通组件规则不再分别写深色/浅色颜色。
- 每个功能选择器只有一个明确的文件所有者；同一状态的同一属性不依赖远距离覆盖。
- 迁移采用小步、可回滚方式，未迁移模块继续使用旧 `styles.css`，不阻塞功能开发。
- 创意工坊首先成为参考模块，验证 token 命名、主题切换和文件拆分方案。
- 允许真正具有内容语义的特殊视觉继续使用局部值，例如年轮层级色、千图像素高亮和图像阅读背景，但必须由模块 token 命名或写明例外理由。
- 不改变 React 数据流、路由、交互行为和 DOM 层级。

### 3.2 非目标

- 不在首轮迁移中一次性拆完 20,000 行 CSS。
- 不引入 Tailwind、CSS-in-JS 或新的组件库。
- 不在本次样式治理中重构 `App.tsx`。
- 不强制把所有尺寸都 token 化。只复用或承载设计语义的尺寸进入 token；一次性布局宽高仍可保留在模块中。
- 不用 `!important` 解决所有权问题。
- 不把每个现存颜色机械地转换成同名变量；这样只会把硬编码换一种写法，无法形成语义层。

## 4. 推荐架构

### 4.1 依赖方向

样式依赖只能从具体到抽象读取，不能反向依赖：

```text
primitive values
      ↓
semantic theme tokens
      ↓
shared component tokens / feature tokens
      ↓
component and feature rules
      ↓
state + responsive adjustments
```

核心原则是：**主题改变 token 值，组件消费 token；主题不认识具体组件选择器。**

### 4.2 目录结构

建议最终结构：

```text
src/
  styles/
    index.css
    foundations/
      tokens.css
      base.css
    shared/
      buttons.css
      dialogs.css
      scrollbars.css
    features/
      explore-shell.css
      creative-workshop.css
      mosaic-studio.css
      growth-rings.css
    legacy.css
```

当前已落地的过渡结构如下：

```text
src/styles.css                         # 未迁移基础/组件/主题规则
src/responsive.css                     # 未迁移响应式规则
src/styles/foundations/tokens.css      # 新 token 权威来源
src/styles/features/creative-workshop.css # 已迁移参考模块
src/styles/features/explore-shell.css # 已迁移探索壳
src/styles/features/growth-rings.css  # 已迁移影像年轮
src/styles/index.css                   # 唯一样式入口和显式加载顺序
```

`src/main.tsx` 已改为只导入 `./styles/index.css`。`index.css` 先导入 token，再导入旧 `styles.css` 和 `responsive.css`，最后导入已迁移模块。创意工坊规则从旧文件删除后由模块文件唯一拥有。随着迁移推进，旧文件最终更名为 `legacy.css`；当前不要仅为改名制造巨型 diff。

暂不使用 CSS Modules。现有 DOM 已有稳定的功能前缀，全量改写 `className` 的收益低于风险。模块化在本方案中指“物理文件所有权 + 选择器命名空间 + 自动检查”，而非必须使用 `.module.css`。

### 4.3 是否使用 Cascade Layers

首轮不建议依靠 `@layer` 修复问题。原因是旧 `styles.css` 的大量无层规则会天然压过有层规则；要正确引入 layer，需要同时处理整个旧文件，扩大变更面。

先用确定的入口顺序与“迁移后从 legacy 删除原规则”保证唯一所有权。等 `legacy` 缩小且主要模块均完成迁移后，可统一引入：

```css
@layer reset, tokens, base, shared, features, utilities;
```

Cascade Layer 是最终的优先级保险，不应替代模块所有权。

### 4.4 所有权清单与检查器架构

创意工坊之后，不应继续在检查器里散落 `featurePath`、前缀和例外数组。阶段 5 的第一项基础设施改动应把契约提取成只读清单，例如：

```js
export const styleModules = [
  {
    id: "creative-workshop",
    file: "src/styles/features/creative-workshop.css",
    owns: [".creative-workshop", ".creative-feature-"],
    allowsForeign: [".explore-dashboard.mosaic-active .creative-feature-shell"],
    hardcodedColorPolicy: "deny",
  },
  {
    id: "growth-rings",
    file: "src/styles/features/growth-rings.css",
    owns: [".growth-ring-", ".growth-rings-"],
    hardcodedColorPolicy: "annotated-data-viz-only",
  },
];
```

建议保存为 `scripts/style-contract.config.mjs`，由 `check-style-contract.mjs` 读取。清单是“谁拥有哪个前缀”的权威来源，检查器只负责执行通用规则：

- owned 前缀只能出现在其 owner 文件；
- owner 文件不能声明另一个模块的 owned 前缀；
- `hardcodedColorPolicy: "deny"` 的文件禁止未注释的颜色字面量；
- 数据可视化例外必须使用 `token-lint-allow: <reason>` 邻近注释；
- `tokens.css` 只允许根/主题 token 选择器；
- 入口文件只能按声明的顺序导入样式。

第一版仍可使用当前无依赖正则检查，但正则只做上述窄规则，不能声称解析完整 CSS。出现以下任一条件时再引入 Stylelint/PostCSS AST：需要理解嵌套规则、需要验证自定义属性是否已声明、例外注释无法可靠绑定声明、或 owner 模块超过约 6 个导致正则分支明显膨胀。

## 5. Token 分层与命名规范

### 5.1 基础原则

- 全局 token 采用 `--color-*`、`--font-*`、`--radius-*`、`--shadow-*`、`--space-*`、`--motion-*`。
- token 名称描述用途，不描述当前颜色，例如使用 `--color-text-muted`，不使用 `--gray-500-text`。
- 组件规则优先消费语义 token，不直接消费调色板原值。
- 功能私有 token 使用功能前缀，如 `--creative-*`、`--mosaic-*`、`--growth-rings-*`。
- 现有 `--accent-primary` 等变量先保留为兼容别名，避免同时修改所有调用点。

### 5.2 三层契约与提升规则

本项目暂不公开一套 `--blue-500`、`--gray-900` 调色板给组件。颜色字面量只在全局语义 token 或经批准的模块图形 token 中赋值，避免组件绕过语义层直接依赖调色板。实际依赖分为三层：

| 层级 | 示例 | 允许字面量 | 谁可以消费 |
| --- | --- | --- | --- |
| 全局语义 | `--color-surface-1`、`--color-text-muted`、`--radius-card` | 是，集中在 `tokens.css` | shared 与 feature token |
| 功能/组件语义 | `--creative-card-bg`、`--growth-rings-layer-completed` | 原则上否；数据可视化例外可有 | 对应模块规则 |
| 兼容别名 | `--accent-primary: var(--color-action-primary)` | 否 | 尚未迁移的 legacy 规则 |

一个局部值只有满足以下条件之一才向上提升：

1. 至少两个不同模块以相同语义消费它；
2. 需要随明暗主题、可访问性模式或品牌配置一起切换；
3. 它代表明确的设计决策，如卡片圆角、焦点环或层级阴影，而不是偶然相同的数值。

反之，相同的 `#000` 可能分别代表视频舞台、图片内容背景和遮罩，它们不应仅因数值相同共享 token。先按语义分开，确认契约稳定后再合并值。

模块 token 应在该模块的最小共同祖先上定义，使同级元素都能继承。只有跨 Portals、独立挂载根或祖先不可控时，才允许在具体节点提供 `var(--token, fallback)`；常规组件不得普遍加 fallback，因为 fallback 会掩盖 token 继承断裂。

### 5.3 第一批全局语义 token

建议 `tokens.css` 首批只覆盖高频且含义稳定的项目：

```css
:root {
  /* Typography */
  --font-ui: "Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif;
  --font-data: "JetBrains Mono", "Cascadia Mono", "SFMono-Regular", Consolas, monospace;
  --font-reading: "Noto Serif SC", "Source Han Serif SC", "Songti SC", serif;

  /* Surfaces */
  --color-canvas: #14161a;
  --color-surface-1: #151f28;
  --color-surface-2: #1a2630;
  --color-surface-accent: #20383d;

  /* Content */
  --color-text-primary: #f5f7fb;
  --color-text-secondary: #a9b3bd;
  --color-text-muted: #7d8c97;
  --color-border-subtle: #293743;

  /* Actions and states */
  --color-action-primary: #2bb8d6;
  --color-action-hover: #43c8df;
  --color-state-warning: #d39a4b;
  --color-state-success: #36c98f;
  --color-state-danger: #e05d6f;
  --color-creative-accent: #9a86d8;

  /* Shape and elevation */
  --radius-control: 6px;
  --radius-card: 8px;
  --radius-pill: 999px;
  --shadow-card: none;
  --shadow-card-subtle: inset 3px 0 0 rgba(120, 174, 181, 0.1);

  /* Compatibility aliases */
  --accent-primary: var(--color-action-primary);
  --accent-selected: var(--color-action-primary);
  --accent-progress: var(--color-action-hover);
  --state-warning: var(--color-state-warning);
  --state-success: var(--color-state-success);
  --state-danger: var(--color-state-danger);
  --accent-creative: var(--color-creative-accent);
}
```

以上值应以迁移时的实际计算样式复核为准。重点是语义和依赖方向，不是强行在第一步统一所有相近颜色。若两个现有颜色视觉相似但语义不同，应先保留为两个 token，之后再决定是否合并。

### 5.4 明暗主题

项目规则要求同时支持 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。两条入口应共享同一组变量声明，而不是复制整套组件选择器：

```css
:root[data-theme="light"],
.app-shell.theme-light {
  --color-canvas: #eef3f8;
  --color-surface-1: #ffffff;
  --color-surface-2: #f7f9fb;
  --color-surface-accent: #e8f1f2;
  --color-text-primary: #172033;
  --color-text-secondary: #4f5d6e;
  --color-text-muted: #667085;
  --color-border-subtle: #d7e0ea;
  --color-action-primary: #168aa5;
  --color-action-hover: #117f99;
  --color-state-warning: #a96c20;
  --color-state-success: #18794f;
  --color-state-danger: #b64052;
  --color-creative-accent: #7258ae;
  --shadow-card: 0 12px 28px rgba(15, 23, 42, 0.06);
}
```

如果产品方向要求真正的扁平卡片，创意工坊不应直接读取全局 `--shadow-card`，而应将私有 `--creative-card-shadow` 明确设为 `none`。这样其他普通浅色卡片仍可保留轻微层级，不会反向影响创意工坊。

### 5.5 功能私有 token

创意工坊模块应在根节点集中建立语义映射：

```css
.creative-workshop,
.creative-feature-shell {
  --creative-hero-bg: var(--color-surface-1);
  --creative-card-bg: var(--color-surface-2);
  --creative-icon-bg: var(--color-surface-accent);
  --creative-border: var(--color-border-subtle);
  --creative-title: var(--color-text-primary);
  --creative-copy: var(--color-text-secondary);
  --creative-muted: var(--color-text-muted);
  --creative-enter: var(--color-state-warning);
  --creative-radius: var(--radius-card);
  --creative-card-shadow: none;
}
```

需要注意 `.creative-feature-back` 是 `.creative-feature-shell` 的直接子元素，而 `.creative-workshop` 在没有打开子功能时才存在。因此私有 token 应定义在共同祖先 `.creative-feature-shell`，或同时覆盖两个根，不能只依赖 `.creative-workshop` 继承。

功能 token 的价值是隔离视觉决策。例如未来创意工坊改成 10px 圆角，只改 `--creative-radius`；全局卡片无需跟随变化。

### 5.6 允许保留局部常量的场景

以下值不必强制提升为全局 token：

- 只出现一次的网格列宽、画布高度、媒体查询断点；
- 图像、视频舞台的纯黑背景；
- 数据可视化中表达不同数据层级的颜色；
- 伪元素绘制、渐变插画、粒子和滤镜等“内容图形”；
- `transparent`、`currentColor`、`inherit`、`none`、`0`。

但模块内重复出现两次以上、且表达相同含义的颜色/圆角/阴影，应先提升为模块 token。任何 lint 例外需要邻近注释，例如：

```css
/* token-lint-allow: growth-ring layer colors encode data, not theme chrome */
```

## 6. 模块样式所有权

### 6.1 所有权表

| 文件 | 允许拥有的选择器 | React 所有者 | 禁止事项 |
| --- | --- | --- | --- |
| `foundations/tokens.css` | `:root`、主题根选择器中的自定义属性 | 应用主题 | 不写具体组件规则 |
| `foundations/base.css` | 元素 reset、`body`、基础可访问性规则 | 应用入口 | 不写功能类名 |
| `shared/*.css` | 经确认被至少两个功能复用的公共类 | 对应公共组件 | 不引用具体页面父选择器 |
| `features/explore-shell.css` | `.explore-*`、`.special-view-switch*` | `App.tsx` 探索容器 | 不拥有 `.creative-*` 内部细节 |
| `features/creative-workshop.css` | `.creative-workshop*`、`.creative-feature-*` | `CreativeWorkshopSection.tsx` + 创意子路由壳 | 不拥有 `.mosaic-*` / `.growth-ring-*` |
| `features/mosaic-studio.css` | `.mosaic-*` | `MosaicStudioSection.tsx` | 不修改创意工坊入口卡片 |
| `features/growth-rings.css` | `.growth-ring-*` / `.growth-rings-*` | `VideoGrowthRingsSection.tsx` | 不修改创意工坊入口卡片 |
| `styles.css` / `legacy.css` | 尚未迁移的历史选择器 | 临时 | 不允许新增已迁移前缀 |

### 6.2 选择器规则

- 一个组件基础选择器只能在一个文件出现。
- 该组件的 `:hover`、`:focus-visible`、`[disabled]`、主题所需 token、响应式规则与基础规则放在同一模块文件。
- 媒体查询可以位于模块文件末尾，但不得重复完整基础块来“改版”；只写断点确实变化的属性。
- 优先使用单类和低特异性父子选择器。主题不能靠 `.app-shell.theme-light .feature .card` 逐层增加特异性。
- 父容器只控制布局槽位，子模块控制自身外观。比如 `explore-shell.css` 可以控制创意区域可用高度，但不能设置 `.creative-feature-card` 背景。
- 共享外观只有在两处以上确实形成稳定契约后才抽到 `shared`。不要因为颜色相同就把不同业务卡片绑在一个超长选择器列表中。

### 6.3 创意工坊最终视觉契约

按照 2026-08-28 的后期规则，迁移后的权威方向明确为：

- hero 和功能卡片使用 `8px` 卡片圆角；
- 功能卡片使用纯色分层表面，不使用按 mosaic/rings 区分的背景渐变；
- 功能图标容器为 `72px`、`8px` 圆角矩形；
- hero 不显示旧网格伪元素；
- 功能卡片不使用外投影；
- 深色和浅色都遵循扁平结构，仅由 surface、border、text token 切换颜色；
- 保留现有 hover 位移、两列/单列响应式布局和文字层级；
- mosaic/rings 的差异由图标和文案表达，不再由旧渐变背景表达。

浅色主题当前的旧渐变和投影属于需要修复的漂移，不作为“视觉保持”基线。

## 7. 具体实施步骤

每个阶段单独提交，避免把 token 建设、文件移动和视觉调整混成一个难以回滚的变更。当前分支阶段 1-4 已完成；这些步骤保留给旧基线和回归审查使用。

### 阶段 0：建立基线清单（历史基线步骤）

1. 记录创意工坊在深色/浅色下关键元素的计算样式：hero、两张 feature card、icon、back button。
2. 清单至少包含 `background`、`border-color`、`border-radius`、`box-shadow`、`color`、`min-height`。
3. 不把浅色渐变/投影当成期望值；单独标记为已知漂移。
4. 用固定字符串搜索全部 `.creative-workshop` 和 `.creative-feature-` 选择器，确认只有待迁移区段和 React 使用点。

若未获得浏览器验证授权，阶段 0 仅使用源码和静态检查建立基线，不主动打开浏览器。

### 阶段 1：建立 token 权威文件（当前已完成）

新增 `src/styles/foundations/tokens.css`：

1. 搬移根部字体、正文尺寸、强调色和状态色定义。
2. 增加第一批 surface、text、border、radius、shadow 语义 token。
3. 用兼容别名维持现有 `--accent-*`、`--state-*` 调用点。
4. 将浅色值集中到 `:root[data-theme="light"], .app-shell.theme-light`。
5. 暂不替换未迁移组件中的硬编码，避免扩大首个提交。

注意：根元素的 `color` / `background`、字体应用规则属于 `base.css` 或旧 `styles.css`，不是 token 定义本身；`tokens.css` 只定义变量。

### 阶段 2：建立唯一入口（当前已完成）

新增 `src/styles/index.css` 并改动 `src/main.tsx`：

```css
@import "./foundations/tokens.css";
@import "../styles.css";
@import "../responsive.css";
@import "./features/creative-workshop.css";
```

要求：

- `main.tsx` 只能导入 `styles/index.css`；
- 不允许组件自行导入全局 feature CSS，避免懒加载时出现样式加载顺序和首次闪烁差异；
- 所有 `@import` 必须在 `index.css` 顶部；
- 后续模块在清单中按 foundations → legacy → shared → feature 的顺序排列。

### 阶段 3：迁移创意工坊参考模块（当前已完成）

新增 `src/styles/features/creative-workshop.css`，从旧 `styles.css` 搬移并合并：

1. `.creative-feature-shell`、`.creative-feature-back`；
2. `.creative-workshop`、滚动条；
3. hero、grid、card、icon、copy、enter；
4. light theme 相关规则；
5. 该模块的 1180px、900px、620px 响应式规则。

合并时不要先复制旧块再追加覆盖。每个基础选择器保留一个声明块，直接写最终扁平值。例如 `.creative-feature-card` 的基础块直接包含 270px、8px、纯色 token 和无阴影；删除旧 310px、24px、渐变和外投影声明。

浅色主题不再写 `.app-shell.theme-light .creative-feature-card` 的具体背景。它通过全局语义 token 自动变化。只有创意工坊确有独立主题差异时，才在主题根上覆盖 `--creative-*`，仍不重写组件属性。

完成后，从 `styles.css` 删除全部已迁移 `.creative-*` 规则，保证不存在双重所有者。

### 阶段 4：增加静态契约检查（当前已完成）

项目当前没有 Stylelint。为避免首轮增加较重工具链，可新增无依赖脚本 `scripts/check-style-contract.mjs`，并在 `package.json` 增加：

```json
"check:styles": "node scripts/check-style-contract.mjs"
```

脚本第一版只做确定性高的检查：

1. `features/creative-workshop.css` 中不得出现未获例外的十六进制、`rgb()`、`rgba()`；
2. 不得出现非 token 的 `border-radius` 和 `box-shadow` 值；
3. `styles.css` / `legacy.css` 不得再出现 `.creative-workshop` 或 `.creative-feature-`；
4. `creative-workshop.css` 不得出现 `.mosaic-`、`.growth-ring-` 等其他模块前缀；
5. `tokens.css` 不得出现组件类选择器；
6. `main.tsx` 只保留一个 CSS 入口导入。

脚本应输出文件、行号、违反规则的值以及修复提示，并允许通过邻近 `token-lint-allow` 注释处理真正例外。不要在第一版用脆弱正则尝试实现完整 CSS 解析器；若后续规则增多，再引入 Stylelint 及自定义插件。

### 阶段 5：按风险和收益迁移后续模块（Luna 当前入口）

当前进度：`explore-shell` 与 `growth-rings` 已完成单一所有权迁移，后续从 `mosaic-studio.css` 开始。

建议顺序：

1. `explore-shell.css`：已完成探索页父布局所有权；
2. `growth-rings.css`：已完成数据可视化色与 UI chrome 色分离；
3. `mosaic-studio.css`：下一步处理规则密集的画布和图像视觉例外；
4. 首页 archive 卡片族：先确认它们是否真的共享同一组件契约，再决定 shared token 或分别拥有；
5. 播放器与看图模块：最后迁移，避免同时触碰高交互区域。

每迁移一个模块，就把其前缀加入所有权清单。禁止先全局替换所有颜色再慢慢修 UI。

#### 5A：先泛化契约配置

当前已完成：

1. 新增 `scripts/style-contract.config.mjs`，把创意工坊路径、owned 前缀、外部前缀例外和颜色策略从检查器提取到清单。
2. 保持 `npm run check:styles` 命令不变，确保现有调用者无感。
3. 先只注册创意工坊，输出必须与当前脚本等价；不要在同一提交迁移新 CSS。
4. 静态检查通过后单独提交，作为后续模块迁移的基础设施基线。

#### 5B：每个模块采用同一个迁移工作包

Luna 对每个模块严格按以下顺序执行：

1. **盘点**：用固定字符串搜索模块前缀在 `styles.css`、`responsive.css`、目标 React 组件中的全部出现点，记录基础、主题、状态、响应式四类规则。
2. **裁决**：若同一属性存在远距离覆盖，用 `git blame` / `git log -L` 判断演进意图，明确最终视觉来源；不能把“当前计算值”自动等同于“产品意图”。
3. **分类**：逐个硬编码值标记为 `theme chrome`、`feature semantic`、`content/data-viz` 或 `one-off layout`。只有前两类必须 token 化。
4. **映射**：能表达现有含义时复用全局 token；含义不同则先建模块 token，不为追求数量少而错误复用。
5. **合并**：把基础、状态、主题 token 映射和断点规则搬入同一 feature 文件；同一选择器同一状态保留一个权威声明块。
6. **删除旧主权**：同时从 `styles.css` 和 `responsive.css` 删除该模块全部 owned 前缀。不能靠新文件后加载覆盖旧文件。
7. **登记契约**：在所有权清单注册路径、owned 前缀、允许的父级选择器和硬编码策略；必要例外必须说明视觉语义。
8. **静态验证**：运行 `npm run check:styles`，再用固定字符串确认 legacy 中 owned 前缀为 0。
9. **构建验证**：只有样式入口、导入路径或构建处理方式变化时运行 `npm run build`；纯声明搬移默认不扩大全量验证。
10. **提交**：一个模块一个提交。视觉修正与纯搬移若都较大，应拆成“保持现状迁移”与“消除已知漂移”两个提交。

#### 5C：影像年轮的特殊边界

影像年轮已作为 reference 完成迁移，因为前缀清晰，但不能照搬创意工坊的“禁止所有颜色字面量”策略：

- toolbar、panel、card、文字、边框、焦点、空状态属于 theme chrome，必须使用 `--growth-rings-*` 映射到全局 token；
- 年轮层、节点、完成/发射状态、SVG stroke/fill 属于数据可视化，可保留模块图形 token；
- `--growth-ring-hue` 与 HSL 计算属于数据输入，不提升到全局主题 token；
- 浅色主题只覆盖 `--growth-rings-*` 值，不重写 `.growth-ring-card` 等组件声明；
- 迁移完成后，`styles.css` 和 `responsive.css` 中 `.growth-ring-` / `.growth-rings-` 必须为 0。

#### 5D：千图成像的特殊边界

千图成像规则密集且包含舞台、图像、高亮、弹层、表单，建议再拆成一个模块文件但在文件内按区段组织。图片舞台纯黑、像素选中描边和进度插画允许作为内容/工具语义 token；panel、表单、按钮、文本和边框必须随主题 token 切换。不要把千图成像的紫/青品牌视觉提升成全局 action 色。

## 8. 创意工坊目标 CSS 轮廓

以下仅展示结构，Luna 实现时需迁移完整现有布局、状态和响应式声明：

```css
.creative-feature-shell {
  --creative-hero-bg: var(--color-surface-1);
  --creative-card-bg: var(--color-surface-2);
  --creative-icon-bg: var(--color-surface-accent);
  --creative-border: var(--color-border-subtle);
  --creative-title: var(--color-text-primary);
  --creative-copy: var(--color-text-secondary);
  --creative-muted: var(--color-text-muted);
  --creative-enter: var(--color-state-warning);
  --creative-radius: var(--radius-card);
  --creative-shadow: none;

  display: flex;
  /* 其余布局声明从现有最终结果迁移 */
}

.creative-workshop-hero {
  min-height: 170px;
  border: 1px solid var(--creative-border);
  border-radius: var(--creative-radius);
  color: var(--creative-title);
  background: var(--creative-hero-bg);
  box-shadow: var(--creative-shadow);
}

.creative-workshop-hero::after {
  display: none;
}

.creative-feature-card {
  min-height: 270px;
  border: 1px solid var(--creative-border);
  border-radius: var(--creative-radius);
  color: var(--creative-title);
  background: var(--creative-card-bg);
  box-shadow: var(--creative-shadow);
}

.creative-feature-card.feature-mosaic,
.creative-feature-card.feature-rings {
  background: var(--creative-card-bg);
}

.creative-feature-visual {
  width: 72px;
  height: 72px;
  border-radius: var(--creative-radius);
  color: var(--color-action-hover);
  background: var(--creative-icon-bg);
}
```

如果两个 feature 变体最终完全没有样式差异，应删除 `.feature-mosaic` / `.feature-rings` CSS 块，但保留 React class 暂时无害。不要为了“将来可能使用”保留空或重复规则。

## 9. 验证与验收

### 9.1 每个阶段的静态检查

- `rg -n -F ".creative-workshop" src/styles.css` 无结果；
- `rg -n -F ".creative-feature-" src/styles.css` 无结果；
- `npm run check:styles` 通过；
- 检查 `main.tsx` 只有 `styles/index.css` 一个样式入口；
- 检查 `.app-shell.theme-light` 与 `:root[data-theme="light"]` 均能获得相同的全局语义 token；
- 检查模块 CSS 不含其他功能前缀；
- 检查没有 `!important`；
- 检查 hover、focus-visible、disabled 和移动端规则未在搬移中丢失。

对后续模块，将以上两个创意前缀替换为该模块在所有权清单声明的全部 owned 前缀，并同时检查 `src/responsive.css`。检查器通过只证明契约没有明显回退，不证明视觉等价。

### 9.2 构建检查

样式入口和 `@import` 发生变化后，建议执行一次 `npm run build`，因为只有构建才能确认 Vite 的 CSS 解析、导入路径和最终打包顺序。运行前应按项目规则先说明命令和原因；不需要因此运行全量测试。

### 9.3 视觉验收矩阵

只有用户明确要求浏览器验证时才执行。最小矩阵：

| 视口 | 主题 | 页面/状态 | 验收重点 |
| --- | --- | --- | --- |
| 桌面 >1180px | 深色 | 创意工坊首页 | 两列、扁平 hero/card、无旧渐变 |
| 桌面 >1180px | 浅色 | 创意工坊首页 | 与深色结构一致，无旧渐变和浮起投影 |
| 901-1180px | 深/浅 | 创意工坊首页 | 两列不溢出 |
| <=620px | 深/浅 | 创意工坊首页 | 单列、hero padding 正确、卡片文字不裁切 |
| 桌面 | 深/浅 | 打开千图成像/影像年轮 | 返回按钮 token 正确，子功能样式未被创意入口模块污染 |
| 键盘 | 深/浅 | card/back button focus | 焦点可见且颜色满足主题 |

### 9.4 完成定义

创意工坊参考迁移只有同时满足以下条件才算完成：

- 创意工坊选择器只存在于一个 feature CSS 文件；
- 深色和浅色只通过 token 切换，不存在组件级主题颜色覆盖；
- 旧渐变、大圆角、圆形图标和后期扁平覆盖不再同时存在；
- 新模块中颜色、圆角和阴影均使用语义或私有 token；
- 现有路由、点击、预加载、返回和响应式行为不变；
- 静态契约检查与构建通过；
- 没有顺手迁移无关模块。

### 9.5 后续模块的通用完成定义

任一模块迁移只有同时满足以下条件才算完成：

- 所有 owned 前缀只存在于 owner 文件和对应 React className 使用点；
- theme chrome 不含未批准的颜色、圆角和阴影字面量；
- 深浅主题通过模块 token 赋值切换，不复制完整组件规则；
- 数据可视化/内容色与 UI chrome 已明确分组，例外有邻近原因注释；
- 基础、交互状态、disabled、focus、主题、响应式规则均已盘点，无规则静默丢失；
- `npm run check:styles` 通过；若改了入口或构建路径，`npm run build` 通过；
- Git diff 只包含本模块、token 的必要增量、所有权配置和文档状态更新。

## 10. 风险与回滚

### 10.1 CSS 导入顺序改变

风险：新入口的导入顺序可能让旧全局选择器覆盖新模块。

控制：已迁移选择器必须从旧文件删除；不要依赖“feature 文件最后导入所以总能赢”。入口顺序只是保险，唯一所有权才是根本。

### 10.2 自定义属性继承边界错误

风险：token 只定义在 `.creative-workshop`，导致同级返回按钮或子功能页面拿不到变量。

控制：功能私有 token 定义在 `.creative-feature-shell`；必要时为独立渲染场景提供带 fallback 的局部映射。

### 10.3 浅色主题视觉变化

风险：移除旧浅色渐变后，视觉截图会变化。

控制：这是已明确的目标修复。提交说明中单独列出“浅色创意工坊统一为扁平 archive 风格”，不要伪装成纯文件搬移。

### 10.4 过度 token 化

风险：生成大量只使用一次、名字等于值的 token，维护成本反而上升。

控制：全局 token 必须有跨模块稳定语义；功能内重复值使用私有 token；一次性布局值保留局部声明。

### 10.5 一次性全局替换

风险：相同色值在不同上下文表达不同含义，机械替换会错误耦合。

控制：按模块、按语义迁移。每次只处理一个选择器前缀，并单独提交。

回滚单位应是阶段提交：token 建设、入口建设、创意工坊迁移、契约检查分别可独立回退。

## 11. 建议提交拆分

历史参考迁移已按以下提交完成：

1. `refactor(styles): establish semantic token foundation`
2. `refactor(styles): give creative workshop single style ownership`
3. `chore(styles): enforce token and selector ownership`

阶段 5A 已完成：

1. `chore(styles): make style ownership contract configurable`

阶段 5B 已完成：

1. `refactor(styles): give explore shell single style ownership`
2. `refactor(styles): give growth rings single style ownership`

后续建议继续拆为：

1. `refactor(styles): give mosaic studio single style ownership`

不要把 growth rings、mosaic 或首页卡片等多个模块塞进同一个提交。每个提交都应保持应用可构建。

## 12. 给 5.6 Luna 的执行约束

1. 先读取本文件、根目录 `AGENTS.md`、`src/styles/index.css`、`tokens.css`、`creative-workshop.css` 和检查器，确认当前阶段；不要假设问题描述中的行号仍有效。
2. 若当前文件已存在，不重建 token foundation、单一入口或已迁移模块；当前分支从千图成像的阶段 5B 工作包开始。
3. 一次只选择一个明确模块。使用固定字符串搜索它的前缀，不做全仓颜色替换或无关格式化。
4. 先输出迁移盘点与最终视觉裁决，再动 CSS；遇到远距离覆盖必须说明保留哪一套及原因。
5. 不改 React DOM 和行为，除非 token 继承边界确实无法覆盖壳层；若需增加 class，只做最小语义标记。
6. 使用 `apply_patch` 修改文件；从 legacy 搬移后立即删除原规则，保持唯一所有权。
7. 扩展检查器时优先配置驱动，不为每个模块复制一套检查函数；不要用正则模拟完整 CSS parser。
8. 静态验证默认只运行 `npm run check:styles` 和固定前缀搜索。入口/构建路径变化时，先说明再运行 `npm run build`；不运行全量测试或浏览器检查，除非用户明确要求。
9. 完成后按模块提交 Git；只提交本需求文件，保留用户已有改动。
10. 每次迁移结束更新第 1.1 节状态表和所有权表，使下一次 Luna 执行能从代码真实状态继续。

## 13. 后续治理指标

不建议用“全仓硬编码颜色必须立即归零”作为短期目标。更实用的指标是：

- 已迁移模块的硬编码 UI chrome 值为 0；
- 已迁移前缀在 legacy 中为 0；
- 每个已迁移选择器只有一个文件所有者；
- 新增功能默认使用语义 token；
- 浅色主题新增规则优先改 token，不新增组件级主题覆盖；
- `styles.css` 行数和受管前缀数量按模块迁移持续下降。
- 所有权清单中的模块数量只增不减，owner 前缀在 legacy 中持续保持为 0；
- 组件级浅色选择器数量只在已迁移模块减少，不以全仓一次归零为短期目标。

当创意工坊、探索壳、影像年轮和千图成像四个模块完成迁移后，再评估引入 Cascade Layers 和 Stylelint。届时已有真实规则可验证工具设计，不会为了架构而架构。
