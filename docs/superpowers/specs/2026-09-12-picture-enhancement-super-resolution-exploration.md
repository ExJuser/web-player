# 画面增强 / 超分：可行性与方案选型探索

日期：2026-09-12
状态：探索完成；第 5～6 节的离线推荐已被第 8 节最终决策取代
关联：`docs/video-casting-architecture.md`、`docs/video-version-relations-architecture.md`

> 阅读说明：本文保留候选方案、实验过程和决策演变。当前实施依据是
> `docs/superpowers/specs/2026-09-12-cast-realtime-enhancement-design.md`；第 5～6 节不是待办计划。

## 1. 需求与现象

影片投屏到大屏观看时（包括挂机模式），受影片分辨率限制，大屏画面偏模糊。
本探索要回答的是：**在当前架构下"画面增强/超分"能不能做、做在哪一层、值不值得做。**

## 2. 现状链路（为什么普通投屏没有画面增强）

| 场景 | 链路口径 | 像素处理方 |
| --- | --- | --- |
| 浏览器本地播放 | `getPlayableVideoUrl` → 兼容版 MP4 或原文件，`<video>` 直接解码 | 浏览器 / 本机 GPU |
| 投屏（普通） | `castService.resolveSource` → `castMediaGateway.register()` 交出**原始文件** URL，电视拉流 | 电视 |
| 投屏（仅设备不支持倍速时） | `castPlaybackTranscoder` 用 `libx264 + MPEG-TS` 实时转码 | 服务端 CPU（只做倍速） |
| 挂机模式（默认） | `castContinuousStream` 预切片/必要时标准化，随后通过 `registerStream()` 或预制媒体形成连续流 | 电视；非兼容片段的既有标准化可能使用服务端 FFmpeg，但不做画面增强 |
| 挂机模式（回退） | 连续流不可用时由 `idleCastQueue` 推进，逐段 `register()` 原始文件 | 电视 |

关键事实：

- 普通投屏本质是“交钥匙”——电视拿到 URL 后自己下载、自己解码、自己放大到面板分辨率，**服务端 GPU 不参与画面增强**。挂机连续流对不兼容片段已有标准化转码，但那是为了统一编码，并非超分链路。
- 因此 NVIDIA RTX Video Super Resolution（驱动级）、mpv/浏览器 GLSL 超分这类**本机渲染侧**能力，对 DLNA 投屏完全无效（只有 HDMI 直连大屏的本机播放才受益）。
- `ladaRestoration.mjs` 只做马赛克修复，`--help` 中没有任何超分/放大参数，**不能复用 LADA 做超分**（它只是"GPU 任务链路"的形态参考）。

结论：投屏要变清晰，只有两条路——**预生成增强文件**，或**服务端实时转码增强**。第 5 节展开。

## 3. 目标库实测画像

取自 `.local-web-player-data/web-player.sqlite` 的 `media_probe_cache`（1125 条已探测影片）：

| 分辨率 | 数量 | 占比 | 中位码率 |
| --- | --- | --- | --- |
| 1080p | 904 | 80.4% | 5.76 Mbps |
| ≥2160p | 115 | 10.2% | 26.18 Mbps |
| 1440p | 54 | 4.8% | 6.04 Mbps |
| 720p | 48 | 4.3% | 4.00 Mbps |
| 480p | 4 | 0.4% | 2.87 Mbps |

编码分布：`h264/yuv420p` 936、`hevc/yuv420p` 170。

**主战场非常明确：1080p（约 5.8 Mbps）→ 4K 电视的 2 倍放大。** 720p 以下只有 52 部，不值得为它们做重度特化。

## 4. 候选链路实测

测试机：RTX 5070 12GB / ffmpeg 8.0.1-full（`--enable-libplacebo --enable-vulkan --enable-nvenc`）。
样本：动画《86-不存在的战区-》第 1 话 1080p60 AVC（492MB / 24min ≈ 2.7 Mbps）；真人 1080p AVC。

统一口径：1080p → 2160p，`hevc_nvenc -preset p5 -rc vbr -cq 24`，取同一帧同一区域（`crop=960:540:1440:810`）对比。

| 链路 | 滤镜 | 速度（1080p60 实时倍率） | 画质结论 |
| --- | --- | --- | --- |
| A 基线（等价电视自己放大） | `scale=3840:2160:flags=bicubic` | 7.7x | 参照 |
| B CPU 高质量链 | `lanczos + hqdn3d + unsharp + cas` | **0.32x**（真人 0.60x） | 与 A **肉眼几乎无差别** |
| C GPU 高质量缩放 | `libplacebo ewa_lanczossharp + antiringing + deband` | **1.66x** | 与 A **肉眼几乎无差别**（平坦区略干净） |
| D GPU + Anime4K CNN 链 | `libplacebo custom_shader_path=<Denoise+Restore_CNN_M+Upscale_CNN_x2_M>` | **1.91x ~ 1.98x** | 动画：**边缘明显锐利**（草叶/泥土分界清晰可辨）；真人：**皮肤蜡感、涂抹、布料纹理丢失** |

### 4.1 最重要的三条发现

1. **换更好的缩放算法，收益肉眼几乎为零。** A/B/C 三张 4K 同区域裁切放在一起，看不出差别。所以"把 1080p 用更好的算法拉到 4K"本身**不是**用户要的答案——这解释了为什么很多"画质增强"开关做了没感觉。
2. **真正的差别来自"细节重建"，而不是"插值放大"。** Anime4K 这类 CNN 链才带来肉眼可辨的锐利度提升，代价是内容类型敏感。
3. **同一套模型不能通吃。** Anime4K 在真人上是**负收益**（蜡感、纹理抹除）；而库里 1080p 主体是真人内容，动画只是其中一部分。因此增强必须**按内容分档**。

### 4.2 工程可行性结论

- ffmpeg 的 `vf_libplacebo` 支持 `custom_shader_path`（mpv `.hook` 格式），**Anime4K GLSL 可直接加载**，无需额外运行时（无需 Python / VapourSynth / ncnn）。Windows 路径需在滤镜串里转义为 `'D\:/path/file.hook'`，且多段 shader 可拼接进同一个 `.hook` 文件。
- 速度对比：**GPU 路径比 CPU 路径快 5~6 倍**（1.9x vs 0.32x）。任何"实时"设想都必须走 GPU 路径。
- **`scale_cuda` 与 `cuda → vulkan` 的 `hwmap` 组合在本机不可用**（均为 `Conversion failed`）；已验证可用的是"软解 → `hwupload` → Vulkan/libplacebo → `hwdownload` → NVENC"。
- 4K 产物体积实测：60s 动画输出 90.4MB ≈ **12.6 Mbps**，**一集 24 分钟约 2.2 GB**（源文件 492MB，约 4.4 倍）。
- 库内没有任何 ML 超分工具（无 Real-ESRGAN / waifu2x / VapourSynth，Python 只有 Store 占位），走 ML 超分需要新增整套运行时。

复现脚本（临时验证用，均在 `logs/`，不进版本库）：`logs/bench-enhance.ps1`、`logs/bench-quality.ps1`、`logs/bench-liveaction.ps1`；对比帧 `logs/cmp-*.png`、`logs/jav-*.png`。这些文件不是长期可审计证据；进入实现前应把脱敏后的完整命令、样本媒体属性、FFmpeg build 信息和汇总结果固化到版本库文档，截图可继续留在本地。

## 5. 方案选型

| 方案 | 做法 | 优点 | 代价 / 风险 |
| --- | --- | --- | --- |
| **A 离线预生成增强版** | 后台任务把影片转成 `.enhanced.mp4`，作为"版本"与原片关联；投屏/挂机按需投增强版 | 复用版本关联、任务组件、下载/挂机队列；投屏链路零改动；可反复重看无算力成本；可从容用重模型 | 占磁盘（4K 一集约 2.2GB）；有等待；需决定落盘位置与清理策略 |
| **B 投屏时实时增强** | 给 `castPlaybackTranscoder` 接上 `libplacebo + Anime4K`，强制走转码路径 | 不占磁盘、任意影片即时生效 | 必须实时（>1.0x），1080p60 只剩 1.9x 余量，遇到高帧率/高码率会掉帧；转码中跳转需重启 ffmpeg（现有实现如此）；电视必须支持 4K HEVC in MPEG-TS；挂机模式跨片连播会被转码卡顿放大 |
| **C 只做降噪/锐化（不升分辨率）** | 原分辨率输出，去掉源压缩伪影后仍交电视放大 | 最快、体积几乎不变 | 实测（链路 B 的锐化部分）**肉眼无差别**，等于白做 |
| **D ML 超分（Real-ESRGAN / vs-mlrt）** | 引入 TensorRT/ncnn 运行时逐帧推理 | 真人内容质量上限最高 | 要新增一整套运行时与模型分发；逐帧图序列 I/O 或复杂集成；维护成本最高 |

### 当时的推荐路线（已被第 8 节取代）

探索阶段曾建议：**方案 A 为主线，内容分档用 D 的轻量替代（Anime4K 用于动画，通用缩放+降噪用于真人），B 暂不投入。** 最终没有采用该建议；当前决策以第 8 节和实时增强设计文档为准。

理由：
- 投屏是"交钥匙"，离线产物的收益是**确定性**的；实时转码的收益是**概率性**的（掉帧风险随片源波动）。
- 挂机模式本来就依赖服务端推进队列且不能依赖网页前台计时，离线文件与它天然契合。
- 方案 A 的时间成本可以摊开：用户只需要对"确实要在大屏看"的影片点一次生成，其余按需。
- 方案 C 已被实测否定，不要再做"再加一个锐化开关"这种改动。

## 6. 当时拟议的离线落地拆解（已取消，不执行）

### 阶段一：单品增强 MVP

1. `server/videoEnhancement.mjs`：`enhanceVideoWithFfmpeg({ runProcess, sourcePath, rootId, relativePath, options, signal, onProgress })`
   - 先 `probeMediaFile`：`height >= 2160` 直接拒绝并给明确文案（"已是 4K，无需增强"）
   - 目标高度：2160（可选 1440，给带宽/存储吃紧的场景）
   - 分档滤镜：
     - 动画档：`hwupload,libplacebo=w=..:h=..:custom_shader_path=<chain.hook>,hwdownload,format=yuv420p`
     - 真人档：`hwupload,libplacebo=w=..:h=..:upscaler=ewa_lanczossharp:antiringing=0.5:deband=true,hwdownload,format=yuv420p`
   - 编码：`hevc_nvenc -preset p5 -tune hq -rc vbr -cq 24 -maxrate 40M`；无 NVENC 时回退 `libx265` 并给性能警告
   - 产物：同目录 `<原名>.enhanced.mp4`，用 `ladaRestoration.mjs` 里 `commitTemporaryOutput` 同款 `link` 循环做唯一化，失败清理已提交文件
2. **版本关联扩展**：`VideoVersionRole` 增加 `"enhanced"`。需要同步的位置——`src/videoVersionUtils.ts`（`parseVideoVersion` / `createVideoVersionFileName` / 分组桶 / playlist meta，当前把 `kind` 硬编码为 `edit | restored` 两桶）、`server/playerDataApiPlugin.mjs` 的 role 白名单、版本切换轨 UI。
   - ⚠️ 不要让增强版变成"第三个 `sourceChoice`"。`sourceChoice` 是 `original | compatible` 的**播放源类型**语义，增强版是**影片版本**语义，混进 `sourceChoice` 会让 `useIdleChannelController`、`castService.resolveSource`、挂机队列全部错位。
3. API：`GET /api/media/enhance/options`（探测 NVENC / Vulkan / 着色器可用性，缺条件时入口就该禁用而不是点了才报错）、`POST /api/media/enhance`（复用 `createMediaProcessingTaskManager`，`kind: "enhance"`）
4. UI：影片工具里加入口，形态复用 `LadaRestorationDialogs`；进度/取消/失败重试
5. `commandRegistry.ts` 注册"生成增强版 / 取消增强"并按状态给 `disabledReason`
6. 过一遍 AGENTS.md 的"长任务四件事"自检：能看到分子分母、能自己退出、数字口径与真实状态一致（"已完成"只算增强版产出）、异常有出口（编码器不可用/磁盘不足/文件消失都要可见可重试）

### 阶段二：批量与筛选

- 候选清单按 `video.height` 过滤（数据已在 `media_probe_cache` / `video.width/height`），分页选择
- 并发 ≤ 2，且让路给播放心跳与其他 ffmpeg 后台任务（复用刷片分析的调度口径）
- 磁盘占用预估与"清理增强版"入口（派生缓存必须有自愈/清理路径）

### 当时的阶段三设想：投屏实时增强

这项条件式建议已被第 8 节的实时路线决策取代。当前实时方案不再以“增强版文件真机失败”为触发条件，具体范围和降级规则见实时增强设计文档。

## 7. 探索阶段风险与前置真机验证（含离线候选）

| 风险 | 说明 | 验证方式 |
| --- | --- | --- |
| 电视解码能力 | 4K HEVC 在 DLNA 上并非人人可播；`castMediaGateway` 目前不声明 `DLNA.ORG_PN` 具名档，电视多按通用规则匹配 | 用一台 4K 电视投一集增强版实测，失败则回退原片 |
| 局域网带宽 | 12.6 Mbps 需稳定 > 15 Mbps；Wi-Fi 投屏是主要瓶颈 | 投屏时观察卡顿与缓冲 |
| 存储 | 一集约 2.2 GB，批量会迅速放大 | 先估算目标影片数量再定策略 |
| 真人内容质量 | Anime4K 对真人是负收益，必须分档，不可一刀切 | 已在本次探索中复现 |
| 时段与档位 | 动画 60fps 只剩 1.9x 余量，批量任务会和播放/下载抢 GPU | 并发上限与让路策略 |

## 8. 决策结果（2026-09-12）

| 问题 | 决策 |
| --- | --- |
| 触发形态 | **投屏时实时增强**（未采纳探索阶段的离线预生成推荐） |
| 目标分辨率 | **2160p 上限**；高帧率源默认 1440p，具体包围盒与例外见实时增强设计 |
| 生效范围 | **只对当前点播/投屏的影片按需生效**，不做全库批量 |
| 默认状态 | 默认关闭，首次投屏提示一次，提供常驻开关 |
| 档位归属 | 追番模式 → `anime`；其余模式（含主要使用场景特殊模式）→ `general` |
| 交付节奏 | 先验收阶段一（普通投屏）；挂机连续流增强在阶段二另行冻结设计 |

选定实时路线后补充的实测（真实管道 `libplacebo → 2160p → NVENC → MPEG-TS`，含音频）：

| 场景 | 实时倍率 | 码率 | 首字节 |
| --- | --- | --- | --- |
| 1080p60 动画 + Anime4K-S | 2.07x | 10.21 Mbps | 1.05s |
| 1080p60 动画 + Anime4K-M | 1.77x | 9.68 Mbps | — |
| 1080p60 动画 + Anime4K-S + H.264 | 1.57x | 11.70 Mbps | — |
| 1080p30 真人 + 纯 EWA | 3.13x | 14.05 Mbps | — |
| 1080p30 真人 + 边缘保护锐化 | 3.58x | 19.37 Mbps | 1.06s |
| 原片直投（现状） | — | — | 0.08s |

另有一条新结论：**自制「边缘保护锐化」着色器在真人内容上是正收益**（纹理与轮廓可见提升、无蜡感，3.58x），可作为真人档替代对真人负收益的 Anime4K。

详细设计与实施拆解见 `docs/superpowers/specs/2026-09-12-cast-realtime-enhancement-design.md`。
