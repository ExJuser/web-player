import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const feedSource = await readFile(new URL("../src/RecommendationFeedSection.tsx", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("刷片推荐流不再有默认静音规格", () => {
  // 默认静音是一次明确的规格删除：既不能把 muted 重新挂回卡片视频，也不能留静音/音量控件。
  assert.ok(!/<video[\s\S]*?\bmuted=/.test(feedSource), "刷片卡片视频不应再带 muted 属性");
  assert.ok(!feedSource.includes("isMuted"), "刷片不应再持有静音状态");
  assert.ok(!feedSource.includes("recommendation-feed-volume"), "刷片不应再有音量条");
});

test("刷片推荐流支持倍速播放", () => {
  assert.match(feedSource, /createPlaybackRateOptions/, "应复用播放器同一组倍速档位");
  assert.match(feedSource, /video\.playbackRate = playbackRate/, "切换档位后要作用到当前视频元素");
  assert.match(feedSource, /aria-label="刷片倍速"/, "倍速控件要带可读的无障碍名称");
});

test("刷片进度条悬停使用主播放器的缩略图样式", () => {
  assert.match(feedSource, /useTimelinePreviewController/, "应复用主播放器的取帧控制器");
  assert.match(feedSource, /className="recommendation-feed-preview"/, "悬停缩略图容器要对齐主播放器结构");
  assert.match(feedSource, /className="timeline-preview-frame"/, "缩略图框复用主播放器样式");
  assert.match(feedSource, /className="timeline-preview-time"/, "缩略图应带主播放器同款时间条");
});

test("悬停缩略图的槽位不能依赖 CSS clamp 里的自定义属性", () => {
  const start = stylesSource.indexOf(".recommendation-feed-preview {");
  const end = stylesSource.indexOf("}", start);
  assert.ok(start >= 0 && end > start, "应能定位 .recommendation-feed-preview 规则");
  const rule = stylesSource.slice(start, end);
  // 变量替换结果塞进 clamp 会让 `left` 整条失效回落成 auto（缩略图固定贴最左侧），
  // 槽位夹取放在 JS 里算，CSS 只吃一个裸百分数。
  assert.match(rule, /left:\s*var\(--preview-left/, "槽位应由 --preview-left 直接提供");
  assert.ok(!/clamp\([^)]*--preview-left/.test(rule), "clamp() 内不得引用 --preview-left");
});
