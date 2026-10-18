# 首页搜索框统一剪贴板入口：需求调研与交互设计

> 状态：调研 / 设计稿，**已于 2026-10-18 实现**
> 文档日期：2026-10-18
> 关联会话：剪贴板与识别功能扩展建议
> 目标：把「番号核对」与「迅雷下载」两个顶栏按钮收敛为首页顶部搜索框里的一个统一入口；粘贴内容后自动识别意图，按 Enter 执行对应动作。
> 说明：前 16 节保留调研与设计决策；实际落地差异见第 17 节。实现建立在工作区已有的「拉起迅雷前查重」（`server/magnetLibraryDuplicateCheck.mjs`）之上。

## 1. 结论摘要

这个方向可行，而且比在顶栏再加一个「智能剪贴板」按钮更自然：搜索框本来就是「找片」的入口，用户把番号、磁力链接或路径粘进去，是在表达同一种意图。

但有一个关键前提需要先对齐：

**不能把「按 Enter 时偷偷读剪贴板」作为主路径。** `navigator.clipboard.readText()` 只在安全上下文可用（HTTPS 或 localhost），局域网 `http://192.168.x.x` 下直接不存在；即使存在，浏览器也可能要求权限。真正在所有环境下都可靠的入口是 **用户把内容粘贴进搜索框**（`paste` 事件的 `clipboardData` 不依赖安全上下文）。所以推荐的产品形态是：

- **主路径：粘贴到搜索框 → 自动识别 → Enter 执行。**
- **辅助路径：搜索框右侧一个「剪贴板」图标按钮**，用户明确点击时才读一次剪贴板；读不到就提示「按 Ctrl+V 粘贴」，不自动跳到手动粘贴弹窗。
- **兜底：仍然保留现有的手动粘贴弹窗**，但只在用户主动点「手动粘贴 / 编辑原文」、多条磁力选择或异常重试时打开，不再作为两个并列入口。

建议的 v1 边界：

| 内容 | v1 行为 | 是否直接执行 |
| --- | --- | --- |
| 单条磁力链接 | 识别任务名、预查库内同名、Enter 交给迅雷 | 是（库内已有则先拦截确认） |
| 多条磁力链接 | 勾选面板，明确点「交给迅雷（N）」 | 否，避免误下十几部 |
| `thunder://` | 解码成磁力后走同一路径 | 是 |
| 单条 / 多条番号 | 精确查库，内联显示「已在库 / 缺失」 | 有命中时 Enter 打开第一部 |
| 关键词 | 保持现有全文搜索 | 是，Enter 打开当前/第一条结果 |
| 文件路径 | 映射到媒体库，播放或定位 | 精确命中时 Enter 播放，否则定位 |
| 网页链接 | 显示域名与路径，Enter 在浏览器打开 | 是（仅 http/https） |
| `ed2k://` | 明确提示暂不支持 | 否 |
| 图片 | 明确提示当前入口只识别文本 | 否 |

需要你确认的五个点放在第 14 节，建议先看那里。

## 2. 现状调研

### 2.1 入口与搜索框

- 首页顶栏搜索使用 `src/PlayerTopBar.tsx` 中的 `VideoSearchView`，只在 `isHomeViewVisible` 时渲染；同一组件也被播放器侧栏复用。桌面端最大宽度 1150px，浮层展示全部已配置媒体库的匹配结果。
- `src/VideoSearchView.tsx` 目前是纯关键词搜索：
  - 输入即搜索，结果由 `useLibrarySearch` / worker 返回；
  - `ArrowUp/Down`、`Home/End` 移动活动项；
  - `Enter` 打开活动项或第一条结果；
  - `Escape` 清空 / 失焦；
  - 空查询聚焦时展示搜索历史；
  - 没有 `onPaste`，也不会检查输入内容的类型。
- 搜索范围是 `App.tsx` 里的 `libraryVideos`，结果项是 `VideoSearchResultItem`，分页固定 8 条。
- 搜索历史只写 localStorage（`src/videoSearchHistory.ts`），这是正确的，新增的剪贴板内容不应写进去。

### 2.2 两个现有按钮

| 入口 | 控制器 | 行为 |
| --- | --- | --- |
| 番号核对 | `src/useAvidCheckController.ts` | 读剪贴板 → `checkAvidText` → 结果弹窗；读不到或没识别到就切手动粘贴 |
| 迅雷下载 | `src/useThunderMagnetController.ts` | 读剪贴板 → 提取磁力 → 单条直接拉起、多条弹勾选、读不到切手动粘贴 |

两个按钮都在顶栏（`top-avid-check-button` / `top-thunder-button`），都各自读一次剪贴板。用户复制了内容之后，确实不知道应该点哪一个；而且两个按钮的失败文案也各自维护。

### 2.3 识别与执行能力

- **番号提取**：`src/videoAvidCore.mjs` 的 `extractFilenameAvid` / `normalizeAvidKey` 是前后端唯一口径。
- **批量番号**：`src/avidCheckCore.mjs` 的 `extractAvidEntriesFromText` 支持多行、逗号/空格/斜杠分隔、画质标记排除、去重、最多 200 条，并返回 `unrecognized`。
- **库内比对**：`createAvidLibraryIndex` 用文件名和每一级目录建 `归一化番号 -> 影片` 索引，`checkAvidText` 返回 `found / missing`。
- **磁力解析**：`src/thunderMagnetCore.mjs` 负责 `normalizeMagnetLink`、`extractMagnetLinksFromText`、`describeMagnetLink`（`dn` 任务名、`infoHash`）。
- **拉起迅雷**：浏览器只把选中的链接发给 `POST /api/thunder/magnet/open`；`server/thunderMagnetLauncher.mjs` 从注册表找真实的 `Thunder.exe` 命令模板，`shell: false` 启动。服务端**不读剪贴板**，这是有意的安全边界。
- **`thunder://`**：目前只有服务端生成方向 `createThunderProtocolUrl`（`AA…ZZ` + base64），没有解码方向。
- **下载后查重**：`server/downloadLibraryMatch.mjs` 在迅雷任务出现后用番号优先、文件名兜底判断「库里已有」；这个能力目前只在下载开始之后才用得上。
- **拉起前查重（工作区已有未提交实现）**：`server/magnetLibraryDuplicateCheck.mjs` 用同一份 `downloadLibraryMatch.mjs` 在 `POST /api/thunder/magnet/open` 之前查库，命中时返回 409 `LIBRARY_DUPLICATE`；客户端 `src/thunderMagnetClient.ts` / `src/useThunderMagnetController.ts` / `src/ThunderMagnetDialog.tsx` 已有 `allowDuplicates` 与「仍然拉起迅雷 / 只下载另外几个」的确认流程。本文按这版实现已存在来规划；如果最终不保留它，第 7.4 / 7.5 节的预查重方案要改回单一路径，不能两套并存。
- **路径定位**：`src/mediaRevealClient.ts` + `POST /api/media-roots/cleanup/reveal` 只接受 `rootId + relativePath`，由服务端拼出本机绝对路径并打开所在文件夹；不接受任意绝对路径，这是正确的安全边界。
- **深链**：`src/appRoute.ts` 已有 `parseAppRoute` / `serializeAppRoute`，可以识别 `#/player?video=...`。

### 2.4 现状问题

1. 两个按钮并列，用户需要先判断内容类型，入口没有承担识别责任。
2. 两边都读剪贴板，权限/安全上下文失败时各弹各的框。
3. 搜索框不识别内容，粘贴磁力只会得到「没有找到匹配」；粘贴番号只能靠全文搜索碰运气，无法显示「已在库 / 缺失」。
4. 不支持 `thunder://`，而迅雷分享出来的链接大量是这种形式。
5. 磁力链接只在任务出现后才查重，用户可能下完几 GB 才发现库里已有。
6. 路径没有入口；用户复制了 Everything 的路径，只能自己去文件管理器。
7. 局域网 HTTP 下 `navigator.clipboard` 不可用，但当前文案会说「浏览器不支持读取剪贴板」，容易误解。
8. 现有契约测试 `tests/avid-check-contract.test.mjs` / `tests/thunder-magnet-contract.test.mjs` 明确断言两个顶栏按钮存在；如果统一入口，必须同步更新这些测试。

## 3. 目标与非目标

### 3.1 目标

1. **一个入口**：首页搜索框同时承担关键词搜索、番号核对、磁力下载、路径定位。
2. **常见路径零额外点击**：粘贴单条磁力 + Enter 直接交给迅雷；粘贴单条番号直接看到库内结果。
3. **识别结果始终可见、可推翻**：面板顶部显示「识别为 X」，并给「按关键词搜索」的出口，绝不静默改判。
4. **安全闸门**：多条磁力、库内已有、批量缺失、外部链接、任意路径都要有明确的确认或限制。
5. **口径唯一**：番号提取、磁力解析、库内查重、路径归属都复用现有模块，不新写第二套正则或第二套匹配。
6. **局域网可用**：HTTP 下即使读不了剪贴板，粘贴路径仍然完整可用。
7. **可访问**：键盘可以完成「粘贴 → 选择 → Enter」；浅色/深色、移动端都要覆盖。

### 3.2 非目标

- 不做截图 OCR 识别番号。
- 不做剪贴板监听/复制后自动弹窗。
- 不做站内搜索、爬虫或联网查番号。
- 不在 v1 支持 `ed2k://`、`ftp://`、`smb://` 等协议。
- 不在 v1 支持剪贴板图片（封面设置是另一项功能）。
- 不新增「打开任意绝对路径」的服务端接口。
- 不把剪贴板内容写入搜索历史、sqlite 偏好或日志。
- 不修改现有全文搜索的排序与匹配算法。
- 不把「缺失番号」做成待下载清单（那是后续独立功能，见第 15 节）。

## 4. 方案对比与核心设计决策

### 4.0 候选方案

| 方案 | 做法 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| A. 保留两个按钮，点击后自动分流 | 读一次剪贴板，自己判断类型 | 改动最小 | 仍然是两个入口；用户还是要先选按钮；失败时两个弹窗 | 不解决核心问题 |
| B. 顶栏一个「剪贴板」按钮 + 弹窗 | 统一按钮，所有结果进弹窗 | 入口唯一、实现直接 | 与搜索割裂；每次都要过弹窗；番号结果不能边搜边看 | 可作为过渡，不是终态 |
| C. 搜索框统一入口（本方案） | 粘贴/读取 → 识别 → 内联结果 → Enter | 符合「找片」心智；结果直接可见；复用搜索框与历史 | 多行粘贴、意图误判、键盘/ARIA 复杂度更高 | **推荐** |
| D. 只做命令面板入口 | Ctrl+K 输入/粘贴 | 不占顶栏 | 发现性差；普通用户不会用；与首页搜索重复 | 作为补充，不作为主入口 |

选择 C 的理由：搜索框已经是用户「找东西」的默认落点；把剪贴板内容粘进去，比让用户先判断「这是番号还是磁力」更符合直觉。A/B 的失败在于识别发生在点击之后，用户仍然要先做一次选择；D 的失败在于入口太深。

### 4.1 搜索框就是统一入口，但它有两种输入方式

```text
用户复制内容
  ├─ 粘贴进搜索框（主路径，所有环境可用）
  └─ 点搜索框里的剪贴板按钮（辅助，仅安全上下文）
        ↓
   识别 + 精确查库
        ↓
   ┌───────────────┬───────────────┬──────────────┐
   │ 磁力 / thunder │ 番号 / 番号列表 │ 路径 / 网址   │
   │ → 迅雷         │ → 库内结果      │ → 播放/定位/打开│
   └───────────────┴───────────────┴──────────────┘
        ↓
   都不是 → 关键词搜索（保持现状）
```

### 4.2 粘贴优先，剪贴板按钮只做便利入口

理由：

- `Clipboard.readText()` 要求安全上下文；局域网 HTTP 下 `navigator.clipboard` 可能整个不存在。
- `paste` 事件的 `clipboardData.getData("text")` 在普通 HTTP 页面也可用，且不需要权限弹窗。
- 自动读剪贴板会带来权限弹窗和隐私打扰；只在用户点击时读才合理。

因此：

- 搜索框空态时，右侧显示一个剪贴板图标按钮；hover 文案「从剪贴板粘贴并识别（Alt+V）」。
- 点击才读；读失败就在搜索框下方显示就地提示，不弹手动粘贴框。
- 页面加载、聚焦、切换视图都不读剪贴板。
- 不安全上下文下，按钮仍显示但点击只给解释：「当前通过 http://… 访问，浏览器禁止网页直接读剪贴板。按 Ctrl+V 粘贴即可，识别能力一样。」

### 4.3 识别结果必须显式呈现，并允许推翻

搜索框内容不做任何静默替换。面板顶部固定一行：

```text
识别为：磁力链接 · 1 条                  [按关键词搜索]
识别为：番号 · 3 个                      [按关键词搜索]
识别为：文件路径                         [按路径搜索]
识别为：网页链接                         [按文本搜索]
```

- 「按关键词搜索」只对当前这一次输入生效，用户继续输入就回到自动识别。
- 识别为番号但用户其实想搜标题时，这一行就是出口。
- 识别失败/不确定时，默认回到关键词搜索，并把识别到的候选作为建议卡片，而不是抢走搜索。

### 4.4 内联面板优先，弹窗只做兜底

- 单条磁力、单条番号、路径、网址：**在搜索浮层里直接显示结果和主按钮**，不弹窗。
- 多条磁力：搜索框只显示摘要与「选择要下载的任务」，勾选与查重继续复用现有 `ThunderMagnetDialog`（打开时主按钮默认聚焦，第二次 Enter 才提交；查重命中后焦点转到取消，避免连按 Enter 跳过确认）。
- 番号结果超过一屏：内联显示摘要 + 前若干条，点「查看全部」打开现有 `AvidCheckDialog`（把已算好的结果传进去，不重新读剪贴板）。
- 读取/拉起失败：内联错误 + 重试；手动粘贴仍走现有弹窗。

这样既保留现有弹窗的处理能力，又不会让用户为了看一个番号先过一层弹窗。

### 4.5 安全闸门不可被 Enter 绕过

- 库内已有同名影片时，**Enter 不下载**；必须明确点「仍然下载」。
- 多条磁力时，**第一次 Enter 只展开选择面板并聚焦主按钮**，第二次 Enter 才提交。
- `ed2k://`、非磁力 `thunder://`、不支持的外链协议：只展示与复制，不执行。
- 任意绝对路径不直接交给文件管理器；只有能映射到已配置媒体库的路径才允许定位。
- 外部 URL 只允许 http/https，使用 `noopener,noreferrer` 打开。

## 5. 识别规则

### 5.1 总优先级

对整段输入按以下顺序判定，命中即作为主意图；其余识别结果作为次级提示：

1. 空内容 → 搜索历史。
2. 磁力链接（含 `thunder://` 解码后的磁力）→ 下载。
3. `ed2k://`（且没有磁力）→ 不支持提示。
4. 整段是一个文件路径 → 路径。
5. 整段是一个 http/https URL → 网址。
6. 纯番号 / 番号列表 → 番号核对。
7. 含番号但还有其它文字 → 关键词搜索 + 番号建议。
8. 其它 → 关键词搜索。

「整段是」指去掉首尾空白、成对引号后，整个输入就是该类型；不做「文本里包含一个路径就抢走搜索」这种激进判定。磁力是例外：磁力链接的特征足够强，即使夹在复制出来的整段网页文本里也应当识别。

### 5.2 磁力链接

复用 `extractMagnetLinksFromText`：

- 支持一条或多条、换行、Markdown 包裹、`&amp;`、尾部标点。
- 按 `infoHash` 去重，顺序与原文一致。
- 最多 20 条（与服务端 `thunderMagnetMaxLinks` 一致）；超出时提示「一次最多 20 条，已截取前 20 条」。
- 每条用 `describeMagnetLink` 得到 `displayName`、`infoHash`。

#### `thunder://` 解码

现有服务端只有编码方向。建议在 `src/thunderMagnetCore.mjs` 增加对称的解码函数，客户端识别粘贴内容时调用；编码仍只保留服务端这一份，避免两边各写一套：

```text
thunder:// + base64( "AA" + 原始 URL + "ZZ" )
```

需要覆盖：

- 标准 base64、URL-safe base64（`-`/`_`）、缺失 `=` padding。
- 链接中夹换行/空白。
- 解码后是 `magnet:` → 当作磁力。
- 解码后是 http/https/ftp → 不是磁力，显示「迅雷链接里不是磁力地址」，允许复制，不交给现有 API。
- 解码失败 → 「不是有效的迅雷链接」。
- 嵌套 `thunder://`：最多再解一层；仍嵌套则报错，避免无限循环。
- 二次 URL 编码：解码结果里出现 `%3A`、`%2F` 等编码且 `decodeURIComponent` 成功时尝试一次；失败保留原文。

`ed2k://` 不进入 `thunder://` 解码；它是独立协议，v1 只提示不支持。

### 5.3 番号

复用 `extractAvidEntriesFromText`，不新增正则。判定分两档：

#### 精确番号输入（`avidExact`）

满足全部条件：

- 至少识别出 1 个番号；
- `unrecognized` 为空；
- 每一非空行去掉所有已识别番号、分隔符、括号、已知画质/编码标记后，没有剩余的有意义文字；
- 纯中文/纯符号的行（例如「以下番号：」这类标题行）视为可忽略的表头，不算残留文字。

例子：

```text
ABP-123
SSIS-456
MIDE-789
```

```text
ABP-123, SSIS-456 1080p
```

这类输入直接进入番号核对面板。

#### 含番号的长文本（`avidPartial`）

例如：

```text
[某某字幕组] ABP-123 中文字幕 4K 无码
```

或一段网页复制文本。此时：

- 主意图仍是关键词搜索（保留用户原文的全部词）；
- 顶部多一张「发现番号 ABP-123，按番号核对」的建议卡；
- 用户点建议卡才切换到番号面板。

这样可以避免「搜一个带数字的标题，却被当成番号」的误判。

#### 番号面板内容

- 用 `createAvidLibraryIndex(libraryVideos)` 建索引，按 `normalizeAvidKey` 精确查。
- `found`：按番号分组，每组下面列出命中的影片（复用现有结果项或紧凑行），点击打开。
- `missing`：显示番号 chip，提供「复制缺失番号」（复用现有逻辑）。
- `unrecognized`：折叠展示，说明「这些行没有参与核对」。
- 去重、截断、最多 200 条沿用 `avidCheckCore` 的常量。
- 媒体库为空或尚未扫描：显示「当前媒体库还没有影片，无法核对」，并给「去扫描媒体库」的次级动作（如果现有入口可用）。

#### 番号命中的 Enter

- 有命中：打开活动项；没有活动项时打开第一条命中。
- 没有命中：Enter 不执行；主按钮是「复制缺失番号」，需要用户明确点击。
- 多个番号：活动项只在「已在库」的影片行之间移动；缺失 chip 不作为 Enter 目标。

### 5.4 路径

#### 识别形态

- Windows 盘符：`D:\Videos\ABP-123.mp4`、`D:/Videos/...`
- UNC：`\\NAS\share\...`
- POSIX：`/mnt/videos/...`
- `file:///D:/Videos/...`
- 整段被成对引号包住：`"D:\a b\c.mp4"`

只在整个输入是一条路径时判定为路径；多行文本里夹路径仍按关键词处理（可在建议卡里提示「发现路径」）。

#### 映射与动作

1. 用 `localRootPathForMediaRoot` 取每个媒体库的本机根路径。
2. 路径归一：`\` → `/`、去 `file://`、`decodeURIComponent`、Windows 下大小写不敏感、按分隔符边界做前缀匹配。
3. 取最长前缀的媒体库，得到 `rootId + relativePath`。
4. 在 `libraryVideos` 中找 `mediaRootId + relativePath` 精确匹配：
   - 命中影片：显示缩略图与信息；Enter / 主按钮「播放」；次按钮「打开所在文件夹」。
   - 未命中但路径在根内：显示「不在当前扫描结果中」；主按钮「打开所在文件夹」（复用现有 reveal 接口），次按钮「按路径搜索」。
5. 不在任何媒体库根内：
   - 显示「不在已配置媒体库内」；
   - 提供「复制路径」「按文件名搜索」；
   - **不提供**「用文件管理器打开」，因为现有接口不接受任意绝对路径，新增这种接口会把本地文件系统暴露给局域网页面。
6. 目录路径：
   - 能映射到媒体库、且不是媒体库根目录本身时，复用现有 reveal 接口打开该目录（服务端 `revealCleanupEntry` 已经区分文件/目录）；
   - 媒体库根目录本身不走这个接口（`resolveCleanupEntryPath` 拒绝空相对路径），只显示「复制路径」。
7. 文件已从磁盘消失：reveal 接口会返回 `TARGET_MISSING`，就地显示「文件已不在磁盘上」。

### 5.5 网址

- 只识别整段 http/https URL；用 `new URL()` 解析，解析失败按关键词。
- 面板显示 `host + pathname`，不展示完整 query（可能带跟踪参数/敏感信息）。
- 主按钮「在浏览器打开」；Enter 执行；使用 `window.open(href, "_blank", "noopener,noreferrer")`。
- 次按钮「复制链接」「按文本搜索」。
- 同源且 hash 是 `#/player?video=...` 等应用路由时，显示「在本应用打开」，优先内部导航。
- 其它协议一律不执行；`javascript:`、`data:` 等直接拒绝；`file:` 归到路径分支处理。

### 5.6 关键词

- 保持现有行为，不改变匹配、分页、历史、活动项。
- 如果输入里检测到番号（partial），在结果上方加一张建议卡；不改变 Enter 打开第一条关键词结果的默认行为。
- 如果输入是多行文本但不像番号列表：把连续空白折叠成空格后搜索；面板提示「已把 N 行合并为一个关键词」。
- 如果输入超长（建议阈值 100,000 字符）：只对前 100,000 字符做识别与搜索，并显示「内容过长，已截断识别」。

### 5.7 混合内容

例如网页复制出来的：

```text
某某影片 ABP-123
magnet:?xt=urn:btih:...
```

处理原则：

- 主意图 = 优先级最高的那一类（磁力）。
- 面板底部用次级 chip 显示「文本里还有 1 个番号」/「文本里还有 1 个路径」，点击可切换查看对应结果。
- 不把多个意图的结果同时铺满整个浮层，避免用户不知道 Enter 会做什么。
- 执行前主按钮文案必须写清动作，例如「交给迅雷（1）」「播放 ABP-123」。

## 6. 交互细节

### 6.1 搜索框

建议结构：

```text
┌──────────────────────────────────────────────────────────────┐
│ 🔍  搜索片名、演员、标签、路径，或粘贴番号 / 磁力链接   [剪贴板] [×] │
└──────────────────────────────────────────────────────────────┘
```

- 占位文案必须提到「粘贴番号 / 磁力链接」，这是发现性的关键。
- 空查询时右侧显示剪贴板按钮；有查询时显示结果数/加载状态 + 清空按钮。
- 剪贴板按钮不放在顶栏，避免又变成第二个并列入口。
- 移动端只保留图标，`aria-label` 完整。

### 6.2 粘贴

#### 单行文本

- 让默认粘贴发生；`onPaste` 读取 `clipboardData.getData("text")`，用原始文本做识别。
- 输入框显示浏览器粘贴后的文本；识别在下一帧完成，避免阻塞输入。
- 不阻止默认粘贴，除非需要保留多行原文。

#### 多行文本（关键实现风险）

`<input type="search">` 是单行控件，浏览器可能把换行折叠/丢弃。**不能依赖输入框的 value 保留番号列表的换行。**

建议：

1. `onPaste` 里读取原始文本。
2. 如果原始文本包含换行且识别为番号/磁力列表：
   - `preventDefault()`；
   - 把原始文本存进 `intentText` state；
   - 输入框显示把换行折叠成空格后的单行文本（仍可正常编辑，不会变成不可读的摘要）；
   - 面板显示「原始内容 N 行」，提供「查看原文」展开 `<pre>`；
   - 识别、Enter、复制缺失全部基于 `intentText`。
3. 用户一旦手动编辑输入框，清空 `intentText`，回到普通单行关键词模式（原始行边界不再保留）。
4. 多行内容需要大改时，面板给「编辑原文」入口，打开现有手动粘贴弹窗（番号走 `AvidCheckDialog`，磁力走 `ThunderMagnetDialog`），避免在单行输入框里改列表。
5. 单行文本仍走默认粘贴，减少特殊状态。

这个方案需要实现前做一次浏览器行为验证（不是现在就开浏览器；实现阶段再验）。

#### 图片

- 如果 `clipboardData.files` 里有图片且没有文本：显示「剪贴板里是图片；当前入口只识别文本」。不静默失败，也不打开图片功能。

### 6.3 Enter 行为表

| 当前意图 | 条件 | Enter 行为 | 主按钮 |
| --- | --- | --- | --- |
| 磁力，1 条 | 库内无同名 | 拉起迅雷 | `交给迅雷 ⏎` |
| 磁力，1 条 | 库内疑似已有 | **不下载**；焦点移到警告卡 | `仍然下载`（警示色） |
| 磁力，多条 | 任意 | 展开选择面板并聚焦主按钮 | `交给迅雷（N）` |
| `thunder://` → 磁力 | 同上 | 同上 | 同上 |
| `thunder://` 非磁力 | — | 不执行 | `复制原始链接` |
| `ed2k://` | — | 不执行 | `复制链接` |
| 番号，精确，有命中 | — | 打开活动/第一条命中 | `播放 ABP-123` |
| 番号，精确，全缺失 | — | 不执行 | `复制缺失番号（N）` |
| 番号，部分命中 | — | 打开第一条命中 | 同上 |
| 路径，精确命中影片 | — | 播放 | `播放` |
| 路径，根内未命中 | — | 打开所在文件夹 | `打开所在文件夹` |
| 路径，根外 | — | 不执行 | `复制路径` |
| 网址 | http/https | 新标签打开 | `在浏览器打开` |
| 关键词 | 有结果 | 打开活动/第一条 | 无独立按钮，沿用结果行 |
| 关键词 + 番号建议 | 有结果 | 打开第一条关键词结果 | 建议卡是次级动作 |
| 空 / 不支持 | — | 不执行 | 无 |
| 读取/拉起中 | — | 不执行 | 禁用 + 进度文案 |
| IME 组合中 | — | 不执行 | — |

### 6.4 面板形态

#### 磁力单条

```text
识别为：磁力链接 · 1 条                         [清空]
ABP-123 4K [某站] 中文字幕
urn:btih:xxxx...
库内：未发现同名影片
                                      [交给迅雷 ⏎]
```

#### 磁力单条 + 库内已有

```text
识别为：磁力链接 · 1 条
ABP-123 4K
⚠ 媒体库里疑似已有：ABP-123
   ABP-123-C.mp4 · 4.2 GB · 学习资料
   [打开已有影片]  [仍然下载]  [取消]
```

「疑似」用词要保留：`dn` 只能证明番号相同，不能证明是同一份文件；不要写成「库里已有这个文件」。

#### 磁力多条

```text
识别为：磁力链接 · 3 条
ABP-123 ...        urn:btih:...
SSIS-456 ...       urn:btih:...
MIDE-789 ...       urn:btih:...
[选择要下载的任务（3）]  [编辑原文]
```

- 搜索框只负责识别与入口；勾选继续用现有 `ThunderMagnetDialog`，避免在浮层里再维护一套选择状态。
- 打开弹窗后主按钮默认聚焦：第一次 Enter 只是打开选择，第二次 Enter 才提交。
- 服务端查重命中后弹窗把库内那份摆出来，并把焦点转到「取消」，避免连按 Enter 直接重复下载。

#### 番号结果

```text
识别为：番号 · 3 个                              [按关键词搜索]
已在库 2 · 缺失 1 · 未识别 0
┌ ABP-123 · 2 个文件 ───────────────────────────┐
│ [缩略图] ABP-123-C.mp4   学习资料/...   [打开] │
│ [缩略图] ABP-123-4K.mp4  学习资料/...   [打开] │
└───────────────────────────────────────────────┘
┌ SSIS-456 · 1 个文件 ──────────────────────────┐
│ ...                                           │
└───────────────────────────────────────────────┘
缺失：MIDE-789                    [复制缺失番号（1）]
未识别（1 行） ▸
```

- 命中行复用现有 `VideoSearchResultItem` 的字段与缩略图，保证与关键词结果一致。
- 没有命中时只显示缺失区，不强行占位。

#### 路径

```text
识别为：文件路径
D:\Videos\学习资料\ABP-123-C.mp4
属于媒体库「学习资料」· 已在库
[播放]  [打开所在文件夹]  [复制路径]
```

根外：

```text
识别为：文件路径
E:\Downloads\ABP-123.mp4
不在已配置媒体库内，无法直接定位。
[复制路径]  [按文件名搜索]
```

#### 网址

```text
识别为：网页链接
example.com/watch/123
[在浏览器打开]  [复制链接]  [按文本搜索]
```

### 6.5 剪贴板按钮与快捷键

- 按钮：`ClipboardPaste` 图标，位于搜索框内右侧。
- 点击：读一次剪贴板 → 填入 → 聚焦输入框尾部 → 触发识别。
- 快捷键：`Alt+V`（仅在搜索框聚焦时生效）。不建议用 `Ctrl+Shift+V`，它在 Chrome/Edge 里是「粘贴为纯文本」，会冲突。
- 不安全上下文：按钮不隐藏，点击后显示解释；避免用户以为按钮坏了。
- 读取中：图标旋转，`aria-busy`；按钮禁用。
- 读取失败：搜索框下方就地提示，不弹窗；焦点留在输入框。

### 6.6 键盘、焦点与无障碍

- 输入框保持 `role="combobox"` + `aria-activedescendant`，只用于「影片结果行」。
- 意图面板是普通 region，不用 `role="listbox"` 包行动按钮；按钮用原生 `button`，Tab 可达。
- 番号命中行如果是可点击按钮，活动项仍由输入框的 `aria-activedescendant` 指向；缺失 chip 不参与活动项。
- 磁力勾选面板用原生 `checkbox` + `label`，Tab / Space 可操作；不用自定义 div 复选。
- `Escape`：
  - 有确认态（清空历史、仍然下载警告）时先取消确认；
  - 有查询时清空；
  - 空查询时失焦。
- 面板打开/意图变化用 `aria-live="polite"` 只播报一行摘要，避免每个结果都播报。
- 焦点进入面板后，搜索框的 `onBlur` 不能立刻卸载面板；沿用现有「整个 `.video-search` section 的 focus-within」判定。

### 6.7 搜索历史

- **只记录关键词搜索**：用户打开关键词结果、或显式发起关键词搜索时写入。
- 磁力、`thunder://`、番号列表、路径、URL 一律不写搜索历史。
- 从 partial 番号建议切到关键词搜索并打开结果时，记录的是用户原文（折叠空白后），不是摘要。
- 清空历史行为不变。

### 6.8 提示与隐私

- 成功拉起：`已交给迅雷下载：{displayName}`；隐私模式只显示「已交给迅雷下载。」
- 库内已有：`媒体库里疑似已有：ABP-123`，带「打开已有影片」动作。
- 复制缺失：`已复制 N 个缺失番号。`
- 路径定位：按接口返回的 `directory` 回话，不说「已打开文件」。
- 失败：就地错误 + 重试；不要只弹一次提示就消失。
- 隐私模式：面板中的磁力任务名、影片标题按现有隐私规则处理；不要把剪贴板原文写进全局提示条。
- 不把剪贴板原文、磁力链接、路径写进 `console.log` 或服务端日志。

## 7. 技术方案

### 7.1 模块划分

```text
src/clipboardIntentCore.mjs          ← 新增：纯识别/分流（无 DOM、无 React）
src/clipboardIntentCore.d.mts
src/thunderMagnetCore.mjs            ← 扩展：thunder:// 解码、URL 检测辅助
src/mediaPathMatch.mjs               ← 新增：路径归一 + 媒体库归属（纯函数）
src/useClipboardIntentController.ts  ← 新增：状态、剪贴板读取、查库、拉起
src/ClipboardIntentPanel.tsx         ← 新增：内联结果面板
src/VideoSearchView.tsx              ← 扩展：paste 槽、意图面板槽、提交协议
src/PlayerTopBar.tsx                 ← 调整：首页搜索接入统一入口；移除两个按钮
src/App.tsx                          ← 调整：组装 controller、命令、打开影片
src/commandRegistry.ts               ← 调整：两个旧命令收敛为一个
docs/...（本文件）
```

不建议把识别逻辑写进 `VideoSearchView`。它是首页和播放器侧栏共用组件，剪贴板只属于首页；用可选的 `intentPanel` / `onPasteText` 槽接入，播放器侧栏不传即可。

### 7.2 识别结果数据模型（建议）

```ts
export type ClipboardIntentKind =
  | "empty"
  | "magnet"
  | "avid"
  | "path"
  | "url"
  | "keyword"
  | "unsupported";

export type ClipboardIntentAnalysis = {
  rawText: string;
  isTruncated: boolean;
  primaryKind: ClipboardIntentKind;
  magnets: Array<{
    magnetUrl: string;
    infoHash: string;
    displayName: string;
    source: "magnet" | "thunder";
    libraryMatch: MediaDownloadLibraryMatch | null;
  }>;
  avids: {
    entries: AvidCheckEntry[];
    found: AvidCheckResult["found"];
    missing: AvidCheckEntry[];
    unrecognized: string[];
    duplicateCount: number;
    truncated: boolean;
    confidence: "exact" | "partial";
  } | null;
  path: {
    raw: string;
    absolutePath: string;
    mediaRootId: string | null;
    relativePath: string | null;
    videoId: string | null;
    kind: "file" | "directory" | "unknown";
    inLibraryRoot: boolean;
  } | null;
  url: {
    href: string;
    host: string;
    path: string;
    internalRoute: AppRoute | null;
  } | null;
  secondary: Array<{ kind: ClipboardIntentKind; count: number; label: string }>;
  warnings: string[];
};
```

字段名以实现时为准；关键约束是：

- `rawText` 只存在内存，不写 localStorage / sqlite。
- `avids.found` 直接复用 `checkAvidText` 的结果结构，避免面板再算一遍。
- `magnets[].libraryMatch` 用与下载监测相同的匹配函数；拿不到索引时为 `null`，面板显示「无法预查重」。

### 7.3 状态机

```text
idle
  ├─ paste / 点击剪贴板 ──→ analyzing
  │                           ├─ empty ──→ idle
  │                           ├─ unsupported ──→ unsupported
  │                           └─ recognized ──→ browsing
  │                                                ├─ keyword
  │                                                ├─ avid
  │                                                ├─ path
  │                                                ├─ url
  │                                                └─ magnet
  │                                                     ├─ duplicateWarning
  │                                                     │    ├─ 仍然下载 → launching
  │                                                     │    └─ 取消 → browsing
  │                                                     └─ launching
  │                                                          ├─ launched → idle + notice
  │                                                          └─ failed → browsing + error
  └─ 手动编辑 ──→ keyword（清空 intentText / 选择态）
```

关键约束：

- `launching` 期间不能再触发第二次拉起；`busyRef` 与 `isLaunching` 共用一份。
- 失败后保留链接与选择，允许重试。
- 成功后才清空查询/意图；失败不清空。
- 切换意图时重置活动项与勾选状态，避免把上一个面板的选择带到下一个。
- **查询与意图解耦**：`primaryKind` 不是 `keyword` / `avidPartial` 时，不要把磁力链接或路径原文送进 `useLibrarySearch`。否则粘贴磁力会先闪一次「没有找到」的空搜索结果，既浪费 worker 又误导用户。`isVideoSearchActive` 也要按「关键词意图」判断，不能让磁力/路径把播放列表切到空搜索态。

### 7.4 复用与唯一口径

| 能力 | 唯一来源 | 备注 |
| --- | --- | --- |
| 番号提取 | `src/videoAvidCore.mjs` | 不在新模块写正则 |
| 批量番号解析 | `src/avidCheckCore.mjs` | 复用 `extractAvidEntriesFromText` |
| 番号查库索引 | `src/avidCheckCore.mjs` 的 `createAvidLibraryIndex` | 按 `libraryVideos` 身份缓存 |
| 磁力解析 | `src/thunderMagnetCore.mjs` | 复用 `extractMagnetLinksFromText` |
| 迅雷协议 | `src/thunderMagnetCore.mjs` | 编码在服务端，解码下沉到共享 core |
| 下载查重 | `server/downloadLibraryMatch.mjs` + `server/magnetLibraryDuplicateCheck.mjs` | 工作区已有拉起前查重；统一入口只消费 409 响应，不另写客户端匹配 |
| 路径根映射 | `src/mediaPathUtils.ts` + 新纯函数 | 不按目录名猜 |
| 深链解析 | `src/appRoute.ts` | 不另写 URL 解析 |
| 搜索历史 | `src/videoSearchHistory.ts` | 只存关键词 |

关于下载查重：工作区已有一版未提交的拉起前查重，判定在服务端完成，并复用 `server/downloadLibraryMatch.mjs`。统一入口应当直接消费 `/api/thunder/magnet/open` 的 409 `LIBRARY_DUPLICATE` 响应，**不要再在客户端用 `normalizeAvidKey(dn)` 另做一套**：

- 预查重和下载后查重必须给出同一个 `key`、同一个 `basis`、同一句「库里已有」；
- 服务端查重还能覆盖「番号认不出、但文件名相同」的情况；客户端只认番号会漏；
- 客户端只负责把 `duplicates[]` 渲染成警告，并提供「仍然下载 / 只下载另外几个 / 打开已有影片」。

如果最终决定不在服务端做预查重，才需要把 `downloadLibraryMatch.mjs` 下沉到 `shared/` 或 `src/` 并让客户端 import；两种方案只能留一种，不能服务端和客户端各查一遍。

### 7.5 服务端改动

v1 预期**不新增服务端接口**，只复用/扩展现有两个：

- 迅雷拉起继续用 `POST /api/thunder/magnet/open`。工作区已有未提交版本在这个接口里加了拉起前查重：
  - 请求体：`{ links, allowDuplicates?: boolean }`；
  - 命中且 `allowDuplicates !== true`：返回 409 `LIBRARY_DUPLICATE` + `duplicates[]`，**不启动迅雷**；
  - 用户确认后客户端再发一次 `allowDuplicates: true`；
  - 统一入口只消费这个协议，不在客户端另查一遍。
- 路径定位继续用 `POST /api/media-roots/cleanup/reveal`，只传 `rootId + relativePath`。

如果工作区那版查重最终不保留，则要么在同一个接口里保留查重，要么明确退回客户端预查重；**不能两边各查一次**，否则会出现「客户端说没有、服务端拦下」或相反的状态。

服务端仍然不读剪贴板，这一点不能改。

### 7.6 需要重构的现有控制器

建议把「读剪贴板」与「业务动作」拆开：

```ts
// 现有 useAvidCheckController
checkText(text: string): void          // 已有 runCheck，可导出
openManual(text?: string): void
openResult(result: AvidCheckResult): void  // 新增：把已算好的结果交给弹窗
```

```ts
// 现有 useThunderMagnetController
launchLinks(links: string[], { allowDuplicates }?: { allowDuplicates?: boolean }): Promise<void>
launchWithoutDuplicates(): Promise<void>   // 多选里跳过命中项
openSelection(candidates): void
```

`launchLinks` 现在要带 `allowDuplicates`：内联面板收到 409 `LIBRARY_DUPLICATE` 后，先把 `duplicates[]` 渲染成警告，用户点「仍然下载」时才对**同一组链接**传 `true`。用户改了勾选/粘贴内容必须重新查重，不能沿用上一轮的确认。

新 controller 只负责：

1. 读取/接收文本；
2. 调 `analyzeClipboardInput`；
3. 调 `checkText` / `launchLinks` / `requestRevealMediaPath` / `openVideo`；
4. 管理内联面板状态。

不要在新 controller 里复制 `checkAvidText` 或 `openThunderMagnets` 的调用细节。

### 7.7 命令总线

按 `AGENTS.md` 的规则，新入口必须注册到 `src/commandRegistry.ts`，并按状态给 `disabledReason`。

建议：

- 删除/替换 `system.thunderMagnet` 与 `system.avidCheck` 两条并列命令；
- 新增一条 `system.clipboardIntent`：
  - 标题：「从剪贴板识别（番号 / 磁力 / 路径）」
  - keywords：`clipboard`、`jianqieban`、`剪贴板`、`magnet`、`磁力`、`thunder`、`迅雷`、`avid`、`番号`、`核对`、`path`、`路径`
  - hint：当前是否在首页
  - 行为：回到首页 → 聚焦搜索框 → 尝试读剪贴板（安全上下文）或提示粘贴；
  - `disabledReason`：正在读取/拉起时。
- 旧命令如果保留，只能作为内部兜底，不应再出现在命令面板；否则又变成两个入口。

命令面板的 AI 意图解析只在候选命令集合内选择，新增一条命令即可覆盖「从剪贴板识别」的自然语言。

### 7.8 文案与状态

需要准备的固定文案：

- 搜索框 placeholder。
- 剪贴板按钮 title / aria-label。
- 不安全上下文解释。
- 各意图面板的标题与主按钮。
- 库内已有警告。
- 读取失败 / 拉起失败 / 复制失败。
- 截断、未识别、空媒体库。
- 隐私模式文案。

所有确认/错误提示用应用内面板或就近状态，不使用原生 `alert/confirm/prompt`。

## 8. 异常与边界矩阵

| # | 场景 | 期望行为 | 出口 |
| --- | --- | --- | --- |
| 1 | 剪贴板为空 | 不弹窗；提示「剪贴板里没有文本」 | 继续输入 |
| 2 | 局域网 HTTP | 说明安全上下文限制；粘贴仍可用 | Ctrl+V |
| 3 | 剪贴板权限被拒绝 | 就地提示；不弹手动框 | 粘贴 |
| 4 | 多行粘贴被 input 折叠 | 用 `intentText` 保留原文；摘要显示 | 查看原文 |
| 5 | 粘贴图片 | 提示只识别文本 | 关闭提示 |
| 6 | 超长文本 | 截断识别并说明 | 关键词搜索 |
| 7 | 磁力无 `dn` | 显示 hash；提示无法按番号预查重 | 仍然下载 |
| 8 | 磁力 `dn` 命中库内 | 警告；Enter 不下载 | 打开已有 / 仍然下载 |
| 9 | 磁力多条 | 勾选确认；默认全选 | 取消 / 提交 |
| 10 | `thunder://` 解码失败 | 说明无效；可复制原文 | 复制 |
| 11 | `thunder://` 内是 http | 说明只支持磁力；不调用拉起接口 | 复制 |
| 12 | `thunder://` 嵌套 | 最多解两层；仍嵌套则报错 | 复制 |
| 13 | `ed2k://` | 提示暂不支持 | 复制 |
| 14 | 番号全命中 | 内联结果；Enter 打开第一部 | 打开 |
| 15 | 番号全缺失 | 显示缺失 chip；Enter 不执行 | 复制缺失 |
| 16 | 番号部分命中 | 分区显示；Enter 打开命中 | 打开 |
| 17 | 番号含未识别行 | 折叠显示；不静默吞掉 | 查看 |
| 18 | 番号重复/超 200 | 提示已忽略/截断 | 复制缺失 |
| 19 | 番号误判（标题含番号样式） | 默认关键词 + 建议卡 | 按关键词搜索 |
| 20 | 媒体库为空 | 提示无法核对 | 去扫描 |
| 21 | 路径在库内且文件存在 | 播放 / 定位 | 两个按钮 |
| 22 | 路径在库内但未扫描到 | 定位所在文件夹 | 按路径搜索 |
| 23 | 路径在根外 | 不打开；复制/按文件名搜索 | 复制 |
| 24 | 路径文件已消失 | reveal 返回 `TARGET_MISSING`，就地说明 | 重试/复制 |
| 25 | 目录路径 | 根内目录可打开；媒体库根目录只复制 | 打开 / 复制 |
| 26 | URL 非法 | 按关键词处理 | 搜索 |
| 27 | 非 http/https | 不执行；提示不支持 | 复制 |
| 28 | 应用深链 | 内部导航到对应路由 | 打开 |
| 29 | 拉起中重复 Enter | 忽略 | 等待 |
| 30 | 拉起失败 | 保留链接与选择；错误 + 重试 | 重试 / 手动粘贴 |
| 31 | 复制缺失失败 | 弹窗内就地错误；不静默 | 手动复制 |
| 32 | 隐私模式 | 隐藏任务名/片名；不写历史 | — |
| 33 | IME 组合中 | 不提交、不识别 | — |
| 34 | 空媒体库但粘贴磁力 | 仍可下载；只是无法预查重 | 下载 |

## 9. 测试计划

### 9.1 纯逻辑单测（新增）

- `clipboardIntentCore`：
  - 空文本、纯空白、超长截断；
  - 单条/多条磁力、`&amp;`、尾部标点、重复 hash；
  - `thunder://` 标准/URL-safe/缺 padding/嵌套/非磁力/无效；
  - `ed2k://` 不被当成磁力；
  - 精确番号、番号列表、含标题的番号（partial）、画质标记排除、全角输入；
  - Windows/UNC/POSIX/`file://` 路径识别；
  - http/https URL、非法 URL、应用深链；
  - 混合内容优先级。
- `mediaPathMatch`：
  - 盘符大小写、分隔符、前缀边界（`D:\Videos` 不能匹配 `D:\Videos2`）；
  - 最长根匹配、根外路径、`file://` 解码、目录/文件。
- `thunder://` 解码与 `createThunderProtocolUrl` 往返一致。

### 9.2 契约测试（更新）

- `tests/avid-check-contract.test.mjs`：
  - 不再断言 `top-avid-check-button` / `onOpenAvidCheck`；
  - 改为断言首页搜索框有统一入口、`onPaste`、`system.clipboardIntent`；
  - 保留「番号解析复用 `extractFilenameAvid` / `normalizeAvidKey`」「不新增服务端接口」。
- `tests/thunder-magnet-contract.test.mjs`：
  - 不再断言 `top-thunder-button` / `onOpenThunderDownload`；
  - 改为断言搜索框粘贴磁力 → 拉起；服务端仍不读剪贴板；`thunder://` 解码在客户端；
  - 保留「单条直接、多条选择、读不到有手动粘贴」的出口断言（改到新 controller）。
- 新增 `tests/clipboard-intent-contract.test.mjs`：
  - 不允许在 mount/focus 时读剪贴板；
  - 不允许把剪贴板原文写 localStorage；
  - 不允许新增任意绝对路径 reveal 接口；
  - 预查重与下载查重共用 `server/downloadLibraryMatch.mjs`（工作区已由 `server/magnetLibraryDuplicateCheck.mjs` 复用）；
  - 客户端不得再用 `normalizeAvidKey(dn)` 另做一套预查重。
- 现有 `tests/download-library-match.test.mjs` 在模块移动后更新 import。

### 9.3 静态自检

按 `AGENTS.md`：UI 改动默认只做静态自检，不打开浏览器。需要检查：

- 浅色 `.app-shell.theme-light` 与 `:root[data-theme="light"]` 两套；
- 移动端搜索框宽度、按钮不挤压输入；
- 面板不进入布局流，浮层不把页面推下去；
- 自定义滚动条、不暴露原生滚动条；
- 原生 `button` 在自定义菜单里显式背景/禁用态；
- 焦点在面板内不因 `onBlur` 被卸载。

### 9.4 手工验收（实现后，按需）

不要求现在执行。实现后至少验证：

1. 单条磁力 + Enter；
2. 库内已有磁力 + Enter 被拦截；
3. 多条磁力勾选；
4. `thunder://`；
5. 单条/多条番号；
6. 关键词行为未回归；
7. 路径在库/根外；
8. HTTP 局域网；
9. 浅色/深色/移动端；
10. 隐私模式。

## 10. 分阶段实施建议

| 阶段 | 内容 | 相对成本 | 产出 |
| --- | --- | --- | --- |
| P0 | `thunder://` 解码、`clipboardIntentCore`、`mediaPathMatch`、单测 | M | 纯逻辑可测，不动 UI |
| P1 | 搜索框 `onPaste` + 意图 chip + 关键词兜底 | M | 粘贴番号/磁力不再得到「没有找到」 |
| P2 | 番号内联结果 + 打开影片 + 复制缺失 | M | 替代「番号核对」按钮 |
| P3 | 单条磁力拉起 + 接入已有预查重（409 `LIBRARY_DUPLICATE` / `allowDuplicates`） | M | 替代「迅雷下载」按钮的主路径 |
| P4 | 多条磁力选择 + 失败重试 + 手动粘贴兜底 | S/M | 覆盖批量场景 |
| P5 | 路径 / URL / 深链 | S/M | 完成「其它内容」分流 |
| P6 | 命令总线收敛、移除两个顶栏按钮、契约测试、样式与无障碍 | S | 统一入口落地 |

建议顺序：P0 → P2 → P3 → P1 → P4 → P5 → P6。先把「番号」跑通，因为它完全本地、没有外部依赖；再接磁力；最后清理旧入口。

如果只想做最小可用版本：

- P0 + P1 + P2（番号）+ P3（单条磁力）。
- 路径/URL/多条磁力留到第二批。
- 但两个顶栏按钮在 P3 完成前不要删，避免功能回退。

## 11. 验收标准

1. 首页只保留一个搜索框入口，不再有「番号核对」「迅雷下载」两个并列按钮。
2. 粘贴单条磁力并按 Enter，只拉起一个迅雷任务；不出现额外弹窗。
3. 磁力 `dn` 中的番号已在库时，Enter 不下载，显示「库里疑似已有」及「打开已有影片 / 仍然下载」。
4. 粘贴 `thunder://`（内含磁力）与粘贴磁力行为一致；内含非磁力时明确拒绝。
5. 粘贴单条番号，库内命中时直接显示结果，Enter 打开第一部。
6. 粘贴番号列表，显示「已在库 / 缺失」，可复制缺失；不写搜索历史。
7. 粘贴关键词，现有搜索行为、分页、历史、Enter 完全不变。
8. 粘贴库内文件路径可播放/定位；根外路径不打开文件管理器。
9. 粘贴 http/https URL，Enter 在新标签打开；非法/非 http 协议不执行。
10. 局域网 HTTP 下剪贴板按钮给出准确解释，Ctrl+V 粘贴仍可识别。
11. 多行番号列表不因单行 input 丢行。
12. 剪贴板内容不写 localStorage/sqlite/日志；隐私模式不泄露片名。
13. 命令面板只有一条统一命令，且按状态给 `disabledReason`。
14. 浅色/深色/移动端可用；面板不推挤页面；焦点不丢。
15. `node --test` 与 `npm run check:styles` 通过；契约测试同步更新。

## 12. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 番号误判抢走关键词搜索 | 用户搜标题却看到番号面板 | 精确/部分两档；始终给「按关键词搜索」；部分命中只做建议卡 |
| 多行粘贴被 input 折叠 | 番号列表丢行 | `onPaste` 读原始文本 + `intentText` + 摘要/展开原文 |
| 局域网读不了剪贴板 | 按钮看起来坏 | 粘贴优先；按钮点击给准确解释 |
| 误下多条磁力 | 浪费带宽/磁盘 | 多条必须勾选确认；库内已有必须二次确认 |
| 预查重与下载后查重口径不一致 | 用户不信任提示 | 工作区已让 `magnetLibraryDuplicateCheck` 复用 `downloadLibraryMatch`；统一入口不要再写客户端匹配 |
| 任意路径被页面打开 | 本地文件系统暴露 | 只接受媒体库根+相对路径；不新增任意路径接口 |
| 外部 URL 钓鱼/危险协议 | 安全问题 | 只允许 http/https；`noopener,noreferrer`；显示 host |
| 面板 ARIA 混乱 | 键盘/读屏不可用 | 影片行用 listbox；操作按钮用普通 button；Tab 可达 |
| 现有契约测试失败 | CI 红 | P6 同步更新两个 contract test |
| 搜索框 placeholder 过长 | 移动端截断 | 图标 + 短文案；完整说明放 title/aria-label |

## 13. 与现有规范的对应

- **命令总线**：新增入口注册到 `commandRegistry.ts`，按状态给 `disabledReason`。
- **全局提示条**：继续用 `appNotice` / `notify`，固定浮层，不进入布局流；播放器视图也渲染。
- **不使用原生 alert/confirm/prompt**：确认与错误都在面板/弹窗内。
- **隐私模式**：不把片名/任务名带进提示条。
- **搜索历史**：只落 localStorage，不逐条注册命令。
- **路径定位**：只走 `mediaRevealClient.ts` 的唯一接口，不接受任意绝对路径。
- **浅色/深色**：同时覆盖 `.app-shell.theme-light` 与 `:root[data-theme="light"]`。
- **不暴露原生滚动条**：面板内部滚动用项目自定义滚动条。
- **不自动批量 ffprobe**：识别只用已有扫描数据与索引。

## 14. 待确认问题

建议先定这五个，再进入实现：

1. **多条磁力的 Enter**：接受「第一次 Enter 展开勾选、第二次 Enter 提交」吗？还是希望 Enter 直接下载默认全选？（我建议前者。）
2. **库内已有是否硬拦截**：接受「Enter 不下载，必须点仍然下载」吗？还是只显示警告、Enter 仍下载？（我建议硬拦截，避免重复下几 GB。）
3. **路径根外**：接受「只复制/按文件名搜索，不用文件管理器打开」吗？如果要打开，需要新增一个受根目录约束的接口，不能直接开放任意绝对路径。
4. **旧命令是否保留**：命令面板里是否彻底移除 `system.thunderMagnet` / `system.avidCheck`，只留 `system.clipboardIntent`？（我建议移除，避免又变成两个入口；旧弹窗仍由新流程内部调用。）
5. **`ed2k://` 是否要支持**：v1 先提示不支持，还是希望直接交给迅雷？（现有拉起接口只接受磁力，支持 ed2k 需要另一条服务端路径和独立安全评估。）

另外两个小决策：

6. **番号是否写搜索历史**：建议不写。
7. **URL 的 Enter**：建议直接在新标签打开，但面板必须显示 host/path，避免误开。

## 15. 不做清单

- 截图 OCR / 图片识别番号。
- 监听剪贴板、复制后自动弹窗。
- 内置站点搜索/爬虫/联网查番号。
- v1 的 `ed2k://`、`ftp://`、`smb://`、磁力以外的迅雷任务。
- v1 的剪贴板图片 → 演员封面。
- 任意绝对路径的文件管理器打开/删除。
- 缺失番号的待下载清单（可作为下一期：把「缺失」存成清单，迅雷任务出现时按番号匹配提醒到货）。
- 多标签页/多设备剪贴板同步。

## 16. 附：场景对照

| 用户动作 | 现在 | 统一入口后 |
| --- | --- | --- |
| 复制 `ABP-123`，点「番号核对」 | 读剪贴板 → 弹窗 → 结果 | 粘贴进搜索框 → 直接看到库内结果 |
| 复制番号列表，点「番号核对」 | 弹窗勾选/复制缺失 | 粘贴 → 内联「已在库/缺失」→ 复制缺失 |
| 复制磁力，点「迅雷下载」 | 读剪贴板 → 单条直拉 | 粘贴 → Enter 直拉；库内已有先拦截 |
| 复制多条磁力 | 弹窗勾选 | 粘贴 → 内联勾选 → 提交 |
| 复制 `thunder://` | 判成「没有磁力链接」 | 解码后按磁力处理 |
| 复制关键词 | 在搜索框输入 | 不变 |
| 复制 `D:\...\ABP-123.mp4` | 无入口 | 识别路径 → 播放/定位 |
| 复制网页链接 | 当关键词搜不到 | 识别 URL → 浏览器打开 |
| 局域网 HTTP 点按钮 | 「浏览器不支持读取剪贴板」 | 解释安全上下文；Ctrl+V 仍可用 |

---

**下一步建议**：先确认第 14 节的 1–5，再按第 10 节 P0 开始写纯逻辑与测试；P0 不涉及 UI，不会影响现有两个按钮。

## 17. 实现落地记录（2026-10-18）

- 新增 `src/clipboardIntentCore.mjs` / `.d.mts`：统一识别磁力、`thunder://`、番号、路径、网址与关键词；番号/磁力/路径口径继续复用现有模块。
- 新增 `src/useClipboardIntentController.ts`：管理粘贴、剪贴板读取、番号内联结果、磁力拉起与查重确认、路径定位。
- 新增 `src/ClipboardIntentPanel.tsx`：搜索浮层内的意图面板；异常/提示走 `VideoSearchView` 内的就地提示条。
- `VideoSearchView` 增加 `onPaste`、剪贴板按钮、`Alt+V`、意图面板槽与键盘提交；播放器侧栏不传这些属性，行为不变。
- 顶栏移除 `番号核对` / `迅雷下载` 两个按钮；命令面板把 `system.thunderMagnet` / `system.avidCheck` 收敛为 `system.clipboardIntent`。
- 多条磁力的勾选与查重复用现有 `ThunderMagnetDialog`：打开后主按钮默认聚焦（第二次 Enter 提交），查重命中时焦点转到「取消」。
- `thunder://` 解码补在 `src/thunderMagnetCore.mjs`；番号识别会忽略 `[javdb]`、`hhd800.com@` 这类发布前缀，并保留 `ABP-123-C` 版本后缀。
- 搜索历史只记录关键词；磁力、番号列表、路径、网址不写 localStorage。
- 新增测试：`tests/clipboard-intent-core.test.mjs` 与 `thunder-magnet-core` 的 `thunder://` 用例；更新番号/迅雷/命令/搜索历史契约测试。
- 已验证：`npx tsc --noEmit`、`node --test`（1475 项通过）、`npm run check:styles`、`npm run build`。
