# 瘦身执行记录

分支：`chore/slim-down`（基于 master 6e67c74b）。基线数字见 `docs/slim-down-baseline.md`。
本文件只记「改了什么、怎么验证的、结果如何」。

---

## 1. 磁盘：归档 17.6 GB（移动，非删除）

归档根目录 `D:\_slim-archive\2026-11-15\`：

```
enhancement-research/                        11,249.4 MB
compatible-media/                             5,773.1 MB
rebuild-20261018/                               728.5 MB
web-player.sqlite.bak-20261018-orphan-cleanup   107.0 MB
logs/                                            51.5 MB
data-scratch/（cover-test-*.jpg、rebuild-*.mjs 等 19 个散落文件）  ~1.2 MB
                                       合计 ≈ 17,909.5 MB
```

| 指标 | 前 | 后 |
| --- | ---: | ---: |
| 项目总计（不含 node_modules） | 18,700 MB | **641.1 MB** |
| `.local-web-player-data` | 18,564 MB | **328.4 MB** |
| 文件数（不含 node_modules） | 21,000+ | **9,616** |

恢复任意一项（同盘秒级）：

```powershell
Move-Item D:\_slim-archive\2026-11-15\compatible-media D:\code\codex\web-player\.local-web-player-data\compatible-media
```

## 2. `build-tmp` 自清（永久性，不是一次性清理）

`scripts/build.mjs` 原来只 `mkdir` 临时目录、从不清理，累积到 **390.8 MB / 1,468 文件**。
新增 `resetTempDir()`：构建前 `rm -rf` 再 `mkdir`；清理失败只告警不中断（临时目录是丢弃型资源）。

| | 前 | 后 |
| --- | ---: | ---: |
| build-tmp | 390.8 MB / 1,468 files | **2.6 MB / 77 files** |

这是唯一一处「清干净了还会再长回来」的问题，属于必须改代码而不是删文件的那类。

## 3. 修好一个坏掉的基准

`scripts/benchmark-search-chain.mjs` 一直在崩：

```
TypeError: Cannot read properties of undefined (reading 'length')
    at isSameIdentity (src/actorUtils.ts)
```

脚本仍按旧契约传 `versionKey`，而 `createVideoActorMetadataResolver` 现在要求 `identity: readonly unknown[]`。
改成 `identity: [versionKey]` 后跑通：

```
演员索引 12.4 ms / 搜索记录 13.5 ms / 冷构建 26.1 ms / 暖遍历 5.2 ms（暖=冷 19.9%）
```

## 4. 验证

| 项 | 结果 |
| --- | --- |
| `npm run build` | 通过，2.65 s，产物与基线一致（入口 907.90 kB / gzip 288.10 kB） |
| `npm test` | **1515 pass / 0 fail**，15.0 s |
| dev server `GET /` | 200 |
| `GET /api/player-data/global` | 200，3,614,080 B |
| `GET /api/local-config` | 200 |

（dev server 全程未重启、未 kill；归档操作不触碰任何被引用的路径。）

## 5. 下一步

按收益排序，详见 `docs/slim-down-candidates.md`。三项都需要你点头，因为都要「看得见」的判定：

1. **CSS 死规则**：约 130 KB（623 条规则）在代码里找不到引用，删了要目视确认。
2. **入口 907 KB**：291 个模块、0 第三方，全是应用代码；`App.tsx` 一个文件就占 163 KB（minified）。要拆就得动渲染结构。
3. **`/api/player-data/global` 3.6 MB / p50 274 ms**：在线最大的单点延迟，改响应体要前后端一起动。

**明确不建议做的**：全仓死代码清理。证据见候选文档第 5 条——扫描 327 个 src 文件，导出符号「全文只出现一次」的数量是 **0**。
