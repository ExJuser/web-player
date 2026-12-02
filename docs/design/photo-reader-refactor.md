# 阅读器结构收口（Photo Reader Refactor）

> 一句话：阅读器现在能跑，但它是「一个组件收 41 个 prop、另一个收 28 个、设置面板写两遍、沉浸态另起一套」的结构。这一轮只做**结构收口**——把状态、判定、面板、顶栏各收敛成一份，**行为一个字都不改**；缺的功能和欠的样式另开轮次。

- 状态：待确认（本轮只出设计稿，不动 `src/`）
- 预览：`docs/design/photo-reader-refactor.html`（可直接双击打开，离线可用）
- 前情：书架重构见 `docs/design/photo-shelf-redesign.md`；阅读器在那一轮里被明确划为「本轮不动」

---

## 0. 结论

**需要重构，但不是重做视觉。**

用户能看到的毛病（翻页不进地址、胶片条拿原图解码、阅读器不知道自己读哪一本）是**功能缺口**，改动量小、收益直接，可以单独做。
真正压着后面所有改动的是**结构**：

| 症状 | 后果 |
| --- | --- |
| `PhotoViewerSection` 41 个 prop、`PhotoViewerHeader` 28 个 prop | 加一个阅读开关要改 3 个文件 + App 里 47 行内联回调 |
| 阅读设置的 options 与面板 JSX 各写两遍（非沉浸一份、沉浸一份） | 加一种背景色要改两处，漏一处就出现「顶栏能选、沉浸里没有」 |
| 沉浸控件显隐由 4 个入口 + 1 个定时器维持 | 谁在什么时候该显示控件，只能靠读 90 行代码还原 |
| App 里 6 个 `updatePhoto*` 回调是同一个「改 ref → setState → save」的复制品 | 其中两个还要「按当前模式选 key」，逻辑重复且容易漏改 |

所以顺序是：**先把结构收口（本轮）→ 再补体验缺口 → 最后统一视觉。** 反过来的话，每一次补功能都要在现有结构上再粘一层。

---

## 1. 怎么用这篇文档

1. 先看 §2 问题清单：每条都带文件与行号，可以直接跳过去核。
2. 再看 §3 目标形态与 §4 契约：这是真正要写代码的部分。
3. §5 是迁移步骤，6 步、每步一次提交、每步都能单独回滚。
4. §6 是「行为零变化」的核对清单——**这是本轮的验收主体**，不是附带项。
5. §7 风险、§8 本轮不动的 7 件事。
6. HTML 预览用来对角：把某个区域的类名贴到文档里的表格对上归属文件。

---

## 2. 现状问题清单

### A. 结构（本轮要解决）

**A1 · 阅读器入口组件收 41 个 prop**
`src/PhotoViewerSection.tsx:10-54` 声明、`:71-113` 解构，App 侧在 `src/App.tsx:8782-8829` 一次塞满。其中 20 个是纯展示值（`isCoverCurrent` / `isCompleted` / `isFavorite` / `statusTone` / `hasNextAlbum` …），20 个是回调，1 个是当前图 URL。

**A2 · 顶栏组件收 28 个 prop**
`src/PhotoViewerHeader.tsx:21-51`。它和 Section 之间几乎是「原样转发」：Section 收了 41 个，转给 Header 28 个，Header 再自己管 2 个菜单开关。

**A3 · 阅读设置的 options 定义了两份**
- `readerBackgroundOptions`：`src/PhotoViewerSection.tsx:57-63` 与 `src/PhotoViewerHeader.tsx:6-12`，内容一模一样（纯黑/深灰/浅灰/白色/护眼）。
- `continuousPageGapOptions`：`src/PhotoViewerSection.tsx:64-69` 与 `src/PhotoViewerHeader.tsx:14-19`。
- 单页显示三选项还在两处内联成元组数组：`src/PhotoViewerSection.tsx:263`、`src/PhotoViewerHeader.tsx:209`（`[["fit","适应窗口"],["width","适应宽度"],["original","原始大小"]]`）。

违反 `AGENTS.md`「同一判定只写一份」。

**A4 · 设置面板 JSX 写了两遍**
非沉浸版 `src/PhotoViewerHeader.tsx:170-222`（53 行，带 `role="menuitemradio"` 与 `aria-checked`），沉浸版 `src/PhotoViewerSection.tsx:238-275`（38 行，同类按钮**没有** `role` 与 `aria-checked`）。两份的可访问性已经不一致了——这就是复制粘贴的必然结果。

**A5 · 顶栏动作写了两遍**
阅读模式切换：`PhotoViewerHeader.tsx:147-150` vs `PhotoViewerSection.tsx:225-228`；
收藏：`PhotoViewerHeader.tsx:224-231` vs `PhotoViewerSection.tsx:229-232`；
设置：`PhotoViewerHeader.tsx:156-223` vs `PhotoViewerSection.tsx:233-276`。
文案也不统一（顶栏「单页阅读 / 竖向阅读」，沉浸里「单页 / 竖向」）。

**A6 · 沉浸控件显隐有四套事件模型**
`src/PhotoViewerSection.tsx` 里同时存在：
- `revealImmersiveControls`（`:117-126`，带 1800ms 定时器，常量在 `:56`）
- `handleImmersivePointerMove`（`:136-141`，硬编码 `y <= 72` 与 `y >= height - 96`）
- 上下两条 `.photo-immersive-edge`（`:222-223`，CSS 在 `src/styles.css:5160-5169`，`height: 18px`）
- `handleImmersiveTouch`（`:143-151`，触摸点按切换 + 关设置）
外加 `onFocusCapture`（`:157`）。
「什么时候显示」这件事，散在 5 个地方、3 组魔法数字里。

**A7 · App 侧 6 个设置回调是同一个模子**
`src/App.tsx:2954-3026`：
- `updatePhotoAlbumReadingMode`（`:2954-2962`）
- `updatePhotoReaderBackground`（`:2963-2974`，按 `photoAlbumReadingMode` 选 `continuousReaderBackground` / `singleReaderBackground`）
- `updatePhotoContinuousPageGap`（`:2975-2982`）
- `updatePhotoReaderZoom`（`:2984-2997`，同样按模式选 key，外加 300ms 防抖保存）
- `updatePhotoSingleFitMode`（`:2998-3005`）
- `resetPhotoReaderDisplaySettings`（`:3006-3026`，把 6 个偏好一次性写回并逐项 setState）

每个都重复「写 `photoAlbumPreferencesRef` → 设 state → `saveCurrentPhotoAlbumStore` → 失败时 `setPhotoAlbumMessage`」，错误文案还各不相同。阅读器相关的 state 本身在 `src/App.tsx:782-788`（7 个 useState）。

**A8 · 当前模式的选择逻辑散落**
「连续模式用 continuousZoom / 连续背景、单页用 singleZoom / 单页背景」这条规则，在 App 里出现三次（`:2964-2966`、`:2985-2989`、App 渲染处 `:8796-8797` 的 `isPhotoContinuousReading ? … : …`），在 Section 里又出现一次（沉浸工具栏只按 `isContinuousReading` 切两种设置组）。

### B. 本轮只登记、不改的（见 §8）

- 翻页不写进 URL：`src/App.tsx:5088-5095` 的 `openPhotoAlbumRoute` 只在打开时写 `imageId`，`src/usePhotoAlbumActionsController.ts:128-138` 的 `movePhoto` 只 setState。
- 每翻一页都落盘：`src/usePhotoAlbumActionsController.ts:71-86`。
- 胶片条用原图：`src/PhotoViewerFilmstrip.tsx:37` 直接 `getImageUrl(image)`，窗口 24 张（`src/appConfig.ts:5`）。
- 阅读器不知道自己在哪：`PhotoViewerHeader` 全文没有书名/系列/话，只有底部 `src/PhotoViewerFilmstrip.tsx:22-25` 的 `currentPhotoName`。
- 样式欠账：阅读器 CSS 区间 `src/styles.css:5010-5765`（755 行）里 65 处硬编码 hex，`.photo-stage` 被定义 8 次，浅色主题补丁散在 `:15241`、`:18295`、`:18591`、`:18995-19066`；而 `--photo-reader-*` 五套背景 token 又已经在 `:18995-19037` 定义好了——两套系统并存。

---

## 3. 目标形态

### 3.1 模块图（谁持有、谁只渲染）

```
App.tsx
 ├── 仍持有：selectedPhotoAlbum / currentPhotoIndex / isPhotoImmersive /
 │           7 个阅读偏好 state / 6 个 update 回调链（收口后只剩 1 个 patch 函数）
 │
 └── usePhotoReaderController(state)         ← 新增：拼出「视图模型」，不接管存储
      ├── state   : PhotoReaderState         （扁平、只读、已按模式解析好）
      └── actions : PhotoReaderActions       （一个对象，稳定引用）
           │
           └── <PhotoViewerSection controller thumbnails getImageUrl />   ← 3 个 prop
                ├── <PhotoReaderToolbar variant="bar" />        ← 非沉浸顶栏
                │    └── <PhotoReaderSettingsButton variant="menu" />
                ├── <PhotoStageView /> / <PhotoContinuousReader />
                ├── <PhotoReaderToolbar variant="floating" />   ← 沉浸悬浮
                │    └── <PhotoReaderSettingsButton variant="menu" />
                └── <PhotoViewerFilmstrip />
```

**关键决定：controller 只做「组装」，不搬状态。**
把 7 个偏好 state 搬进 hook 里看着更彻底，但那样等于同时改「状态归属 + 存储写入 + 组件树」三件事，回归面太大。本轮保持 App 持有状态，hook 负责把 41 个散值捏成 `{ state, actions }`，Section 从「转发者」变成「接收者」。状态真正迁进 hook 留给以后——那时这张图只需要把 `usePhotoReaderController` 换成 `usePhotoReaderStore`。

### 3.2 职责表

| 谁 | 负责 | 不负责 |
| --- | --- | --- |
| `App.tsx` | 持有偏好与进度、调 `saveCurrentPhotoAlbumStore`、路由跳转 | 不再逐项组装 props |
| `usePhotoReaderController` | 按模式解析「当前背景 / 当前缩放」；把回调包成稳定引用；算进度文案 | 不写存储、不打日志、不管路由 |
| `photoReaderState.ts` | options 表、取值范围、格式化、组表（哪组在哪种模式出现） | 不含 JSX、不含 `useState` |
| `PhotoReaderToolbar` | 动作列表（顺序、图标、文案、active/disabled）、两种形态的容器 | 不含设置面板内部逻辑 |
| `PhotoReaderSettings` | 触发按钮 + 浮层 + 4 组选项 + 恢复默认 | 不知道自己在顶栏还是沉浸里（只看 `variant`） |
| `useImmersiveControls` | 显示/隐藏、1.8s 定时器、边缘与触摸判定、设置浮层开合 | 不知道舞台里画什么 |
| `PhotoViewerSection` | 排版：顶栏 / 舞台 / 胶片条 / 沉浸层 | 不做任何业务判定 |

---

## 4. 契约

### 4.1 `src/photoReaderState.ts`（新建，纯函数 + 常量）

```ts
import type {
  PhotoAlbumReadingMode, PhotoContinuousPageGap,
  PhotoReaderBackground, PhotoSingleFitMode,
} from "./playerTypes";

export type PhotoReaderOption<T extends string> = { value: T; label: string };

export const photoReaderBackgroundOptions: ReadonlyArray<PhotoReaderOption<PhotoReaderBackground>>;
export const photoContinuousPageGapOptions: ReadonlyArray<PhotoReaderOption<PhotoContinuousPageGap>>;
export const photoSingleFitModeOptions: ReadonlyArray<PhotoReaderOption<PhotoSingleFitMode>>;

/** 缩放范围按模式分开：单页 1–5 步进 0.25，连续 0.5–2 步进 0.1。 */
export const photoReaderZoomRange: {
  single: { min: number; max: number; step: number };
  continuous: { min: number; max: number; step: number };
};

/** 连续模式才有间距，单页才有显示方式——这一条判定只写在这里。 */
export function getPhotoReaderSettingsGroups(input: {
  mode: PhotoAlbumReadingMode;
  background: PhotoReaderBackground;
  pageGap: PhotoContinuousPageGap;
  fitMode: PhotoSingleFitMode;
}): Array<{
  id: "background" | "pageGap" | "fitMode";
  label: string;
  value: string;
  options: ReadonlyArray<PhotoReaderOption<string>>;
}>;

/** 背景/缩放各自按模式取一份，「连续用 continuousX、单页用 singleX」只在这里写。 */
export function resolvePhotoReaderBackground(
  mode: PhotoAlbumReadingMode,
  single: PhotoReaderBackground,
  continuous: PhotoReaderBackground,
): PhotoReaderBackground;
export function resolvePhotoReaderZoom(
  mode: PhotoAlbumReadingMode,
  single: number,
  continuous: number,
): number;

/** "137 / 180"：顶栏、胶片条、连续阅读进度三处共用一份。 */
export function formatPhotoReaderProgress(index: number, imageCount: number): string;

/** 沉浸态判定用的具名常量，别在组件里散落数字。 */
export const photoReaderImmersiveRevealDelayMs = 1800;
export const photoReaderImmersiveEdgeHeight = 18;
export const photoReaderImmersiveTopReveal = 72;
export const photoReaderImmersiveBottomReveal = 96;
```

取值来源全部沿用 `defaultPhotoAlbumPreferences`（`src/photoAlbumStorage.ts:21-34`），不另设默认值。

### 4.2 `usePhotoReaderController`（新建）

```ts
export type PhotoReaderState = {
  album: PhotoAlbum;
  index: number;
  photo: PhotoAlbumImage | null;
  photoUrl: string;
  photoLoadFailed: boolean;
  failedImageIds: ReadonlySet<string>;
  isCoverCurrent: boolean;
  isCompleted: boolean;
  isFavorite: boolean;
  statusMessage?: string;
  statusTone?: "info" | "warning" | "error";
  mode: PhotoAlbumReadingMode;
  isImmersive: boolean;
  background: PhotoReaderBackground;   // 已按 mode 解析
  pageGap: PhotoContinuousPageGap;
  fitMode: PhotoSingleFitMode;
  zoom: number;                        // 已按 mode 解析
  hasNextAlbum: boolean;
  hasPreviousAlbum: boolean;
  progressLabel: string;               // "137 / 180"
  canGoPrevious: boolean;              // index > 0
  canGoNext: boolean;                  // index < imageCount - 1
};

export type PhotoReaderActions = {
  back(): void;
  moveImage(delta: number): void;
  moveAlbum(delta: number): void;
  deleteAlbum(): void;
  deletePhoto(): void;
  editTags(): void;
  enterImmersive(): void;
  exitImmersive(): void;
  toggleFavorite(): void;
  markCompleted(): void;
  resetProgress(): void;
  setReadingMode(mode: PhotoAlbumReadingMode): void;
  setBackground(value: PhotoReaderBackground): void;
  setPageGap(value: PhotoContinuousPageGap): void;
  setFitMode(value: PhotoSingleFitMode): void;
  setZoom(value: number): void;
  resetDisplaySettings(): void;
  selectImage(image: PhotoAlbumImage): void;
  retryLoad(): void;
  setCover(): void;
  reportScrollDirection(direction: -1 | 0 | 1): void;
};

export function usePhotoReaderController(input: PhotoReaderControllerInput):
  { state: PhotoReaderState; actions: PhotoReaderActions };
```

`actions` 用 `useMemo` 包成稳定引用（依赖是 App 传进来的那些回调与当前 index），`state` 也是 `useMemo`。**不允许在 controller 里做副作用**：保存偏好仍在 App。

### 4.3 `PhotoViewerSection` 新 props

```ts
export type PhotoViewerSectionProps = {
  controller: { state: PhotoReaderState; actions: PhotoReaderActions };
  thumbnails: PhotoAlbumImage[];
  getImageUrl: (image: PhotoAlbumImage) => string;
};
```

41 → 3。已有的 `PhotoViewerStage` / `PhotoContinuousReader` / `PhotoViewerFilmstrip` **签名不动**，Section 继续从 `controller.state` 里取扁平的 `zoom` / `failedImageIds` 传下去——连续阅读的 `memo(PhotoContinuousPage)` 依赖扁平 props 才有效，别把 controller 渗透进去。

### 4.4 `PhotoReaderSettings`（新建）

```ts
export type PhotoReaderSettingsProps = {
  variant: "menu" | "inline";          // menu：按钮 + 浮层；inline：只有面板（预览/测试用）
  groups: ReturnType<typeof getPhotoReaderSettingsGroups>;
  onChange: (groupId: "background" | "pageGap" | "fitMode", value: string) => void;
  onReset: () => void;
  isOpen?: boolean;                    // 受控；不传则内部自管
  onOpenChange?: (isOpen: boolean) => void;
};
```

面板内部：`role="menu"` + 每项 `role="menuitemradio"` + `aria-checked`（非沉浸版已经这么做，沉浸版补齐）；Esc 关闭并把焦点还给触发按钮；`pointerdown` 点外关闭。全部只写一次。

### 4.5 `PhotoReaderToolbar`（新建）

```ts
export type PhotoReaderToolbarProps = {
  variant: "bar" | "floating";
  controller: { state: PhotoReaderState; actions: PhotoReaderActions };
  isVisible?: boolean;   // 仅 floating 用；bar 恒为显示
};
```

动作表在这一处定义：`back / moveAlbum(-1) / moveAlbum(1) / enterImmersive | exitImmersive / toggleReadingMode / settings / toggleFavorite / markCompleted / resetProgress / more`。
`variant` 只影响：容器类名（`photo-viewer-header` vs `photo-immersive-toolbar`）、是否渲染「返回」与「上一本/下一本」、文案长短（宽屏用「单页阅读」、悬浮用「单页」）。
「更多」里的四项（编辑标签 / 设为封面 / 删除当前图片 / 删除整个图集）与现有 `PhotoViewerHeader.tsx:261-312` 完全一致，搬过去时连 `disabled` 判定一起搬（`!currentPhoto || isCoverCurrent`）。

### 4.6 `useImmersiveControls`（新建）

```ts
export function useImmersiveControls(isImmersive: boolean): {
  isControlsVisible: boolean;
  isSettingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  reveal: () => void;                                   // 移入边缘/焦点进入时调用
  handlePointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  handlePointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
};
```

内部只保留一份定时器与一份「是否显示」状态；阈值常量从 `photoReaderState.ts` 取。退出沉浸时清定时器（现在的实现依赖 effect 的 cleanup，收口后显式清一次）。

---

## 5. 迁移步骤（每步一次提交、每步可回滚）

| # | 提交 | 内容 | 回滚方式 | 校验 |
| --- | --- | --- | --- | --- |
| 1 | `阅读器：抽出 photoReaderState（options / 范围 / 格式化）」 | 新建 `src/photoReaderState.ts` + `tests/photo-reader-state.test.mjs`；此时还没接线，产品行为零变化 | `git revert` 单个提交即回到原状 | 新测试全绿 + `node --test` 1149+ 全过 |
| 2 | `阅读器：设置面板合并成一份（PhotoReaderSettings）` | 新建组件；`PhotoViewerHeader` 改用，删掉它里面的 options 常量与 170-222 的 JSX | revert 即恢复双份 JSX | 手测 §6 第 5 条；`tsc` 干净 |
| 3 | `阅读器：顶栏动作表收口（PhotoReaderToolbar）` | 新建组件；Header 的 bar 形态改用它；沉浸工具栏改用 floating 形态；删 `PhotoViewerSection.tsx:220-291` 里的重复按钮 | revert | 手测 §6 第 1–7 条 |
| 4 | `阅读器：沉浸控件显隐收进 useImmersiveControls` | 新建 hook；Section 只留 `<div className="photo-immersive-edge" onPointerEnter={controls.reveal} />` 这类裸接线 | revert | 手测 §6 第 6 条 |
| 5 | `阅读器：41 个 prop 收成 controller` | 新建 `usePhotoReaderController`；`PhotoViewerSection` props 改 3 个；App 侧 6 个 update 回调合成 `applyPhotoReaderPatch` | revert 回 41 prop 版本 | `tsc` 干净 + §6 全表 + 全量测试 |
| 6 | `阅读器：文档与结构规则` | `docs/agents/ui.md` 补「阅读器结构」一段；本设计稿追加落地记录 | revert | 无 |

第 2、3、4 步各自让组件变小但不改行为，便于单独审查；第 5 步是唯一「大动」的一步，放在最后，此时重复已经清完，props 才是纯搬运。

---

## 6. 行为零变化核对清单（验收主体）

改完必须逐条过一遍；任何一条表现不同，就算没做完。

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | Esc | 非沉浸 → 退出到书架；沉浸 → 只退沉浸（设置浮层开着时先关浮层） |
| 2 | ← / → | 单页模式翻页；到头按钮 disabled；连续模式不劫持方向键 |
| 3 | F / S | F 切全屏；S 收藏（按住重复不触发多次） |
| 4 | 缩放 | 滚轮缩放、双击切换 100%/200%、双指双击；`100%` 指示器出现/消失时机不变 |
| 5 | 阅读设置 | 5 种背景、4 种间距（仅连续）、3 种单页显示、恢复默认；改背景只改**当前模式**那一份 |
| 6 | 沉浸显隐 | 鼠标进入上下 18px 边缘、移入工具条、焦点进入 → 显示；1.8s 后隐藏；触摸点按切换 |
| 7 | 上一本 / 下一本 | disabled 判定与 `visiblePhotoAlbums` 顺序一致 |
| 8 | 胶片条 | 点选跳页、当前页高亮、页码 `137 / 180` 与文件名一致 |
| 9 | 两段式加载 | 大图先出预览 → 450ms 后换高清；预览失败回退原图；高清失败保留预览并提示 |
| 10 | 连续阅读 | 进入时滚到当前页；Ctrl+滚轮缩放锚点不跑；上下键 5% 视口 + 长按加速；底部百分比 |
| 11 | 危险动作 | 删除当前图 / 删除整本走应用内确认（无原生 confirm） |
| 12 | 状态条 | 保存失败等提示出现在顶栏中部，不遮图；沉浸态下不出现（与现在一致） |

另外：`npm test` 1149 条全绿、`npm run build` 通过、`npm run package:exe` 能出包（按 AGENTS.md 每次提交后都要打）。

---

## 7. 风险

| # | 风险 | 应对 |
| --- | --- | --- |
| 1 | 抽工具栏时动作顺序/图标/文案走样，用户「熟悉感断裂」 | §6 第 1–7 条逐条对照；动作顺序照抄 `PhotoViewerHeader.tsx:112-314` |
| 2 | 沉浸浮层定位依赖 `.photo-action-menu` 的 `position: relative` 祖先，抽组件后浮层飞出屏幕 | trigger 必须留在 `.photo-action-menu` 容器内渲染，别用 portal |
| 3 | controller 每次 render 新建对象 → Section 无条件重渲染 → 缩放掉帧 | `state`/`actions` 都 `useMemo`；`PhotoReaderToolbar` / `PhotoReaderSettings` 用 `memo`，props 只传 `state` 里用到的子集或稳定对象 |
| 4 | controller 渗进 `PhotoContinuousReader`，破坏 `memo(PhotoContinuousPage)` | 连续阅读继续只收扁平 props（`zoom` / `failedImageIds` / `getImageUrl`） |
| 5 | 把 options 挪进 `.ts` 后误把 lucide 图标也塞进去（图标是 JSX） | `.ts` 里只放 `{ value, label }`；图标留在 `.tsx` 动作表里 |
| 6 | 顺手给「恢复默认值」加 disabled 判定，等于改了行为 | 本轮保持「永远可点」，登记到后续 |

---

## 8. 本轮不动（7 条）

| # | 事项 | 为什么这轮不动 | 建议顺序 |
| --- | --- | --- | --- |
| 1 | 翻页写进 URL（`#/photos/viewer?album=&image=` 随翻页更新） | 要先定参数用 `imageId` 还是序号、以及翻页时 replace 还是 push（连续阅读一秒能翻 10 页，push 会污染历史） | ② 体验 |
| 2 | 胶片条换成缩略图 | 要复用 `src/photoCoverThumbs.ts`，涉及异步解码、缓存上限与 24 张窗口策略；与结构收口混做会掩盖回归 | ② 体验 |
| 3 | 进度保存节流 | 属数据层（`usePhotoAlbumActionsController.ts:71-86`），先测量再改，别在结构轮里顺手 | ② 体验 |
| 4 | 顶部给「系列 / 话 · 137 / 180」 | 与 `docs/agents/ui.md` 现行规则「阅读页顶部不显示图集名/路径」冲突，得先改规则 | ③ 视觉 |
| 5 | 跳页输入（跳到第 N 页） | 依赖第 1 条（页码进 URL） | ② 体验 |
| 6 | 双页 / RTL / 条漫模式 | 是阅读模型改造，不是重构 | ④ 模型 |
| 7 | 阅读器 CSS token 化（755 行 / 65 处硬编码 hex / `.photo-stage` 8 次定义） | 结构与视觉同时动，回归定位会变成猜；而且 `--photo-reader-*` 五套背景 token 已经存在，可以独立一轮收 | ③ 视觉 |

---

## 9. 验收

1. 本文档通过评审；HTML 预览逐区域对齐类名归属。
2. 按 §5 六步落地后：`PhotoViewerSection` props = 3；`PhotoViewerHeader` 不再含 options 常量与设置 JSX；`PhotoReaderSettings` 只有一份；沉浸显隐只有一份判定。
3. §6 十二条全过。
4. `npm test` 全绿、`npm run build` 通过、`npm run package:exe` 出包并重启。
5. 新增阅读器开关（比如「翻页方向」）的改动面：`photoReaderState.ts` 加一个 option + `PhotoReaderSettings` 不用改 + `App` 加一个偏好字段 —— 这是结构收口是否真的成功的判据。

---

## 10. 落地记录（2026-12-02 晚）

| 步骤 | 提交 | 内容 |
| --- | --- | --- |
| 1/6 | `ff71144` | `src/photoReaderState.ts` + `tests/photo-reader-state.test.mjs`（选项表、缩放区间、沉浸常量、进度文案；7 条用例） |
| 2/6 | `bc98539` | `PhotoReaderSettings` 合并成一份，沉浸面板补齐 `role` / `aria-checked` / Esc |
| 3–5/6 | `392e781` | `PhotoReaderToolbar`、`useImmersiveControls`、`usePhotoReaderController`；`PhotoViewerSection` 41 prop → 3；`PhotoViewerHeader` 删除 |
| 6/6 | 随本节一起提交 | `docs/agents/ui.md` 阅读器结构规则 + 本节 |

### 与设计稿不同的三处

1. **`PhotoReaderSettings` 没有可见标题**：设计稿里写了「阅读设置」小标题，实际用 `aria-label` 代替——加标题会改变面板高度与视觉，属于行为变化。
2. **`useImmersiveControls` 不接管「打开设置就先关更多菜单」**：原 `PhotoViewerHeader` 靠互斥状态实现，现在两个面板各自点外关，靠 `PhotoReaderSettings` 的 `pointerdown` 监听退让，结论一致但少一份状态。
3. **`PhotoReaderToolbar` 的 `floating` 分支承接了原 Section 里内联的四个按钮**：原沉浸条是 Section 直接写的 JSX，现在收进 Toolbar，`onPointerMove` 作为可选 prop 传进去，避免多包一层 div 影响 `.photo-immersive-toolbar` 的绝对定位祖先。

### 待观察

- controller 的 `state` / `actions` 都 `useMemo`，`PhotoBookCard` 那套 `memo` 思路没有套到阅读器：连续阅读的每页靠 `memo(PhotoContinuousPage)` 自己挡。若后面发现翻页时整页重渲染，先查 `App` 传给 hook 的回调是否每次 render 新建。
- `progressLabel`（"137 / 180"）已经在 controller 里算好，但顶栏还没用它——第 4 条「本轮不动」解禁时要接上。
- 阅读器 CSS（755 行 / 65 处硬编码 hex / `.photo-stage` 8 次定义）仍是下一轮视觉的事，本轮零改动。
