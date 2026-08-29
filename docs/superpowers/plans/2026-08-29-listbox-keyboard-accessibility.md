# 自定义选择器与搜索结果键盘可访问性改造方案

## 文档信息

- 状态：待实施
- 目标执行模型：GPT-5.6 Luna
- 适用范围：播放器选项、系列菜单、首页影片搜索、看图图集搜索
- 方案原则：保留现有视觉样式，补齐键盘、焦点和 ARIA 语义

## 1. 背景与问题

当前项目有两类自定义弹出控件：

1. 选择型控件：`ControlSelect` 和 `SeriesMenu`。
2. 搜索候选控件：首页影片搜索和看图图集搜索。

现状存在以下问题：

- 自定义选择器只有点击和 Escape 关闭逻辑，没有完整的上下键、Home/End、Enter/Space 行为。
- 搜索候选项的 `aria-selected` 固定为 `false`，没有键盘高亮项。
- 搜索输入框不是完整的 combobox 语义，缺少 `aria-activedescendant`。
- 候选项点击可能先触发输入框 blur，导致候选层卸载或选择失败。
- 中文输入法组合期间没有统一处理 Enter，可能误提交搜索。
- `SeriesMenu` 的 outside click 和 Escape 逻辑位于 `App.tsx`，组件自身不拥有完整的弹层生命周期。

相关代码位置：

- `src/ControlSelect.tsx:31-104`
- `src/SeriesMenu.tsx:29-65`
- `src/PlayerTopBar.tsx:173-228, 259-299`
- `src/PhotoAlbumSearchRow.tsx:22-59`
- `src/App.tsx:3783-3802`
- 可参考已有候选交互：`src/TagDialog.tsx:284-314`、`src/PhotoAlbumTagDialog.tsx:101-125`

## 2. 目标与非目标

### 目标

- 所有自定义选择器可以完全脱离鼠标完成打开、浏览、选择和关闭。
- 首页和看图搜索使用一致的候选导航模型。
- 键盘用户、读屏用户和中文输入法用户均能稳定完成搜索。
- 保持现有弹层尺寸、定位、颜色和业务回调，降低视觉回归风险。
- 所有 active option 都有可见样式和正确的 ARIA 状态。

### 非目标

- 不修改搜索算法、排序逻辑、分页逻辑或路由结构。
- 不重做播放器工具栏和搜索结果卡片的视觉设计。
- 不在本次任务中迁移全部自定义选择器为原生 `select`。
- 不改造 `TagDialog` 和 `PhotoAlbumTagDialog` 的业务行为；它们只作为现有交互参考。

## 3. 技术决策

### 3.1 选择器保留 custom listbox

项目已有大量 `.control-select-list` 的定位、主题、播放器和响应式样式。直接替换成原生 `select` 会改变弹出菜单的渲染方式，并扩大 CSS 回归范围。

本次采用以下方案：

- `ControlSelect`、`SeriesMenu`：使用 roving tabindex 的 custom listbox。
- 首页影片搜索、看图图集搜索：使用输入框保持焦点的 combobox + `aria-activedescendant`。
- 未来如果确认原生菜单视觉可接受，再单独评估原生 `select` 迁移，不与本次修复绑定。

### 3.2 共用纯键盘索引逻辑

新增一个小型纯工具模块 `src/listboxNavigation.ts`，仅包含：

- 根据按键计算下一个索引。
- ArrowUp/ArrowDown 的循环边界处理。
- Home/End 的首尾定位。
- 空列表和索引越界保护。

工具模块不持有 React state、不操作 DOM，组件继续负责自己的焦点和关闭生命周期。

## 4. 统一交互契约

| 控件状态 | 按键 | 行为 |
| --- | --- | --- |
| 选择器关闭 | `Enter`、`Space` | 打开菜单，定位到当前已选项 |
| 选择器关闭 | `ArrowDown`、`ArrowUp` | 打开菜单，定位到当前已选项 |
| 选择器打开 | `ArrowDown`、`ArrowUp` | 移动 active option，循环到首尾 |
| 选择器打开 | `Home`、`End` | 定位到第一项或最后一项 |
| 选择器打开 | `Enter`、`Space` | 提交 active option 并关闭 |
| 选择器打开 | `Escape` | 关闭菜单，焦点还原到 trigger，不改变值 |
| 选择器打开 | `Tab` | 关闭菜单，允许浏览器继续移动焦点 |
| 搜索输入框 | `ArrowDown`、`ArrowUp` | 移动候选项 active index |
| 搜索输入框 | `Enter` | 有 active option 时打开该项；无 active option 时保留原有提交语义 |
| 搜索输入框 | `Escape` | 先关闭候选层并保留查询文本 |
| 搜索输入框 | 中文输入法组合期间 `Enter` | 不提交、不选择候选 |

搜索输入框的 `Home` 和 `End` 只有在已经存在 active option 时才用于跳转候选首尾；没有 active option 时保留输入框原生的光标移动行为。

## 5. 文件级实施计划

### 5.1 新增 `src/listboxNavigation.ts`

实现建议：

- 导出 `moveListboxIndex(currentIndex, optionCount, key)`。
- 返回 `-1` 表示没有 active option，避免空数组时返回非法索引。
- 使用纯函数，不在函数内部修改数组、ref 或外部状态。
- 组件只传入 `ArrowUp`、`ArrowDown`、`Home`、`End` 等已识别按键。

### 5.2 改造 `src/ControlSelect.tsx`

1. 使用 `useId()` 生成 listbox ID 和 option ID；如需兼容 CSS 查询，可去除 ID 中的冒号。
2. 增加 `activeIndex` state，初始化为当前 `value` 的索引。
3. 当 `options` 或 `value` 变化时，将 active index 重置或限制在合法范围。
4. trigger 补充：
   - `aria-controls`
   - `aria-expanded`
   - 保留现有 `aria-haspopup="listbox"` 和 `aria-label`
5. 打开菜单后将焦点移到 active option，使用 roving tabindex：
   - active option 为 `tabIndex={0}`。
   - 其他 option 为 `tabIndex={-1}`。
6. option 处理上下键、Home/End、Enter/Space、Escape。
7. 点击或键盘确认后调用原有 `onChange`，关闭菜单，并将焦点还给 trigger。
8. 鼠标移动到 option 时同步 active index，保证鼠标和键盘状态一致。
9. 保留 outside pointer 关闭逻辑；增加焦点离开组件时的关闭处理。
10. disabled 状态不允许打开，也不触发焦点移动。

需要特别注意：

- 打开菜单时使用 `requestAnimationFrame` 等待 option 渲染完成后再 focus。
- focus 时可使用 `preventScroll: true`，避免页面整体跳动；菜单内部再对 active option 调用 `scrollIntoView({ block: "nearest" })`。
- 不要在 state updater 内修改 option ref 或其他外部状态。

### 5.3 改造 `src/SeriesMenu.tsx`

1. 使用与 `ControlSelect` 一致的 active index、ID 和 roving tabindex 规则。
2. 将“全部系列”固定为索引 0，后续系列从索引 1 开始。
3. trigger 增加 `aria-controls`，listbox 增加稳定 `id` 和正确的 active option。
4. 选择后继续调用现有 `onSelectSeries`，不改变系列筛选业务逻辑。
5. 组件内部负责自身的 outside click、Escape 和焦点恢复。
6. 删除或停用 `App.tsx:3783-3802` 的重复 SeriesMenu 全局监听，避免父子组件同时关闭菜单。
7. 如果因为现有状态控制暂时不能移除父级监听，至少保证 Escape 不会触发两次，并确保关闭后焦点只恢复到 SeriesMenu trigger。

### 5.4 改造 `src/PlayerTopBar.tsx`

作用范围：`home-top-search`、`HomeSearchResultItem`。

1. 增加 `activeHomeSearchIndex`，初始值为 `-1`。
2. 查询文本、结果 ID 集合或搜索范围变化时重置 active index，避免索引指向已经替换的结果。
3. 输入框补充：
   - `role="combobox"`
   - `aria-autocomplete="list"`
   - `aria-controls="home-search-results"`
   - `aria-expanded`
   - `aria-activedescendant`
4. 给每个 `HomeSearchResultItem` 生成稳定 option ID。
5. 将 option 的 `aria-selected` 绑定到 `index === activeHomeSearchIndex`，移除固定的 `aria-selected="false"`。
6. 输入框处理 ArrowUp/ArrowDown、Home/End、Enter、Escape。
7. Enter 行为：
   - 有 active option：选择该影片。
   - 没有 active option：保留现有选择第一条结果的兼容行为。
   - 搜索 pending 或无结果：不执行选择。
8. 增加 `isComposingRef`，组合输入期间忽略 Enter。
9. `HomeSearchResultItem` 增加：
   - `onMouseEnter`，同步 active index。
   - `onMouseDown={event => event.preventDefault()}`，避免输入框 blur 导致候选层提前卸载。
   - `tabIndex={-1}`，避免每个候选都成为额外 Tab 停靠点。
10. active option 变化时滚动到可视区域内。
11. 结果数量使用 `role="status"` 和 `aria-live="polite"` 提供读屏反馈，loading 和空结果也要有可读状态。
12. 选择影片后关闭候选层并清理 active index；是否清空查询沿用当前业务行为，不在本次任务擅自改变。

### 5.5 改造 `src/PhotoAlbumSearchRow.tsx`

1. 增加 `activeSearchIndex`、`useId()` 和 IME composing 状态。
2. 输入框采用与首页搜索完全一致的 combobox ARIA 结构。
3. 查询、结果列表或失焦时清理无效 active index。
4. 候选 option 增加稳定 ID、`aria-selected`、`onMouseEnter`、`onMouseDown` 和 `tabIndex={-1}`。
5. Enter 行为：
   - 有 active 图集：调用现有 `onSelect(album)`。
   - 没有 active 图集：继续调用现有 `onSubmit()`，保持应用搜索条件的语义。
6. Escape 只关闭候选层并保留查询，清空仍由现有清空按钮负责。
7. 保留现有 `onBlur` 的焦点离开判断，确保点击候选时不会误关闭。
8. 空结果、搜索中和结果数量变化时，`aria-activedescendant` 必须为空或指向真实 option。

### 5.6 修改 `src/styles.css`

只增加状态样式，不进行视觉重构：

- `.home-top-search-result.is-active` 或 `[aria-selected="true"]`。
- `.photo-search-result.is-active` 或 `[aria-selected="true"]`。
- `.control-select-list button.is-highlighted`。
- `.series-menu-list button.is-highlighted`。

样式要求：

- 明确区分 selected、keyboard highlighted、hover 和 focus-visible。
- 深色主题和浅色主题都覆盖 active 状态。
- 保持现有缩略图尺寸、圆角、弹层宽度和 z-index。
- active 状态不能改变卡片尺寸，避免候选列表跳动。
- 继续保留自定义滚动条样式。

## 6. 状态与 ARIA 验收模型

### 选择器

- trigger：`aria-haspopup="listbox"`、`aria-expanded`、`aria-controls`。
- listbox：稳定 `id`、`role="listbox"`。
- option：稳定 `id`、`role="option"`、正确的 `aria-selected`、roving tabindex。
- 打开时焦点位于 active option；关闭时焦点回到 trigger。

### 搜索框

- input：`role="combobox"`、`aria-autocomplete="list"`、`aria-expanded`、`aria-controls`、`aria-activedescendant`。
- listbox：稳定 `id`、`role="listbox"`。
- option：稳定 `id`、`role="option"`、`aria-selected` 与 active index 同步、`tabIndex={-1}`。
- 输入框始终保持焦点，候选导航通过 `aria-activedescendant` 表达。

## 7. 验证计划

### 静态验证

- 检查所有 `role="listbox"` 都有稳定 ID。
- 检查所有 `aria-activedescendant` 都只在对应候选存在时设置。
- 检查不再存在固定的 `aria-selected="false"` 搜索候选。
- 执行 `npm run build`，验证 TypeScript 和 Vite 构建。
- 不运行全量测试，不启动开发服务器，不进行无关页面检查。

### 定点交互验收

需要在获得浏览器检查授权后，至少覆盖：

- 播放器控制栏、播放列表、演员视图、看图工具栏中的 `ControlSelect`。
- 系列菜单的鼠标、键盘和 outside click。
- 首页搜索的 0、1、多个结果及 loading 状态。
- 看图搜索的候选选择和“提交查询”两种 Enter 行为。
- 中文输入法组合期间按 Enter 不误提交。
- 长候选列表 active option 自动滚动。
- 深色、浅色主题下 active/focus 对比度和焦点可见性。
- disabled 控件无法打开，Tab 可以离开菜单并继续移动。

## 8. 风险与回滚

- `ControlSelect` 被多个业务模块复用，优先保持现有 props 不变，降低调用方改动范围。
- `SeriesMenu` 的父级状态监听移除后，需要确认路由切换和播放器模式切换仍能主动关闭菜单。
- 搜索 Enter 行为存在首页和看图差异，必须保留“有 active 选择、无 active 提交”的兼容规则。
- 如果 custom listbox 在某个浏览器或读屏组合下表现异常，可将单个简单场景回退为原生 `select`，不回滚搜索 combobox 的键盘修复。

## 9. 交付清单

- [ ] 新增 `src/listboxNavigation.ts`。
- [ ] 完成 `ControlSelect` 键盘和焦点管理。
- [ ] 完成 `SeriesMenu` 键盘和焦点管理。
- [ ] 完成首页影片搜索 combobox 交互。
- [ ] 完成看图图集搜索 combobox 交互。
- [ ] 增加深色和浅色主题 active 样式。
- [ ] 通过 `npm run build`。
- [ ] 检查 `git diff` 只包含本需求相关文件。
- [ ] 提交 Git，建议提交信息：`fix(accessibility): complete listbox and search keyboard navigation`。
