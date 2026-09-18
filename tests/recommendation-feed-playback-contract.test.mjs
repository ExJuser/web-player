import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const feedSource = await readFile(new URL("../src/RecommendationFeedSection.tsx", import.meta.url), "utf8");
// 刷片样式已迁到唯一所有者文件：check:styles 要求 .recommendation-feed* 不得再留在 legacy 里。
const feedStylesSource = await readFile(new URL("../src/styles/features/recommendation-feed.css", import.meta.url), "utf8");

test("刷片推荐流不再默认静音，但保留音量调节", () => {
  // 只删"默认静音"这一条规格：卡片视频不再写死 `muted`，但音量条、静音按钮与 M 快捷键都还在。
  assert.ok(!/\bmuted={true}/.test(feedSource), "刷片不应再写死静音");
  assert.match(feedSource, /setNormalizedMediaVolume\(video, volume, isMuted\)/, "统一响度与静音应跟随共享设置而不是固定值");
  assert.match(feedSource, /className="recommendation-feed-volume"/, "音量条必须保留");
  assert.match(feedSource, /aria-label="刷片音量"/, "音量条要带可读的无障碍名称");
  assert.match(feedSource, /onSetMuted/, "静音按钮应驱动共享的静音设置");
  assert.match(feedSource, /event\.key === "m" \|\| event\.key === "M"/, "M 快捷键要继续能切静音");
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

test("悬停缩略图的槽位由 JS 给像素值，CSS 不碰自定义属性", () => {
  const start = feedStylesSource.indexOf(".recommendation-feed-preview {");
  const end = feedStylesSource.indexOf("}", start);
  assert.ok(start >= 0 && end > start, "应能定位 .recommendation-feed-preview 规则");
  const rule = feedStylesSource.slice(start, end);
  // 自定义属性参与 clamp/calc 的替换结果会让整条 left 失效回落成 auto，
  // 缩略图就固定贴在舞台一侧。槽位改成 JS 算好像素后内联，CSS 只留 0 兜底。
  assert.ok(!rule.includes("--preview-left"), "CSS 里不应再引用 --preview-left");
  assert.ok(!/clamp\(/.test(rule.split("left:")[1]?.split(";")[0] ?? ""), "left 不得用 clamp()");
  assert.match(feedSource, /style=\{\{ left: `\$\{previewLeft\}px` \}\}/, "槽位应以内联像素值提供");
  assert.match(feedSource, /Math\.max\(half, Math\.min\(width - half, desired\)\)/, "槽位要按半个缩略图宽夹进舞台");
});

test("悬停时间按片段窗口换算，不拿整片时长当窗口", () => {
  // 进度条 min/max 是片段窗口的绝对秒数：用 `ratio * video.duration` 会让落在片尾的片段
  // 得到小于 startTime 的时间，槽位被夹到最左侧（缩略图固定贴左），取到的帧也不是悬停那一帧。
  assert.match(feedSource, /updateTimelinePreviewFromTime\(segmentTimeFromRatio\(/, "悬停时间必须走 segmentTimeFromRatio");
  assert.ok(
    !/updateTimelinePreviewFromTime\(ratio \*/.test(feedSource),
    "不得再用整片时长乘悬停比例",
  );
});
