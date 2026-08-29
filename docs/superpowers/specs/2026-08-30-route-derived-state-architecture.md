# 路由状态单一事实源：route-derived state 架构设计与实施方案

> 面向实现模型：GPT-5.6 Luna
>
> 文档日期：2026-08-30
>
> 目标：消除 `appRoute` 与视图镜像 state 的双轨维护，统一浏览器历史同步，并为深链和异步资源解析建立明确的一致性协议。

## 1. 结论先行

本问题不应通过“在更多地方补 `setXxx`”解决，也不需要立即引入 React Router。建议保留现有 hash URL 结构和 `AppRoute` 领域模型，新增一个很薄的浏览器路由 store，并落实以下原则：

1. `window.location.hash` 是可持久、可返回、可深链的导航事实源。
2. `appRoute` 只由当前 hash 解析得到，不再由 `useState` 独立保存。
3. `activeView`、`specialHomeSection`、`creativeFeature`、`selectedActorId` 全部由 `appRoute` 在 render 阶段同步派生，不再使用 `useState` 和同步 effect。
4. 所有站内导航只调用 `navigateAppRoute(route, options)`；调用方不得同时写 route 和视图 state。
5. `popstate` 与 `hashchange` 可以继续同时监听以兼容不同来源的地址变化，但必须在 store 内按 hash 快照去重，使一次历史移动只发布一次逻辑路由变更。
6. `currentVideoId`、相册水合结果、播放进度、弹窗等不是路由镜像，继续作为运行时或交互 state；它们通过 route key 校验与当前路由对齐。
7. 无效资源深链、重命名修正、删除后的回退和 URL 规范化统一使用 `replace`，不能污染历史栈。

目标不是“所有状态都放进 URL”，而是建立清楚的边界：

```text
URL/hash（持久导航事实）
        │ parse
        ▼
AppRoute（当前导航意图）
        ├─ 纯派生 ─► activeView / explore section / feature / actor id
        ├─ 协调 ───► 当前视频、相册、图片等已解析资源
        └─ 触发 ───► 页面进入/离开副作用

本地 state（不进入 URL）
        └─ 播放、加载、筛选、滚动、弹窗、编辑草稿、沉浸模式等会话状态
```

## 2. 当前实现诊断

以下行号以本文编写时的代码为准；后续代码变动时应以符号名搜索为准。

### 2.1 当前状态链路

`src/App.tsx` 当前同时维护：

| 状态 | 当前位置 | 与 route 的关系 | 问题 |
| --- | --- | --- | --- |
| `appRoute` | 约 624 行 | 当前 hash 的结构化表示 | 应是唯一导航模型，但仍是独立 React state |
| `appRouteRef` | 约 499 行 | `appRoute` 的命令式镜像 | 需要每个写入口手动同步 |
| `activeView` | 约 726 行 | 完全可由 `appRoute.kind` 推导 | 重复事实源 |
| `specialHomeSection` | 约 815 行 | explore route 的 `section` | 离开 explore 后仍保存上次值，兼具“当前值”和“历史记忆”两种含义 |
| `creativeFeature` | 约 818 行 | creative route 的 `feature` | 重复事实源 |
| `selectedActorId` | 约 823 行 | actors route 的 `actorId` | 重复事实源 |

`appRoute` 变化后，约 829–845 行的 effect 再把 route 回填到这些镜像 state。与此同时，大量导航入口又先写镜像 state、再调用 `updateAppRoute`：

- 播放器导航：`navigateToPlayerRoute()`；
- 首页、推荐页、探索页、看图入口：`showHomeView()`、`showRecommendationFeed()`、`showExploreView()`、`showPhotoAlbumsView()`；
- 探索页签、演员和创意功能：`navigateExploreSection()`、`selectActorRoute()`、`openCreativeFeatureRoute()`；
- 删除视频、删除相册、媒体库失效等异常回退；
- 千图返回看图或探索页的路径。

因此实际数据流是双向的：

```mermaid
flowchart LR
  U[用户动作] --> M[先写 activeView/section/feature/actor]
  U --> N[updateAppRoute]
  N --> H[history.pushState/replaceState]
  N --> R[setAppRoute + appRouteRef]
  B[浏览器返回/前进] --> E[popstate/hashchange]
  E --> R
  R --> S[route 同步 effect]
  S --> M
```

任何新增导航入口都必须知道并正确更新整组状态，否则就会产生非法组合。

### 2.2 `popstate` 与 `hashchange` 的重复发布

约 4660–4679 行同时监听 `popstate` 和 `hashchange`。保留两类事件本身并非错误：

- `popstate` 覆盖历史条目切换；
- `hashchange` 覆盖直接修改 `location.hash` 等来源；
- `history.pushState/replaceState` 本身不会自动触发这两个事件，所以站内导航仍需主动通知 React。

真正的问题是当前两个监听器直接执行同一段 `parse -> setAppRoute`。在浏览器历史移动同时产生两类事件时，同一 hash 会被解析成两个不同对象并连续写入。即使最终值相同，也可能重复触发：

- route 同步 effect；
- 离开播放器时的进度保存和暂停协调；
- player、actor、photoViewer 的有效性检查；
- 懒加载和其他以 route 为依赖的 effect。

不能简单删掉其中一个监听器来赌浏览器行为。应让外部 store 的快照是稳定的 hash 字符串，并在发布前按字符串去重。

### 2.3 已存在的漂移窗口

当前未确认稳定复现的最终错误，但存在确定的中间非法状态：

#### 场景 A：站内导航形成两次提交

以进入演员页为例：

1. `navigateExploreSection("actors")` 先调用 `setActiveView("explore")`、`setSpecialHomeSection("actors")` 等；
2. 同一回调再调用 `updateAppRoute()`；
3. React 批处理通常会降低可见问题，但这依赖调用发生在同一个同步事件边界；
4. route effect 随后再次写相同镜像 state。

如果调用跨越 promise、定时器、原生事件或未来的 transition 边界，批处理假设不再可靠。

#### 场景 B：浏览器返回先变 route，镜像下一拍才更新

1. 用户从 `#/explore/actors?actor=A` 返回 `#/home`；
2. location listener 只写 `appRoute`；
3. 本次 render 中仍可能读到旧 `activeView/specialHomeSection/selectedActorId`；
4. route effect 执行后才完成第二次 render。

这会影响渲染门控、数据加载 effect、缩略图派生和键盘事件处理。

#### 场景 C：异步结果提交到新路由

photoViewer 水合目前已经使用 `routeKey` 和取消标记做了部分防护，这是正确方向；但 route 与 `selectedPhotoAlbumId` 仍先后写入。类似资源解析如果只捕获旧 state、没有核对当前 route key，就可能在用户已经返回后提交旧结果。

#### 场景 D：同一变量混合“当前状态”和“上次访问记忆”

`specialHomeSection` 在非 explore route 下不会清空，因此 `showExploreView()` 用它恢复上次探索位置。这个产品行为本身可以保留，但不能继续让“当前 section”和“最近访问 section”共用一个 state。否则把 section 改成纯派生时，很容易无意中把顶部“探索”入口改成永远进入概览。

### 2.4 `AppRoute` 类型仍允许非法组合

当前 explore route 定义为一个宽对象：

```ts
{
  kind: "explore";
  section: ExploreSection;
  feature?: ExploreFeature;
  actorId?: string;
}
```

这在类型层允许以下无意义值：

```ts
{ kind: "explore", section: "overview", actorId: "actor-1", feature: "mosaic" }
```

解析器不会生成它，但调用方可以构造它。路由成为唯一事实源前，应先收紧联合类型，让非法组合无法编译。

## 3. 设计目标与非目标

### 3.1 必须达到

1. 对任意一次 render，当前视图和路由字段必须来自同一个 `AppRoute` 快照。
2. 站内导航、地址栏 hash、浏览器返回/前进和深链初始化必须汇入同一条 route 更新链路。
3. 同一次历史移动即使触发 `popstate` 和 `hashchange`，也只发布一次逻辑变更。
4. 导航 API 调用结束后，命令式代码能立即读取新 route，不能依赖下一次 React render 更新 ref。
5. 异步资源结果只能提交给启动它的 route key；route 已变化时必须丢弃旧结果。
6. 无效深链在依赖数据明确加载完成后再重定向，不能把“还在加载”误判为“不存在”。
7. 保持当前 hash 地址兼容，不破坏现有收藏链接和历史记录。
8. 渐进迁移，每一阶段都可单独提交和回滚。

### 3.2 本轮非目标

- 不引入 React Router 或其他路由依赖。
- 不拆分整个 `App.tsx`，不顺手重构播放器、看图、搜索或媒体库架构。
- 不把播放时间、列表筛选、页码、滚动、弹窗、编辑草稿等状态写入 URL。
- 不在第一阶段改变“选择新视频时 replace 当前 player history entry”等既有历史语义。
- 不借本次重构修改页面视觉或 CSS。

## 4. 状态分类与所有权

Luna 实施前必须按下表判断状态归属，不能只凭“它与页面有关”就加入 route。

| 类别 | 示例 | 所有者 | 生命周期 |
| --- | --- | --- | --- |
| 导航事实 | route kind、videoId、actorId、creative feature、albumId、imageId、returnTo | URL/hash + `AppRoute` | 可刷新、可深链、可历史回放 |
| 纯派生视图 | `activeView`、当前 explore section、当前 actor id | render 中的 selector | 不独立存储 |
| 资源解析结果 | `currentVideoId`、已水合相册、有效图片 index | 对应 controller/runtime state | 受 route 驱动，需 route key 防陈旧提交 |
| 会话记忆 | 上次访问的 explore route、列表滚动、搜索页 | ref 或普通 state | 不代表当前 route |
| 交互状态 | 弹窗、loading、错误、沉浸模式、展开状态 | 组件或 App state | 离开页面时按产品规则清理 |
| 持久偏好 | `homeMediaMode`、主题、播放器设置 | storage runtime | 不自动等同于 route |

特别说明：

- `selectedActorId` 是当前路由字段，应删除 state。
- `selectedPhotoAlbumId` 目前还承担“已成功水合的相册”含义，第一阶段不能机械替换为 `appRoute.albumId`；应在后续资源协调阶段重命名或建模为 resolved state。
- `currentVideoId` 是实际播放器绑定的资源，不应直接删除；深链 route 可能在媒体库加载前就存在。
- `hasOpenedRecommendationFeed` 是用于保持懒加载组件挂载的单向会话标记，不是 route 镜像，可以保留。

## 5. 目标路由模型

### 5.1 收紧 `AppRoute`

在 `src/appRoute.ts` 中把 explore route 拆成精确联合：

```ts
export type ExploreRoute =
  | { kind: "explore"; section: "overview" }
  | { kind: "explore"; section: "actors"; actorId?: string }
  | { kind: "explore"; section: "creative"; feature?: ExploreFeature };

export type AppRoute =
  | { kind: "home" }
  | { kind: "feed" }
  | ExploreRoute
  | { kind: "player"; videoId: string }
  | { kind: "photos" }
  | {
      kind: "photoViewer";
      albumId: string;
      imageId?: string;
      returnTo: PhotoViewerReturnTarget;
    };
```

推荐同时导出精确提取类型，减少 `App.tsx` 重复书写：

```ts
export type ActorRoute = Extract<ExploreRoute, { section: "actors" }>;
export type CreativeRoute = Extract<ExploreRoute, { section: "creative" }>;
```

`parseAppRoute()` 与 `serializeAppRoute()` 的现有 URL 契约保持不变。

### 5.2 纯派生 selector

`activeViewForRoute()` 可以保留。探索子状态建议直接在 `App.tsx` 派生，先控制改动面：

```ts
const activeView = activeViewForRoute(appRoute);
const specialHomeSection = appRoute.kind === "explore" ? appRoute.section : null;
const creativeFeature = appRoute.kind === "explore" && appRoute.section === "creative"
  ? appRoute.feature ?? null
  : null;
const selectedActorId = appRoute.kind === "explore" && appRoute.section === "actors"
  ? appRoute.actorId ?? null
  : null;
```

这里 `specialHomeSection` 在非 explore route 下应为 `null`，不要为了少改类型而回退成 `"overview"`。`null` 能暴露缺少 route 门控的消费者，避免在首页或播放器里误触发 explore 专属计算。

如重复判断过多，可在迁移完成后再提取纯 selector；第一轮不要创建庞大的 `RouteViewModel`，否则只是把镜像 state 换成另一层宽对象。

### 5.3 最近访问 Explore 的记忆

为了保持当前顶部“探索”入口会回到上次探索位置的行为，新增语义明确的 ref：

```ts
const lastExploreRouteRef = useRef<ExploreRoute>({
  kind: "explore",
  section: "overview",
});

useEffect(() => {
  if (appRoute.kind === "explore") lastExploreRouteRef.current = appRoute;
}, [appRoute]);

const showExploreView = useCallback(() => {
  navigateAppRoute(lastExploreRouteRef.current);
}, [navigateAppRoute]);
```

它只影响未来导航目标，不参与当前页面渲染，因此不是新的双轨状态。如果产品决定顶部入口应始终进入概览，可以删除该记忆；但这属于行为变更，应单独确认，不能在重构中默默发生。

## 6. 浏览器路由 store

### 6.1 为什么使用 `useSyncExternalStore`

URL 是 React 外部状态。`useSyncExternalStore` 正好提供以下能力：

- render 使用稳定快照；
- 外部事件到来时统一通知；
- 快照未变化时 React 不重渲染；
- 不需要 `appRoute state + appRouteRef + listener setState` 三份同步机制。

快照必须是原始 hash 字符串，而不是每次新建的 `AppRoute` 对象。否则 `getSnapshot()` 每次返回新引用，会破坏稳定性要求。

### 6.2 建议新增 `src/appRouteStore.ts`

建议公开最小接口：

```ts
export type AppRouteNavigationOptions = {
  replace?: boolean;
};

export function subscribeAppRoute(listener: () => void): () => void;
export function getAppRouteHashSnapshot(): string;
export function getCurrentAppRoute(): AppRoute;
export function navigateAppRoute(
  route: AppRoute,
  options?: AppRouteNavigationOptions,
): void;
```

内部规则：

1. 第一个 subscriber 出现时注册 `popstate` 和 `hashchange`；最后一个移除时注销。
2. 内部保存 `lastPublishedHash`。
3. 原生事件和站内 `navigateAppRoute()` 最终都调用 `publishIfHashChanged()`。
4. `publishIfHashChanged()` 先读取 `window.location.hash`；与上次相同则直接返回。
5. `navigateAppRoute()` 先序列化目标 route：
   - `replace: true` 使用 `history.replaceState`；
   - 默认且 hash 不同使用 `history.pushState`；
   - 默认且 hash 相同不创建历史条目；
   - history 写入后主动 publish，因为 History API 不触发原生事件。
6. `getCurrentAppRoute()` 每次从当前 hash 解析，供命令式分支和异步完成回调读取，替代 `appRouteRef`。

建议内部骨架：

```ts
const listeners = new Set<() => void>();
let lastPublishedHash: string | null = null;
let isListening = false;

function publishIfHashChanged() {
  const nextHash = getAppRouteHashSnapshot();
  if (nextHash === lastPublishedHash) return;
  lastPublishedHash = nextHash;
  listeners.forEach((listener) => listener());
}

function handleLocationChange() {
  publishIfHashChanged();
}
```

不要通过 `setTimeout` 或 debounce 去重。hash 字符串相等判断是确定性的，延迟通知反而会扩大地址和 UI 不一致的窗口。

### 6.3 建议新增 `src/useAppRoute.ts`

React hook 只负责订阅、解析和规范化：

```ts
export function useAppRoute() {
  const hash = useSyncExternalStore(
    subscribeAppRoute,
    getAppRouteHashSnapshot,
    () => "#/home",
  );
  const appRoute = useMemo(() => parseAppRoute(hash), [hash]);

  useEffect(() => {
    const canonicalHash = serializeAppRoute(appRoute);
    if (hash !== canonicalHash) {
      navigateAppRoute(appRoute, { replace: true });
    }
  }, [appRoute, hash]);

  return { appRoute, navigateAppRoute, getCurrentAppRoute };
}
```

注意：

- URL 规范化是副作用，不得放进 `getSnapshot()`、`parseAppRoute()` 或 render。
- SSR fallback 虽然当前项目不做 SSR，也应返回合法字符串，避免 hook 接口不完整。
- 若 lint 认为返回模块级函数会变化，可直接从模块导入使用，不必包 `useCallback`。

### 6.4 一次历史移动的时序

```mermaid
sequenceDiagram
  participant Browser
  participant Store as appRouteStore
  participant React
  participant App

  Browser->>Store: popstate(hash = B)
  Store->>Store: B != lastPublishedHash
  Store->>React: notify()
  Browser->>Store: hashchange(hash = B)
  Store->>Store: B == lastPublishedHash，忽略
  React->>App: render(parse(B))
  App->>App: 同步派生 activeView/section/feature/actor
```

这样仍兼容两类原生事件，但应用只观察到一次路由变更。

## 7. `App.tsx` 迁移设计

### 7.1 删除的导航镜像

最终删除：

```ts
const initialAppRouteRef = ...;
const appRouteRef = ...;
const [appRoute, setAppRoute] = ...;
const [activeView, setActiveView] = ...;
const [specialHomeSection, setSpecialHomeSection] = ...;
const [creativeFeature, setCreativeFeature] = ...;
const [selectedActorId, setSelectedActorId] = ...;
```

同时删除 `updateAppRoute()` 的本地实现和 `App.tsx` 中的 `popstate/hashchange` effect，改为：

```ts
const { appRoute } = useAppRoute();
```

导航函数直接导入或取得 `navigateAppRoute`。

### 7.2 导航入口只写 route

改造前：

```ts
setActiveView("explore");
setSpecialHomeSection(section);
setSelectedActorId(null);
setCreativeFeature(null);
updateAppRoute({ kind: "explore", section });
```

改造后：

```ts
navigateAppRoute({ kind: "explore", section });
```

同类地删除所有与 route 同步的：

- `setActiveView("home" | "feed" | "explore" | "player" | "photos" | "photoViewer")`；
- `setSpecialHomeSection(...)`；
- `setCreativeFeature(...)`；
- `setSelectedActorId(...)`。

异常流程仍可以先更新资源 state，再导航；但导航部分只能有一个 route 写入口。例如删除当前视频后：

```ts
if (nextVideo) {
  navigateAppRoute({ kind: "player", videoId: nextVideo.id }, { replace: true });
  // 其余 pending autoplay、currentVideoId、timeline 等播放器运行时 state 保留
} else {
  setCurrentVideoId(null);
  navigateAppRoute({ kind: "home" }, { replace: true });
}
```

### 7.3 替换 `appRouteRef`

当前 ref 只有少量命令式用途，应逐一替换：

```ts
const replace = getCurrentAppRoute().kind === "player";
```

异步相册水合完成时：

```ts
if (isCancelled || serializeAppRoute(getCurrentAppRoute()) !== routeKey) return;
```

不要用 `useEffect(() => { appRouteRef.current = appRoute })` 保留 ref。effect 更新仍然晚于导航调用，无法提供真正的即时一致性。

### 7.4 route 变化副作用拆分

当前 829–845 行 effect 混合了纯同步、sticky 标记、相册选择和沉浸模式清理。删除纯同步部分后，应按职责拆开：

```ts
useEffect(() => {
  if (appRoute.kind === "feed") setHasOpenedRecommendationFeed(true);
}, [appRoute.kind]);

useEffect(() => {
  if (appRoute.kind !== "photoViewer") setIsPhotoImmersive(false);
}, [appRoute.kind]);
```

相册 route 的解析归入专门的 photoViewer 协调 effect，不能继续在通用 route effect 中提前设置 `selectedPhotoAlbumId`。

### 7.5 可见性门控直接依赖派生值

现有 `isHomeViewVisible`、`isExploreViewVisible` 等可以继续使用派生后的 `activeView`，以控制修改范围。探索细分条件建议逐步改成更精确的 route 判断：

```ts
const isMosaicExploreRoute = appRoute.kind === "explore"
  && appRoute.section === "creative"
  && appRoute.feature === "mosaic";
```

优先修改会启动异步加载或昂贵计算的门控；纯 JSX 比较可以暂时继续用派生变量。

## 8. 异步路由协调

route-derived state 只解决“当前导航意图”的一致性，不能自动解决资源何时可用。播放器、演员、相册必须遵循统一协调协议。

### 8.1 通用协议

每个 route 驱动的异步任务按以下步骤执行：

1. 检查 route kind 是否匹配。
2. 检查依赖数据是否已经进入可判定终态；未完成则保持 pending，不能重定向。
3. 捕获规范化 `routeKey = serializeAppRoute(appRoute)`。
4. 启动异步工作。
5. 完成前检查取消标记或 request id。
6. 提交前再次比较 `serializeAppRoute(getCurrentAppRoute()) === routeKey`。
7. 无效资源用 `replace` 修正 route；用户主动选择才用 `push`。

不要把 `loading === true` 当成“无需再启动”的终态。新 route 必须发起新请求或明确接管同 key 的在途请求。

### 8.2 Player route

保留 `currentVideoId`，将其定义为“播放器当前已绑定资源”。协调规则：

- `appRoute.kind !== "player"`：执行现有离开播放器副作用，暂停、保存进度、取消自动连播提示。
- `appRoute.kind === "player" && !hasInitialMediaLoadSettled`：显示播放器加载态，不判断 id 无效。
- 初始媒体加载完成且 videoId 存在：调用 `selectVideo(videoId, { updateRoute: false })` 对齐 runtime。
- videoId 因重命名可映射到新 id：`replace` 为新 player route。
- 确认不存在且不可迁移：清空 runtime，`replace` 到 home。

应保留 `currentVideoId !== appRoute.videoId` 的幂等判断，防止重复选择。

### 8.3 Actor route

当前 actor 有效性 effect 的方向正确：等待 `hasInitialMediaLoadSettled` 后检查。迁移后：

- 当前 route 必须精确收窄为 `{ kind: "explore", section: "actors", actorId }`；
- actor 数据仍在构建时不得清除 actorId；
- 加载完成且 actor 不存在时 `replace` 到 actors 列表；
- `selectedActorId` 直接从 route 派生，删除单独 state。

如果 actor insights 后续改为真正异步请求，必须增加 route key/request id 检查，不能只依赖 effect cleanup。

### 8.4 Photo viewer route

看图链路最容易把“请求值”和“已解析值”混淆，建议明确两个概念：

```ts
// 请求值：来自 appRoute
requestedAlbumId
requestedImageId
requestedReturnTarget

// 已解析运行时值：普通 state
resolvedPhotoViewer: {
  routeKey: string;
  albumId: string;
  imageIndex: number;
} | null
```

若本轮不想新增对象 state，至少保留现有 `selectedPhotoAlbumId/currentPhotoIndex`，但渲染前必须确认 `appliedPhotoViewerRouteRef.current === serializeAppRoute(appRoute)`。不能在通用 route effect 中看到 albumId 就立即标记为已应用。

现有 `resolveCachedPhotoAlbum()` 的取消标记和 route key 比较应保留。建议后续消除 `photoViewerReturnRef`：

- 当前 viewer 的返回目标直接读 `appRoute.returnTo`；
- 从普通相册打开时显式传 `returnTo: "photos"`；
- 从千图打开时显式传 `returnTo: "mosaic"`；
- 不用一个可变 ref 同时表示“当前 viewer 来源”和“下一次打开来源”。

这一步会涉及 `usePhotoAlbumActionsController.ts` 的 `openPhotoAlbum` options，放在独立阶段，不与四个主要镜像 state 的删除混为一个大提交。

## 9. 深链与偏好状态

`#/explore/actors`、`#/explore/creative/rings` 和 `#/explore/creative/mosaic` 实际属于特殊媒体模式，但 `homeMediaMode` 当前是持久偏好，不在 route 中。直接打开深链时可能出现“route 要求探索页，而当前偏好仍是追番”的组合。

本次建议采用以下明确契约：

- route 决定页面和资源身份；
- `homeMediaMode` 仍是持久偏好；
- 进入任意 explore route 时，协调 effect 将 mode 对齐为 `"special"`，并沿用现有偏好持久化路径；
- 在 mode 水合完成前，不因暂时不是 special 而把 explore route 重定向到 home。

如果产品不希望深链改变持久偏好，则改为新增只在当前会话生效的 effective mode；不要让各探索组件自行猜测。两种策略必须二选一。为了与现有 `canShowExplore={homeMediaMode === "special"}` 和千图返回时主动 `setHomeMediaMode("special")` 的行为一致，推荐第一种。

该协调应作为单独提交，并增加深链测试；不要阻塞第一阶段的状态去镜像。

## 10. 导航语义矩阵

先保持现有行为，再通过测试锁定。建议最终统一如下：

| 场景 | 历史操作 | 理由 |
| --- | --- | --- |
| 顶部进入首页、推荐、探索、看图 | `push` | 用户进入新页面，可返回 |
| 探索 section、演员详情、创意功能 | `push` | 子页面可逐级返回 |
| 从非播放器打开视频 | `push` | 可返回来源页 |
| 播放器内选择另一视频 | `replace` | 保持当前既有语义，避免播放列表产生大量历史条目 |
| 打开相册 viewer | `push` | 可返回相册列表或千图 |
| viewer 内图片变化 | `replace` | 翻图不产生大量历史条目 |
| URL 规范化 | `replace` | 不保留无效/非规范 URL |
| 无效 actor/video/album/image 修正 | `replace` | 后退不应回到必然再次失败的 route |
| 重命名 id 迁移 | `replace` | 同一资源的新身份 |
| 删除当前资源后的回退 | `replace` | 被删除资源不可再次进入 |

“viewer 内返回按钮”当前通过显式导航可能新增一个条目，使浏览器后退再次打开 viewer。这个历史语义不应混在第一轮无行为重构里。完成单一事实源后，以独立用例决定：

- 有可信来源 history entry 时调用 `history.back()`；或
- 把 viewer entry `replace` 成 `returnTo` 目标。

不要仅凭 `returnTo` 推断一定存在可返回的 history entry，因为用户可能直接深链打开 viewer。

## 11. 分阶段实施计划

每阶段一个独立 commit，优先小步、可回滚。除阶段明确列出的文件外，不主动整理其他代码。

### 阶段 0：补齐特征测试

涉及：`tests/app-route.test.mjs`，新增 `tests/app-route-store.test.mjs`（阶段 1 可同时落地）。

1. 补齐 player、actor、photoViewer 规范 URL 与 round-trip 用例。
2. 补齐未知 feature、缺 id、非法 `from` 的回退用例。
3. 明确相同 route 序列化稳定。
4. 记录现有导航 push/replace 语义，不在本阶段改产品行为。

验收：纯路由模型的输入输出契约完整。

### 阶段 1：收紧 route 类型并建立外部 store

涉及：

- `src/appRoute.ts`；
- 新增 `src/appRouteStore.ts`；
- 新增 `src/useAppRoute.ts`；
- `tests/app-route.test.mjs`；
- 新增 `tests/app-route-store.test.mjs`。

步骤：

1. 将 explore route 改为精确联合。
2. 实现 hash snapshot、subscriber、去重发布和 push/replace。
3. 实现 `useAppRoute()` 和 canonicalization effect。
4. store 测试使用可注入的最小 browser/history adapter，或导出仅供测试的 factory；不要依赖真实浏览器。

验收：

- push/replace 后 subscriber 各收到一次通知；
- 同 hash 的 popstate + hashchange 只通知一次；
- 直接 hashchange 可观察；
- same-route push 不增加条目、不通知；
- `getCurrentAppRoute()` 在导航函数返回时已是新 route。

### 阶段 2：`App.tsx` 切到唯一 route 通道

涉及：`src/App.tsx`。

步骤：

1. 使用 `useAppRoute()` 替代 `initialAppRouteRef/appRoute state/appRouteRef`。
2. 删除 App 内 `updateAppRoute()` 和原生 location listener effect。
3. 所有调用点改用 `navigateAppRoute()`，先不删除镜像 state。
4. 替换少量 `appRouteRef.current` 为 `getCurrentAppRoute()`。
5. 静态搜索确认 `setAppRoute`、`appRouteRef`、`updateAppRoute` 已无引用。

这是临时兼容阶段：镜像 state 仍由 route effect 回填，但所有导航已经只有一个写入口。不要在这个状态停留多个功能迭代。

验收：站内导航、刷新、hash 深链、返回和前进仍可到达原页面。

### 阶段 3：删除四个视图镜像 state

涉及：`src/App.tsx`。

步骤：

1. 在 state 声明附近加入四个纯派生值。
2. 删除 `activeView/specialHomeSection/creativeFeature/selectedActorId` 的 `useState`。
3. 删除所有对应 setter。
4. 将 route 同步 effect 拆成 feed sticky、photo immersive 等单职责 effect。
5. 新增 `lastExploreRouteRef` 保持现有导航记忆。
6. 检查昂贵数据加载门控，确保非 explore route 下不会因 fallback section 误加载。
7. 移除 `App.tsx` 中不再使用的 `ActiveView` 类型导入。

验收：源码中不存在四个 setter；任意 render 的视图和细分 route 同步一致。

### 阶段 4：统一异步资源协调

涉及：

- `src/App.tsx`；
- 必要时 `src/usePhotoAlbumActionsController.ts`；
- 相关最小测试。

步骤：

1. Player、Actor、Photo viewer 的无效资源判断全部确认“依赖已加载”。
2. 所有 promise 完成提交前核对 route key 或 request id。
3. 通用 route effect 不再提前写相册已解析状态。
4. 可选：引入 `resolvedPhotoViewer`，或至少强化 applied route key 门控。
5. 将 `photoViewerReturnRef` 拆成 route 字段和显式 open 参数。
6. 对齐 explore 深链所需的 special media mode。

验收：快速连续前进/后退、快速切换相册或视频时，旧异步结果不能覆盖新 route。

### 阶段 5：清理和历史语义专项

1. 删除兼容期残留 adapter、无引用 selector 和旧注释。
2. 评估 photo viewer 返回按钮的 back/replace 语义。
3. 只有确认产品行为后再调整历史矩阵。
4. 不把该阶段扩张为 `App.tsx` 全面拆分。

## 12. 测试方案

### 12.1 纯路由测试

扩展 `tests/app-route.test.mjs`：

- 每种 route parse/serialize round-trip；
- 包含中文、空格、斜杠、分隔符的资源 id；
- explore 各分支不会串 `actorId/feature`；
- 缺失 player videoId 回 home；
- 缺失 viewer albumId 回 photos；
- 非法 `from` 回退 photos；
- 未知 route 规范为 home；
- `activeViewForRoute` 覆盖所有联合分支。

### 12.2 route store 测试

新增 `tests/app-route-store.test.mjs`，使用 fake history/location/event target：

1. `navigate(home -> feed)` 调用一次 push、发布一次。
2. `navigate(feed -> feed)` 不 push、不发布。
3. `replace` 调用 replace，不增加 history length。
4. popstate 后紧接同 hash 的 hashchange，只发布一次。
5. 只有 hashchange 也能发布。
6. hash A -> B -> A 会发布两次，不能把“曾经发布过”误当永久去重；只与最近快照比较。
7. invalid hash 解析为 fallback，canonicalization 使用 replace。
8. subscriber 全部注销后移除两个原生监听器。

### 12.3 源码契约测试

项目缺少 React DOM 集成测试依赖，可增加一个小型源码契约测试防止重新引入镜像：

- `App.tsx` 不包含 `setActiveView`；
- 不包含 `setSpecialHomeSection`；
- 不包含 `setCreativeFeature`；
- 不包含 `setSelectedActorId`；
- 不直接注册 `popstate/hashchange`；
- 不直接调用 `history.pushState/replaceState`；
- 只通过 `navigateAppRoute` 修改 route。

源码契约测试不能替代行为测试，但对本类架构回退很有效。

### 12.4 最小测试命令

实现阶段先说明再运行最小范围：

```powershell
node --test tests/app-route.test.mjs tests/app-route-store.test.mjs tests/app-route-source-contract.test.mjs
```

因为改动涉及 App 核心导航和 TypeScript 类型，完成各阶段后需要运行：

```powershell
npm run build
```

不默认运行全量 `npm test`。只有上述最小测试无法覆盖交叉影响，或用户明确要求全量验证时再运行。

### 12.5 手工历史与深链检查

只有用户明确要求浏览器检查时再打开浏览器。手工检查至少覆盖：

1. `home -> explore overview -> actors -> actor detail`，连续后退和前进。
2. `home -> player A -> player B`，确认 player B 是否按既有 replace 语义回到 home。
3. 直接打开 player 深链，媒体库加载完成前不跳 home；存在时选择视频，不存在时规范回 home。
4. 直接打开 actor 深链，演员数据加载前不清 actorId；无效 id 最终 replace 到 actors 列表。
5. 直接打开 photo viewer 深链，缓存水合期间不短暂展示上个相册；无效 album 回 photos。
6. viewer 内快速切图后立即返回，旧水合 promise 不重新打开 viewer。
7. 千图进入相册 viewer 后返回，仍回千图并保留作品状态。
8. 地址栏直接改 hash，页面同步；浏览器一次返回不会重复执行播放器离开副作用。
9. 未知 hash 被 replace 成 canonical home，不增加后退死循环。

## 13. 风险与防护

### 风险 A：把所有“当前资源”都误删为 route 派生

防护：区分请求身份与已解析资源。`currentVideoId` 和相册水合结果暂时保留，route 只驱动它们。

### 风险 B：只监听 `popstate`，直接 hash 修改失效

防护：保留两种事件，在 store 内以最近 hash 去重，不依赖浏览器恰好触发哪一种。

### 风险 C：`useSyncExternalStore.getSnapshot()` 返回新对象

防护：只返回原始 hash 字符串；`AppRoute` 使用 `useMemo` 解析。

### 风险 D：History API 写入后 UI 不更新

防护：`navigateAppRoute()` 写 history 后主动调用 publish。不能等待 `popstate/hashchange`。

### 风险 E：规范化在 render 中修改 history

防护：canonicalization 只在 effect 中 `replace`；parse/selector/getSnapshot 保持纯函数。

### 风险 F：删除 `specialHomeSection` 后丢失上次 Explore 位置

防护：使用语义独立的 `lastExploreRouteRef`，只作为未来导航目标。

### 风险 G：加载中的空数组被判为深链无效

防护：每种 route guard 必须依赖明确的 settled/ready 标记；loading 与 not-found 是两个状态。

### 风险 H：异步 promise 重新写回旧页面

防护：启动时捕获 canonical route key，完成时用 `getCurrentAppRoute()` 复核；资源层已有 request id 时两者同时使用。

### 风险 I：过度抽象成通用路由框架

防护：只支持项目现有 hash route、push/replace、订阅和解析，不实现嵌套路由组件、loader DSL、middleware 或通用导航守卫。

### 风险 J：迁移阶段长期保留双轨

防护：阶段 2 和阶段 3 应连续完成；如果阶段 3 暂时无法合入，阶段 2 不应单独长期存在。

## 14. Luna 代码执行清单

Luna 应按以下顺序逐项完成，不要并行大改：

1. 读取本文、`src/appRoute.ts`、`tests/app-route.test.mjs` 和本文点名的 `App.tsx` 区域。
2. `git status --short`，确认并保护用户已有改动。
3. 收紧 explore route 联合类型，修复类型报错只限直接相关调用点。
4. 新增 route store 和 hook，先写 store 单测。
5. 将 App route 状态和 listener 切换到 hook，替换 `appRouteRef`。
6. 统一所有 route 写入口；用固定字符串搜索四个 setter，确保没有漏点。
7. 删除四个镜像 state，改为 render 派生。
8. 拆分 route side effects，加入 `lastExploreRouteRef`。
9. 运行最小 route 测试和 build。
10. 单独处理 player/actor/photoViewer 异步协调，不与前一步混成一个提交。
11. 每个阶段检查 `git diff --check` 并提交 git。

建议提交粒度：

```text
refactor: centralize hash route synchronization
refactor: derive app view state from route
fix: guard async route resource resolution
```

## 15. 完成定义

以下条件全部满足才算完成：

- `appRoute` 由 hash external store 快照解析，不再由 App 的 `useState` 持有。
- `App.tsx` 不存在 `appRouteRef`、`setAppRoute` 或直接的 history/location listener。
- `activeView`、`specialHomeSection`、`creativeFeature`、`selectedActorId` 均为纯派生值，没有对应 setter。
- 所有站内路由变化只经过 `navigateAppRoute()`。
- popstate/hashchange 对同一 hash 只发布一次。
- pushState/replaceState 后 route 立即可读且 React 能收到通知。
- 深链在依赖加载完成前不会被误判无效。
- player、actor、photoViewer 的旧异步结果不能提交到新 route。
- URL 格式和现有深链保持兼容；自动修正使用 replace。
- 顶部 Explore 入口仍保持既有“返回上次探索位置”行为，或已由产品明确决定改为概览。
- 最小相关测试与 TypeScript build 通过。

## 16. 实施边界

本方案刻意采用“小型 route store + 渐进派生”，而不是一次性替换整个导航体系。Luna 实施时不得借机拆分整个 `App.tsx`、引入新路由库、格式化无关文件或修改 UI。若遇到看图返回历史语义、Explore 是否持久修改媒体模式等产品决策，应保留现有行为并把调整拆成后续独立提交，不能为了让架构看起来更整齐而扩大行为变更。
