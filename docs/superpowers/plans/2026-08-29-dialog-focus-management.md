# 弹窗焦点管理与关闭层级改造方案

## 文档信息

- 状态：待实施
- 目标执行模型：GPT-5.6 Luna
- 适用范围：项目内所有真正的模态弹窗、确认框和嵌套弹窗
- 方案原则：统一无障碍行为，保持现有业务逻辑和视觉样式

## 1. 背景与问题

当前多个组件都重复实现了以下结构：

```tsx
<div className="modal-backdrop" role="presentation">
  <section role="dialog" aria-modal="true">...</section>
</div>
```

但这些实现没有共享焦点生命周期，具体问题如下：

- 打开弹窗时没有统一记录触发按钮，也没有统一设置初始焦点。
- `Tab` 可以离开弹窗，焦点可能落到被遮挡的播放器或页面控件。
- 关闭后焦点不会稳定恢复到打开弹窗的触发元素。
- Escape 逻辑分散在组件内部、`App.tsx` 全局监听和部分业务 hook 中。
- 多个弹窗同时存在时，Escape 可能关闭错误的层级，或者一次关闭多个状态。
- 外层 backdrop 使用 `onMouseDown`，不同组件对 outside click、pending 状态和嵌套弹窗的规则不一致。
- 多个输入框依赖分散的 `autoFocus`，异步渲染或 StrictMode 下初始焦点可能不稳定。
- `CacheStatusDialog` 等组件同时渲染父弹窗和嵌套确认弹窗，没有统一的弹窗栈概念。

重点证据：

- [DeleteConfirmDialog.tsx:35-75](/D:/code/codex/web-player/src/DeleteConfirmDialog.tsx:35)
- [FolderAccessDialog.tsx:20-63](/D:/code/codex/web-player/src/FolderAccessDialog.tsx:20)
- [ActorEditDialog.tsx:54-107](/D:/code/codex/web-player/src/ActorEditDialog.tsx:54)
- [App.tsx:6397-6467](/D:/code/codex/web-player/src/App.tsx:6397)
- [CacheStatusDialog.tsx:66-221](/D:/code/codex/web-player/src/CacheStatusDialog.tsx:66)
- [useDraggableDialog.ts:22-95](/D:/code/codex/web-player/src/useDraggableDialog.ts:22)

## 2. 目标与非目标

### 目标

- 所有模态弹窗遵循同一套打开、聚焦、Tab 循环、Escape、outside click 和关闭恢复规则。
- 同时打开多个弹窗时，只允许最上层弹窗响应 Escape 和 Tab。
- 确认框、表单框、信息框和异步任务框可以分别声明合适的初始焦点和关闭策略。
- 支持现有可拖拽弹窗、嵌套确认弹窗和异步 pending 状态。
- 保留现有 className、布局、主题和业务回调，减少视觉回归。

### 非目标

- 不在本次任务中重做弹窗视觉设计、尺寸和动画。
- 不改变业务状态机、数据持久化和确认文案。
- 不将所有非模态 popover 强制改造成 modal。
- 不在没有必要时引入 Portal、body 滚动锁或全局 `inert`，避免影响播放器全屏和沉浸式看图。

## 3. 弹窗分类

只有真正阻断背景交互的组件才迁移到 `ModalDialog`。非模态浮层必须单独处理。

### 3.1 模态弹窗

以下组件属于本次迁移范围：

- `DeleteConfirmDialog`
- `RenameVideoDialog`
- `FolderAccessDialog`
- `MediaRootPromptDialogs`
- `RatingDialog`
- `TagDialog`
- `PhotoAlbumTagDialog`
- `ActorEditDialog`
- `HighEnergyTagDialog`
- `DanmakuDialog`
- `AiSubtitleDialog`
- `EmbeddedSubtitleDialog`
- `ShortcutDialog`
- `CompatibleMediaDialogs`
- `HighlightMontageDialogs`
- `LadaRestorationDialogs`
- `MediaProcessingTaskDialog`
- `CacheStatusDialog`
- `HomeTagExplorerDialog`
- `MosaicStudioSection` 内的目标图选择和作品删除弹窗
- `MultiViewPlayer` 内的多路选片弹窗

### 3.2 非模态浮层

以下组件不接入 modal focus trap：

- [PlayerOptionControls.tsx:93-106](/D:/code/codex/web-player/src/PlayerOptionControls.tsx:93) 的“更多播放设置” popover。
- `PlayerEditSegmentMenu`、看图工具面板和其他没有 `aria-modal="true"` 的局部菜单。

这些组件后续可以统一为 `Popover`，但不能被本次 `ModalDialog` 的焦点陷阱误伤。它们仍应保留 outside click 关闭和触发按钮焦点恢复，但不阻止 Tab 浏览页面其他区域。

## 4. 技术方案

### 4.1 新增统一基础组件

新增 `src/ModalDialog.tsx`，导出 `ModalDialog` 和 `DialogStackProvider`。

建议 API：

```ts
type ModalDialogProps = {
  open: boolean;
  labelledBy?: string;
  describedBy?: string;
  ariaLabel?: string;
  onClose: () => void;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  busy?: boolean;
  nested?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocusRef?: RefObject<HTMLElement | null>;
  dialogRef?: RefObject<HTMLElement | null>;
  className?: string;
  backdropClassName?: string;
  children: ReactNode;
};
```

实现要求：

- 支持 `as="section" | "form" | "div"`，让现有表单弹窗保持原有 DOM 语义。
- `dialogRef` 与内部 ref 合并，兼容 `TagDialog` 和 `HomeTagExplorerDialog` 的拖拽逻辑。
- 组件负责渲染 backdrop、surface、`role="dialog"`、`aria-modal="true"` 和标题关联属性。
- surface 默认 `tabIndex={-1}`，当没有可聚焦控件时仍可接收焦点。
- 组件自动阻止 surface 的 pointer 事件冒泡，backdrop 使用 `onPointerDown` 支持鼠标和触摸。
- 允许调用方传入表单 `onSubmit`、拖拽 style 等 surface 属性，但不能覆盖焦点陷阱和关闭逻辑。

### 4.2 弹窗栈

`DialogStackProvider` 放在 [main.tsx:7-10](/D:/code/codex/web-player/src/main.tsx:7) 的 `App` 外层。

弹窗栈记录：

```ts
type DialogRegistration = {
  id: string;
  dialogRef: RefObject<HTMLElement | null>;
  onEscape: () => void;
  closeOnEscape: boolean;
};
```

行为规则：

- 弹窗打开时注册，关闭或卸载时注销。
- 使用稳定的 `useId()` 作为注册 ID，确保 StrictMode 重复挂载不会留下脏注册。
- 按实际打开顺序记录层级，最后注册的弹窗是 topmost。
- 只有 topmost 弹窗可以响应全局 Escape 和 focusin 保护。
- provider 只在存在注册弹窗时挂载 document 监听。
- 关闭事件执行 `preventDefault()` 和 `stopPropagation()`，并逐步移除 `App.tsx` 中对应的旧全局分支。
- 不使用 state updater 修改 registry ref；registry 修改和 React 状态更新分开处理。

这样可以覆盖父弹窗和嵌套确认弹窗同时存在的场景，避免父层先于子层关闭。

### 4.3 可聚焦元素收集

在 `src/dialogFocus.ts` 中定义统一选择器和工具函数：

```ts
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");
```

`getFocusableElements(root)` 必须过滤：

- `hidden` 元素。
- `aria-hidden="true"` 元素。
- 没有可见矩形的元素。
- disabled 控件。

### 4.4 初始焦点策略

初始焦点优先级如下：

1. `initialFocusRef` 指定的可见、未禁用控件。
2. 带有 `data-dialog-initial-focus` 的控件。
3. 调用方指定的语义选项，例如 `initialFocus="cancel"` 或 `initialFocus="primary"`。
4. 第一个可聚焦控件。
5. 弹窗 surface 本身。

建议按弹窗类型设置：

| 弹窗类型 | 默认初始焦点 |
| --- | --- |
| 删除、清除等破坏性确认框 | 取消按钮，避免回车误确认 |
| 重命名、命名、评分、标签、演员编辑 | 主输入框或当前已选项 |
| 文件夹权限和媒体库选择 | 取消按钮或第一个主要操作 |
| 信息和结果弹窗 | 关闭按钮或“完成”按钮 |
| 多路选片、目标图选择 | 搜索框 |
| 异步任务弹窗 | “取消任务”或“后台运行”按钮 |

迁移时删除依赖行为不稳定的 `autoFocus`，改成 `initialFocusRef` 或 `data-dialog-initial-focus`。重点处理：

- [TagDialog.tsx:279-280](/D:/code/codex/web-player/src/TagDialog.tsx:279)
- [PhotoAlbumTagDialog.tsx:94-98](/D:/code/codex/web-player/src/PhotoAlbumTagDialog.tsx:94)
- [RatingDialog.tsx:71-78](/D:/code/codex/web-player/src/RatingDialog.tsx:71)
- [RenameVideoDialog.tsx:23](/D:/code/codex/web-player/src/RenameVideoDialog.tsx:23)
- [MediaRootPromptDialogs.tsx:59-69](/D:/code/codex/web-player/src/MediaRootPromptDialogs.tsx:59)
- [MultiViewPlayer.tsx:285-288](/D:/code/codex/web-player/src/MultiViewPlayer.tsx:285)

### 4.5 Tab 焦点陷阱

Modal surface 的 `keydown` 处理规则：

- `Tab` 在当前弹窗的可聚焦元素首尾之间循环。
- `Shift+Tab` 在第一个元素时回到最后一个元素。
- 没有可聚焦元素时阻止 Tab，并聚焦 surface。
- 不阻止其他普通按键。
- 如果事件已经被子控件 `preventDefault()`，基础组件不再执行默认关闭或焦点行为。

额外增加 `focusin` 保护：

- topmost 弹窗存在时，焦点意外落到弹窗外，重定向到初始焦点或第一个可聚焦元素。
- 关闭弹窗时暂时忽略一次 focusin，避免和焦点恢复发生竞争。
- 不使用 `document.body.inert`，因为弹窗目前和播放器位于同一 `App` DOM 树内，直接 inert 根节点会把弹窗自身一起禁用。

### 4.6 Escape 处理

基础组件只处理未被子控件消费的 Escape：

```ts
if (event.key === "Escape" && !event.defaultPrevented && isTopmost) {
  event.preventDefault();
  event.stopPropagation();
  if (closeOnEscape && !busy) onClose();
}
```

特殊规则：

- 标签输入框当前有候选或查询文本时，第一次 Escape 只清理候选/查询，子控件必须先 `preventDefault()`。
- pending、saving、deleting 状态禁止通过 Escape 或 backdrop 关闭。
- `MediaProcessingTaskDialog` 默认不允许 backdrop 关闭；Escape 要么映射到 `onCancel`，要么明确禁用，不能让任务状态被静默丢弃。
- nested 弹窗只关闭最上层，父弹窗继续保持打开。
- `App.tsx` 中的隐私模式、影院模式、看图沉浸模式和自动播放提示属于全局模式或非模态提示，暂时保留在全局 Escape 处理器中。

## 5. 关闭与焦点恢复

### 5.1 打开时

1. 在弹窗完成渲染后记录 `document.activeElement`。
2. 优先记录 `restoreFocusRef.current`，否则记录当前活动元素。
3. 注册到 dialog stack。
4. 用 `requestAnimationFrame` 或 `useLayoutEffect` 聚焦初始目标。
5. 初始化时使用 `preventScroll: true`，避免页面跳动。

现有 `autoFocus` 必须在迁移前移除，否则它可能在基础组件记录触发元素之前抢走焦点。

### 5.2 正常关闭时

1. 先从 dialog stack 注销。
2. 执行调用方的 `onClose`，保持原有业务状态。
3. 在下一帧恢复 opener 焦点。
4. 只有当 opener 仍然连接到 DOM、可见且未 disabled 时才恢复。
5. opener 不存在时，恢复到下一个 topmost 弹窗的 surface 或初始焦点。
6. 所有候选都不存在时，最后才聚焦 `document.body`。

### 5.3 嵌套弹窗

以 `CacheStatusDialog` 为例：

- 父弹窗注册为第一层。
- 点击“清除选中缓存”后，嵌套确认弹窗注册为第二层。
- 第二层获得初始焦点，父层不再响应 Escape 和 Tab。
- 关闭第二层后，焦点恢复到父层触发按钮。
- 关闭父层时，父层再恢复到打开缓存弹窗的外部触发按钮。

`CacheStatusDialog` 的父层和 nested confirm 必须使用两个独立的 `ModalDialog` 实例，不得把两个 `role="dialog"` 合并成一个焦点范围。

## 6. 组件迁移顺序

### 阶段一：基础设施与低风险试点

新增：

- `src/ModalDialog.tsx`
- `src/dialogFocus.ts`
- `src/main.tsx` 中的 `DialogStackProvider`

先迁移：

- `DeleteConfirmDialog`
- `RenameVideoDialog`
- `FolderAccessDialog`
- `RatingDialog`

这四类覆盖破坏性确认、文本输入、权限选择和评分控件，可验证取消焦点策略、输入焦点策略和 pending 禁止关闭策略。

### 阶段二：高频复杂表单

迁移：

- `TagDialog`
- `PhotoAlbumTagDialog`
- `ActorEditDialog`
- `MediaRootPromptDialogs`
- `HighEnergyTagDialog`
- `DanmakuDialog`

特殊要求：

- 保留标签候选输入已有的 ArrowUp/ArrowDown/Enter/Escape 语义。
- 子输入框先处理自己的 Escape，基础组件检查 `event.defaultPrevented`。
- `TagDialog` 和 `HomeTagExplorerDialog` 的外部 `dialogRef` 必须与基础组件内部 ref 合并。
- `useDraggableDialog` 的 transform、pointer capture 和 header 拖拽不应被 backdrop pointer handler 破坏。

### 阶段三：播放器工具和异步任务

迁移：

- `AiSubtitleDialog`
- `EmbeddedSubtitleDialog`
- `ShortcutDialog`
- `CompatibleMediaDialogs`
- `HighlightMontageDialogs`
- `LadaRestorationDialogs`
- `MediaProcessingTaskDialog`

特殊要求：

- 异步任务中的取消按钮在 cancelling 状态下不可作为焦点恢复目标。
- 生成确认框、删除修复版确认框和结果框分别声明不同的初始焦点。
- `ShortcutDialog` 录制快捷键时，录制子逻辑优先消费 Escape，不能被基础组件提前关闭。

### 阶段四：嵌套和专项工具

迁移：

- `CacheStatusDialog`
- `HomeTagExplorerDialog`
- `MosaicStudioSection` 的目标图选择弹窗
- `MosaicStudioSection` 的作品删除确认框
- `MultiViewPlayer` 的多路选片弹窗

特殊要求：

- `CacheStatusDialog` 明确实现两层 dialog stack。
- 千图目标图选择器的搜索框作为初始焦点，删除确认框的取消按钮作为初始焦点。
- 多路选片搜索框移除 `autoFocus`，改为基础组件的 initial focus。
- 已有 z-index 关系保持不变；如 nested backdrop 当前无法覆盖父层，补充 `.modal-backdrop.nested` 的明确层级。

## 7. `App.tsx` 全局 Escape 清理

迁移完成后，从 [App.tsx:6397-6467](/D:/code/codex/web-player/src/App.tsx:6397) 逐项删除已经由 `ModalDialog` 接管的分支：

- `photoDeleteCandidate`
- `photoAlbumDeleteCandidate`
- `videoDeleteCandidate`
- `isClearCacheConfirmOpen`
- `compatibleMediaConfirm`
- `isShortcutDialogOpen`

继续保留：

- `autoNextPrompt`，它是播放器内的非模态提示卡。
- `isPrivacyMode` 和 `isCinemaMode`，它们是全局视图模式。
- 看图阅读页的 Escape 返回和沉浸模式退出。

清理原则：

- 不要一次删除整个全局 Escape effect。
- 每迁移一个弹窗，确认其 `closeOnEscape`、pending 保护和焦点恢复后，再删除对应分支。
- 组件内部已有的输入框 Escape 逻辑保留，但必须通过 `preventDefault()` 阻止基础层关闭。

## 8. CSS 与主题适配

只做基础行为所需的样式补充：

- 保留现有 `.modal-backdrop` 的 fixed、遮罩和 blur。
- 保留各弹窗原有 className 和布局选择器。
- 增加 `.modal-backdrop.nested` 的层级规则，确保 nested 弹窗高于父弹窗。
- 为 dialog surface 的 fallback focus 增加可见的 `:focus-visible` 轮廓。
- 不给 backdrop 增加可见焦点样式，因为 backdrop 不应进入 Tab 顺序。
- 深色和浅色主题同时覆盖 focus ring、nested backdrop 和关闭按钮状态。
- 不用 CSS `outline: none` 清除基础组件焦点，除非提供等价的边框或 box-shadow。

## 9. 验收标准

### 焦点行为

- 打开每个迁移弹窗后，焦点进入预期控件。
- `Tab` 和 `Shift+Tab` 永远不会离开 topmost modal。
- 弹窗关闭后，焦点回到打开它的按钮或合理 fallback。
- nested 弹窗关闭只恢复到父弹窗触发控件，不直接跳出到页面。
- 触发按钮被卸载时不会抛异常，也不会把焦点留在不可见元素上。

### Escape 和 backdrop

- Escape 只关闭最上层弹窗。
- 输入框消费 Escape 时，基础弹窗不会同时关闭。
- pending、saving、deleting 状态下 Escape 和 backdrop 不会绕过业务保护。
- 点击 surface 内部不会触发 backdrop 关闭。
- 触摸设备使用 pointer 事件也能正常关闭或阻止关闭。

### ARIA

- 每个 modal 有唯一的 `aria-labelledby` 或 `aria-label`。
- 有明确描述文本的弹窗补充 `aria-describedby`。
- 所有真正阻断背景交互的弹窗保留 `aria-modal="true"`。
- 非模态 popover 不添加 `aria-modal="true"`，也不进入 modal stack。
- 同时存在多个弹窗时，读屏用户只能感知 topmost modal 的交互范围。

### 回归范围

- 可拖拽标签弹窗仍能拖动，拖动不会触发 backdrop 关闭。
- 播放器全屏、影院模式和看图沉浸模式的弹窗定位不改变。
- 弹窗内的表单提交、候选选择、删除确认和异步取消回调保持原行为。
- 深色、浅色主题下按钮、焦点环和遮罩对比度可见。

## 10. 验证计划

### 静态验证

- `rg` 检查迁移组件中不再重复定义 modal backdrop 的 Escape 和 Tab trap。
- 检查所有 `autoFocus` 是否已替换为统一 initial focus 配置。
- 检查所有 `role="dialog"` 是否明确属于 modal 或 non-modal，并且没有误加 `aria-modal`。
- 执行 `npm run build`，确认 TypeScript 和 Vite 构建通过。
- 不运行全量测试，不启动开发服务器，不进行无关页面浏览器检查。

### 获得浏览器检查授权后的定点验证

- 键盘打开、移动、确认、Escape、Tab 循环。
- 三种删除确认框和嵌套缓存确认框。
- 标签候选输入在中文输入法组合期间按 Enter/Escape。
- 可拖拽标签弹窗的 pointer capture 和关闭行为。
- 异步任务 cancelling、后台运行和关闭恢复。
- 触发按钮卸载后的焦点 fallback。
- 深色/浅色主题和窄屏布局。
- 至少使用一种 Chromium 浏览器读屏或 Accessibility Tree 检查 dialog、标题、描述和焦点节点。

## 11. 风险与回滚

- 基础组件改动会影响大量弹窗，必须分阶段迁移，不能一次性替换所有 JSX。
- `ModalDialog` 的动态 `as` 和 ref 合并需要优先通过 TypeScript 构建验证。
- 删除 `App.tsx` 全局 Escape 分支前，必须确认对应弹窗已经注册到 stack。
- 如果某个专项弹窗的布局依赖原有 section/form 结构，优先使用 `as` 保持元素类型，不要为了抽象改写内部 DOM。
- 如果焦点陷阱与某个复杂拖拽或播放器快捷键冲突，可先为该弹窗关闭全局快捷键，再保留 modal focus trap，不应回退到无焦点管理。

## 12. 交付清单

- [ ] 新增 `src/ModalDialog.tsx`。
- [ ] 新增 `src/dialogFocus.ts`。
- [ ] 在 `src/main.tsx` 接入 `DialogStackProvider`。
- [ ] 完成弹窗 stack 注册、topmost Escape 和 focusin 保护。
- [ ] 完成初始焦点、Tab trap 和关闭恢复。
- [ ] 分四阶段迁移所有 modal 组件。
- [ ] 保留并明确区分 non-modal popover。
- [ ] 清理已迁移的 `App.tsx` 全局 Escape 分支。
- [ ] 完成深色和浅色主题焦点样式。
- [ ] 执行 `npm run build`。
- [ ] 检查 `git diff` 只包含本需求相关文件。
- [ ] 提交 Git，建议提交信息：`fix(accessibility): unify modal focus management`。
