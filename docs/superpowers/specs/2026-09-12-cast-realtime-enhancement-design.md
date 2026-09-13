# 投屏实时画面增强：设计与实施方案

日期：2026-09-12
状态：设计待实施
前置探索：`docs/superpowers/specs/2026-09-12-picture-enhancement-super-resolution-exploration.md`
关联：`docs/video-casting-architecture.md`

## 1. 决策记录

| 决策项 | 选择 |
| --- | --- |
| 增强层次 | **投屏时实时增强**（给投屏流做 GPU 放大+细节重建，不预生成文件） |
| 目标分辨率 | **2160p 上限**；高帧率源默认从 1440p 起步，所有输出限制在标准 16:9 包围盒内 |
| 生效范围 | **只对当前点播/投屏的影片按需生效**，不做全库批量 |
| 默认状态 | **默认关闭**；首次投屏时提示一次，并提供常驻开关 |
| 档位归属 | 追番模式 → `anime`；其余模式（含特殊模式）→ `general` |
| 交付节奏 | **先验收阶段一（普通投屏）**，但阶段一必须按下面的规范写，保证挂机模式能快速接入 |

选这条路的直接后果：**实时余量就是功能的硬约束**。下面的参数、档位、降级阶梯都从这个约束推导。

### 1.1 主路径是 `general`（真人），不是 `anime`

用户明确：追番模式用得少，**主要使用场景是特殊模式，且特殊模式下真人视频居多**。因此：

- `general`（真人）档是**默认路径与验收重点**；`anime` 档同期实现但优先级次之。
- 特殊库实测画像：`media_probe_cache` 1125 条中，**172 条是 1920x1080@60fps 真人源**（15.3%，多为 SONE 系列，约 6–7 Mbps）。60fps 真人不是边缘情况，是必须覆盖的常态。
- 60fps 真人源会把实时余量和码率同时推高（见第 2 节），因此**帧率必须参与档位与码率决策**，不能只看分辨率。

## 2. 实测预算（本机 RTX 5070 12GB / ffmpeg 8.0.1-full）

真实管道口径：`libplacebo → 2160p → NVENC → MPEG-TS`，含 AAC 音频，20 秒样本实测。

| 场景 | 视频编码 | 实时倍率 | 码率 |
| --- | --- | --- | --- |
| 1080p60 动画 + Anime4K-M | hevc_nvenc | 1.77x | 9.68 Mbps |
| 1080p60 动画 + Anime4K-S | hevc_nvenc | **2.07x** | 10.21 Mbps |
| 1080p60 动画 + 纯 EWA 缩放 | hevc_nvenc | 2.09x | 8.23 Mbps |
| 1080p60 动画 + Anime4K-S | h264_nvenc | 1.57x | 11.70 Mbps |
| 1080p30 真人 + 纯 EWA 缩放 | hevc_nvenc | **3.13x** | 14.05 Mbps |
| 1080p30 真人 + 边缘保护锐化 | hevc_nvenc | **3.58x** | 19.37 Mbps |
| 1080p30 真人 + 纯 EWA 缩放 | h264_nvenc | 2.81x | 20.29 Mbps |
| **1080p60 真人 + 边缘保护锐化** | hevc_nvenc | **2.01x** | **26.96 Mbps** |
| **1080p60 真人 + 纯 EWA 缩放** | hevc_nvenc | 2.05x | 19.04 Mbps |
| **1080p60 真人 + 边缘保护锐化** | h264_nvenc | 1.58x | **36.56 Mbps** |
| **1080p60 真人 + 边缘保护锐化 @1440p** | hevc_nvenc | **3.32x** | **13.52 Mbps** |

首字节延迟（ffmpeg 启动 → 管道出第一个字节）：

| 链路 | 首字节 | 出 2MB |
| --- | --- | --- |
| 原片直投（现状） | 0.08s | 0.09s |
| 1080p 转码（现状，仅倍速时） | 0.15s | 1.66s |
| 增强 4K + Anime4K-S | 1.05s | 2.69s |
| 增强 4K + 边缘保护锐化 | 1.06s | 1.76s |

结论：
- HEVC 比 H.264 **又快又省码率**，默认用 HEVC；H.264 只作电视兼容性降级档。
- 最坏情况（60fps 动画 + Anime4K-M）仍有 1.77x，但**只剩 77% 余量**，必须限制并发并让路。
- 实时档用 **Anime4K-S**（比 M 快且画质接近），M/L 保留给未来的离线场景。
- 增强流的启动比原片多约 **1.0s**（Vulkan 设备初始化 + 着色器编译），这是每次投屏/跳转/换段的固定成本。
- ⚠️ **码率是比算力更硬的约束。** 60fps 真人源在 4K 下 HEVC 要 **27 Mbps**、H.264 要 **36.6 Mbps**——Wi-Fi 投屏风险很高。降到 **1440p 只要 13.5 Mbps 且实时倍率反而升到 3.32x**。因此高帧率源必须做码率约束，1440p 是已验证的默认起步档；运行中降级按 §3.3 的失败原因选择。

画质结论（同帧同区域 4K 裁切对比，证据图见 `logs/cmp-*.png`、`logs/jav-*.png`）：

| 内容 | 档位 | 结论 |
| --- | --- | --- |
| 动画 | `Anime4K-S`（Denoise + Restore_CNN + Upscale_CNN_x2） | 边缘明显锐利，**收益明确** |
| 真人 | 自制「边缘保护锐化」hook | 纹理与轮廓可见提升，**无蜡感**，可上线 |
| 真人 | `Anime4K` CNN | **负收益**：皮肤蜡感、纹理抹除，禁止使用 |
| 任意 | 只换缩放算法（bicubic → EWA Lanczos） | **肉眼几乎无差别**，不作为卖点 |

## 3. 架构设计

### 3.1 服务端改造点

**`server/casting/castPlaybackTranscoder.mjs`（扩展）**

```js
createCastTranscodeArgs({ filePath, startTime, playbackRate, enhance })
```
`enhance` 为空时保持现有行为（`-vf setpts=...` + `libx264`），有值时：

```text
-init_hw_device vulkan=vk:0
-vf "hwupload,libplacebo=w=<boxWidth>:h=<boxHeight>
       :force_original_aspect_ratio=decrease:force_divisible_by=2:normalize_sar=true
       :upscaler=ewa_lanczossharp
       [:deband=true][:custom_shader_path='<abs path>'][:shader_cache='<abs cache file>'],
     hwdownload,format=yuv420p,setpts=(PTS-STARTPTS)/<playbackRate>"
-c:v hevc_nvenc -preset p5 -tune hq -rc vbr -cq 24 -b:v 0 -maxrate 45M -bufsize 90M
-progress pipe:2 -stats_period 1
```
- 输出仍是 `-f mpegts`，保留 `-muxdelay 0 -muxpreload 0`。
- 着色器与 `libplacebo` 参数来自服务端配置，**不接受客户端传任意路径**（避免路径注入）。
- 保留 `-loglevel error` 输出错误，同时用 `-progress pipe:2 -stats_period 1` 取得机器可解析的 `key=value` 进度块；按 `progress=continue/end` 分帧解析 `speed`、`frame`、`bitrate`，不要依赖普通 stats 文本。
- `createCastPlaybackTranscodeStream` 返回 `{ stream, close }` 的同时接受 `onProgress`、`onExit`：正常撤销/seek 重启属于预期退出，只有未被主动关闭的非零退出才触发降级。

**`server/casting/castMediaGateway.mjs`（少量改动）**
- `registerTranscoded({ ..., enhance })` 把 `enhance` 透传进 `entry.transcode`。
- 令牌仍需区分 `kind: "transcoded"`；`contentFeatures.dlna.org` 保持 `CI=1`（转码流）。

**`server/casting/castService.mjs`（主要改动）**

1. **普通投屏转码入口必须收敛成一个函数**（阶段一的核心规范，并向后续连续流暴露可复用参数与事件协议）：

   ```js
   // 普通投屏唯一入口：倍速、增强、seek、运行中换档都走这里；挂机逐段回退也可复用
   const startServerTranscodedPlayback = async (session, {
     startTime,
     autoplay,
     playbackRate = 1,        // 挂机恒为 1
     enhance = null,          // null = 只做倍速转码，行为与现状一致
     clockBase = startTime,   // 逻辑时间轴基线；挂机传 item.startTime
   }) => { ... }
   ```
   - 现有 `useServerPlaybackRate` 改为调用它（`enhance: null`），**不保留两份转码启动逻辑**。
   - 阶段一新增 `useEnhancedPlayback` 也归纳为调用它（`playbackRate: 1, enhance: {...}`）。
   - 这样普通投屏的倍速、增强、seek 与运行中换档不会复制 `registerTranscoded → replaceMediaToken → 时钟初始化`；挂机连续流能复用参数构造和进程事件协议，但仍需在阶段二单独接入 `castContinuousStream`。
   - `replaceMediaToken` 已经承担 token 切换与 `gateway.revoke(previousTokenId)`，保持它作为唯一的 token 生命周期出口。

2. `createSession` 分叉：
   - 客户端要求增强 **且** 服务端能力可用 **且** 片源需要增强 → 直接走增强入口。
   - “需要增强”按显示尺寸而不是只看编码高度判断：2160p 档以 `3840×2160`、1440p 档以 `2560×1440` 为最大包围盒，保持 DAR/SAR、宽高均为偶数，禁止把 `3840×1620` 这类已达 4K 宽度的源放大成 `5120×2160`。
   - 首版对 HDR、Dolby Vision、10-bit 或无法可靠判断色彩空间的片源直接保持原片，并返回明确的 `hdrUnsupported`/`colorPipelineUnsupported` 原因；不得静默压成 `yuv420p` SDR。HDR tone mapping 另行验证后再开放。
   - 否则走现有直投流程
3. `command("seek")` / `command("play")` / `command("setPlaybackRate")`：`session.transcodedPlayback` 为真时统一走同一个转码入口，**参数里带上当前会话的 `enhance` 设置**，不能丢档（丢了会在 seek 后静默退回无增强）。
4. **挂机模式（阶段二，阶段一只需预留）**：当前默认路径已经是 `castContinuousStream` 预切片/标准化后通过 `registerStream` 或预制媒体形成单流；`session.idle.load` 只是连续流不可用时的逐段回退，不能把挂机接入描述成只改这一处。
   - 推荐路径：把增强接入 `castContinuousStream` 的片段标准化转码，使同一连续流内所有片段保持相同编码、分辨率、像素格式和音频参数，再复用既有流内时间轴、重连与失败恢复。
   - 回退路径：逐段投屏可复用 `startServerTranscodedPlayback`，但每段都会重新初始化 Vulkan/FFmpeg，必须接受并实测约 1 秒以上的黑屏；不能用它替代默认连续流而不提示行为变化。
   - 阶段一只需保证 `startServerTranscodedPlayback` 的参数与进程事件接口可复用，并避免破坏 `castContinuousStream`/`idleCastQueue` 既有契约；阶段二须另行冻结连续流增强设计。
5. **降级阶梯**（见 3.3）。

**能力探测**：`GET /api/cast/enhancement` → `{ available, vulkan, encoders, profiles, reason }`
- Vulkan 探测必须真正跑过最小滤镜并输出到 null，例如 `color → hwupload → libplacebo → hwdownload → format → -f null -`；只初始化设备、不给输出不能证明滤镜链可用。
- 编码器探测不能只相信 `ffmpeg -encoders` 列表：分别用 `hevc_nvenc`/`h264_nvenc` 编码少量测试帧到 null，才能发现驱动、会话数或运行时不可用。着色器除 `access` 外再用最小样本编译一次。
- **结果进程内缓存**（不要每次请求都 spawn ffmpeg；入口按能力决定是否禁用，不能点了才报错）。

### 3.2 内容分档与参数

| 档位 | 适用 | 滤镜 | 实测 |
| --- | --- | --- | --- |
| `anime` | 追番媒体模式 / 用户手选 | `libplacebo + custom_shader_path=<Anime4K-S chain>` | 2.07x @1080p60 |
| `general` | 其余（真人，**主路径**） | `libplacebo + upscaler=ewa_lanczossharp + deband + custom_shader_path=<AMD FidelityFX RCAS hook>` | 3.58x @1080p30 / 2.01x @1080p60 |
| `off` | — | 直投 | — |

- 默认档由当前媒体模式推断（追番 → `anime`，特殊/全部 → `general`），用户可手动覆盖。
- **帧率参与目标与码率决策**（依据第 2 节实测）：`fps > 40` 的源按 1440p 起步，否则 2160p；同时按帧率设 `-maxrate` 上限，避免 60fps 真人把码率推到 27–37 Mbps。上限值需要在真机上按“不卡顿且不糊”标定，初值建议 2160p 档 25M、1440p 档 15M。
- 目标尺寸不是固定高度拉伸：2160p 使用 `3840×2160` 包围盒，1440p 使用 `2560×1440` 包围盒，`force_original_aspect_ratio=decrease`、`force_divisible_by=2`、`normalize_sar=true`，完整保留画幅并避免非标准超宽源超过电视解码上限。
- 着色器资产按 MIT 许可 vendored 到仓库（`assets/shaders/`），`chain-*.hook` 由构建期或首次运行时由片段拼装，避免提交拼接产物。
- 音频口径与现有倍速转码一致：首音轨、AAC、双声道、48 kHz；外挂字幕和弹幕不进入增强流。UI 必须明确说明，不能让“只增强画面”暗示音轨/字幕完全原样保留。
- 队列：**同一时刻只允许 1 路增强转码**（多设备并发时其余走直投，并给明确文案）。资源锁在会话确认启用增强时占用；seek/换档重启继承同一租约；关闭、降级、会话删除、启动超时和 ffmpeg 异常退出都释放。检查与占用必须原子化，避免两个懒起流会话同时通过检查。

### 3.3 降级阶梯与设备能力记忆

不使用固定的“HEVC 4K → H.264 4K → HEVC 1440p”线性阶梯；失败原因不同，下一档也不同：

| 信号 | 下一步 | 说明 |
| --- | --- | --- |
| HEVC 被设备明确拒绝（`701/717` 或已确认的设备画像） | 同分辨率切 H.264；仍失败则原片 | 不再回试 HEVC 1440p |
| 输出码率接近预算且设备位置停止推进/HTTP 持续背压 | 保持 HEVC，2160p → 1440p；仍停滞则原片 | 不能只凭 FFmpeg `bitrate` 宣称网络带宽不足 |
| `speed` 持续低于阈值 | 2160p → 1440p；仍不足则关闭细节着色器；最后原片 | 避免算力问题误记为设备兼容问题 |
| MPEG-TS 转码流被设备拒绝 | 直接原片 | 换编码通常无意义 |
| ffmpeg 未主动关闭却提前退出 | 记录 stderr 摘要并切原片 | 归为服务端转码失败，不污染设备画像 |

- 触发信号可复用 `transport.setMedia/play` 的 `701/717` 与 `session.startupDeadline`（15s），但必须新增显式的超时回调和降级状态机；当前“超时内把 disconnected 映射回 connecting”的行为本身不会自动降级。
- 网络压力判定至少联合设备位置推进与网关 HTTP 背压；只有编码器输出 `bitrate` 不足以测出 Wi-Fi 可用带宽。
- 降级后写入 `session.errorCode = "enhanceDegraded"` 与 `session.enhance = { active:false, degradedReason }`，客户端弹一次固定定位提示条（**不用原生 alert**）说明"该设备无法播放增强画质，已切回原画质"。
- 客户端把该设备的结论记进 localStorage（按 `device.id`），记录经过验证的能力组合，例如 `{ hevc2160, h2642160, hevc1440, transcodedMpegTs, checkedAt }`，不要只存一个最终档位；服务端软件/显卡、电视固件变化或记录过期后允许重新探测。这属于纯 UI 便利数据，按项目规则**不改 `playerDataStoreVersion`**。

### 3.4 可观测量（对应 AGENTS「数字会不会撒谎」）

会话公开字段新增：

```ts
enhance: {
  active: boolean;
  profile: "anime" | "general";
  targetWidth: number;
  targetHeight: number;
  encoder: "hevc" | "h264";
  speed?: number;          // ffmpeg 实时倍率，来自 stderr 的 speed=
  bitrate?: number;        // FFmpeg 报告的实际输出码率；不是链路可用带宽
  elapsedSeconds?: number; // 当前增强进程已运行时长
  degradedReason?: string; // enhanceUnsupported | hdrUnsupported | transcodeTooSlow | receiverStalled | deviceRejected | transcodeFailed
}
```
投屏面板显示“增强中 · 4K · 1.8x · 19 Mbps”。**这些数字必须来自真实 FFmpeg 输出**，不是估算，也不能在降级后继续显示“增强中”。实时播放不是有确定总量的批处理，不虚构 `done/total`；用运行状态、档位、倍率、输出码率、运行时长和降级原因表达进展。

### 3.5 客户端改造点

- `src/casting/castTypes.ts`：`CastSessionInput` 增加 `enhance`；`CastSession` 增加上述 `enhance` 字段。
- `src/casting/useCastController.ts`：创建会话时透传设置；活动会话通过 `setEnhancement` 切换；消费 `enhanceDegraded` 事件做提示条 + 能力记忆；**capability 探测结果在挂载时取一次并缓存**。
- `src/casting/CastControl.tsx`：加"投屏画质增强"开关与档位选择（自动/动画/真人/关闭），显示实时倍率与降级原因。
- `src/playerStorage.ts`：增强偏好 + 设备能力记忆（localStorage，不动版本号）。
- `src/commandRegistry.ts`：注册 `player.cast.enhance.toggle` 与档位切换命令，按状态给 `disabledReason`：
  - 服务端无可用编码器/Vulkan → "未检测到可用的 GPU 增强链路（需要 NVIDIA 编码器与 Vulkan）"
  - 片源已是 4K → "当前影片分辨率已达 4K"
  - 当前片源是 HDR/10-bit 且尚无可靠色彩管线 → "当前片源暂不支持安全的实时增强"
  - 当前媒体库无本机路径 → 复用现有 `needsLocalPath` 口径
- 未投屏时命令修改持久增强偏好，不能因为没有活动会话而禁用；投屏中则同时切换当前会话。若产品最终只允许会话内控制，应移除“常驻偏好”表述，二者必须二选一。

### 3.6 运行中切换 API 与原子性

`PATCH /api/cast/sessions/:sessionId` 新增：

```json
{ "command": "setEnhancement", "mode": "auto" }
{ "command": "setEnhancement", "mode": "anime" }
{ "command": "setEnhancement", "mode": "general" }
{ "command": "setEnhancement", "mode": "off" }
```

- 服务端不接受客户端提供编码器名、着色器路径或任意 FFmpeg 参数；`mode` 只在固定枚举内选择。
- 切换前从当前事实来源读取逻辑播放位置与播放/暂停状态；新 token 成功 `setMedia` 并恢复状态后才撤销旧 token。
- 新增强流启动失败时保留或恢复旧流，不得留下“设置显示已开启、电视实际已停播”的半状态。
- `off` 从同一逻辑时间切回直投；倍速不为 1 时仍需保留服务端倍速转码，不能把“关闭增强”错误实现为无条件原片直投。
- seek、play、setPlaybackRate 和 setEnhancement 都调用同一转码入口，并携带当前 `enhance`；任何重启都不能静默丢档。

### 3.7 并发与让路

- 播放心跳 > 投屏增强 > 缩略图/刷片分析等后台 ffmpeg 任务。
- 有增强投屏会话进行时，后台批量任务（刷片片段分析、兼容版生成、LADA 修复）**暂停并说明原因**，而不是抢 GPU。
- 挂机模式跨片连播本身就是增强会话，不额外叠加并发。
- 阶段一必须指定共享仲裁入口及其调用方，不能只写优先级：增强租约建立/释放时更新活动状态，后台任务在每个可中断边界检查；用户暂停或取消后台任务不得记成失败或写退避。

## 4. 阶段拆解

用户已确认：**先验收阶段一**，阶段二（挂机）后做；阶段一必须按 §3.1 第 1 条的单一入口规范写，并稳定增强参数与进程事件协议，供后续连续流增强复用。阶段一不承诺挂机只需一处改动。

### 阶段一：普通投屏增强（可独立验收）

1. 着色器资产落地（Anime4K-S 片段 + 自制边缘保护锐化 hook）与 MIT 许可声明
2. `castPlaybackTranscoder` 扩展 + stderr 的 `speed`/`bitrate` 指标解析 + 单测（参数拼装、Windows 路径转义 `'D\:/...'`、无着色器时的纯缩放档、按帧率选目标与码率上限）
3. `castService`：**把 `useServerPlaybackRate` 与增强收敛到 `startServerTranscodedPlayback` 单一入口**（§3.1 第 1 条），`createSession` 分叉 + seek/play/setPlaybackRate/setEnhancement 复用同一入口且不丢档
4. `GET /api/cast/enhancement` 能力探测（进程内缓存）与 `noGpuEnhancement` 拒绝码
5. 客户端：常驻开关 + 档位（自动/动画/真人/关闭）、**首次投屏提示一次**、`setEnhancement` 运行中切换、实时倍率与码率展示、降级提示条、设备能力记忆
6. `commandRegistry` 注册与 `disabledReason`
7. 自检：能看到它在动（状态+档位+倍率+输出码率+运行时长）、能自己退出（关闭开关按当前时间切回正确播放路径）、数字不撒谎（不把输出码率冒充可用带宽，降级后不再显示增强中）、异常有出口（设备拒绝/转码跟不上/接收端停滞/进程失败都有明确文案）

**阶段一明确不做**：挂机队列、批量预生成、多设备并发增强、离线产物。

### 阶段二：挂机模式

> 已于 2026-09-13 实施完成（提交 `96a73a5`、`b857e9a`、`5e4823a`）。
> 冻结后的方案与实测见 `docs/superpowers/specs/2026-09-13-idle-cast-realtime-enhancement-design.md`；
> 结论要点：增强进入 `castContinuousStream` 的切段阶段、整条流统一口径、逐段回退路径明确不支持。

1. 单独冻结连续流增强方案：增强应进入 `castContinuousStream` 的片段标准化阶段，还是接受逐段回退；明确缓存、磁盘与启动延迟取舍。
2. 连续流内统一视频编码、目标包围盒、像素格式、帧率和音频参数，不能让不同增强档片段直接 concat。
3. 复用既有 `createIdleTimeline` 的流内坐标、切片实际时长、重连与失败恢复；增强不得退回按片源绝对时间猜测电视位置。
4. 若保留逐段增强回退，再让 `session.idle.load` 调用阶段一入口，并实测每段 Vulkan/FFmpeg 初始化造成的黑屏；起点小于 5 秒的相对时间问题必须用显式模式处理，不能依赖启发式。
5. 挂机片段时长统计不受影响（增强只改像素，不改时间轴）。
6. 挂机队列项不写刷片曝光/反馈的口径保持不变（增强只是播放层，不改变“挂机仅消费已有片段”）。

### 阶段三（可选优化）

- `shader_cache` 着色器编译缓存：**已于 2026-09-13 实施并实测**，见第 7.2 节（首字节省约 270ms）。
- 按链路实测带宽自适应码率（当前按帧率给固定上限）。

## 5. 风险清单

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 电视不接受 4K HEVC in MPEG-TS | 增强后无法播放 | 按失败原因选择 H.264、1440p 或原片 + 设备能力记忆；默认关闭，首次投屏由用户确认 |
| 转码流无 `Content-Length`（`DLNA.ORG_OP=00`） | 部分电视可能拒播 | 沿用倍速投屏已验证的形态；失败即降级 |
| **1080p60 真人 4K 码率 27–37 Mbps** | Wi-Fi 投屏卡顿/缓冲，是比算力更硬的约束 | 60fps 源默认从 1440p 档起步（实测 13.5 Mbps / 3.32x）+ 码率上限；联合设备位置和 HTTP 背压判断接收端停滞 |
| 60fps 片源实时余量约 2.0x | 并发或后台任务下掉帧 | 单路限制；后台任务让路（§3.7） |
| 每次投屏多约 1.0s 启动 | 观感变慢 | 可接受；`shader_cache` 作为优化项待验证 |
| 挂机增强破坏既有连续流 | 换段黑屏、编码不一致或时间轴错位 | 阶段二优先接入片段标准化链；逐段增强只作明确回退并单独验收 |
| 显存占用未实测 | 多路并发可能爆显存 | 单路限制；实施前补一次 VRAM 实测 |
| 真人档收益随片源波动 | 用户"开了没感觉" | 面板显示实时倍率与码率；对高码率 1080p 源明确提示收益有限，不夸大 |
| 特殊模式为主场景，但特殊库片源杂（含 3240×1620、3840×1620 等非标准画幅） | 固定目标高度可能生成超出电视能力的宽度 | 用 3840×2160 / 2560×1440 包围盒、保持 DAR/SAR、偶数尺寸，不做 `cover` 裁切 |
| HDR、Dolby Vision、10-bit 输入被统一转成 `yuv420p` | 色彩、亮度或动态范围错误 | 首版明确拒绝增强并直投；另行验证 tone mapping 后再开放 |

## 6. 决策确认（2026-09-12）

1. **默认关闭**，首次投屏时提示一次，之后由常驻开关控制 —— 已确认。
2. 追番模式 → `anime` 档，其余模式（含特殊模式）→ `general` 档 —— 已确认；但明确**主路径是特殊模式的真人内容**，`general` 档是默认与验收重点。
3. 先验收阶段一（普通投屏），阶段二（挂机）后做 —— 已确认；阶段一按 §3.1 单一入口规范实现，阶段二另行冻结 `castContinuousStream` 增强设计。

尚未拍板的两个实施细节（可开发中定）：
- 2160p 档与 1440p 档的 `-maxrate` 具体上限值，需要真机标定。
- 首次投屏提示的形态（就地提示条还是应用内弹窗）。

## 7. 实施更新（2026-09-13）

本节记录阶段一之后的两次算法/工程升级：`general` 档换成 AMD FidelityFX RCAS、落地 libplacebo 编译缓存，以及"10-bit 输出 / 硬解零拷贝"的评估结论。所有数字都来自本机 RTX 5070 + ffmpeg 8.0.1-full 的一次性脚本（`logs/bench-enhance/`，不入库）。

### 7.1 `general` 档换成 AMD FidelityFX RCAS

- 资产：`assets/shaders/cast-general.hook` 由项目自研的"边缘保护锐化"改为 FSR 1 的 **RCAS**（Robust Contrast Adaptive Sharpening），从 `ffx_fsr1.h` 的 `FsrRcasF`（非打包 32 位路径）与 `FsrRcasCon` 手工移植到 mpv `.hook` 语法。MIT 许可与出处见 `assets/shaders/fsr1/LICENSE`、`assets/shaders/THIRD_PARTY_NOTICES.md`。
- 钩子点保持 `MAIN` + `//!WHEN OUTPUT.w HOOKED.w >` 不变：`MAIN` 是"转成 RGB 之后、线性化与缩放之前"，即非线性显示参考值，正是 CAS/RCAS 期望的空间。这样这次是"同槽位换算法"，不额外引入第二个变量（放大后锐化见 7.4）。
- 标定旋钮是服务端常量，不接受客户端参数：`CAST_RCAS_SHARPNESS`（0.0 = AMD 最强，N>0 表示把 lobe 减半 N 档；当前 0.5 ≈ 最大 lobe 的 71%）、`CAST_RCAS_DENOISE`（默认 1，用 AMD 的噪声检测给 lobe 加权）。`CAST_RCAS_LIMIT` 与 `con = exp2(-sharpness)` 与上游一致；上游 `4*mn4-4` 的 0/0 情形在本机实现里被夹到"无 lobe"，全黑全白邻域不再产生 NaN。
- 为什么换：RCAS 的增益来自局部 3x3 的 min/max 限幅，平坦区严格不变、硬边不会无界过冲；固定增益 unsharp mask（旧实现）在压缩片源上会把噪点与蚊式噪声一起放大，这正是"真人档会蜡感"的来源，而 RCAS 的噪声检测项专门削弱这一点。
- 数值对比（1080p→2160p 单帧、同一滤镜链、以"无着色器"为基准）：

  | 内容 | 旧 hook 最大差 / PSNR | RCAS@0.5 | RCAS@0.0（AMD 最强） |
  | --- | --- | --- | --- |
  | `testsrc2`（硬结构为主） | 25 LSB / 47.0 dB | 14 LSB / 52.5 dB | 24 LSB / 48.7 dB |
  | `zoneplate`（频率扫描） | 2 LSB / 55.7 dB | 2 LSB / 53.2 dB | 3 LSB / 51.5 dB |

  读法：硬边上的过冲比旧实现小，细密中频细节上的作用比旧实现大，整体强度仍在同一量级——这是选 0.5 而不是 AMD 最强档的理由（避免"开了没感觉"与"过锐"两个方向的返工）。平坦灰场最大差 3 LSB（纯舍入/抖动级别），确认没有整体推亮推暗。
- 端到端冒烟：用真实 `createCastTranscodeArgs` 参数 + `hevc_nvenc` + MPEG-TS，1080p30→2160p 输出 4 秒正常出流，最高倍率约 3.7x。

### 7.2 落地 libplacebo 编译缓存（`shader_cache`）

- 接线：`prepareCastEnhancementShaders` 额外返回 `shaderCache.{general,anime}`（位于 `.local-web-player-data/casting/shaders/`，与着色器同目录、同属"本地缓存"里的"投屏画质着色器与编译缓存"分组），经 `createCastEnhancementPlan` 进入 `createEnhancementFilter`，拼成 `shader_cache='<绝对路径>'`；未解析出路径时该参数不出现。
- **实测**（1080p30→2160p、RCAS、4 秒输出、轮转顺序各 3 次）：

  | 缓存状态 | 首字节 | 总耗时 | 报告倍率 |
  | --- | --- | --- | --- |
  | 命中 | 638 / 642 / 647 ms | 1657 / 1664 / 1667 ms | 3.69 ~ 3.74x |
  | 未命中（按前缀清空后首次） | 910 / 922 / 908 ms | 1931 / 1941 / 1936 ms | 2.99 ~ 3.01x |
  | 完全不传 `shader_cache` | 906 / 892 / 891 ms | 1937 / 1920 / 1909 ms | 3.00 ~ 3.04x |

  结论：命中后**首字节省约 270ms（-30%）**；未命中与不传参数等价，说明没有副作用。总耗时差（约 275ms）与首字节差一致，两者的"首字节→结束"都是约 1020ms，即省下的是启动成本、稳态吞吐不变（`ffmpeg` 的 `speed=` 是累计平均，所以冷启动那一栏的倍率看起来更低）。
- **实现细节（踩过的坑）**：libplacebo 不写 `shader_cache` 指定的那一个文件，而是把每个编译产物写成 `<指定路径><16 位签名>` 的**兄弟文件**（本次实测 24 个条目 / 305KB）。因此清缓存必须按前缀删；条目数会随"来源尺寸 × 目标尺寸 × 着色器版本"增长，`prepareCastEnhancementShaders` 现在按前缀回收超出上限（64 条/档）的最旧条目——删掉仍被引用的条目只会让下次重新编译，不会失败。

### 7.3 10-bit 输出与硬解零拷贝评估（只评估，未改动在产链路）

| 链路 | 可行性 | 首字节 | 总耗时 | 1080p60→1440p CPU / 墙钟 |
| --- | --- | --- | --- | --- |
| A 现状：软解 + `hwupload` + 8bit 输出 | 在产 | 634 ~ 656 ms | 1644 ~ 1659 ms | 1.97s / 1.63s、2.84s / 1.84s |
| B 10-bit：`libplacebo=…:format=p010le` + `hwdownload,format=p010le` + `-pix_fmt p010le` | **可用** | 697 ~ 707 ms | 1707 ~ 1719 ms | — |
| C Vulkan 硬解：`-hwaccel vulkan -hwaccel_output_format vulkan` + `libplacebo` 直出 | **可用** | 609 ~ 625 ms | 1603 ~ 1651 ms | 1.08s / 1.55s、1.66s / 1.57s |
| D C + 10-bit | 可用 | 685 ~ 695 ms | 1739 ~ 1778 ms | — |
| NVDEC(CUDA) + `hwmap=derive_device=vulkan` | **本机不可用**（`hwmap` 返回 -40 Function not implemented） | — | — | — |

- 10-bit 不能靠 `hwdownload,format=p010le` 实现（8bit 的 Vulkan 帧变不出 10bit，直接报 `Invalid output format`），必须让 libplacebo 自己按 `format=p010le` 输出。libplacebo 滤镜确实提供了这个 `format` 选项。
- 结论：
  1. **硬解零拷贝（C）收益确定，但要配回退**：1080p60 下 CPU 时间减少约 45%，墙钟略快。由于 NVDEC→Vulkan 的 `hwmap` 在本机不可用（与 ffmpeg trac #11143 报告的现象一致），只能走 Vulkan 解码；Vulkan 解码不覆盖所有编码/档位，接入时必须"探测失败即回退软解"，并按源编码缓存探测结果。
  2. **10-bit（B/D）暂不接入**：代价是首字节 +50~60ms；收益（消除 8bit 量化色带）只能在真实片源 + 真机电视上判断，而且 HEVC Main10 in MPEG-TS 的电视兼容性要重新探测、设备能力记忆要新增 `hevc10` 维度。建议与 7.4 的标定一起做。
  3. 落地顺序：先做 C（硬解 + 回退），再做 10-bit 的能力探测与降级。

### 7.4 尚未完成的标定

- `CAST_RCAS_SHARPNESS` 目前的 0.5 只是"与旧实现同量级"的起点；真人片源上的取值需要在真机大屏上对比 0.0 / 0.25 / 0.5。
- `SCALED`（放大后）钩子点与 `MAIN` 的对比：SCALED 才是 FSR 1 的原生顺序（先放大再 RCAS），但 libplacebo 在该点是"线性或非线性 RGB"取决于管线，需要配合 `delinearize()/linearize()` 并做 A/B。本次为降低变量数没有同时改钩子点。
- `anime` 档仍用 pin 在 v4.0.1 仓库里的 v3.2 S 链，是否升级到同项目更高档位需要重测实时倍率。
- 2160p/1440p 的 `-maxrate` 上限（第 6 节遗留项）仍然需要真机标定。
