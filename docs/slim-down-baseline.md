# 瘦身基线（2026-11-15）

采集环境：Node v24.17.0 / npm 11.13.0 / 20 核 / 31.8 GB RAM / D: 154.2 GB 可用。
分支 `chore/slim-down`（基于 master 6e67c74b）。采集时用户 dev server 正在运行（端口 3001，PID 17720）。

本文件只记录**测量结果**，不含判断与计划；候选清单见 `docs/slim-down-candidates.md`，执行记录见 `docs/slim-down-report.md`。

---

## 1. 磁盘

| 项目 | 瘦身前 | 瘦身后 | 说明 |
| --- | ---: | ---: | --- |
| 项目总计（不含 node_modules） | 18,700 MB | **641.1 MB** | 9616 files |
| `.local-web-player-data` | 18,564 MB / 9,983 files | **328.4 MB / 6,683 files** | 数据面 |
| `logs/` | 51.5 MB / 422 files | 0（仅剩 `.gitkeep`） | 归档 |
| `build-tmp` | 390.8 MB / 1,468 files | **2.6 MB / 77 files** | 构建前自清，已验证 |
| `dist` | 2.2 MB / 18 files | 2.2 MB / 18 files | 每次构建覆盖 |
| `node_modules` | 335.0 MB / 20,148 files | 335.0 MB | 不计入目标 |

归档去向 `D:\_slim-archive\2026-11-15\`（**移动，非删除**，恢复即 Move-Item 回来）：

| 目录 | 大小 | 判定依据 |
| --- | ---: | --- |
| `enhancement-research/` | 11,249.4 MB | 马赛克/画质增强研究产物，最近写入 2026-09-19；对应功能已在 commit 中移除 |
| `compatible-media/` | 5,773.1 MB | 兼容 MP4 转码缓存（2 个按内容哈希命名的 mp4）。功能仍存活（src 中 17 处引用），属可重新生成的缓存 |
| `rebuild-20261018/` | 728.5 MB | 一次性数据重建的 JSON 快照（`after-scan*.json`、`amane-config-*.json`、`backup/`） |
| `web-player.sqlite.bak-20261018-orphan-cleanup` | 107.0 MB | 10-18 孤儿清理前的库备份 |
| `logs/` | 51.5 MB | 运维/agent 产物，**无任何源码写入**（全仓 `logs` 字面量 86 处均为 `dialogs` 子串） |

合计归档 **17,909.5 MB**。

瘦身后 `.local-web-player-data` 构成（328.4 MB）：

```
sqlite 主库+WAL+SHM   ≈ 122.0 MB   真数据
thumbnails             88.0 MB    4,020 files   真缓存（不许删）
research               38.0 MB    1,363 files   今日仍在写入
image-previews         32.3 MB        4 files
npm-cache              24.6 MB      303 files
amane-actor-covers     16.3 MB      292 files   真缓存
build-tmp               2.6 MB       77 files
danmaku                 2.4 MB
bangumi / casting       0.8 MB
```

## 2. 包体

`npm run build`（vite 7.3.5，1,906 modules，2.65–3.43 s）：

| 产物 | raw | gzip |
| --- | ---: | ---: |
| `index-modMj7gA.js`（入口） | 907.90 kB | 288.10 kB |
| `index-rYYnXV35.js` | 311.60 kB | 141.84 kB |
| `index-B5tvaD2r.css` | 560.18 kB | 85.09 kB |
| `vendor-react` | 192.36 kB | 60.30 kB |
| `vendor-opencc` | 64.36 kB | 38.71 kB |
| `vendor-icons` | 25.61 kB | 8.32 kB |
| `libraryWorker` | 70.11 kB | — |
| `LibraryCleanupSection` | 60.34 kB | 17.57 kB |
| `ActorDashboardSection` | 30.34 kB | 9.77 kB |
| `RecommendationFeedSection` | 24.62 kB | 8.26 kB |
| `PhotoViewerSection` | 22.80 kB | 7.10 kB |

首屏关键路径（`index.html` 直连的 3 个 js + 1 个 css）：**raw 1,686 kB / gzip 442 kB**。
构建警告：存在 > 500 kB 的 chunk。

## 3. 延迟

### 3.1 理论下界（`scripts/benchmark-*.mjs`，2 万视频规模）

| 基准 | 关键数字 |
| --- | --- |
| `benchmark-search-chain` | 演员索引 12.4 ms / 搜索记录 13.5 ms / 冷构建 26.1 ms / 暖遍历 5.2 ms（暖=冷 19.9%） |
| `benchmark-sort` | 全库 name 排序 **541.56 ms**；playedDuration 369.00 ms；单遍求首元素 58.39 ms（省 9.3×）；filter+sort 513.16 ms；按 2 条/批提交 25 次 ≈ **12,829 ms** |
| `benchmark-home-cards` | 单次进度保存 23.19 → **3.09 ms**（-87%）；连续播放 1 小时主线程时间 16,696 → 2,226 ms |
| `benchmark-load-views` | 19 条 SQL → startup 16 / deferred 3（-84%） |
| `benchmark-patch-write` | 旧 patch 73.2 ms（读改写全库）→ 收藏单字段 **4.3 ms**（17.1×） |
| `benchmark-route-dispatch` | 静态首分支 0.51 → 0.00 µs；中段 30 → 4 次匹配（-85%）；带参 30 → 7（-79%） |
| `benchmark-config-read` | 读盘+解析 102 → **41.2 µs**（-60%） |
| `benchmark-thumbnail-warmup` | 105 → 78 ms（-25%），启动阻塞 105 → **0 ms** |
| `benchmark-browser-scan` | 串行 3,420 ms → 有界并发 574 ms（**6.0×**） |

`scripts/performance-baseline.mjs`（3 次）：搜索文档构建 188.4 / 190.3 / 192.6 ms；暖搜 P50 7.2 / 7.4 / 8.3 ms，P95 10.8 / 11.7 / 12.1 ms。

### 3.2 真实 API（dev server :3001，各 5 次）

| 端点 | 响应体 | min / p50 / max |
| --- | ---: | --- |
| `/api/player-data/global` | 3,614,080 B | 125 / **274** / 378 ms |
| `/api/local-config` | 1,199 B | 1 / 2 / 3 ms |
| `/api/dev/runtime-status` | 443 B | 1 / 2 / 2 ms |

`/api/player-data/global` 是唯一在线热点：单次 3.6 MB JSON，客户端还要 `JSON.parse` 3.6 MB。

## 4. 内存

| 观测点 | 数值 |
| --- | --- |
| dev server RSS | 726 MB（启动时 818 MB） |
| 基准进程峰值 RSS | 最大 184 MB（thumbnail-warmup）；其余 65–115 MB |
| 单次 `global` 响应 | 3.6 MB 序列化后体积 |

## 5. 代码行数（本轮未改动）

总计 **139,116** 行：`src` 87,496（342 files）/ `tests` 29,677（239）/ `server` 19,634（58）/ `scripts` 2,102（22）/ `shared` 207（5）。

## 6. 已修复的测量基建缺陷

两处「量不出来 / 量了白量」的问题，属于后续所有验收的前提，本轮已修：

1. `scripts/benchmark-search-chain.mjs` 直接崩溃：
   `TypeError: Cannot read properties of undefined (reading 'length')` at `isSameIdentity`（`src/actorUtils.ts`）。
   原因是脚本仍按旧契约传 `versionKey`，而 `createVideoActorMetadataResolver` 现在要求 `identity: readonly unknown[]`。
   改为 `identity: [versionKey]` 后跑通：暖遍历/冷构建 = 19.9%。
2. `scripts/build.mjs` 只 `mkdir` 临时目录、从不清理，`build-tmp` 累积到 390.8 MB / 1,468 文件。
   新增 `resetTempDir()`：构建前 `rm -rf` 再 `mkdir`，清理失败只告警不中断。实测一次构建后 2.6 MB / 77 文件。
