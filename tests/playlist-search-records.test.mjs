import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const records = await importTsModule(new URL("../src/playlistSearchRecords.ts", import.meta.url));

function createCache(overrides = {}) {
  return {
    records: [],
    signature: "",
    ...overrides,
  };
}

function buildInputs(videos, extra = {}) {
  return records.createPlaylistSearchRecordInputs({ videos, ...extra });
}

test("builds search records from video, tag, actor, rating, comment and highlight metadata", () => {
  const videos = [
    { id: "v1", name: "ABP-123 第一集.mkv", relativePath: "Root/ABP-123 第一集.mkv" },
  ];
  const inputs = buildInputs(videos, {
    tagsByVideoId: { v1: ["剧情", "青山吉能"] },
    scoreByVideoId: { v1: 8.5 },
    seriesByVideoId: new Map([["v1", "ABP 系列"]]),
    actorMetadataByVideoId: { v1: { names: ["青山吉能"], aliases: ["Aoyama Yoshino"] } },
    commentByVideoId: { v1: "最终回很好" },
    highlightsByVideoId: { v1: [{ tag: "天台独奏" }, { startTime: 10 }] },
    libraryLabelByVideoId: { v1: "本地片库" },
  });
  const cache = records.createStablePlaylistSearchRecords(inputs, createCache());

  assert.deepEqual(cache.records, [
    {
      id: "v1",
      title: "ABP-123 第一集.mkv",
      path: "Root/ABP-123 第一集.mkv",
      score: 8.5,
      series: "ABP 系列",
      // 演员已经作为独立字段参与搜索，同名标签被剔除，避免结果里出现重复命中理由。
      tags: ["剧情"],
      actors: ["青山吉能"],
      actorAliases: ["Aoyama Yoshino"],
      comment: "最终回很好",
      highlightDescriptions: ["天台独奏"],
      library: "本地片库",
    },
  ]);
  assert.ok(cache.signature.length > 0);
});

test("keeps the previous records identity while playback keeps rebuilding the inputs", () => {
  const videos = [{ id: "v1", name: "a.mkv", relativePath: "Root/a.mkv" }];
  const first = records.createStablePlaylistSearchRecords(
    buildInputs(videos, { tagsByVideoId: { v1: ["剧情"] } }),
    createCache(),
  );

  // 播放中每 5 秒落一次进度：输入数组被重建，但记录内容没变。
  for (let index = 0; index < 3; index += 1) {
    const nextVideos = [{ ...videos[0] }];
    const next = records.createStablePlaylistSearchRecords(
      buildInputs(nextVideos, { tagsByVideoId: { v1: ["剧情"] } }),
      first,
    );
    assert.equal(next, first, "内容未变时必须沿用旧缓存，不能换身份");
    assert.equal(next.records, first.records);
  }
});

test("rebuilds records when a searchable field actually changes", () => {
  const videos = [{ id: "v1", name: "a.mkv", relativePath: "Root/a.mkv" }];
  const first = records.createStablePlaylistSearchRecords(buildInputs(videos), createCache());

  const scenarios = [
    { tagsByVideoId: { v1: ["新标签"] } },
    { scoreByVideoId: { v1: 6 } },
    { commentByVideoId: { v1: "新备注" } },
    { seriesByVideoId: new Map([["v1", "新系列"]]) },
    { libraryLabelByVideoId: { v1: "另一个库" } },
    { actorMetadataByVideoId: { v1: { names: ["新演员"], aliases: [] } } },
    { highlightsByVideoId: { v1: [{ tag: "新高能" }] } },
  ];

  scenarios.forEach((extra) => {
    const next = records.createStablePlaylistSearchRecords(buildInputs(videos, extra), first);
    assert.notEqual(next, first, `字段变化必须重建：${Object.keys(extra)[0]}`);
  });
});

test("rebuilds records when the video list itself changes", () => {
  const first = records.createStablePlaylistSearchRecords(
    buildInputs([{ id: "v1", name: "a.mkv", relativePath: "Root/a.mkv" }]),
    createCache(),
  );
  const removed = records.createStablePlaylistSearchRecords(buildInputs([]), first);
  assert.notEqual(removed, first);
  assert.deepEqual(removed.records, []);

  const renamed = records.createStablePlaylistSearchRecords(
    buildInputs([{ id: "v1", name: "b.mkv", relativePath: "Root/a.mkv" }]),
    first,
  );
  assert.notEqual(renamed, first);
  assert.equal(renamed.records[0].title, "b.mkv");
});
