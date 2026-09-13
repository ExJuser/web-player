# 挂机模式投屏接入实时画质增强：架构与设计

日期：2026-09-13
状态：设计已冻结，按阶段实施（阶段一普通投屏增强已上线）
前置：
- `docs/superpowers/specs/2026-09-12-cast-realtime-enhancement-design.md`（阶段一：普通投屏实时增强）
- `docs/superpowers/specs/2026-09-12-idle-mode-design.md`（挂机模式）
- `docs/video-casting-architecture.md` §8.3（挂机连播的两条投放路径）

本文只回答一件事：**挂机模式投到电视的画面，怎么在现有连续流链路里做实时增强，并且不把已经稳定的跨片连播弄坏。**

## 1. 现状核对（代码事实，不是设想）

### 1.1 阶段一已经落地的东西

| 位置 | 能力 |
| --- | --- |
| `server/casting/castPlaybackTranscoder.mjs` | `createCastEnhancementPlan`（档位/目标包围盒/编码器/码率上限/HDR 拒绝）、`createEnhancementFilter`（`hwupload,libplacebo,…` 滤镜串）、`createCastTranscodeArgs`（`enhance` 为空时行为不变）、`createFfmpegProgressParser`（`-progress` 的 `speed`/`bitrate`）、`createCastPlaybackTranscodeStream`（`onProgress`/`onExit`） |
| `server/casting/castEnhancementCapabilities.mjs` | `GET /api/cast/enhancement` 的能力探测，进程内缓存 |
| `server/casting/castEnhancementFallback.mjs` | `nextCastEnhancementPlan` 档位阶梯、`shouldDegradeForReceiverStall` 接收端停滞判据、`castEnhancementBitrateBudgetKbps` |
| `server/casting/castEnhancementShaders.mjs` | 着色器资产准备 + libplacebo 编译缓存（按前缀回收 64 条/档） |
| `server/casting/castService.mjs` | `startServerTranscodedPlayback` 单一转码入口、`resolveEnhancement`、单路增强租约 `enhancementOwnerSessionId`、降级状态机（`applyEnhancementFallback`）、`publicSession.enhance` |
| 客户端 | `CastControl` 开关与档位、`castEnhancementStorage` 偏好与设备能力记忆、`castEnhancementUi` 文案、`player.cast.enhance.*` 命令 |

### 1.2 挂机现状：三处硬阻断 + 一处能力缺口

1. `castService.createSession`：`const enhanceMode = idleItems ? "off" : requestedEnhancementMode(payload?.enhance);` —— 挂机会话**从不**解析增强。
2. `castService.command`：`if ((session.idle || session.continuous) && command === "setEnhancement") throw 409 "挂机投屏增强将在第二阶段接入。"`
3. 客户端 `useIdleChannelController.startCast` 根本不传 `enhance`；`IdleChannelSection` 没有增强控件；`commandRegistry` 没有挂机增强命令。
4. `castContinuousStream.mjs` 的切段只有两种口径：`-c copy`（H.264 8bit + AAC/MP3，为的是电视能直接解）或降级转码（`libx264 -crf 21`，最高 1080p/30、AAC 160k）。**没有 libplacebo/NVENC，切段进程也不上报进度。**

### 1.3 连续流为什么不能"只改一处"

连续流的既有契约（`castContinuousStream.mjs` 顶部注释、`video-casting-architecture.md` §8.3 已实测）是：

> 一条 MPEG-TS 只能有一种视频编码。ffmpeg 的 concat 解复用器按**第一段**的编码解释后面所有段，混入 HEVC 时 HEVC 帧会被整段丢弃、输出仍是声明为 H.264 的坏流。

所以"哪几段增强、哪几段 copy"这种按段自由选择的做法**在本链路里不成立**：一旦开启增强，队列里每一段都必须以同一套编码/分辨率/像素格式/音频参数重出，否则电视端直接停住。这决定了后面所有设计。

## 2. 目标与非目标

### 2.1 目标

1. 挂机**单流连播**（`castContinuousStream`）支持实时增强，整条流内编码、目标包围盒、像素格式、帧率、音频参数完全一致。
2. 沿用同一份用户偏好（`local-web-player:cast-enhancement`），首次投屏提示一次；挂机视图自带开关与档位，与播放器投屏共用同一实现。
3. 运行中可切换档位：`setEnhancement` 对连续流挂机会话生效，切换后从**当前位置**接着播，不是从队列头重来。
4. 可观测：挂机增强同样给出真实数字（已就绪段数 / 队列段数、本段编码耗时与倍率、输出码率、运行时长、降级原因），符合 AGENTS「能不能看到它在动 / 数字会不会撒谎」。
5. 可降级：吞吐不足、设备拒绝、接收端停滞、转码进程失败都有明确下一步与文案；降级不写退避、不记成分析失败。
6. 让路：增强挂机会话全程持有增强租约，后台 ffmpeg 任务让路；停止/降级/退出时释放。
7. 不破坏既有契约：`createIdleTimeline` 的流内坐标、切片实际时长、重连恢复、失败跳过、回绕、`idleSkip`/`idleRetry` 全部保持不变。

### 2.2 非目标（本期明确不做）

| 不做 | 理由 |
| --- | --- |
| 逐段回退路径（`idleCastQueue` + `session.idle.load`）的实时增强 | 该路径成立的前提就是"有片段缺少本机真实路径或服务端没有 FFmpeg"，而增强对这些条件是**同一份依赖**；且逐段增强每段都要重新初始化 Vulkan + NVENC（实测 +1.0s 首字节），与"挂机要连续"直接冲突。给出明确原因 `idleContinuousRequired`，不做半吊子实现 |
| 离线预生成增强版 / 批量预生成 / 多设备并发增强 | 阶段一已排除，仍不做 |
| HDR / Dolby Vision / 10-bit 输入 | 沿用阶段一拒绝口径；色彩管线另行验证后再开放 |
| 10-bit 输出、Vulkan 硬解零拷贝 | 见阶段一文档 §7.3 的评估结论，另行落地 |
| 整条队列提前增强预热 | 只预热到"能起播"（首段 + 流水线持续补段），不为几小时的队列预生成 |
| 增强片段独立缓存分区 | 沿用同一目录与同一套"总字节 + 文件数"上限，避免两套清理逻辑 |

## 3. 决策记录

| 决策项 | 结论 | 依据 |
| --- | --- | --- |
| 接入点 | 增强进入 `castContinuousStream` 的**切段（片段标准化）**阶段，不新写一条链路 | 换段发生在流内部，没有重新 SetURI 的黑屏；复用既有时间轴、重连、失败恢复 |
| 流内一致性 | 增强开启后**所有**片段都按同一增强口径重出（含原本可 `-c copy` 的 H.264 片段） | §1.3 的混编码坏流已实测 |
| 目标包围盒 | **会话级统一**：按队列内可增强片段的**最高帧率**决定 2160p(`3840×2160`) / 1440p(`2560×1440`) | 同一流内不能混档；与阶段一"60fps 源降到 1440p 码率 13.5Mbps"的标定一致 |
| 档位 | `auto` → 追番 `anime`，其余 `general`；播放器与挂机共用同一偏好 | 与阶段一一致，用户只维护一个开关 |
| 片段筛选 | 只按**色彩管线安全性**筛（10-bit/HDR 出局）；已经达到目标分辨率的源仍然进流（按包围盒归一化，不放大） | 连续流里"不需要放大"≠"可以混进增强流"；阶段一的 `alreadyAtTarget` 只适用于直投 |
| 缓存键 | 片段缓存 id 引入**增强签名**，`castSegmentCacheVersion` 升 `v3` | 复用未增强片段会立刻造成混编码坏流，是最危险的一条 |
| 逐段回退 | 不支持增强，`setEnhancement` 与创建会话都返回明确原因 | 见 §2.2 |
| 降级阶梯 | 复用 `nextCastEnhancementPlan`，不新写一套 | 同一套失败原因 → 同一套下一步 |
| 慢的判据 | 用**切段吞吐**（切段墙钟 / 片段时长），不用流式 `speed=` | 切段有确定分子分母，是实测；流式 `speed=` 是累计平均，冷启动会失真 |
| 降级后的续播位置 | 从**当前片段内的已播位置**重开（`overrides`），不足 5 秒的尾巴则从下一段起 | 换档不该让用户重看一整段；<5s 的碎段没有意义，显式处理而不是靠启发式 |
| 单路并发 | 挂机增强会话即增强会话，沿用单路租约，不额外叠加 | 阶段一文档 §3.7 |
| 降级到"原片"的口径 | 挂机的"原片"= **无增强的连续流**（copy/普通转码），不是逐段直投 | 挂机的价值在连续；退回逐段会退化成"每段重新缓冲" |

## 4. 架构

```
createSession(idle + enhance)
        │
        ├── resolveSource(item) × N            ── 既有
        ├── ffmpegReady() + continuousIdle      ── 既有
        ├── resolveIdleEnhancement()            ── 新增：能力探测 / 租约 / 设备画像 / 档位
        │
        ├── runner = createContinuousRunner(session)
        │      └── stream.plan(items, { enhance, overrides })
        │             ├─ 队列探测（有界并发，复用 probeSource 缓存）
        │             ├─ 分类：可增强 / 不可增强（HDR·10bit）
        │             ├─ 定档：maxFps>40 → 1440p，否则 2160p
        │             └─ 返回 { active, targetWidth/Height, encoder, planned, ineligible[] }
        │
        ├── 可增强 → session.enhance.active = true，占租约
        │   不可增强（无可用段 / 设备画像拒绝）→ session.enhance.degradedReason，errorCode=enhanceDegraded
        │
        └── runner.run(idleIndex)
               └── 切段：copy  │ 普通转码 │ **增强转码**（libplacebo + NVENC，参数随会话）
                      └─ concat -c copy → 单条 MPEG-TS → 电视

挂机心跳（既有 750ms 循环）
        ├── 流内位置 / 时间轴 / 跳过 / 回绕        ── 既有，不改
        ├── 增强指标刷新（已就绪段数、本段耗时、倍率、码率）  ── 新增
        ├── 起播超时 / 停滞 → 降级            ── 新增
        └── 吞吐不足 → 降级                   ── 新增
```

### 4.1 `castContinuousStream.mjs`（主要改造）

**接口**

```js
// 构造：额外接受增强相关注入
createContinuousCastStream({
  ..., enhanceProbeConcurrency = 3, onSegmentProgress = null,
})

// 登记队列：可重复调用（降级/换档时按新档重新登记）
await stream.plan(items, {
  enhance = null,          // 会话级增强模板：{ profile, encoder, targetWidth, targetHeight, maxrate, bufsize, shaderPath, shaderCachePath }
  overrides = null,        // { [index]: { startTime } }：换档续播时把某一段的切片起点前移
})
// 返回
{
  enhanceActive: boolean,
  enhanceReason: string | null,   // noEligibleSegments | hdrUnsupported | …
  targetWidth, targetHeight, encoder,
  planned: number,                // 队列段数
  ineligible: [{ index, title, reason }],
}
```

**队列探测与定档。** 增强开启时，`plan()` 先对队列里**去重后的 filePath** 做一次有界并发探测（默认 3，走既有的 `probeSource` 缓存，同一影片的多个片段只探测一次），然后：

- 每个片段按自己的 probe 判"色彩管线是否安全"：10-bit / HDR transfer → 不可增强（`ineligible`，跳过并聚合通知）；
- 会话目标包围盒 = 所有**可增强**片段里最高的 `fps`：`>40` → `2560×1440`，否则 `3840×2160`；把该 `targetHeight` 显式传给 `createCastEnhancementPlan`（其内部规则 `input.targetHeight === 1440 ? 1440 : highFrameRate ? 1440 : 2160` 在"会话最高帧率决定档位"的前提下恰好等价，不会出现同一流里两种档）；
- 全部片段都不可增强 → `enhanceActive: false`，由 `castService` 降级为无增强连续流。

探测有上限（`enhanceProbeConcurrency`）且只发生在增强开启时，符合 AGENTS「不要批量 ffprobe」的口径；探测结果在本会话内复用，切段时不再重复探测。

**切段参数（增强档）。**

```text
-hide_banner -loglevel error -y
-init_hw_device vulkan=vk:0
-ss <start> -t <duration> -i <file>
-map 0:v:0 -map 0:a:0?
-vf format=yuv420p,hwupload,
    libplacebo=w=<W>:h=<H>:force_original_aspect_ratio=decrease:force_divisible_by=2
      :normalize_sar=true:upscaler=ewa_lanczossharp:antiringing=0.5:deband=true
      [:custom_shader_path='<绝对路径转义>'][:shader_cache='<绝对路径转义>'],
    hwdownload,format=yuv420p,setsar=1
-c:v hevc_nvenc|h264_nvenc -preset p5 -tune hq -rc vbr -cq 24 -b:v 0
    -maxrate <25M|15M> -bufsize <50M|30M> -pix_fmt yuv420p
    -g <round(fps*2)> -no-scenecut 1 -forced-idr 1
-c:a aac -b:a 160k -ac 2 -ar 48000
-avoid_negative_ts make_zero -muxdelay 0 -muxpreload 0 -f mpegts <output.ts>
```

- 滤镜串直接复用 `castPlaybackTranscoder.mjs` 的 `createEnhancementFilter`（需导出），保证普通投屏与挂机是同一套 `libplacebo` 参数，不出现两份漂移的实现；
- `setsar=1` 与 `normalize_sar=true` 一起保证所有片段 SAR 一致；`-g/-no-scenecut/-forced-idr` 让每段的 GOP 结构与首帧 IDR 一致，避免 concat 后电视端在段边界花屏；
- **不再降帧**：普通转码档的 `fps=30` 上限只用于"电视解不动"的兼容降级，增强档要保持源帧率（60fps 源的代价已经由 1440p 档位与码率上限承担）；
- `-progress pipe:2 -stats_period 1`：切段进程上报 `speed` / `bitrate` / `out_time_us`，经 `options.onSegmentProgress({ index, speed, bitrate, seconds })` 交给 `castService`；
- 切段完成后再测真实时长（既有 `measureSegment`）——**增强只改像素，不改时间轴**。

**缓存键。** `createCastSegmentCacheId(videoId, startTime, endTime, enhanceKey)`，其中 `enhanceKey` 是档位签名的短哈希（`profile|encoder|WxH|shader?`，无增强时为 `"none"`），并把 `castSegmentCacheVersion` 升到 `v3`。任何一档的片段都不会被另一档复用；换档后旧档片段仍在缓存里，回切时直接命中。

**失败与跳过。** 增强段切不出来（编码失败、源读不出）→ 该段标记 `failed` 并跳过，原因进既有 `status()`/失败列表；**绝不**为凑数把未增强片段塞进增强流。连续失败达到阈值时由 `castService` 升级为会话级降级（见 §4.2）。

**磁盘。** 4K 增强片段的体积约为源片段的 4 倍（阶段一实测 12–27 Mbps），仍受既有 `maxCacheBytes`（默认 6GB）+ `maxCacheFiles`（2500）双上限约束，清理时机与"正在播放的段不删"的保护不变；本地缓存清单里 `cast-segments` 的 note 需要补一句"含投屏增强重出的片段"。

### 4.2 `castService.mjs`（接线、切换、降级、可观测）

**1) 创建会话分叉**

```js
const enhanceMode = requestedEnhancementMode(payload?.enhance);   // 挂机不再强制 off
```

- 非挂机：逻辑不变（`resolveEnhancement` → `startServerTranscodedPlayback`）。
- 挂机 + 连续流可用 + `enhanceMode !== "off"`：走 `resolveIdleEnhancement()`，产出**会话级增强模板**（profile / encoder / 码率上限 / 着色器路径，目标尺寸留空由队列探测决定），然后 `stream.plan(items, { enhance })`：
  - `enhanceActive` → `session.enhance = { active:true, requestedMode, profile, targetWidth, targetHeight, encoder, planned }`，`setEnhancementOwner(session.id)`；
  - 否则 → `session.enhance = { active:false, requestedMode, degradedReason }`，`session.errorCode = "enhanceDegraded"`，并按无增强路径继续（挂机必须能播）。
- 挂机 + 逐段回退：`degradedReason = "idleContinuousRequired"`，文案"挂机连续流不可用（缺少本机真实路径或服务端 FFmpeg），无法启用增强"。
- 增强模板里 `encoder`/目标档若被设备画像记忆否掉，先按阶段一的阶梯降一档（`hevc2160 → h2642160 / hevc1440`），再不行就 `active:false`。

**2) 运行中切换 `setEnhancement`**

对连续流挂机会话：

- `off` → 模板置空、`releaseEnhancement`、`session.enhance = { active:false, requestedMode:"off" }`；
- `auto|anime|general` → `resolveIdleEnhancement()` + 新模板重新 `plan()` + 从当前位置重开流；
- 新流起不来的处理与阶段一同一口径：**保留或恢复旧流**，不允许出现"开关显示已开启、电视其实停播"的半状态；解析失败按 `enhancementFailureCode/Message` 抛 409；
- 逐段回退会话 → 409 `enhanceUnsupported` + `idleContinuousRequired` 文案。

切档/续播位置：`runner.timeline.locate(runner.streamPosition)` 得到"当前段 + 段内已播秒数"，续播起点是 `item.startTime + played`；若该段剩余不足 `minPartialSeconds`（5 秒）则从下一段起（并把当前段记入 `completedKeys`，界面进度不倒退）。重开时通过 `plan(items, { enhance, overrides: { [index]: { startTime } } })` 把改写后的起点交给切段模块，**队列下标与 `runner.items` 的对齐关系不变**，因此 `createIdleTimeline(entries)`、`locate()`、跳段、失败归因全部沿用。

**3) 降级状态机（挂机连续流版）**

| 信号 | 判据 | 下一步 |
| --- | --- | --- |
| 设备拒绝媒体 | `runner.run()` 内 `replaceMediaToken` 抛 701/717 或设备显式报错 | `deviceRejected`：同分辨率切 H.264；再失败 → 无增强连续流 |
| 起播超时 | 挂机心跳里 `state` 仍未进入 `casting`/`paused` 且超过 `startupDeadline`（15s） | `deviceRejected` 同一阶梯 |
| 切段吞吐不足 | 最近 3 段**增强切段**的「墙钟耗时 / 片段时长」均值 ≥ 1.0 | `transcodeTooSlow`：2160p → 1440p → 去着色器 → 无增强 |
| 接收端停滞 | 既有 `runner.watch` 的 25 秒位置停滞，且本会话增强开启时已是第 2 次 | `receiverStalled`：2160p → 1440p → 无增强 |
| 增强转码进程非预期失败 | 同一会话连续 3 段增强切段失败 | `transcodeFailed`：无增强连续流 |

- 降级动作统一为 `applyIdleEnhancementFallback(session, reason)`：`nextCastEnhancementPlan()` 给出新档 → 重新 `plan()` + 从当前位置重开流；返回 `null` 则模板置空走无增强连续流；无论哪条路都写 `session.enhance.degradedReason` 与 `session.errorCode = "enhanceDegraded"`，让客户端提示一次，并且**不再显示"增强中"**。
- 降级本身不算失败：不写失败列表、不写退避；片段级失败仍按既有口径进 `failures`。
- 会话级去重：同一会话同时只跑一次降级（`session.enhancementDegradePending`，与阶段一同名同语义）。

**4) 可观测字段（`publicSession.enhance` 扩展）**

```ts
enhance: {
  active: boolean;
  requestedMode: "off" | "auto" | "anime" | "general";
  profile?: "anime" | "general";
  targetWidth?: number; targetHeight?: number;
  encoder?: "hevc" | "h264";
  speed?: number;            // 最近一次切段 ffmpeg 的实时倍率（挂机：编码速度，不是播放速度）
  bitrate?: number;          // 该次切段的实际输出码率（Mbps）
  segmentSeconds?: number;   // 最近一次切段的墙钟耗时（秒）
  preparedSegments?: number; // 当前增强签名下已切好的段数（分子）
  plannedSegments?: number;  // 本会话登记的队列段数（分母）
  elapsedSeconds?: number;   // 增强起流至今
  degradedReason?: string;
  attempts?: Array<{ encoder: "hevc" | "h264"; targetHeight: number; reason: string }>;
  ineligibleSegments?: number; // 因 HDR/10-bit 被排除的段数（异常必须有出口）
}
```

刷新时机：挂机心跳（750ms）与每次 `onSegmentProgress`；`preparedSegments` 由 `stream.status()` 里 `state === "ready"` 的计数得出——**只算当前签名的产物**，换档后从 0 重新计数（旧档片段虽然还在磁盘，但不属于当前这轮口径）。

实时播放不是有确定总量的批处理，所以不虚构百分比进度：分母是"本会话登记的队列段数"，分子是"按当前档切好的段数"，两者都是真实状态；降级后不再显示"增强中"。

**5) 让路与租约**

- 连续流增强会话在 `createSession` 成功登记增强模板时占租约，`stopSession` / `close` / 降级到无增强 / 会话异常结束时释放（与阶段一共用 `setEnhancementOwner` / `releaseEnhancement`）；
- 挂机整晚跑，意味着后台 ffmpeg 任务整晚让路——这与"挂机期间全库分析让路"是同一口径，界面用 `continuousReason` 与增强状态把原因说清；
- 单路限制不变：另一条会话要求增强时得到 `enhanceBusy`（既有拒绝码与文案）。

### 4.3 API

| 接口 | 变化 |
| --- | --- |
| `POST /api/cast/sessions` | 挂机会话接受 `enhance: { mode, deviceProfile }`（字段已存在，不再被忽略） |
| `PATCH /api/cast/sessions/:id` `setEnhancement` | 连续流挂机会话生效；逐段回退返回 409 `enhanceUnsupported` + `idleContinuousRequired` 文案 |
| `GET /api/cast/enhancement` | 不变 |
| `GET /api/cast/sessions` / `GET /api/cast/sessions/:id` | `enhance` 字段新增上述观测项；后台任务卡片的挂机行显示增强状态 |

### 4.4 客户端

| 文件 | 变化 |
| --- | --- |
| `src/casting/castTypes.ts` | `CastSession["enhance"]` 增 `segmentSeconds` / `preparedSegments` / `plannedSegments` / `ineligibleSegments`；`CastErrorCode` 增 `idleContinuousRequired` 文案映射 |
| `src/casting/castEnhancementUi.ts` | `formatCastEnhancementStatus` 支持挂机口径：`增强中 · 4K · 已备 24/60 段 · 本段 22s（2.8x）· 18.4 Mbps`；降级后缀沿用 |
| `src/casting/castEnhancementStorage.ts` | 新增 `recordCastEnhancementObservation(session)`，把"已验证档位 / 失败原因"写进设备画像（从 `useCastController` 的内联 effect 抽出，播放器与挂机共用一份实现） |
| `src/casting/castClient.ts` | 新增带缓存的能力查询（两个控制器共用一次请求） |
| `src/casting/CastEnhancementSettings.tsx` | **新增**：开关 + 档位（自动/动画/真人）+ 能力说明 + 首次提示 + 实时状态，供播放器与挂机复用 |
| `src/casting/CastControl.tsx` | 改用共享组件（行为不变） |
| `src/useIdleChannelController.ts` | 偏好读写、`setEnhancementMode`、能力查询、`startCast` 透传 `enhance`/`mediaMode`、设备画像写回、降级提示一次、`enhancementDisabledReason` |
| `src/IdleChannelSection.tsx` | 投屏前：设备浮层内含增强设置与首次提示；投屏中：信息轨显示增强状态 + 操作行增一个「画质增强」按钮打开同一份设置（投屏中浮层会自动收起，没有这个入口就没法切档） |
| `src/commandRegistry.ts` | 新增 `idle.cast.enhance.toggle` 与 `idle.cast.enhance.{auto,anime,general,off}`，按状态给 `disabledReason` |

**禁用原因（命令与 UI 共用一份口径）**

| 状态 | `disabledReason` |
| --- | --- |
| 能力探测中 | 正在检测本机画质增强能力 |
| 本机无 Vulkan/NVENC/着色器 | 未检测到可用的 GPU 增强链路（需要 NVIDIA 编码器与 Vulkan） |
| 队列为空 / 尚未就绪 | 挂机队列为空 |
| 有片段缺少本机真实路径 | 媒体库缺少服务端路径，无法投屏 |
| 当前是逐段回退投屏 | 挂机连续流不可用，无法启用增强 |
| 系统投屏（原生）会话 | 系统投屏暂不支持本机画质增强 |
| 正在切换 | 正在切换挂机画质增强（会从当前位置重开电视流） |

**必须避开的两个界面陷阱**（来自挂机模式既有约定）：

1. 挂机信息轨不许覆盖画面；增强状态并进已有的 `.idle-meta-status` 一行，不新增常驻行；
2. 不用原生 `alert`/`confirm`；降级提示用固定定位的应用内提示条或就地文案。

### 4.5 边界与一致性检查清单

- **不写曝光/反馈**：增强只是播放层，挂机仍然只消费已有片段，`segmentEvents` 一条都不写；
- **不改时间轴**：切段时长仍是实测值（copy 回退关键帧、转码精确），增强不改变 `createIdleTimeline` 的坐标口径；
- **不改跳段语义**：`idleSkip`/`idleRetry` 仍是"从某段重开一条流"，换档重开复用同一条路径；
- **不改后台任务可见性**：增强挂机会话与普通挂机会话一样出现在首页「后台任务」并可从命令面板断开；断开后释放租约、停止切段 ffmpeg；
- **不改 `playerDataStoreVersion`**：偏好与设备画像都是纯 UI 便利数据，继续走 localStorage；
- **不动 `sourceChoice`**：增强是播放层，不是影片版本，不引入第三种 `sourceChoice`。

## 5. 阶段拆解与验收

### 阶段 A：连续流增强底座（`castContinuousStream`）

1. 导出并复用 `createEnhancementFilter`；新增 `createCastSegmentEnhancementArgs`（增强切段参数，含 GOP/SAR/音频统一）。
2. `plan(items, { enhance, overrides })`：队列探测（有界并发）、可增强分类、会话级定档、返回摘要。
3. 缓存键签名 + `castSegmentCacheVersion` → `v3`。
4. 切段进度上报（`-progress pipe=2` + `onSegmentProgress`）。
5. 单测：参数拼装（Windows 路径转义、无着色器档、按最高帧率定档）、缓存键随签名变化、HDR/10-bit 段被排除并给出原因、`overrides` 改变起点而队列下标不变。

**验收**：`node --test tests/cast-continuous-stream.test.mjs tests/cast-playback-transcoder.test.mjs` 全绿；用真实 ffmpeg 跑一次两段增强切段 + concat `-c copy`，产物用 `ffprobe` 校验编码/SAR/分辨率一致（一次性脚本，日志进 `logs/`，不入库）。

### 阶段 B：`castService` 接线、切换与降级

1. 创建会话分叉（挂机 + 增强）与 `resolveIdleEnhancement`。
2. `setEnhancement` 支持连续流挂机会话（含 off、mid-segment 续播、失败回滚）。
3. 降级状态机 + `enhance` 观测字段刷新。
4. 租约占用/释放全路径（创建失败、降级、停止、服务关闭）。
5. 单测：创建即增强并占租约；逐段回退明确拒绝；吞吐不足 / 设备拒绝 / 停滞触发降级且 `active:false`；`setEnhancement off` 后回到无增强连续流且租约释放；起播失败时旧流不丢。

**验收**：`node --test tests/cast-service.test.mjs tests/idle-cast-*.test.mjs tests/cast-enhancement-fallback.test.mjs` 全绿；`npm run build`（`tsc --noEmit`）通过。

### 阶段 C：客户端接入

1. 类型、文案、设备画像写回、能力查询共享化。
2. `CastEnhancementSettings` 抽出并接入播放器与挂机。
3. `useIdleChannelController` 偏好/切换/透传/提示。
4. `commandRegistry` 命令与 `disabledReason`。
5. 单测：文案与能力说明、命令注册与禁用原因、偏好读写、挂机传参。

**验收**：`node --test tests/cast-enhancement-*.test.mjs tests/command-registry.test.mjs tests/idle-channel.test.mjs` 全绿 + `tsc --noEmit`；UI 只做静态自检（不打开浏览器，除非用户明确要求）。

### 阶段 D：文档与全量验收

1. 本文补"实施更新"节，记录实测数字（增强切段吞吐、首段准备耗时、缓存体积）。
2. `docs/video-casting-architecture.md` §8.3 增补挂机增强口径；本地缓存 note 补"含增强片段"。
3. 跑全量 `node --test`（AGENTS：改动被测试读取的源码后必须全量），逐条过 AGENTS 的"长任务四问"。

## 6. 风险清单

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 混编码导致连续流坏掉 | 电视位置停住、整晚黑屏 | 增强开启即全队列统一口径；缓存键带签名；禁止任何未增强片段进流 |
| 4K HEVC in MPEG-TS 被电视拒绝 | 增强后无法播放 | 设备能力记忆 + `deviceRejected` 阶梯（H.264 → 1440p → 无增强），默认关闭、首次提示 |
| 增强切段速度跟不上播放 | 换段等待、画面卡顿 | 用实测吞吐判据降级；界面把"已备 N/M 段"暴露出来，卡之前就能看到 |
| 首段准备时间变长（+1s 起，4K 60fps 更久） | 投屏后等了十几秒才出画 | 起播前只等首段；准备阶段显示分子分母（"正在准备增强片段"）；`shader_cache` 省约 270ms |
| 增强片段体积约 4 倍 | 磁盘被快速吃掉 | 沿用 6GB 字节上限 + 2500 文件上限；换档不重复清旧档，回切命中缓存 |
| 挂机整晚占 GPU、后台任务整晚让路 | 全库升级长期停摆 | 与既有"挂机期间分析让路"同口径，界面明示；用户可关增强或退出挂机 |
| 队列里混入 HDR/10-bit 片段 | 该段无法进增强流 | 显式排除 + 聚合通知；全部不可增强时整会话降级为无增强，而不是静默丢内容 |
| 换档时重开流造成一次短暂黑屏 | 观感 | 从当前位置续播（不足 5 秒的尾巴从下一段起），并把"会从当前位置重开电视流"写进按钮与提示文案 |
| 增强档位与设备画像冲突 | 反复失败 | 记忆 `hevc2160/h264x/transcodedMpegTs` 组合，创建时先按记忆降档 |

## 7. 测试与验收口径（冻结）

- **单测**：以上各阶段列出的用例，全部进 `tests/`，复用既有假 ffmpeg/假 transport 骨架（不新增真实 ffmpeg 依赖到单元测试）。
- **一次性真机验证**（不入库，产物与日志进 `logs/`）：
  1. 两段不同源的片段增强切段 → concat `-c copy` → `ffprobe` 校验编码/SAR/分辨率/音频一致；
  2. 真实挂机队列（≥10 段）跑通创建 → 起播 → 换段 → `setEnhancement off` → `setEnhancement auto`，检查电视端位置连续、服务端 `enhance` 数字与实际一致；
  3. 人为制造慢档（强制 2160p + 60fps 源）验证吞吐判据能降级，且降档后从当前位置续播。
- **不做**：浏览器/真机 UI 走查由用户在需要时发起；默认只做静态自检。

## 8. 实施更新

按阶段实施完成，提交如下：

| 提交 | 内容 |
| --- | --- |
| `db77fce` | 冻结本设计文档 |
| `96a73a5` | 阶段 A：`castContinuousStream` 的增强切段、队列探测定档、缓存签名 v3、切段进度上报 |
| `b857e9a` | 阶段 B：`castService` 分叉、`setEnhancement` 支持连续流挂机、降级状态机、租约与可观测字段 |
| `5e4823a` | 阶段 C：客户端（共享设置组件、挂机控制器、命令注册、实时状态展示） |
| 阶段 D | 文档与缓存清 note 更新、全量测试 |

### 8.1 与设计的偏差

| 设计 | 实际实现 | 原因 |
| --- | --- | --- |
| `enhance.ineligibleSegments` 由客户端错误码映射 | 只在增强文案表（`castEnhancementUi`）里加 `idleContinuousRequired` / `noEligibleSegments` | 这两个原因是**降级说明**而不是新错误码，服务端仍返回 `enhanceUnsupported`/`enhanceDegraded`，不扩错误码集合 |
| `plan()` 每次清空探测缓存 | 保持原样（清空）；设备记忆需要二次登记时重新探测 | 探测有界并发且仅在增强开启时发生，重探代价可接受，避免改动既有语义 |
| 目标包围盒"按最高帧率" | 额外支持模板显式指定 1440p/2160p | 设备记忆与降级阶梯要能把档位**钉死**，否则降级后又被 fps 规则顶回 2160p |
| 逐段回退"若保留则复用阶段一入口" | 明确不支持，返回 `idleContinuousRequired` | 见 §2.2：依赖相同、代价相反 |

实现中确认的两个事实（供后续排查参考）：

1. `replaceMediaToken` 对"播放中直接换 URI 失败"会重试一次并回退到 `Stop → SetURI → Play`，
   所以**单次 701 不等于设备拒绝了增强流**；测设备拒绝要连续两次 701 才算；
2. 阶段一的 `alreadyAtTarget` 在连续流里必须放行（`createCastEnhancementPlan({ allowAlreadyAtTarget: true })`）：
   否则队列里的 4K 源会因为没有"放大"这一步而被整段排除，白白少播内容。

### 8.2 本机实测（RTX 5070 / ffmpeg 8.0.1-full，均为自动化测试里的真实链路）

| 验证 | 结果 |
| --- | --- |
| 两段各自 libplacebo + NVENC 重出后 concat `-c copy` | 一条 MPEG-TS 干净解码（`-f null -` 无输出）、`hevc` 单一编码、SAR 1:1、2560×1440 包围盒内按 4:3 出 1920×1440（`tests/cast-continuous-ffmpeg.test.mjs`，整例约 4.1s） |
| 端到端（真实能力探测 + 队列探测 + 首段增强 + 切档关闭 + 再开增强） | 全部通过；`已备 N/M 段`、`本段耗时`、租约占用/释放都来自真实切段进程（`tests/idle-cast-enhancement-ffmpeg.test.mjs`，整例约 10.1s） |
| 缓存签名 | 档位/编码器/尺寸/着色器任一不同即落到不同缓存文件；未增强片段不可能被拼进增强流（单测） |

仍未标定的项同阶段一：2160p/1440p 的 `-maxrate` 上限、`CAST_RCAS_SHARPNESS` 取值，以及真机电视对
4K HEVC in MPEG-TS（分批连播时是带索引的 MP4，内含 HEVC）的接受度——这些需要在真机上跑一次
"投一集 1080p 真人 → 观察首字节、卡顿、降级原因"，本机测试只能证明链路正确，证明不了电视端体验。

### 8.3 验收自检（AGENTS 长任务四问）

- **看得到在动**：`enhance.preparedSegments / plannedSegments`（当前档下已切好的段 / 队列段数）+ 每次切段的
  `speed` / `bitrate` / `segmentSeconds` + 会话运行时长；准备阶段由 `createSession` 的"正在连接电视"承载，
  起播前至少切好首段（`waitForSegment` 门槛）。
- **能自己退出**：挂机面板开关与档位、`idle.cast.enhance.*` 命令（按能力/队列/会话状态给 `disabledReason`）、
  停止投屏与退出挂机都会释放租约并收掉切段 ffmpeg；首页「后台任务」仍可断开挂机会话。
- **数字不撒谎**：`bitrate` 是编码器输出（不等于 Wi-Fi 带宽，界面明说）；吞吐判据用切段实测比值；
  `preparedSegments` 只统计**当前签名**的产物（换档后从 0 重新计数）；降级后 `active:false` 且不再显示"增强中"；
  被排除的 HDR/10-bit 片段以"跳过 N 段"显式暴露。
- **异常有出口**：不可增强片段跳过并可见、增强切段失败进失败列表并可重试、吞吐不足/设备拒绝/接收端停滞/
  转码失败四条降级路径都有明确原因与文案；降级不写退避、不算分析失败；最终都能退回无增强连续流继续挂机。

### 8.4 已知窗口与后续优化

1. **换档重登记与旧流播放重叠的窗口**：`applyEnhance` 先 `plan()`（重建队列登记）再等新首段切好，
   这期间旧流仍在播。重建后旧流正在读的那几个文件不再被"正在使用"保护，理论上可能被字节上限清理选中；
   Windows 上删除被占用的文件会失败（`unlink` 静默失败），所以实际不会破坏旧流，但这是平台相关的保护。
   真正的修法是让"保护集"跟着流而不是跟着登记表走，留待后续。
2. **首段增强的起播延迟**：起播前必须切好首段（4K 60fps 源约 20–30 秒/分钟片段）。当前用
   "正在连接电视" + 起播后的 `已备 N/M 段` 表达；未来可以在进入挂机视图时就把首段预热起来。
3. **真机电视的 4K HEVC 接受度**与 `-maxrate` 上限仍需真机标定（见 §8.2 末尾）。
4. **挂机增强期间后台 ffmpeg 任务整晚让路**：与"挂机期间全库分析让路"是同一口径；
   若希望挂机时仍允许分析，需要另设计"降档释放部分算力"的策略。

