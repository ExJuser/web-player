# 剪辑入口与标记提示体验优化 Implementation Plan

> **For agentic workers:** 按本方案任务逐项实现，任务使用 checkbox（`- [ ]`）跟踪。

**Goal:** 将剪辑标记入口从「影片工具」弹层移到时间轴行“标记高能”旁边（替换原剪刀+数量按钮），把“生成剪辑版”入口移入「影片工具」，并让“是否已进入标记状态”的提示（按钮状态 + 时间轴起点标记）足够明显。

**Architecture:** 复用 `useVideoEditSegmentController` / `useHighEnergySegmentController` 已维护的 `pendingStart` 状态，由 `App` 计算当前视频对应的时间并经 `PlayerControlBar` 分别传给时间轴行（剪辑）与相关组件。不改动标记/保存/生成流程、数据结构与存储。交互模式与“标记高能”保持一致。

**Tech Stack:** React、TypeScript、现有播放器控制栏组件与 CSS。

## 已确认的设计决策

1. **“剪辑”按钮采用拆分控件**：主区点击 = 进入标记（与“标记高能”一致）；有片段时主区旁出现 caret + 数量徽标，点开管理弹层（列表/跳转/删除）。
2. **时间轴起点标记对剪辑与高能两个 pending 流程都做**，视觉对称。

## Global Constraints

- 仅「特殊」媒体模式下显示相关入口，行为不变。
- 高能起点与剪辑起点可同时显示（两 controller 独立 pending，保持现状）。
- 不修改 `useVideoEditSegmentController`、`useHighEnergySegmentController`、`server/highlightMontage.mjs` 的业务逻辑。
- 浅色/深色主题都要覆盖（`.app-shell.theme-light` 与 `:root[data-theme="light"]`）。
- 弹层列表沿用项目 `custom-scrollbar`，不暴露原生滚动条；控件位于控制栏内，不覆盖视频画面。
- 按项目最小修改规则仅做静态自检，不运行浏览器检查或全量测试。

---

### Task 1: 时间轴行新增“剪辑”拆分按钮并移除旧剪刀菜单

**Files:**
- Modify: `src/PlayerTimelineControls.tsx`
- Modify: `src/PlayerEditSegmentMenu.tsx`

**Interfaces:**
- `PlayerTimelineControls` 移除：`canGenerateMontage`、`montageDisabledReason`、`onGenerateMontage`。
- `PlayerTimelineControls` 新增：`isEditSegmentMarkDisabled: boolean`、`isEditSegmentMarkPending: boolean`、`editSegmentPendingStartTime: number | null`、`onMarkEditSegment: () => void`。
- `PlayerEditSegmentMenu` 移除：`canGenerate`、`disabledReason`、`onGenerate`。

- [ ] **Step 1: 重构 `PlayerEditSegmentMenu` 为纯管理弹层**

  移除“生成剪辑版”按钮与 `canGenerate` / `disabledReason` / `onGenerate` props；保留片段列表（跳转/删除）与弹层开关逻辑。空态文案改为 `点击「剪辑」按钮，依次标记保留起点和终点。`

- [ ] **Step 2: 在 `PlayerTimelineControls` 渲染拆分按钮**

  - 主区：点击调用 `onMarkEditSegment`；pending 时文案 `设为终点 · MM:SS`（`formatTime(editSegmentPendingStartTime)`）+ `.active` 高亮；`aria-pressed`；禁用条件沿用 `isEditSegmentMarkDisabled`。
  - caret 区：有片段时显示（含数量徽标），打开管理弹层（渲染重构后的 `PlayerEditSegmentMenu`）；`aria-expanded`、Escape/外点关闭沿用现有机制。

- [ ] **Step 3: 移除旧的 `PlayerEditSegmentMenu` 直挂**

  删除原“剪刀+数量”直挂占位，改用 Step 2 的拆分按钮结构。

### Task 2: “生成剪辑版”移入影片工具

**Files:**
- Modify: `src/PlayerMediaActionControls.tsx`

**Interfaces:**
- 移除：`isEditSegmentMarkDisabled`、`isEditSegmentMarkPending`、`onMarkEditSegment`。
- 新增：`canGenerateMontage: boolean`、`montageDisabledReason: string`、`onGenerateMontage: () => void`。

- [ ] **Step 1: 移除“标记剪辑片段”菜单项**及其对应 props。
- [ ] **Step 2: 新增“生成剪辑版”菜单项**

  在“创建修复版”之后渲染：`✂ 生成剪辑版`，`strong`+`small` 双行（small：`根据剪辑保留片段生成影片`），`disabled={!canGenerateMontage}`，`title` 与就近小字展示 `montageDisabledReason`；点击 `runToolAction(onGenerateMontage)`。样式对齐现有菜单项（背景/禁用态显式覆盖，含浅色主题）。

### Task 3: 控制栏接线

**Files:**
- Modify: `src/PlayerControlBar.tsx`

- [ ] **Step 1:** 将 `canGenerateMontage` / `montageDisabledReason` / `onGenerateMontage` 从 `PlayerTimelineControls` 改传 `PlayerMediaActionControls`。
- [ ] **Step 2:** 将 `isEditSegmentMarkDisabled || !duration`、`isEditSegmentMarkPending`、`editSegmentPendingStartTime`、`onMarkEditSegment` 传入 `PlayerTimelineControls`。

### Task 4: App 传递剪辑 pending 起点时间与文案修正

**Files:**
- Modify: `src/App.tsx`

- [ ] **Step 1:** 在 `isCurrentEditSegmentMarkPending` 后增加：

  ```tsx
  const editSegmentPendingStartTime = isCurrentEditSegmentMarkPending ? pendingEditSegmentStart?.time ?? null : null;
  ```

  调用 `PlayerControlBar` 时传入 `editSegmentPendingStartTime={editSegmentPendingStartTime}`（参照现有 `highEnergyPendingStartTime` 传法）。

- [ ] **Step 2:** `highlightMontageDisabledReason` 文案（约 2916 行）：`请先用剪刀标记要保留的片段。` → `请先用「剪辑」标记要保留的片段。`

### Task 5: 时间轴 pending 起点标记（剪辑 + 高能）

**Files:**
- Modify: `src/PlayerTimelineControls.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1:** 在 `.timeline-track` 内新增非交互起点标记

  剪辑 pending：`editSegmentPendingStartTime !== null` 时渲染 `left: editSegmentPendingStartTime / duration * 100%` 的竖线；高能 pending：`highEnergyPendingStartTime !== null` 时同样渲染（同一样式、同一色系）。`pointer-events: none`，不遮挡进度条交互。起点与终点确定后随 pending 状态消失。

- [ ] **Step 2: 新增样式**

  `.timeline-pending-marker`：琥珀色竖线（与 `.highlight-pending-chip` 同色系），深/浅主题均覆盖。

### Task 6: 样式与响应式

**Files:**
- Modify: `src/styles.css`
- Modify: `src/responsive.css`

- [ ] **Step 1:** 新“剪辑”主区/caret 按钮样式

  基础外观与 `.timeline-highlight-action` 一致；`.active` 用 teal 色系（对齐 `.timeline-edit-menu-button.active` 的 `#72e6c4`），与高能琥珀色区分；深/浅主题双选择器覆盖。

- [ ] **Step 2:** 清理失效规则

  移除 `.timeline-edit-generate` 相关规则（按钮已迁至影片工具，菜单项样式复用现有 `.player-tool-menu-popover button`）。

- [ ] **Step 3: 响应式调整（`responsive.css`）**

  - ≤720px：原 `.timeline-edit-menu` 的 grid 定位规则（grid-column: 2; grid-row: 1）替换为拆分按钮与“标记高能”同处一行的定位，避免与进度条网格冲突。
  - 全屏/影院（约 567–571 行）：从隐藏列表移除 `.timeline-edit-menu`，剪辑按钮在全屏/影院保留可见（与“标记高能”一致）；影片工具本就被隐藏，生成剪辑版不可达与现状一致。

### Task 7: 清理与静态自检

- [ ] **Step 1:** 若 `.highlight-control-row` / `.highlight-pending-chip` 不再被引用，删除死代码 `src/PlayerHighlightControls.tsx` 及对应样式；否则保留并注明引用处。
- [ ] **Step 2: 静态自检**

  ```powershell
  git diff --check
  npx tsc --noEmit
  ```

  预期：无类型错误；属性链（`App → PlayerControlBar → PlayerTimelineControls / PlayerMediaActionControls`）名称与类型一致。

- [ ] **Step 3: 提交实现**

  ```powershell
  git add -- src/App.tsx src/PlayerControlBar.tsx src/PlayerTimelineControls.tsx src/PlayerEditSegmentMenu.tsx src/PlayerMediaActionControls.tsx src/styles.css src/responsive.css
  git commit -m "feat(player): 剪辑入口移至标记高能旁，生成剪辑版移入影片工具，增强标记状态提示"
  ```

  若 Task 7 Step 1 删除了 `src/PlayerHighlightControls.tsx`，一并 `git add`。

## 不做的事

- 不修改 `useVideoEditSegmentController` / `useHighEnergySegmentController` 的标记、保存逻辑。
- 不修改 `server/highlightMontage.mjs` 生成流程与产物。
- 不新增快捷键；不改“标记高能”按钮自身行为（仅新增起点标记）。
- 不改数据结构与存储、不做迁移。
