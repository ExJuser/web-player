# 同源影片版本关联：架构设计与实现方案

## 1. 现状与问题

当前项目已经具备基础的“影片版本”能力：

- `src/videoVersionUtils.ts` 根据文件名识别 `-edit`、`.restored`、`.highlights.restored`，并按 `mediaRootId + 父目录 + baseName` 分组。
- `App.tsx` 在特殊媒体模式下生成版本分组，并提供“影片版本”播放列表。
- `PlaylistItemCard.tsx` 已显示“原版”“剪辑版”“修复版”徽标。
- 剪辑与修复任务已经使用约定的输出文件名：`原片名-edit`、`原片名.restored`。

目前版本关系主要用于“版本列表”分组，播放器内部没有稳定、直接的双向跳转入口。用户从原版进入剪辑版或修复版，需要先打开版本列表再查找对应影片。

仅依赖文件名和目录推断关系还会导致：输出文件移动或重命名后关系丢失，修复版无法稳定反查原始影片，关系能力与特殊媒体模式耦合，并且缺少人工纠正和解除错误关联的机制。

## 2. 目标

- 原版、剪辑版、修复版之间可以互相跳转。
- 关系不依赖显示名称或标签作为唯一标识。
- 保留现有文件名推断能力，并允许持久化人工修正。
- 播放器切换版本时不离开当前播放器视图。
- 每个版本继续使用独立播放进度、收藏、评分和标签。
- 关系在刷新、重新扫描和跨媒体库加载后保持稳定。

## 3. 推荐数据模型

```ts
type VideoVersionRole = "original" | "edit" | "restored";

type VideoVersionRelationGroup = {
  id: string;
  sourceVideoId: string | null;
  members: VideoVersionRelationMember[];
  confidence: "explicit" | "inferred" | "manual";
  createdAt: number;
  updatedAt: number;
};

type VideoVersionRelationMember = {
  videoId: string;
  role: VideoVersionRole;
  sequence: number;
  source: "generated" | "filename" | "manual";
};
```

`videoId` 必须使用包含 `mediaRootId` 的全局视频 ID。`sourceVideoId` 表示生成来源的原版影片，可为空；`sequence` 支持多个剪辑版或修复版。关系优先级为 `manual > explicit > inferred`。

推荐在 SQLite 中增加 `video_version_groups` 和 `video_version_group_members` 两张表；若当前部署仍以 JSON 为主，可先建立 `version: 1` 的关系存储，但应复用现有迁移机制。

## 4. 关系识别策略

### 4.1 显式关系

剪辑和修复任务生成文件时直接保存 `sourceVideoId`、`role` 和 `groupId`。剪辑任务已有 `videoId`，修复任务需要补充来源视频 ID。显式关系优先于扫描推断。

### 4.2 文件名推断

继续复用 `parseVideoVersion`，并扩展为返回 `baseName`、`role`、`sequence` 的候选识别器。支持 `Movie-edit.mkv`、`Movie-edit-2.mp4`、`Movie.restored.mp4`、`Movie.restored-2.mp4` 和 `Movie-edit.highlights.restored.mp4`。

文件名推断只建立 `inferred` 关系，不能覆盖 `explicit` 或 `manual` 关系。

### 4.3 相似候选匹配

当目录或文件名不一致时，使用同 `mediaRootId`、去版本后缀文件名、父目录、时长、分辨率、文件大小、修改时间和任务来源记录计算匹配分数。高置信度可自动建立推断关系，中等置信度仅展示待确认候选，低置信度不合并。

已实现的跨目录回接（`src/videoVersionRelations.ts` 与 `server/videoVersionRelations.mjs` 同步）：

- 带版本后缀命名的影片（`.restored` / `-edit`）始终按自身目录成组，两个目录里的变体不会互相合并。
- 未带版本后缀的原片先按“同库 + 同父目录 + 同名”成组（原有行为），失败后再尝试跨目录回接。
- 跨目录回接要求：同 `mediaRootId`、去掉版本后缀后名字完全一致、目标目录里确实存在该版本影片，且重复检测已把两者归入同一重复组（`activeDuplicateVideoGroups` 作为推断输入；重复检测的同名判定同样忽略父目录）。同名但无重复证据时不回接，避免把两部独立影片合成一个版本组。
- 播放列表徽标改用 `createVideoVersionPlaylistMetaFromRelationGroups` 从关系组派生，因此跨目录关系也能显示“原版 / 剪辑版 / 修复版”。

## 5. 前端状态与派生数据

新建 `src/videoVersionRelations.ts`，生成以下索引：

```ts
type VideoVersionIndex = {
  groupById: Map<string, VideoVersionRelationGroup>;
  groupIdByVideoId: Map<string, string>;
  membersByVideoId: Map<string, VideoVersionRelationMember[]>;
};
```

`App.tsx` 负责合并扫描视频、持久化关系和人工覆盖；`videoVersionUtils.ts` 保持为纯解析及兼容现有版本列表的工具。扫描暂时找不到成员时保留关系组并标记不可用，不应立即删除。

## 6. 播放器交互设计

### 6.1 版本切换轨

新建 `src/PlayerVersionSwitcher.tsx`，在播放器顶部紧凑信息轨或视频画面外区域显示“原版 · 剪辑版 · 修复版”。当前版本显示选中态；不存在的版本不显示；同一角色有多个版本时使用轻量菜单。桌面端控件位于顶栏下方，移动端允许横向滚动，并提供键盘操作、`aria-label` 和 tooltip。

### 6.2 切换行为

复用现有 `selectVideo`，增加保持版本关系上下文的选项。切换时保存当前进度、更新路由、保持播放器视图和特殊模式，不强制打开或关闭版本播放列表。目标影片使用独立播放进度，不直接复用当前时间，因为剪辑版时间轴可能已经改变。

### 6.3 播放列表快捷入口

在 `PlaylistItemCard.tsx` 的版本徽标旁或操作菜单中增加“查看同源版本”“跳转到原版”“跳转到剪辑版”“跳转到修复版”。只有一个目标版本时直接跳转，多个目标版本时打开轻量菜单。

## 7. 关联管理界面

新建 `src/VideoVersionRelationDialog.tsx`，提供查看当前关系组、修改角色、加入已有关系组、移除成员、解除错误关联、选择原版、查看推断依据和置信度。所有确认、错误和权限提示使用应用内弹窗，禁止原生 `alert`、`confirm`、`prompt`。

## 8. API 设计

在 `server/playerDataApiPlugin.mjs` 增加：

```text
GET    /api/player-data/video-version-relations
PUT    /api/player-data/video-version-relations/:groupId
DELETE /api/player-data/video-version-relations/:groupId/members/:videoId
POST   /api/player-data/video-version-relations/infer
```

接口按 `libraryId` 隔离数据，校验视频是否属于当前媒体库，不接受浏览器媒体库的本机绝对路径作为关系依据，并复用现有扫描并发合并机制。`infer` 支持 `dryRun`，便于预览候选关系。

## 9. 迁移与兼容

首次加载时从现有 `createVideoVersionGroups` 生成 `inferred` 关系并持久化；已有显式关系不得被覆盖。关系组初始 ID 可由 `mediaRootId + 规范化父目录 + 规范化 baseName` 生成，但人工合并后应保留独立持久化 `groupId`，避免重命名导致关系变化。

若 API 不可用，前端继续使用本地文件名推断；关系管理入口显示不可用状态，不阻塞播放器。浏览器媒体库不得因关系功能触发 `ffprobe`、`ffmpeg` 或本机路径访问。

## 10. 文件级任务拆解

### 阶段一：关系核心

1. 新建 `src/videoVersionRelations.ts`。
2. 扩展 `src/videoVersionUtils.ts`，支持角色和序号。
3. 在 `src/playerTypes.ts` 增加关系类型。
4. 在 `server/sqliteStorage.mjs` 增加关系表和迁移。
5. 在 `server/playerDataApiPlugin.mjs` 增加读取、更新、删除接口。

### 阶段二：任务产物接入

1. 修改 `server/highlightMontage.mjs` 返回 `sourceVideoId`。
2. 修改 `server/ladaRestoration.mjs` 返回 `sourceVideoId`。
3. 修改任务结果类型。
4. 扫描完成后合并显式关系与推断关系。

### 阶段三：播放器双向跳转

1. 新建 `src/PlayerVersionSwitcher.tsx`。
2. 在播放器画面外区域挂载版本切换轨。
3. 扩展 `useVideoSelectionController.ts`。
4. 在 `App.tsx` 注入关系组和跳转回调。
5. 在 `PlaylistItemCard.tsx` 增加版本快捷入口。
6. 增加移动端横向滚动和键盘操作。

### 阶段四：关系管理

1. 新建 `src/VideoVersionRelationDialog.tsx`。
2. 增加管理入口。
3. 实现人工覆盖、解除和合并。
4. 增加冲突提示和推断依据展示。

## 11. 测试与验收

建议新增：

```text
tests/video-version-relations.test.mjs
tests/video-version-relation-api.test.mjs
tests/player-version-switcher.test.mjs
```

同时覆盖现有 `video-version-utils`、路由和播放器状态测试。验收重点包括：原版与所有变体可双向一键跳转；切换不离开播放器、不覆盖画面、不破坏播放列表；每个版本进度独立；跨 `mediaRootId` 不误合并；扫描、重命名、权限暂失和删除后关系行为稳定；移动端无横向溢出。

## 12. 交给 Luna 的执行提示

在现有 `videoVersionUtils` 和“影片版本”播放列表基础上实现同源影片版本关系能力。先完成关系数据模型、SQLite/API 持久化和自动推断，再接入播放器版本切换器。必须保留 `mediaRootId` 全局视频 ID 约束，不得使用 label 或文件名作为唯一持久化 ID。播放器切换版本必须复用 `selectVideo`，保存当前进度，保持播放器视图和模式状态，不覆盖视频画面。自动推断关系优先级低于显式生成关系和人工关系。完成后补充关系解析、API、切换行为和路由状态测试，按阶段提交最小范围改动。
