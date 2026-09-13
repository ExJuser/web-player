# 影片投屏：架构设计与分阶段实现方案

> 文档性质：实现前架构规格；本文件不修改业务代码。  
> 需求范围：为播放器新增 DLNA 投屏与浏览器原生投屏。  
> 调研基线：当前仓库截至 2026-09-06 的实际实现，以及 W3C、Google Cast、Apple、UPnP 官方资料。

## 1. 结论

本需求可实现，但不能只在 `<video>` 旁增加一个投屏按钮。当前播放器的两类视频地址都不适合直接交给电视：

- 服务端媒体使用相对地址 `/api/media/...`，而开发/预览服务默认只监听 `127.0.0.1`；电视拿到该地址后会访问电视自身，而不是本机。
- 浏览器目录媒体使用 `blob:` URL。该 URL 只在当前浏览器上下文有效，电视无法访问。

推荐采用“三层架构”：

```text
播放器 UI / 快捷键 / 播放进度
          |
          v
统一投屏会话控制器（状态、命令路由、进度同步、错误归一化）
          |
          +--------------------------+
          |                          |
          v                          v
浏览器原生适配器                DLNA 适配器
Remote Playback / AirPlay       SSDP + UPnP AVTransport
          |                          |
          +-------------+------------+
                        v
              局域网媒体网关
       安全 token + GET/HEAD + Range + CORS
                        |
                        v
           已验证的服务端本机媒体文件
```

首版建议同时交付两条路径：

1. **DLNA**：应用内发现并选择同一局域网的 MediaRenderer，支持投放、播放/暂停、停止、跳转进度和状态回读。
2. **浏览器原生投屏**：浏览器支持 `HTMLMediaElement.remote` 时调用系统设备选择器；Safari 额外显式允许 AirPlay，并仅在存在对应 API 时启用选择器。
3. **共用媒体网关**：只暴露当前投屏会话所需的单个媒体资源，不把现有 Vite API 整体开放到局域网。

不建议首版直接集成 Google Cast Web Sender SDK。官方要求 Web Sender 页面支持 HTTPS，而当前应用以本机 HTTP/loopback 为主；浏览器原生投屏已经可以在部分浏览器中覆盖 Chromecast。专用 Cast SDK 应作为独立二期能力。

## 2. 已确认的当前实现

### 2.1 播放源

`src/playerTypes.ts -> VideoItem` 已区分：

- `playbackSource: "server"`：扫描结果由 `server/mediaRoots.mjs` 生成，地址为 `/api/media/:rootId/:relativePath`。
- `playbackSource: "browser"`：`src/browserFileMedia.ts` 和 `src/browserMediaScan.ts` 对 `File` 调用 `URL.createObjectURL()`。

浏览器媒体根只有配置了 `localPath` 后，服务端才能通过同一相对路径重新定位文件。现有 `supportsServerFileAccess()` 已表达该规则，投屏必须复用，不能把浏览器目录显示名 `path` 当作本机绝对路径。

### 2.2 媒体 HTTP 能力

`server/httpResponses.mjs -> sendMediaFile()` 已支持：

- `GET`；
- 单段 `Range` 请求；
- `206`、`Content-Range`、`Accept-Ranges`、`Content-Length`；
- 按扩展名返回媒体 MIME。

但投屏网关仍需补齐：

- `HEAD`（现有路由只接受 GET，且 `sendMediaFile()` 不抑制 HEAD 响应体）；
- CORS 和 Cast 文本轨道所需的请求头放行；
- DLNA `getcontentFeatures.dlna.org` / `transferMode.dlna.org` 兼容响应；
- 正确的 suffix range（例如 `bytes=-500`）和明确拒绝 multi-range；
- 只对短期 token 对应的文件开放，而不是暴露任意根路径。

### 2.3 服务监听边界

`scripts/dev-server.mjs` 在没有显式 `--host` 时固定追加 `--host 127.0.0.1`。这对本机应用 API 是合理的安全默认值，不应为了投屏直接改成 `0.0.0.0`。

推荐另起一个最小媒体网关 HTTP server：仅在需要投屏时启动，监听稳定的投屏端口，路由集合严格受限；现有 `/api/*` 继续只在 loopback 上提供。

### 2.4 播放状态

`src/playbackRuntime.ts` 保存 `currentTime`、`duration`、`isPlaying`，控制栏通过 `usePlaybackSnapshot()` 读取；但 `App.tsx` 中播放、跳转、持久化仍直接依赖 `videoRef.current`。

因此投屏时不能仅更新一个 `isCasting` 标志。必须让以下动作根据当前播放目标路由：

- 播放/暂停；
- 跳转与时间轴拖动；
- 停止投屏；
- 上一部/下一部；
- 进度持久化、观看活动与播放统计；
- 音量（设备声明支持时）。

### 2.5 媒体兼容性

项目已有 `ffprobe` 探测和“兼容 MP4”缓存。当前兼容版是 H.264 视频配 AAC/MP3 音频时的 MP4 remux，适合作为投屏优先源，但不能保证所有电视都支持分辨率、profile、level 或码率。

投屏首版应采用：

1. 用户当前已选择兼容版时优先使用兼容版；
2. 否则使用当前原始源；
3. 若设备拒绝，不自动启动耗时转码，只给出应用内提示并引导用户先生成兼容版；
4. 不在发现设备或打开投屏面板时批量运行 `ffprobe`。

## 3. 协议边界与选择

| 能力 | 浏览器原生 Remote Playback | DLNA/UPnP | 专用 Google Cast SDK |
| --- | --- | --- | --- |
| 设备发现 UI | 浏览器/系统提供，页面拿不到设备名 | 应用内列表 | SDK 提供 |
| 播放控制 | 通过原 `<video>` 状态与事件 | SOAP AVTransport | Cast RemotePlayer |
| 局域网媒体 URL | 必须可被接收端访问 | 必须可被电视访问 | 必须可被接收端访问 |
| 当前项目接入成本 | 低至中 | 中至高 | 中 |
| 浏览器覆盖 | 有限，非 Baseline | 与浏览器无关，由本机 Node 服务完成 | Cast 支持的浏览器 |
| HTTPS 要求 | 由浏览器实现决定 | 无页面 HTTPS 要求 | 官方明确要求 Web Sender 支持 HTTPS |
| 首版结论 | 支持，best effort | 主要可控路径 | 暂不实现 |

关键产品边界：两条首版路径不能共用同一个设备列表。DLNA 设备显示在应用内弹层；浏览器原生投屏显示为“使用系统投屏…”，点击后打开浏览器/系统选择器。

## 4. 本期范围

### 4.1 必须支持

1. 仅在播放器视图的底部控制栏新增投屏入口，不改首页“看图”“新增媒体库”“本地缓存”等入口。
2. 应用内扫描 DLNA MediaRenderer，展示设备名、连接状态和刷新入口。
3. 将当前影片从当前进度投放到选定设备。
4. 投屏期间原播放器控制栏继续显示并控制远端：播放/暂停、停止、时间轴跳转。
5. 定期读取远端播放状态与进度；远端遥控器造成的暂停/跳转应反映回页面。
6. 停止或断开时保存最后可信进度；用户主动选择时可从该进度恢复本地播放。
7. 浏览器支持 Remote Playback 时提供“系统投屏”；不支持时给就近应用内说明。
8. `source === "browser"` 且已配置、验证 `localPath` 时允许投屏；没有 `localPath` 时禁用并说明原因。
9. 服务端源与兼容 MP4 都通过短期、不可猜测的媒体 URL 提供给接收端。
10. 深色与浅色主题、桌面与移动端均覆盖；不使用原生 `alert`、`confirm`、`prompt`。

### 4.2 首版明确不做

- 不支持屏幕镜像；这里只投放媒体资源。
- 不上传浏览器 `File` 到服务端，不为无 `localPath` 的浏览器目录做代理。
- 不自动转码 HEVC、10-bit H.264、特殊音轨或设备不支持的编码；只复用已有兼容版。
- 不保证外挂字幕、内封字幕选择、字幕样式或弹幕在电视显示；烧录在视频画面中的内容不受影响。
- 不支持多路播放投屏。
- 不支持高能/剪辑片段队列、片段跨影片连播；片段播放进行中应禁用投屏并解释原因。
- 不保证倍速。DLNA 只要求正常速度；投屏开始时远端按 1x 播放，投屏期间倍速控件禁用。
- 不做 DLNA 事件订阅（GENA）；首版用有界轮询同步状态。
- 不实现 DLNA MediaServer/ContentDirectory 浏览库能力；应用只扮演控制点和临时 HTTP 媒体源。
- 不实现自定义 Google Cast Receiver，不接入 Cast Developer Console。
- 不自动修改 Windows 防火墙规则，不静默开放整个应用服务。

## 5. 目标模块划分

### 5.1 服务端

建议新增以下独立模块，避免继续扩大 `playerDataApiPlugin.mjs`：

```text
server/casting/
  castService.mjs          # 会话编排、命令串行化、生命周期
  castMediaGateway.mjs     # token、LAN 地址、GET/HEAD/Range/CORS
  networkInterfaces.mjs    # 接收端子网对应的本机可达地址选择
  dlnaDiscovery.mjs        # SSDP M-SEARCH、缓存、去重
  dlnaDeviceDescription.mjs# LOCATION 拉取、XML 解析、服务端点提取
  dlnaTransport.mjs        # AVTransport / RenderingControl SOAP
  castTypes.mjs            # 归一化状态和错误码（或与前端共享）
```

`playerDataApiPlugin.mjs` 只负责：创建服务、挂载 API、在 Vite HTTP server 关闭时释放 UDP socket、轮询器和媒体网关。

### 5.2 前端

```text
src/casting/
  castTypes.ts
  castClient.ts
  useCastController.ts
  nativeRemotePlayback.ts
  CastControl.tsx
  CastDevicePopover.tsx
```

职责：

- `useCastController`：唯一会话状态、状态机、命令路由、轮询、清理。
- `nativeRemotePlayback`：封装标准 `RemotePlayback` 与经过能力判断的 Safari AirPlay fallback，隔离非标准类型。
- `CastDevicePopover`：仅显示设备选择、刷新、断开和错误；不直接发 `fetch`。
- `CastControl`：控制栏图标和状态点，放入 `PlayerViewControls` 附近。

## 6. 领域模型与状态机

### 6.1 前端统一模型

```ts
type CastProtocol = "dlna" | "native";

type CastSessionState =
  | "idle"
  | "discovering"
  | "connecting"
  | "casting"
  | "paused"
  | "stopping"
  | "disconnected"
  | "error";

type CastSession = {
  id: string;
  protocol: CastProtocol;
  state: CastSessionState;
  deviceId: string | null;
  deviceName: string;
  videoId: string;
  currentTime: number;
  duration: number;
  volume: number | null;
  canSeek: boolean;
  canPause: boolean;
  canSetVolume: boolean;
  lastUpdatedAt: number;
  errorCode?: CastErrorCode;
};
```

设备身份使用 UPnP UDN/USN，不能用可重复的设备显示名，也不能把易变 IP 当稳定 ID。

### 6.2 状态转换

```text
idle -> discovering -> idle
idle -> connecting -> casting <-> paused
connecting -> error
casting/paused -> stopping -> idle
casting/paused -> disconnected -> idle 或 reconnecting（二期）
任意活动态 -> error -> idle
```

规则：

- `connecting` 成功前不停止本地播放；远端确认已接收 URI 后才暂停本地，避免投屏失败导致播放中断。
- 设备维度最多一条会话：新会话或设备上已有会话任一是挂机投屏时返回 `deviceBusy`。报这句错时必须同时给出断开入口（首页后台任务，见 11.3），否则用户会被锁死。
- 设备返回状态是远端播放事实的唯一来源；前端命令可乐观显示 loading，但不能长期覆盖设备状态。
- 切换影片时不隐式把新片投到电视。用户点击上一部/下一部属于明确播放命令，可复用当前设备创建新媒体会话。
- 页面卸载只撤销网关 token 和本地状态；是否向设备发送 Stop 取决于用户动作。普通影片投屏建议关闭/刷新页面时发送 best-effort Stop；**挂机投屏例外**——它由服务端推进，网页卸载不停止远端会话，这类会话必须出现在首页「后台任务」里并可手动断开。

## 7. 局域网媒体网关

### 7.1 为什么必须独立

直接把 Vite 主服务监听地址改为 `0.0.0.0` 会同时暴露删除、重命名、AI、配置和数据写入等 `/api/*` 接口，超出投屏需求并扩大攻击面。

媒体网关只提供：

```http
GET  /cast/media/:token
HEAD /cast/media/:token
GET  /cast/subtitle/:token   # 预留，首版不在 UI 承诺字幕
```

没有目录列表、配置接口、通配文件路径或客户端传入的绝对路径。

### 7.2 token 与文件解析

创建会话时客户端只提交：

- `videoId`；
- `rootId`；
- `relativePath`；
- `sourceChoice`；
- 起播时间。

服务端必须：

1. 用现有 media root 配置解析路径；
2. 验证文件仍位于目标根的真实路径边界内；
3. 对兼容版只接受由缓存 ID 解析出的既有文件；
4. 生成至少 128 bit 随机 token；
5. token 内存记录只保存规范化文件路径、MIME、会话 ID、过期时间；
6. 会话结束立即撤销，异常断开最长保留 10 分钟；
7. token 不写日志、不持久化、不放入 URL 查询参数。

### 7.3 网络地址选择

网关可监听 `0.0.0.0` 的独立稳定端口，但对设备返回的 URL 必须使用设备可达的具体本机 IPv4 地址：

1. 从 SSDP 响应源地址得到接收端 IP；
2. 枚举非 internal IPv4 网卡；
3. 按子网掩码选择与设备同子网的地址；
4. 多个匹配时选择最长前缀，仍冲突则要求用户选择网卡；
5. 不把 `127.0.0.1`、APIPA 或不可达虚拟网卡地址发给电视。

首版只承诺 IPv4。同机多网卡、VPN 和 VLAN 无法自动判定时，在投屏弹层展示可操作错误，不静默尝试公网地址。

### 7.4 HTTP 语义

网关响应至少包含：

- 正确 `Content-Type`、`Content-Length`；
- `Accept-Ranges: bytes`；
- 合法单段请求返回 `206` 和 `Content-Range`；
- 无效或 multi-range 返回 `416`；
- `HEAD` 只返回头；
- CORS 按适配器设置明确来源策略；首版 DLNA 本身不依赖 CORS，未来接入 Cast 文本轨道时按官方要求使用非通配来源；
- 响应 `OPTIONS`，允许 `Range`、`Accept-Encoding`、`Content-Type`；
- 对请求携带的 `getcontentFeatures.dlna.org: 1` 返回与资源匹配的 `contentFeatures.dlna.org`；
- `transferMode.dlna.org: Streaming`。

首版不支持 HLS 切片。网关会做带宽整形（按平均码率限量，允许数秒起播突发），并在挂机模式做服务端连续流；局域网吞吐不足时返回明确的缓冲/设备错误，不能自动降低画质。

### 7.5 端口与生命周期

建议在 `config/app.json` 增加：

```json
{
  "casting": {
    "enabled": true,
    "gatewayPort": 3002
  }
}
```

- 使用稳定端口可减少网络策略和防火墙行为的不确定性。
- 端口只在首次发现/投屏时惰性启动，或服务启动时监听但没有 token 时始终返回 404；实现阶段二选一，推荐惰性启动。
- 端口占用时不回退随机端口，直接提示用户修改配置，便于诊断。
- Vite dev 与 preview 使用同一生命周期清理函数，防止热更新残留 socket。

## 8. DLNA 适配器

### 8.1 设备发现

服务端通过 UDP 向 `239.255.255.250:1900` 发送 SSDP `M-SEARCH`，搜索：

```text
urn:schemas-upnp-org:device:MediaRenderer:1
```

实现要求：

- 单次主动发现窗口建议 2.5 秒；并发刷新合并为同一个 Promise。
- 按 USN/UDN 去重，遵守 `CACHE-CONTROL: max-age`，设备过期后移除。
- 解析响应头时大小写不敏感，限制报文长度和设备数量。
- 获取 `LOCATION` 的设备描述文档，提取 `friendlyName`、`AVTransport` controlURL、可选 `RenderingControl` 与 `ConnectionManager`。
- 相对 `controlURL` 必须基于描述文档 URL 解析。
- 只接受来自私有/链路本地网段设备的 HTTP(S) 描述地址，设置连接/读取超时和最大响应体，禁止跟随到公网，避免把设备返回的 URL 变成 SSRF 通道。
- XML 解析禁用 DTD/外部实体；不要用正则完整解析 XML。

### 8.2 投放顺序

推荐命令序列：

1. 可选调用 `ConnectionManager:GetProtocolInfo` 获取 sink 能力；该结果只作提示，不能当绝对兼容保证。
2. 生成接收端可访问的网关 URL。
3. 构造最小 DIDL-Lite 元数据，包含转义后的标题、资源 URL、MIME 和 `protocolInfo`。
4. `AVTransport:SetAVTransportURI(InstanceID=0)`。
5. 若用户本地正在播放，则 `Play(Speed=1)`；否则保持暂停或在 Set URI 后立即 Pause（以设备实际支持为准）。
6. 起播时间大于 1 秒时调用 `Seek(Unit=REL_TIME)`；部分设备要求先 Play 再 Seek，失败时执行一次设备兼容回退顺序。
7. `GetTransportInfo` 与 `GetPositionInfo` 确认最终状态。

所有 XML 文本必须转义；SOAPAction、serviceType 和 controlURL 只能来自已验证的设备描述，不接受前端提交。

### 8.3 控制与同步

挂机模式的连播有两种投放方式（`server/casting/castService.mjs`）：

**逐段投屏（回退路径）**：每段一次 `SetAVTransportURI`。起点写进媒体 URL
（网关按容器索引从目标字节位置直接出流），因此不再补 `Seek`；设备报错时才回退到
"Stop → SetURI → Play" 老序列。

**单流连播（默认，需要服务端 FFmpeg）**：整条挂机队列由 `castContinuousStream.mjs`
逐段切出来（按影片+时间窗缓存复用），再用 concat 解复用器串成一条 MPEG-TS 交给电视，
全程只 `SetAVTransportURI` 一次。换段发生在服务端拼好的流内部，电视的缓冲不会被清掉，
因此没有"换段重新缓冲"。

编码口径是这条路径的硬约束：一条 MPEG-TS 只能有一种视频编码，ffmpeg 的 concat
解复用器按**第一段**的编码解释后面所有段，混入 HEVC 时 HEVC 帧会被整段丢弃、输出仍是
声明为 H.264 的坏流（电视端位置直接停住）。因此切段前先用 `ffprobe` 探测源编码：
H.264 8bit + AAC/MP3 直接 `-c copy`，其余（HEVC、10bit、非 AAC 音轨）在切段时转码成
H.264 + AAC（最高 1080p/30fps），保证一条流里编码始终一致。

- 切段串行执行，先切好起点段再起 `ffmpeg`，电视来拉流时才真正启动（网关懒起流）；
- 切段/转码的 `ffmpeg` 都带超时：挂住的进程不能把整条切段流水线卡死；
- 切片先写 `.part` 再原子改名，半截文件不会被 concat 当成有效输入读进去；
- 转码要花时间，所以一条流只覆盖"已经切好的连续前缀"，没切好的那一index作为流的终点
  （`endIndex`）返回；就绪后从终点接着开新流，中途不算播放失败、也不提前回绕；
- 同一个媒体 URL 再次被请求 = 电视重连（很多电视会"先探一下再正式拉流"）：网关必须
  重新起流，并把 `reconnected` 告诉上层，由连续流从**电视当前所在的那一段**接着起，
  同时记一条"电视重新连接了媒体流"；旧实现复用已关闭的流，重连会拿到 0 字节响应，
  电视端表现为位置停在 0、只报"无法播放这一段的格式"；
- 连续流的 `ffmpeg` 以非 0 退出时，把它的 stderr 交给上层记进失败列表，
  不把电视端的症状当成原因；
- 电视只报"这条流里的秒数"，服务端用 `createIdleTimeline` 把它反推成队列下标与
  "本片段已播秒数"；时间轴按切片**实际**时长铺（copy 会回退到关键帧、转码是精确时长），
  失败归因与跳过/重试都用这个流内坐标，不用跨流累计值；
- 位置长期不动（25 秒）判为该段读不下去，记一次失败并从下一段重开，不会卡死整晚；
  连续三次失败后真的 `Pause` 并停住等用户重试/跳过，不再偷偷重开流继续播；
- 队列播完后从头回绕：电视端换了一条新流，位置归零，界面用累计基准保持时间轴单调；
- 任何一段取不到本机路径或服务端没有 FFmpeg 时自动回退逐段投屏。

**分批连播与换批（2026-09-13 修订）**：电视进度条需要容器自己的时长索引与 Range，
所以生产路径把"已经切好的连续前缀"封装成**带索引的 MP4 批次**（一批最多约 300 秒，
`prepareMedia`），而不是把整晚队列塞进一条无索引的 MPEG-TS。代价是电视会**看到文件结束**，
因此换批必须做到两件事，否则大屏端每 5~6 分钟就会掉一次投屏：

- **提前预封装下一批**：离片尾还有约 45 秒（`prefetchLeadSeconds`）就按终点段开始封装
  下一批（封装要写几百 MB，实测 400MB 一批接近 1 秒，机械盘更久）；
- **在电视看到文件结束之前换棒**：预取就绪后离片尾约 3.5 秒
  （`boundarySwitchLeadSeconds`，覆盖 RelTime 整秒精度 + 750ms 心跳 + SOAP 往返）
  只做一次 `SetAVTransportURI`，不再等电视报 `STOPPED` 才动手；没有预取时仍退回
  "播到片尾再换"的老口径。代价是这一批最后约 3.5 秒不再播（每 ~300 秒丢 3.5 秒）：
  两个独立 MP4 之间没有真正无缝的换棒方式，"绝不让电视看到 EOF"只能这样换；
- **旧批次延后释放**：换棒时电视还在读旧文件，旧媒体 token 与旧批次临时目录要等宽限期
  （`previousReleaseDelayMs`，默认 20 秒）再撤，会话停止/关闭时立刻收干净；
- 换批闸门用 `usableIndex` 跳过永久失败的段（增强排除的 HDR/10-bit、切段失败），
  终点段 failed 时也要能继续往下播；
- 换批发生在预取/封装还没就绪时，界面报"正在准备下一段"（`idle.waitingForNextBatch`），
  不谎报"正在投屏"。

**电视断开与失联（2026-09-13 修订）**：挂机心跳以前把 `GetTransportInfo/GetPosition`
的异常整段吞掉，电视退出投屏或掉线后服务端会一直显示"正在投屏"，会话还占着设备
（同一台电视再投只会拿到 `deviceBusy`）。现在与普通投屏同口径：

- 连续 `idleStatusFailureCount`（默认 3）次读不到状态 → 会话标成 `disconnected`
  并在失败列表留一条"电视已失联"；电视回来后自动恢复 `casting`；
- 持续失联 `idleUnreachableStopMs`（默认 90 秒）→ 服务端自己结束这条挂机会话
  （撤 token、收连续流/预取/宽限期里的旧媒体），挂机界面按"会话不存在"回退本机挂机；
- 界面文案分三种：电视断开（`disconnected`/`error`）、正在准备下一段、正在投屏，
  由 `describeIdleCastStage` 统一口径，`disconnected` 时不再显示"正在投屏到 XX"。

**挂机实时画质增强（2026-09-13 接入）**：增强进入上面这条"片段标准化"链，而不是另起一条链路。
一条 MPEG-TS 只能有一种编码与分辨率，所以开启增强后**整条队列的每一段**都按同一口径重出
（原本可 `-c copy` 的 H.264 片段也不例外），缓存键带上档位签名，未增强的片段永远不会被拼进增强流。

- 档位是**会话级**的：目标包围盒由队列里可增强片段的最高帧率决定（>40fps 走 1440p），整条流内编码、
  分辨率、像素格式、SAR、GOP 与音频参数完全一致；
- 只按色彩管线安全性筛片段：HDR / 10-bit 段被排除并计入"跳过 N 段"，全部不可增强时退回无增强连续流；
- 增强会话在创建时就占住单路增强租约（后台 ffmpeg 任务整段让路），停止/降级/异常时释放；
- 运行中可切档（`setEnhancement`）：先按新档切好当前片段再换 URI，从观众当前位置续播，剩余不足 5 秒从下一段起；
- 降级阶梯复用普通投屏那一套（设备拒绝 → 换 H.264；接收端停滞 / 吞吐不足 → 1440p → 去着色器 → 无增强），
  吞吐判据用**切段实测**（切段墙钟 / 片段时长），不用流式 `speed=` 的累计平均；
- 界面口径：`已备 N/M 段 · 本段 Xs · Y Mbps`（挂机没有长跑的转码流，用"已切好的段数 / 队列段数"表达进展）；
- 逐段回退投屏**不支持**增强并给出明确原因：该路径的前提就是"缺本机路径或没有 FFmpeg"，
  与增强是同一份依赖，且逐段增强每段都要重启 Vulkan+FFmpeg（>1s 黑屏），与挂机的连续性冲突。

设计依据与实施记录见 `docs/superpowers/specs/2026-09-13-idle-cast-realtime-enhancement-design.md`。

首版使用：

- `Play`、`Pause`、`Stop`；
- `Seek`，优先 `REL_TIME`；
- `GetTransportInfo`；
- `GetPositionInfo`；
- 可选 `RenderingControl:GetVolume/SetVolume`。

轮询策略：

- `connecting`：500 ms，最长 10 秒；
- `casting`：1 秒；
- `paused`：2 秒；
- 页面隐藏：5 秒；
- 连续 3 次超时进入 `disconnected`，但保留最后可信进度；
- 单个会话的 SOAP 命令串行执行，Seek 拖动只保留最后一次，避免乱序覆盖。

设备声明或实际表现不支持 Pause/Seek/Volume 时，对应控件就地禁用，不把 SOAP fault 一律显示为“断开连接”。

## 9. 浏览器原生适配器

### 9.1 标准路径

当 `video.remote` 存在时：

1. 监听 `connecting`、`connect`、`disconnect`；
2. 尝试 `watchAvailability()`，但其拒绝并不等于完全不可投屏；规范允许浏览器仅在 `prompt()` 时扫描；
3. 用户点击按钮的同步事件栈内调用 `remote.prompt()`，满足用户激活要求；
4. 投屏前将 `<video>` 的源换成局域网网关绝对 URL，保留原 URL、currentTime、paused、volume；
5. 用户取消或连接失败时完整回滚；
6. 断开后恢复原 URL 和最后可信进度。

原生 Remote Playback 仍以同一个 `<video>` 为控制对象，优先依赖其媒体事件更新现有 `playbackRuntime`，不再额外轮询浏览器设备。

### 9.2 AirPlay

`PlayerVideoElement` 应显式设置 `x-webkit-airplay="allow"`。如果标准 `remote.prompt()` 不存在但 Safari 暴露经过能力判断的 `webkitShowPlaybackTargetPicker()`，可以作为隔离在适配器内部的兼容回退。

该回退属于 best effort：不承诺自定义设备列表，也不依赖非标准事件完成业务持久化；仍以 `<video>` 实际状态和最后可信时间为准。

### 9.3 不支持时的表现

- 浏览器不支持 Remote Playback：系统投屏项显示不可用说明，DLNA 不受影响。
- 没发现设备：按钮仍可打开弹层并手动刷新 DLNA；不要仅因为 `watchAvailability()` 返回 false 就隐藏整个投屏入口。
- `blob:` 且无服务端路径：不调用 prompt，提示“该浏览器媒体库需要先配置本机真实路径才能投屏”。

## 10. 前端播放控制接入

### 10.1 命令路由

不建议一次性重构全部播放器。最小可控改法是在现有动作入口前增加投屏分支：

```ts
if (castController.isActive) {
  castController.togglePlay();
  return;
}
// 既有 videoRef 逻辑
```

需要覆盖：

- `togglePlay()`；
- `seekTo()`；
- `changeVolume()` / `toggleMute()`（能力支持时）；
- `playPreviousInCurrentContext()` / `playNextInCurrentContext()`；
- `persistCurrentProgress()`。

其中 `persistCurrentProgress()` 应调整为从“当前播放目标快照”读取时间，而不是永久绑定 `videoRef`。这是投屏所需的最小抽象，不扩展成播放器全面重构。

### 10.2 本地与远端交接

开始投屏：

1. 记录本地播放快照；
2. 创建媒体 token；
3. 连接并加载远端；
4. 远端确认后暂停本地；
5. 用远端状态更新 `playbackRuntime`；
6. 继续沿用现有 5 秒节流策略保存观看进度和统计。

停止投屏：

1. 获取最后一次远端位置；
2. 持久化；
3. 发送 Stop 并撤销 token；
4. 恢复本地 source 和 currentTime；
5. 默认保持暂停，用户明确选择“在本机继续播放”时才自动播放。

这个默认值避免停止投屏后电脑突然出声。

### 10.3 与既有功能的关系

| 功能 | 投屏中行为 |
| --- | --- |
| 播放/暂停、时间轴 | 路由到远端 |
| 上一部/下一部 | 在同一设备加载新影片 |
| 音量/静音 | 设备支持时控制远端，否则禁用并保留本地值 |
| 倍速 | 禁用，远端固定 1x |
| 画中画、旋转、影院模式 | 仅改变本地展示，不影响电视；建议投屏时禁用画中画和旋转 |
| 全屏 | 仍可展示远端控制页，不影响电视 |
| 字幕、弹幕 | 首版不投放；弹层明确说明 |
| 隐私模式 | 进入前先停止投屏，不能只隐藏本地画面而让电视继续播放 |
| 多路播放 | 投屏入口禁用 |
| 片段连播 | 投屏入口禁用 |

## 11. API 设计

### 11.1 发现设备

```http
POST /api/cast/dlna/discovery
```

```json
{
  "devices": [
    {
      "id": "uuid:device-udn",
      "name": "客厅电视",
      "modelName": "TV",
      "address": "192.168.1.25",
      "expiresAt": 1788700000000,
      "capabilities": {
        "pause": true,
        "seek": true,
        "volume": false
      }
    }
  ],
  "scannedAt": 1788699900000
}
```

前端响应不包含 controlURL、设备描述 XML 或网关绑定信息。

### 11.2 创建 DLNA 会话

```http
POST /api/cast/sessions
Content-Type: application/json

{
  "protocol": "dlna",
  "deviceId": "uuid:device-udn",
  "rootId": "media-root-id",
  "relativePath": "folder/movie.mp4",
  "sourceChoice": "compatible",
  "currentTime": 382.4,
  "autoplay": true
}
```

服务端不得信任客户端传来的 duration、MIME、绝对 URL 或设备控制地址。

### 11.3 查询与控制

```http
GET    /api/cast/sessions
GET    /api/cast/sessions/:sessionId
PATCH  /api/cast/sessions/:sessionId
DELETE /api/cast/sessions/:sessionId
```

`GET /api/cast/sessions` 返回服务端当前仍在进行的全部会话（含挂机投屏）。挂机投屏由服务端推进，网页刷新、异常中断或换设备之后电视仍在播，只有服务端记得这条会话：

- 首页「后台任务」用它显示"界面已经失去掌控的投屏会话"，并给出**停止投屏**按钮；没有这份清单，用户只能看到 `deviceBusy`，没法手动断开。
- 投屏在本机配置中被禁用时返回空清单（200），不用 409 让后台任务卡片一直报错。
- 客户端按会话 id 与自己在控的会话去重，避免同一条会话显示成两行。

PATCH 请求：

```json
{ "command": "play" }
{ "command": "pause" }
{ "command": "seek", "time": 382.4 }
{ "command": "setVolume", "volume": 0.65 }
```

DELETE 默认发送 Stop 并撤销媒体 token。若设备已离线，仍须成功清理本机会话，并在响应中标注远端 Stop 未确认。

### 11.4 原生会话

浏览器原生连接不通过服务端控制 API，但仍需一个网关 token：

```http
POST   /api/cast/media-tokens
DELETE /api/cast/media-tokens/:tokenId
```

响应只返回 token ID、绝对 LAN URL、MIME 和过期时间；绝不返回本机文件路径。

## 12. 错误模型与 UI

统一错误码建议：

```ts
type CastErrorCode =
  | "unsupportedBrowser"
  | "noServerPath"
  | "noNetworkInterface"
  | "gatewayPortInUse"
  | "firewallBlocked"
  | "deviceNotFound"
  | "deviceBusy"
  | "mediaUnsupported"
  | "seekUnsupported"
  | "connectionTimeout"
  | "remoteDisconnected"
  | "mediaMissing"
  | "internalError";
```

交互要求：

- 控制栏按钮状态区分：空闲、发现中、连接中、已投屏、错误。
- 连接中按钮显示动态图标；重复点击不发起并发连接。
- 设备列表和错误使用应用内 popover/就近状态，不使用原生弹窗。
- 已投屏时按钮高亮并显示设备名；设备名过长需省略，不能撑破控制栏。
- 移动端弹层使用视口内宽度并允许内部自定义滚动条，不暴露原生滚动条。
- 进入隐私模式时用应用内确认：停止投屏后再清屏。

## 13. 安全与隐私

1. 不开放 Vite 主 API 到 LAN。
2. SSDP 只监听/发送局域网 multicast；设备描述和 SOAP 只访问已发现且仍在允许网段的主机。
3. 限制设备描述/SOAP 响应体、重定向次数、连接时间、并发数和发现设备数。
4. 媒体 token 使用加密安全随机数，短 TTL、单资源、单会话，错误响应不泄露路径。
5. 所有根路径解析复用现有 real path 边界检查，拒绝 `..`、编码分隔符和符号链接逃逸。
6. DLNA 元数据中的影片名经过 XML 转义；前端设备名仍按普通 React 文本渲染。
7. 日志只记录会话 ID 前缀、协议、错误码和设备 ID 哈希，不记录完整媒体 token、绝对路径或影片名。
8. 不自动配置防火墙。若网关本机可访问但设备超时，提示检查 Windows 防火墙与网络隔离。
9. 投屏是用户明确操作；不在后台持续扫描设备。打开弹层或手动刷新才主动发现，活动会话期间只轮询选中设备。

## 14. 验证策略

实现阶段应先做纯逻辑测试，再做最小真实设备验证。

### 14.1 单元测试

- SSDP 头解析、大小写、重复设备、TTL；
- 设备描述 XML 的命名空间、相对 controlURL、缺失服务；
- 私网地址和 SSRF 拒绝规则；
- SOAP 请求 XML 转义、响应/fault 解析；
- `HH:MM:SS` 与秒数互转；
- 单段、开放端、suffix、非法和 multi-range；
- token TTL、撤销、路径边界；
- 网卡与设备子网匹配；
- 投屏状态机与乱序响应丢弃；
- 本地/远端进度交接与持久化来源。

### 14.2 集成测试

- 用本地 fake MediaRenderer 提供设备描述和 SOAP 端点，验证完整发现、Set URI、Play、Seek、Pause、Stop；
- 用 HTTP 客户端验证网关 GET/HEAD/Range/CORS/DLNA headers；
- 验证并发发现合并、重复 Seek 合并、服务关闭释放端口；
- 验证 browser 根无 `localPath` 时在创建 token 前失败。

### 14.3 真实设备最小矩阵

至少覆盖：

- 一台常见 DLNA 电视/盒子；
- Chrome/Edge 的系统投屏；
- 可用时验证 Safari + AirPlay；
- H.264/AAC MP4；
- 一个设备不支持的 MKV/HEVC 失败案例；
- 暂停、拖动、电视遥控器操作、断网、停止后本机恢复。

真实设备验证属于实现后的显式浏览器/设备检查，本设计阶段不运行。

## 15. 分阶段交付

### 阶段 A：媒体网关与 DLNA 核心

1. 安全媒体 token、HEAD/Range、LAN 地址选择。
2. SSDP 发现与设备描述解析。
3. Set URI / Play / Pause / Seek / Stop / 状态查询。
4. fake renderer 集成测试。

完成门槛：电视可从当前进度播放 H.264/AAC MP4，页面可暂停和跳转，停止后 token 失效。

### 阶段 B：播放器接入

1. 投屏按钮和设备弹层。
2. `useCastController` 与现有 control bar、快捷键、进度持久化接入。
3. 上一部/下一部、隐私模式和受限功能处理。
4. 明暗主题与移动端静态检查。

完成门槛：远端状态成为控制栏事实来源，刷新/断开/失败均不会丢失进度或误触本地播放。

### 阶段 C：浏览器原生投屏

1. Remote Playback 能力检测和事件。
2. 网关 URL 源切换与失败回滚。
3. AirPlay allow 与受控 fallback。
4. 跨浏览器实际验证。

完成门槛：支持的浏览器能打开系统选择器；不支持、取消和断开均有确定状态。

### 后续可选

- Google Cast Web Sender + HTTPS；
- 外挂 WebVTT 字幕与 Cast text tracks；
- 设备能力画像与按设备记忆兼容源；
- 实时转码/HLS；
- GENA 事件订阅；
- 会话重连和跨页面保持；
- IPv6。

## 16. 预计修改范围

首版预计修改：

- 新增 `server/casting/*`；
- `server/playerDataApiPlugin.mjs`：挂载最小 API 与生命周期；
- `server/httpResponses.mjs`：抽取/增强可复用 Range/HEAD 能力；
- `server/localConfig.mjs`、`config/app.example.json`：投屏网关配置；
- 新增 `src/casting/*`；
- `src/PlayerVideoElement.tsx`：Remote Playback/AirPlay 属性；
- `src/PlayerViewControls.tsx`、`src/PlayerControlBar.tsx`：入口和 props；
- `src/App.tsx`：会话接入和命令路由，仅修改与投屏直接相关的动作；
- `src/styles.css`：投屏入口/弹层及双主题样式；
- 新增对应的定向测试文件。

不应借此重构 `App.tsx`、统一全部播放器 controller、格式化无关 CSS 或改动媒体库扫描模型。

## 17. 实现前冻结的验收口径

进入开发前建议以以下口径冻结首版：

1. 首版协议为 DLNA + 浏览器原生 Remote Playback/AirPlay best effort；不含专用 Google Cast SDK。
2. 首版只投放完整影片；多路与片段队列不投屏。
3. 首版不投放字幕和弹幕，UI 必须提前说明。
4. 无服务端真实路径的浏览器媒体不可投屏，不做代理上传。
5. 优先复用已存在的兼容 MP4，不自动转码。
6. 停止投屏后默认恢复到本机暂停状态。
7. 应用主 API 保持 loopback，仅独立 token 媒体网关监听 LAN。

这七项若不变，后续可以按阶段 A → B → C 实现，避免协议差异在 UI 和 `App.tsx` 中交叉扩散。

## 18. 官方依据

- W3C Remote Playback API：定义 `watchAvailability()`、`prompt()`、连接状态，以及浏览器可自行决定底层 Chromecast、DLNA、AirPlay 等机制：<https://w3c.github.io/remote-playback/>
- MDN Remote Playback API：该能力目前不是 Baseline，不能作为唯一投屏路径：<https://developer.mozilla.org/en-US/docs/Web/API/Remote_Playback_API>
- Google Cast Web Sender 集成：使用 `CastSession.loadMedia()` 和 `RemotePlayerController` 控制远端：<https://developers.google.com/cast/docs/web_sender/integrate>
- Google Cast Web Sender 设置：官方要求 Web Sender 支持 HTTPS：<https://developers.google.com/cast/docs/web_sender>
- Google Cast CORS 与文本轨道要求：<https://developers.google.com/cast/docs/web_sender/advanced>
- Apple AirPlay Web 内容 opt-in：HTML5 video 可使用 `x-webkit-airplay="allow"`：<https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/AirPlayGuide/OptingInorOutofAirPlay/OptingInorOutofAirPlay.html>
- UPnP Device Architecture 2.0：SSDP 搜索使用 multicast/unicast，标准 multicast 地址为 `239.255.255.250:1900`：<https://openconnectivity.org/upnp-specs/UPnP-arch-DeviceArchitecture-v2.0-20200417.pdf>
- UPnP AVTransport：定义 `SetAVTransportURI`、Play、Pause、Stop、Seek、GetPositionInfo 等动作与状态：<https://openconnectivity.org/wp-content/uploads/2015/11/UPnP-av-AVTransport-Service.pdf>
