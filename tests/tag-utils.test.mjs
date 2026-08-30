import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const tagUtils = await importTsModule(new URL("../src/tagUtils.ts", import.meta.url));

test("splits multiple tags from common separators and removes normalized duplicates", () => {
  assert.deepEqual(
    tagUtils.parseTagInput("美腿 腿玩年,剧情，氛围、AI;  AI|长镜头"),
    ["美腿", "腿玩年", "剧情", "氛围", "AI", "长镜头"],
  );
});

test("extracts the active tag input segment", () => {
  assert.equal(tagUtils.getActiveTagInputSegment("剧情, 美"), "美");
  assert.equal(tagUtils.getActiveTagInputSegment("剧情 美腿 "), "");
});

test("normalizes tags for stable matching without replacing display text", () => {
  assert.equal(tagUtils.normalizeTagKey("  ＡＩ-字幕  "), "ai字幕");
  assert.equal(tagUtils.normalizeTagKey("美 腿"), "美腿");
});

test("creates nfo tag candidates with cross-source deduplication and existing matches", () => {
  assert.deepEqual(tagUtils.createNfoTagCandidates({
    metadata: {
      fileName: "movie.nfo",
      status: "parsed",
      tags: ["剧情", "收藏"],
      genres: ["剧情", "动作"],
    },
    currentTags: ["收藏"],
    systemTags: ["动作"],
  }), [
    { key: "剧情", label: "剧情", sources: ["tag", "genre"], isAlreadyAdded: false },
    { key: "收藏", label: "收藏", sources: ["tag"], isAlreadyAdded: true },
    { key: "动作", label: "动作", sources: ["genre"], isAlreadyAdded: true },
  ]);
});

test("createTagCoverageStats dedupes per item and sorts by usage", () => {
  const items = [
    { id: "a", tags: ["动作", "悬疑", "动作"] },
    { id: "b", tags: ["动作", "科幻"] },
    { id: "c", tags: [] },
    { id: "d", tags: ["文艺"] },
  ];
  const stats = tagUtils.createTagCoverageStats(items, (item) => item.tags, { limit: 10 });

  assert.equal(stats.taggedItems, 3);
  assert.equal(stats.coverage, 0.75);
  assert.equal(stats.totalTags, 4);
  assert.equal(stats.tags[0].label, "动作");
  assert.equal(stats.tags[0].count, 2);
  // 计数相同的标签按 zh-Hans-CN 排序（collation 顺序不在此断言）
  assert.deepEqual(
    new Set(stats.tags.slice(1).map((entry) => entry.label)),
    new Set(["悬疑", "科幻", "文艺"]),
  );
  assert.deepEqual(
    stats.tags.slice(1).map((entry) => entry.count),
    [1, 1, 1],
  );
});

test("createTagCoverageStats honors the limit and label trimming", () => {
  const items = [
    { id: "a", tags: [" 动作 ", "悬疑"] },
    { id: "b", tags: ["动作", "悬疑", "科幻"] },
    { id: "c", tags: ["悬疑"] },
  ];
  const trimmed = tagUtils.createTagCoverageStats(items, (item) => item.tags, { limit: 2, trimLabel: true });
  assert.equal(trimmed.totalTags, 3);
  assert.equal(trimmed.tags.length, 2);
  assert.deepEqual(trimmed.tags[0], { key: "悬疑", label: "悬疑", count: 3 });
  assert.deepEqual(trimmed.tags[1], { key: "动作", label: "动作", count: 2 });

  // 不裁剪时保留首个标签原文
  const raw = tagUtils.createTagCoverageStats(items, (item) => item.tags, { limit: 10, trimLabel: false });
  assert.deepEqual(raw.tags.find((entry) => entry.key === "动作"), { key: "动作", label: " 动作 ", count: 2 });
});

test("createTagCoverageStats handles empty input and empty tag lists", () => {
  assert.deepEqual(tagUtils.createTagCoverageStats([], () => [], {}), {
    coverage: 0,
    taggedItems: 0,
    totalTags: 0,
    tags: [],
  });
  const stats = tagUtils.createTagCoverageStats([{ id: "x", tags: [] }], (item) => item.tags, {});
  assert.deepEqual(stats, { coverage: 0, taggedItems: 0, totalTags: 0, tags: [] });
});

test("suggests merging known semantic synonyms", () => {
  const suggestion = tagUtils.findTagMergeSuggestion("腿玩年", ["美腿"], {});
  assert.equal(suggestion?.existingTag, "美腿");
  assert.equal(suggestion?.newTag, "腿玩年");
  assert.equal(suggestion?.reason, "同义标签");
});

test("respects remembered keep decision for similar tags", () => {
  const decisions = {
    [tagUtils.createTagPairKey("腿玩年", "美腿")]: {
      from: "腿玩年",
      to: "美腿",
      decision: "keep",
      updatedAt: 1,
    },
  };
  assert.equal(tagUtils.findTagMergeSuggestion("腿玩年", ["美腿"], decisions), null);
});

test("detects near duplicate tags with fuzzy similarity", () => {
  const suggestion = tagUtils.findTagMergeSuggestion("长镜头感", ["长镜头"], {});
  assert.equal(suggestion?.existingTag, "长镜头");
  assert.equal(suggestion?.reason, "相似标签");
});

test("splits incoming tags by exact existing normalized matches", () => {
  assert.deepEqual(
    tagUtils.splitTagsByExistingMatch(["无码"], ["丝妹", "无码"]),
    { resolvedTags: ["无码"], unmatchedTags: [] },
  );
  assert.deepEqual(
    tagUtils.splitTagsByExistingMatch(["无码", "剧情"], ["无码"]),
    { resolvedTags: ["无码", "剧情"], unmatchedTags: ["剧情"] },
  );
  assert.deepEqual(
    tagUtils.splitTagsByExistingMatch(["ＡＩ-字幕"], ["AI字幕"]),
    { resolvedTags: ["AI字幕"], unmatchedTags: [] },
  );
});

test("scores tag search matches higher than loose text matches", () => {
  assert.equal(tagUtils.getTagSearchScore("美腿", ["美腿", "剧情"]), 32);
  assert.equal(tagUtils.getTagSearchScore("腿玩年", ["美腿"]), 28);
  assert.equal(tagUtils.getTagSearchScore("长镜", ["长镜头"]), 20);
  assert.equal(tagUtils.getTagSearchScore("悬疑", ["美腿"]), 0);
});

test("creates tag input suggestions from existing video tags", () => {
  assert.deepEqual(
    tagUtils.createTagInputSuggestions({
      query: "腿玩年",
      tagIndex: tagUtils.createTagSearchIndex({
        a: ["美腿", "剧情"],
        b: ["美女", "美腿", "腿玩年"],
        c: ["AI-字幕"],
      }),
      currentTags: ["美女"],
    }),
    [
      { key: "腿玩年", label: "腿玩年", count: 1 },
      { key: "美腿", label: "美腿", count: 2 },
    ],
  );
});

test("creates a tag addition plan with normalized matches and actor exclusions", () => {
  const plan = tagUtils.createTagAdditionPlan({
    allTags: ["AI字幕", "长镜头"],
    existingVideoTags: ["剧情", "AI字幕"],
    incomingTags: ["ＡＩ-字幕", "Star", "长镜头感"],
    isKnownActorName: (name) => name === "Star",
    mergeDecisions: {},
  });

  assert.equal(plan.status, "ready");
  assert.deepEqual(plan.resolvedTags, ["AI字幕", "Star", "长镜头感"]);
  assert.deepEqual(plan.unmatchedMergeTags, ["长镜头感"]);
  assert.deepEqual(plan.offlineSuggestion, {
    newTag: "长镜头感",
    existingTag: "长镜头",
    reason: "相似标签",
    score: 0.75,
  });
  assert.deepEqual(plan.nextTags, ["剧情", "AI字幕", "Star", "长镜头感"]);
  assert.deepEqual(plan.addedTags, ["Star", "长镜头感"]);
});

test("tag addition plans handle empty input and skipped prompts", () => {
  assert.deepEqual(tagUtils.createTagAdditionPlan({
    allTags: [],
    existingVideoTags: [],
    incomingTags: ["  "],
    isKnownActorName: () => false,
    mergeDecisions: {},
  }), { status: "empty" });

  const plan = tagUtils.createTagAdditionPlan({
    allTags: ["长镜头"],
    existingVideoTags: [],
    incomingTags: ["长镜头感"],
    isKnownActorName: () => false,
    mergeDecisions: {},
    skipPrompt: true,
  });
  assert.equal(plan.status, "ready");
  assert.equal(plan.offlineSuggestion, null);
  assert.deepEqual(plan.nextTags, ["长镜头感"]);
});

test("keeps spaces inside each incoming tag when creating an addition plan", () => {
  const plan = tagUtils.createTagAdditionPlan({
    allTags: [],
    existingVideoTags: [],
    incomingTags: ["Sci-Fi & Fantasy"],
    isKnownActorName: () => false,
    mergeDecisions: {},
    skipPrompt: true,
  });

  assert.deepEqual(plan.nextTags, ["Sci-Fi & Fantasy"]);
});

test("sorts tag input suggestions by match quality, usage, and label", () => {
  assert.deepEqual(
    tagUtils.createTagInputSuggestions({
      query: "黑",
      tagIndex: tagUtils.createTagSearchIndex({
        a: ["黑", "黑丝", "黑裙"],
        b: ["黑丝", "黑裙"],
        c: ["黑丝", "黑色"],
      }),
      currentTags: ["黑色"],
      limit: 3,
    }),
    [
      { key: "黑", label: "黑", count: 1 },
      { key: "黑丝", label: "黑丝", count: 3 },
      { key: "黑裙", label: "黑裙", count: 2 },
    ],
  );
});

test("finds Chinese tags by full pinyin, spaced pinyin, and initials", async () => {
  // 拼音匹配依赖按需加载的 pinyin-pro，先预加载
  await tagUtils.preloadPinyinSearch();
  const tagIndex = tagUtils.createTagSearchIndex({
    a: ["黑丝", "黑色", "护士", "AI-字幕"],
    b: ["黑丝"],
    c: ["黑丝"],
  });

  assert.equal(tagUtils.createTagInputSuggestions({
    query: "heisi",
    tagIndex,
    currentTags: [],
  })[0]?.label, "黑丝");
  assert.equal(tagUtils.createTagInputSuggestions({
    query: "hei si",
    tagIndex,
    currentTags: [],
  })[0]?.label, "黑丝");
  assert.equal(tagUtils.createTagInputSuggestions({
    query: "hs",
    tagIndex,
    currentTags: [],
  })[0]?.label, "黑丝");
  assert.equal(tagUtils.createTagInputSuggestions({
    query: "AI",
    tagIndex,
    currentTags: [],
  })[0]?.label, "AI-字幕");
});

test("includes actor special tags in pinyin suggestions ahead of regular tags", async () => {
  await tagUtils.preloadPinyinSearch();
  const tagIndex = tagUtils.createTagSearchIndex({
    a: ["奶妈"],
  }, [{
    actorId: "actor:naimei",
    count: 0,
    key: tagUtils.normalizeTagKey("奶妹"),
    kind: "actor",
    label: "奶妹",
  }]);

  assert.deepEqual(tagUtils.createTagInputSuggestions({
    query: "nm",
    tagIndex,
    currentTags: [],
  }), [
    {
      actorId: "actor:naimei",
      count: 0,
      key: "奶妹",
      kind: "actor",
      label: "奶妹",
    },
    {
      count: 1,
      key: "奶妈",
      label: "奶妈",
    },
  ]);
});

test("requires every selected tag filter to match by normalized key", () => {
  assert.equal(tagUtils.doTagsSatisfyAllFilters(["剧情", "AI-字幕"], []), true);
  assert.equal(tagUtils.doTagsSatisfyAllFilters(["剧情", "AI-字幕", "长镜头"], ["剧情", "ＡＩ字幕"]), true);
  assert.equal(tagUtils.doTagsSatisfyAllFilters(["剧情", "AI-字幕"], ["剧情", "长镜头"]), false);
  assert.equal(tagUtils.doTagsSatisfyAllFilters(["剧情"], ["  ", "剧情"]), true);
});

test("derives a Chinese subtitle system tag only from same-directory translated subtitles", () => {
  const videos = [
    { id: "video-1", relativePath: "Show/E01.mkv", mediaRootId: "root-1" },
    { id: "video-2", relativePath: "Show/E02.mkv", mediaRootId: "root-1" },
  ];
  const subtitles = [
    { id: "subtitle-1", relativePath: "Show/E01-translated.srt", mediaRootId: "root-1", url: "" },
    { id: "subtitle-2", relativePath: "Show/E02.srt", mediaRootId: "root-1", url: "" },
    { id: "subtitle-3", relativePath: "Other/E02-translated.srt", mediaRootId: "root-1", url: "" },
  ];

  assert.deepEqual(tagUtils.buildSubtitleSystemVideoTags(videos, subtitles), {
    "video-1": ["中文字幕"],
  });
});

test("merges same-name user and system tags as one searchable tag", () => {
  assert.deepEqual(
    tagUtils.mergeVideoTagStores(
      { "video-1": ["中文字幕", "剧情"], "video-2": ["中文字幕"] },
      { "video-1": ["中文字幕"] },
    ),
    { "video-1": ["中文字幕", "剧情"], "video-2": ["中文字幕"] },
  );
});

test("builds global tag usage stats by tagged video count", () => {
  assert.deepEqual(
    tagUtils.buildGlobalTagUsageStats({
      "root-a:video-1": ["好看", "美女", "好 看"],
      "root-a:video-2": ["美女", "剧情"],
      "root-b:video-3": ["好看", "AI-字幕"],
      "root-b:video-4": ["  ", "ＡＩ字幕"],
    }),
    [
      { key: "好看", tag: "好看", videoCount: 2, videoIds: ["root-a:video-1", "root-b:video-3"] },
      { key: "美女", tag: "美女", videoCount: 2, videoIds: ["root-a:video-1", "root-a:video-2"] },
      { key: "ai字幕", tag: "AI-字幕", videoCount: 2, videoIds: ["root-b:video-3", "root-b:video-4"] },
      { key: "剧情", tag: "剧情", videoCount: 1, videoIds: ["root-a:video-2"] },
    ],
  );
});

test("builds available common, alphabetical, and recent tag views", () => {
  const recentTags = [
    { key: "ai字幕", label: "AI-字幕", usedAt: 30 },
    { key: "美腿", label: "美腿", usedAt: 20 },
    { key: "新标签", label: "新标签", usedAt: 10 },
  ];
  const result = tagUtils.createAvailableTagViews({
    currentTags: ["美 腿"],
    recentTags,
    videoTags: {
      one: ["剧情", "剧情", "AI-字幕"],
      two: ["剧情", "美腿"],
      three: ["剧情", "ＡＩ字幕"],
    },
  });

  assert.deepEqual(result.commonTags, [
    { label: "剧情", count: 3 },
    { label: "AI-字幕", count: 2 },
  ]);
  assert.deepEqual(
    result.allTags,
    ["剧情", "AI-字幕"]
      .sort((a, b) => a.localeCompare(b, "zh-Hans-CN", { numeric: true }))
      .map((label) => ({ label, count: label === "剧情" ? 3 : 2 })),
  );
  assert.deepEqual(result.recentTags, [
    { label: "AI-字幕", count: 2 },
    { label: "新标签", count: 0 },
  ]);
  assert.deepEqual(recentTags.map((entry) => entry.label), ["AI-字幕", "美腿", "新标签"]);
});
