# Modern Web Guidance 审计（2026-11-15）

用 Chrome 的 `modern-web-guidance` 规则集对 `web-player` 做了一次只读审计：CLI 确定性扫描 + 三路人工比对指南原文（CSS/overlay、表单/输入、渲染性能）。**本文只是分诊结论，代码未做任何修改。**

- 仓库状态：`main` 工作树（`src` 345 个文件 / 约 89.4k 行，`src/styles.css` 22,316 行 / 535,836 B，`src/App.tsx` 454 KB）
- 工具：`npx modern-web-guidance@latest`（`legacy-scan` + `retrieve`）
- 扫描产物：`logs/mwg-legacy-scan-src.json`
- 指南原文缓存：`.local-web-player-data/build-tmp/mwg-guide-*.md`

---

## 0. 结论先行

**MWG 对这个项目的定位不是"升级框架"，而是"平台知识查漏"。** 它给的是通用 Web 平台事实（Baseline 支持面、原生能力该用就用），而这个项目的很多约束是**实测出来的不变量**（Chromium 给 `<video>` 现场生成不了 `::cue` 样式覆盖、mpeg4 解码失败时 `error` 为 null、`explorer.exe /select,` 对长中文路径失效）。后者 MWG 不知道，前者 AGENTS.md 也不写。两者互补，不冲突——冲突的那部分在第六节逐条列了"不要做"。

三个判断：

1. **项目的 Web 平台水位高于 MWG 的默认假设。** 原生 `input[type=range]` + `accent-color`、视觉隐藏 checkbox + 显式焦点环、`<details>/<summary>` 披露、`container-type`、`dvh`、28 处 `aspect-ratio`、`role="switch"`、`aria-activedescendant` 语义都已就位。扫描器报的 "legacy" 里，相当一部分其实是项目刻意的不变量（自定义滚动条、`::cue` 的 `!important`）。
2. **真正值得修的是两类，MWG 说得很准而 AGENTS.md 没有覆盖：**
   - **输入法守门**——7 个回车处理器没有 `isComposing` 守卫，中文输入法确认候选的回车会把**未完成的拼音**当成完成值提交（媒体库名、影片标签、命令面板命令）。这是一类**往库里写错数据**的 bug，不是体验问题。
   - **离屏内容不做活**——全仓只用了 1 处 `content-visibility`（连续阅读器的页容器 `src/styles.css:5518`），封面墙/播放列表/刷片流全部全量渲染；播放列表**每一行**都无条件登记缩略图需求（50–100 条），打开播放器就把整页塞进后台 ffmpeg 队列。
3. **收益最大的一笔（`ModalDialog` 迁原生 `<dialog>`）成本/风险倒挂，不推荐现在做。** 44 处用法、嵌套弹窗、`multi-view-picker` 的 `position: absolute` 变体、`busy` 语义都要重写，而收益（少约 200 行手写 trap 代码）对"AI 改这个项目容不容易犯错"几乎无帮助。放进第三节 C 档，作为下次重写弹窗层时的参考。

**A 档合计约 60 行改动，全部是局部声明级/属性级，无结构变更。**

---

## 1. 确定性扫描怎么用的

```powershell
$env:npm_config_cache='D:\code\codex\web-player\.local-web-player-data\npm-cache'
$env:TMP=$env:TEMP='D:\code\codex\web-player\.local-web-player-data\build-tmp'
npx --yes modern-web-guidance@latest legacy-scan src --json > logs\mwg-legacy-scan-src.json
```

结果：`totalFindings: 9`、`activeRuleCount: 35`、`activeGuideCount: 33`，工具自己标注**只覆盖约 20% 的语料**。9 条命中的逐条核实：

| 扫描命中 | 位置 | 裁决 |
|---|---|---|
| `ime-safe-enter-submit` | `src/MediaRootPromptDialogs.tsx:77`、`:248`、`:275` | **真 bug**（3 处，见第 3 节 A1） |
| `ime-safe-enter-submit` | `src/PlaylistPagination.tsx:76` | **误报**：`type="number"` + `inputMode="numeric"`，Chromium 数字输入不产生 IME 候选窗，且已 `preventDefault` |
| `animate-to-intrinsic-sizes` | `src/styles.css:2202`、`:2224` | **真问题**（C9）：播放器控制条用 `max-height: 260px` 模拟 `auto`，260 是注释里承认的"猜的余量" |
| `customize-scrollbar-color-and-thickness` | `src/styles/features/command-palette.css:136`、`:145`、`:150` | **部分成立**（C3）：`::-webkit-scrollbar` 与标准属性双轨并存、全仓 `@supports` 为 0；但"换成原生滚动条"与 AGENTS.md 冲突 |

扫描器**漏掉**的、人工比对才发现的：7 处 IME 命中里有 3 处（`TagDialog.tsx:460`、`PhotoAlbumTagDialog.tsx:106`、`useCommandPaletteController.ts:225`、`TagManagerDialog.tsx:109`）未被报出——扫描器只认字面 `onSubmit()` 形态。**结论：这个扫描器可以当"体检提示"，不能当结论，真正的价值在逐条读指南原文。**

---

## 2. 分诊表

### A 档：值得做，风险接近零

| 编号 | 内容 | 改动量 | 依据 |
|---|---|---|---|
| A1 | 7 处回车处理器补 `isComposing` 守卫 | 7 处 × 2 行 | `ime-safe-enter-submit` |
| A2 | 5 处 `.dialog-inline-error` 加 `role="alert"` | 5 行 | `accessible-error-announcement` |
| A3 | 播放列表屏外行不登记缩略图 | ~15 行 | `defer-rendering-heavy-content` |
| A4 | 7 处 `-webkit-line-clamp` 补无前缀 `line-clamp`，修 `.cache-status-note` 的 `overflow: visible !important` 互斥 | 7 行 + 1 处修正 | `css`/`css-layout` |
| A5 | 十余个只靠 `title` 取名的图标按钮补 `aria-label` | ~13 行 | `html`（DON'T use `title` as tooltip） |
| A6 | 音量控件 `<label>` 拆开（不要包住 button + range） | 1 行 | `forms` |

### B 档：值得做，但要一次目视/实测确认

| 编号 | 内容 | 为什么需要确认 | 依据 |
|---|---|---|---|
| B1 | 4 个滚动容器补 `scrollbar-gutter: stable` | 右侧恒定多 ~11px 内边距 | `css-layout` §6 |
| B2 | 6 处 `100vh`→`100dvh`、3 处 `100vw`→`100%` | 地址栏收放时高度会变（这正是它的用途） | `responsive-design` |
| B3 | 封面墙 `.library-card` 加 `content-visibility: auto` + `contain-intrinsic-size` | 隐含 paint containment（操作菜单是 `<details>` 浮层）；IO 预取距离需实测 | `defer-rendering-heavy-content` |
| B4 | 缩略图 query 轮询与推荐分析轮询按页面可见性降频 | 回前台必须补一次，失败退避不能动 | `efficient-background-processing` |
| B5 | 媒体库编辑弹窗改 `<form>` + 原生校验 | 会改变"未修改时按钮禁用"的幂等语义 | `forms`/`required-field-feedback` |
| B6 | 评分星级改原生 radio | 需重写半星预览与初始焦点落点，两套主题都要覆盖 | `brand-consistent-forms` |

### C 档：收益明确但成本/风险不匹配，先记录

| 编号 | 内容 | 结论 |
|---|---|---|
| C1 | `ModalDialog` → 原生 `<dialog>` + `showModal()` | 理论收益最大，实际倒挂（见 §5.1） |
| C2 | 弹窗进出场动效（`@starting-style` + `allow-discrete`） | 净新增而非替换；当前弹窗零动效，属设计决策 |
| C3 | 滚动条双轨加 `@supports not (scrollbar-color: auto)` 守卫 | 收益是"行为可判定"而非"更好看"；87 条规则重排，中高风险 |
| C4 | 作品详情抽屉改容器查询 | `.library-detail-hero` 按视口断点，而抽屉宽度恒为 `min(520px, 100vw)` |
| C5 | `clamp(128px, 8vw, 156px)` → `cqi` | `8vw` 只在约 350px 的窗口区间生效，实为硬编码；改比例会变外观 |
| C6 | 播放期每 5 s 的 `progressStore` 更新触发全库 filter+sort | 20k 量级约 28 万次 `Intl.Collator` 比较；要改依赖图 |
| C7 | 刷片流 40 张满视口卡片：cv + `setCurrentTime` 局部化 | 与 C6 叠加收益最大，但跨组件重构 state 归属 |
| C8 | 连续阅读器：DOM 仍全量挂载，且每次 scroll 事件读 `scrollHeight` | 页级 cv 已有（`src/styles.css:5513`），缺的是"200 页容器全建"与"每帧同步布局读取" |
| C9 | 控制条 `max-height: 260px` → `interpolate-size: allow-keywords` | Chrome 129+ 独占；旧浏览器退化为瞬切 |
| C10 | 26 个不同 `z-index` 值收口 | 弹窗停在 40，提示条 60、火箭 80、拖拽幽灵 1000 都在它上面 |

---

## 3. A 档详情

### A1 · 输入法回车守门（7 处）

| 位置 | 场景 | 后果 |
|---|---|---|
| `src/MediaRootPromptDialogs.tsx:77` | 命名媒体库，输入中文库名 | 库名被写成拼音串并落库（该弹窗**没有 `<form>`**，浏览器"组合期抑制隐式提交"帮不上忙） |
| `src/MediaRootPromptDialogs.tsx:248` | 编辑媒体库名称 | 提交半成品名称 |
| `src/MediaRootPromptDialogs.tsx:275` | 编辑本机真实路径 | 提交半截路径（本项目中文目录名是常态，如 `F:\学习资料`） |
| `src/TagDialog.tsx:460` | 标签/演员输入，占位符明写"支持拼音" | 回车把**当前高亮候选**或"新建标签 <拼音>"写进影片元数据 |
| `src/PhotoAlbumTagDialog.tsx:106` | 图集标签 | 同上，错误落在图集标签 |
| `src/useCommandPaletteController.ts:225` | 命令面板（Ctrl/Cmd+K） | 回车确认候选会**执行并关闭面板**，做了一次没打算做的导航/开关 |
| `src/TagManagerDialog.tsx:109` | 标签内联改名 | 把未完成的拼音提交为标签名；标签是归一化 key 身份，错名会连带影响隐藏清单与筛选 key |

修法（同库已有三处合规范式：`src/RenameVideoDialog.tsx:45-46`、`src/VideoSearchView.tsx:229-234`、`src/PhotoAlbumSearchRow.tsx:104-105`）：

```ts
if (event.isComposing || event.keyCode === 229) return;
```

建议抽一个 `isImeConfirming(event)` 到共享模块（`event.isComposing || event.keyCode === 229 || event.key === "Process"`），7 处共用，避免下次新增输入框再犯。

> `src/PlaylistPagination.tsx:76` 是扫描误报（数字输入无 IME 候选窗），可顺手加守卫但不计入 bug。

### A2 · 弹窗内错误对辅助技术静默

`{error ? <div className="dialog-inline-error">{error}</div> : null}` —— 无 `id`、无 `role`、无 `aria-live`。

静默 5 处：`src/MediaRootPromptDialogs.tsx:286`、`src/RenameVideoDialog.tsx:50`、`src/DeleteConfirmDialog.tsx:59`、`src/MetadataScrapeDialog.tsx:108`、`:134`。
已正确 2 处（照抄即可）：`src/AvidCheckDialog.tsx:175`、`src/ThunderLinkDialog.tsx:169`（已是 `role="alert"`）。

`DeleteConfirmDialog:59` 最严重：破坏性操作失败的唯一解释是静默的。

### A3 · 播放列表每一行都无条件登记缩略图

```tsx
// src/PlaylistItemCard.tsx:100 —— 没有 enabled
const playlistThumbnail = useVideoThumbnail(video);
// src/LibraryVideoCard.tsx:40 —— 封面墙已经修过
const thumbnail = useVideoThumbnail(video, { enabled: isMediaNear });
```

打开播放器侧边列表 ⇒ 默认 50 行（`playlistPageSize: 50`，可选 15/30/50/100）**全部**登记缩略图需求，服务端按并发生成/读盘，与播放心跳、高能识别抢 ffmpeg 与磁盘。这正是 AGENTS.md 点名过的"滚几屏就把几百张图塞进后台队列"——封面墙堵了，播放列表漏了。

修法：行级 `IntersectionObserver`（`root` 为 `.playlist` 容器，`rootMargin: "200px 0px"`）→ `{ enabled: isNear }`；当前播放行强制 `enabled: true`，避免滚走再滚回闪烁。照抄 `LibraryVideoCard` 的既有范式。

### A4 · `line-clamp` 与 `overflow: visible !important` 互斥

```css
/* src/styles.css:13255 */
.cache-status-note {
  color: #98a3b3 !important;
  white-space: normal !important;
  overflow: visible !important;   /* 13260 */
  display: -webkit-box !important; /* 13262 */
  -webkit-line-clamp: 2;
}
```

`line-clamp` 的截断依赖 `overflow` 不是 `visible`；同一规则里三条 `!important` 互相拆台，"2 行截断"要么不生效、要么被截掉的行照样画出来压到下一个元素。

改：确认该文案该截断还是该完整显示——截断则 `overflow: clip` + `line-clamp: 2`，完整显示则删掉 clamp 三件套。另 6 处 `-webkit-line-clamp`（`src/styles.css:1471`、`:6062`、`:11163`、`src/responsive.css:82`、`:314`、`src/styles/features/library-browser.css:596`）各补一行无前缀 `line-clamp`。

### A5 · 只靠 `title` 取名的图标按钮（十余处）

89 处 `title="…"` 里多数按钮另有 `aria-label` 或可见文字（冗余无害）。真正**只靠 `title`** 的、且是高频控件的：

- `src/PlayerPlaybackControls.tsx:47` —— 播放/暂停（全应用最常点的按钮，邻居 `:44`/`:50` 都有 `aria-label`）
- `src/LibraryCleanupLocationBar.tsx:26`、`:27`、`:28`、`:43`
- `src/PlaylistTools.tsx:78`、`:94`、`:98`、`:102`
- `src/PlayerViewControls.tsx:92`、`:102`、`:112`
- `src/PhotoAlbumPagination.tsx` / `src/PlaylistPagination.tsx` 的 5 个翻页按钮

`title` 的 tooltip 键盘不可达（聚焦不显示），读屏兼容性也不一致。补 `aria-label` 即可，行为零变化。

### A6 · 音量控件把 button 和 range 一起包进 label

```tsx
// src/PlayerPlaybackControls.tsx:54
<label className="volume-control">
  <button aria-label={isMuted ? "取消静音" : "静音"} …>…</button>
  <input aria-label="音量" type="range" … />
</label>
```

`<button>` 也是 labelable，隐式 label 指向树序第一个（静音按钮）。点幻灯片留白处会按 label 激活行为**转发给静音按钮**——没瞄准滑轨就会突然静音。外层改 `<div>`（CSS 按 class 命中，`.volume-control` 不用动）。

---

## 4. B 档要点

### B3 · 封面墙全量渲染（`content-visibility`）

`src/LibraryBrowserSection.tsx:415` 把已加载的 `cards` 全量 map 进 DOM，首批 42 张、滚 10 批即 420 张常驻布局树（每卡约 10 节点 ⇒ 4k+ 节点）。仓库里已有唯一一处正确先例——连续阅读器的页容器：

```css
/* src/styles.css:5513 */
.photo-continuous-page { content-visibility: auto; contain-intrinsic-size: auto 900px; }
```

也就是说"离屏不做活"这个手段项目已经会用了，只是没铺到封面墙。

```css
.library-card { content-visibility: auto; contain-intrinsic-size: auto 380px; }
```

四条必须同时满足：① 必须配 `contain-intrinsic-size` 且带 `auto` 关键字（记住实测高度），否则离屏卡片塌成 0 高、滚动条乱跳；② 不加首屏首行；③ `content-visibility: auto` 隐含 paint containment，`.library-badge`/操作菜单这类溢出内容要实测不被裁；④ `LibraryVideoCard.tsx:57` 的 `IntersectionObserver`（`rootMargin: "700px 0px"`）在跳过状态下目标无 box，Chrome 只报视口附近——缩略图登记会比现在晚，要实测"滚到底不掉图"。

### B4 · 轮询不感知可见性

两处，都已有正确范式可抄（`src/useIdleChannelController.ts:310` 的 `resolvePollingDelayMs`、`src/useMediaProcessingTaskSync.ts:201` 的 `document.visibilityState === "hidden"` 短路）：

- `src/thumbnailScheduler.ts:372-383` —— 有卡片在等缩略图时每 1 s POST `/thumbnails/query`，页面隐藏照跑。改可见 1 s / 隐藏 5–10 s，**不要动 `scheduleNextRetry` 的 2s/8s/30s 退避**。
- `src/App.tsx:1228-1242` —— 推荐分析期间每 3 s GET + `setRecommendationAnalysis(status)` 新对象 ⇒ 9.7k 行 App 重渲染，无可见性门。

### B5 · 用 `disabled` 代替校验反馈

`src/MediaRootPromptDialogs.tsx:85`（`disabled={!value.trim()}`）、`:291`（`isSubmitDisabled` 含"名称空/路径空/什么都没改"三个校验条件）。界面只有灰按钮，没有 `required`、没有说明、没有错误文案。

改成 `<form>` + `type="submit"` + 字段 `required` + `:user-invalid` 就近提示，**同时**把 A1 里 F1/F2 的 IME 根因一并解决（原生隐式提交在组合期由浏览器抑制）。注意保留"未修改时禁用"这一条幂等语义。

---

## 5. C 档要点

### 5.1 C1 · 为什么不迁原生 `<dialog>`

`src/ModalDialog.tsx`（324 行）手写了一遍原生 `<dialog>` 的职责：`DialogStackProvider` 注册表栈、全局 `keydown` 抓 Escape（`:75-82`）、全局 `focusin` 把焦点拽回（`:84-100`，`ignoreNextFocusIn` + rAF 复位）、手算 Tab 首尾循环（`:280-297`）、rAF 聚焦与还原 opener（`:231-266`）、`<div className="modal-backdrop" role="presentation">`。用法 44 处 / 29 个文件 / 28 个 `*Dialog.tsx`。

MWG 的替换方案确实更短，但迁移要同时处理：

- `nested` 弹窗（`.modal-backdrop.nested{z-index:50}`）—— 原生 `<dialog>` 的 top layer 是栈式的，第二层 `showModal()` 会自动叠在上面，但**层级与 `z-index` 语义不同**，现有的"弹窗内再开弹窗"与"弹窗内开 `ControlSelect` 列表"要重新验证；
- `multi-view-picker-backdrop` 的 `position: absolute` 变体（`:11603-11605`）—— 原生 dialog 在 top layer 里无法相对父容器定位；
- `busy`（保存中禁止关闭）、`closeOnBackdrop`、`initialFocusRef`/`restoreFocusRef`/`data-dialog-initial-focus` —— 都要重新落到 `<dialog>` 的 `cancel`/`close` 事件上；
- AGENTS.md 要求"禁用原生 `alert`/`confirm`"、自定义滚动条、两套主题选择器——与 `<dialog>` 兼容，但要逐块确认 `::backdrop` 与主题变量。

**收益**：约 200 行代码消失，focus trap 交给引擎（更可靠）。**代价**：44 处调用点的回归面，而本项目按规则不做浏览器检查——意味着这个回归面**无法验证**。风险/收益倒挂，标记为"下次重写弹窗层时采用"，不是"现在迁"。

### 5.2 C10 · z-index 阶梯

84 条声明、26 个不同值（-1…1000）。弹窗停在 40，而提示条 60（`src/styles.css:1683`）、火箭 80（`:2076`）、拖拽幽灵 1000（`:3384`）、`ControlSelect` 列表 60（`:8872`）、播放设置浮层 60（`:9440`）、库外清理提示 55（`src/styles/features/library-cleanup.css:267`）都在它上面。当前能工作是因为弹窗与这些元素不同时出现，属于"靠时序而不是靠层级"。收口成一组 token 是纯整理，但需要一张"谁可以盖住谁"的对照表，收益低，排最后。

---

## 6. 不要做（与 AGENTS.md / 项目不变量冲突）

| 建议 | 为什么不做 |
|---|---|
| 原生 `alert`/`confirm`/`prompt` | AGENTS.md 明令禁用；已有应用内弹窗与就地确认 |
| 原生画中画 / 原生滚动条 | 定制小窗与自定义滚动条都是刻意设计；AGENTS.md 有专门条目（原生 PiP 那条是从 `NotFoundError` 整树卸载里抠出来的） |
| 去掉 `::cue` 与 `::-webkit-media-text-track-container` 的 `!important` | Chromium 会现场生成 UA 样式表，连 `!important` 都压不过，这批 `!important` 是**必要的**（AGENTS.md 已记录实测） |
| `.library-grid` 的五档列数断点换成 `auto-fill` | 列数是被钉死的规格（7/6/5/4/3/2），历史上"退回 4 列大卡"被纠正过 |
| 全量 `@layer` / `@scope` / `:where()` 重构 | 22,316 行单文件 + 911 处 `.theme-light` 与 760 处 `:root[data-theme="light"]` 双写 + 测试按源码文本匹配；风险倒挂 |
| `@supports at-rule()` 守卫 | Chrome 148 / Firefox 157，Safari 不支持，且指南自己禁止用它守卫被检测的 at-rule |
| `:has()` 替换 `controls-hidden` 等状态类 | 那些状态由鼠标空闲计时器或 `getBoundingClientRect` 驱动，CSS 无法感知；适合 `:has()` 的那处已经用了 |
| 删 `tokens.css:115-122` 的 8 行别名 | 看起来与 `:74-81` 重复，但自定义属性在声明元素上完成替换，`.app-shell.theme-light` 路径下删掉就永远是深色值。**建议加注释防止后人当重复删掉** |
| `field-sizing` / `autocomplete` / `<search>` 改造 / `switch` 属性 | 无适用对象（无 JS 测量型输入；本地库名不是身份信息；搜索框已是 `role="combobox"`；`switch` 需 polyfill 且现有 `role="switch"` 已完整） |
| `<video loading="lazy">` / `fetchpriority` 调优 / 全库虚拟滚动 / 全局 `scheduler.yield` | 本地文件要求滑到位即播；请求全打 `127.0.0.1`，网络调度是噪声；虚拟滚动与"无限加载 + 加载更多按钮"冲突 |
| 给播放心跳加可见性门 | 画中画/后台播放时画面没停，AGENTS.md 要求按显式上报的播放状态续期 |

---

## 7. 建议落地顺序

1. **一次提交做 A1 + A2**（约 20 行，6+5 个文件）：直接消灭"中文输入法写坏库名/标签"和"破坏性操作失败没人知道"两类。跑 `npm test`。
2. **一次提交做 A3**（播放列表缩略图按需登记）：可在「后台任务/缩略图队列」上直接观察到差异——打开播放器时需求从 50–100 降到可见 8–12 条。
3. **A4/A5/A6 合并成一次"声明级清理"**（约 20 行）：纯属性改动，无行为风险。
4. **B 档逐条单独提交**，B3（封面墙 cv）先做一个容器实测"连滚 20 批不掉图、操作菜单不被裁"再铺开。
5. **C 档只记录不排期**；若哪天要重写弹窗层，从 C1 的迁移清单开始。

注意事项（来自 AGENTS.md）：改动涉及 `src/App.tsx`、`src/styles.css` 这类被测试按文本读取的文件时保持 LF，改完跑全量 `npm test`；`npm run build` 必须走 `scripts/build.mjs`。
