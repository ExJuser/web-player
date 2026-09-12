// P0/P1 修复后的行为验证（直接调用真实源码模块）
import assert from "node:assert/strict";

import { importTsModule } from "../../tests/importTsModule.mjs";

const mediaUtils = await importTsModule(new URL("../../src/playerMediaUtils.ts", import.meta.url));

function createVideo(overrides) {
  return {
    id: overrides.id,
    name: overrides.name,
    relativePath: overrides.relativePath ?? overrides.name,
    size: overrides.size ?? 1000,
    duration: overrides.duration,
    width: overrides.width,
    height: overrides.height,
    mediaRootId: overrides.mediaRootId ?? "root",
  };
}

// 场景 1：字节相同、名称完全不同、无时长/分辨率元数据 -> 必须进入指纹阶段并被识别
{
  const original = createVideo({ id: "a", name: "Movie.2020.1080p.mkv", relativePath: "Movies/Movie.2020.1080p.mkv", size: 700000000 });
  const renamed = createVideo({ id: "b", name: "完全不同的名字.mkv", relativePath: "Backup/完全不同的名字.mkv", size: 700000000 });
  let fingerprintCalls = 0;
  const groups = await mediaUtils.detectDuplicateVideosWithProgress([original, renamed], {
    mode: "special",
    getContentFingerprint: async () => {
      fingerprintCalls += 1;
      return "same-bytes";
    },
  });
  console.log(`[1] 改名重复：指纹调用 ${fingerprintCalls} 次，组数 ${groups.length}，等级 ${groups[0]?.severity}，得分 ${groups[0]?.score}`);
  assert.equal(fingerprintCalls, 2);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "duplicate");
}

// 场景 2：名称不同 + 大小接近 -> 未做指纹验证时不得判为高度重复
{
  const a = createVideo({ id: "a", name: "Movie.2020.1080p.mkv", relativePath: "A/Movie.2020.1080p.mkv", size: 700000000, duration: 7200, width: 1920, height: 1080 });
  const b = createVideo({ id: "b", name: "Other.Movie.2019.1080p.mkv", relativePath: "B/Other.Movie.2019.1080p.mkv", size: 700100000, duration: 7201, width: 1920, height: 1080 });
  const syncGroups = mediaUtils.detectDuplicateVideos([a, b], { mode: "special" });
  console.log(`[2a] 同步（无指纹阶段）：组数 ${syncGroups.length}，等级 ${syncGroups[0]?.severity}，得分 ${syncGroups[0]?.score}`);
  assert.equal(syncGroups.length, 1);
  assert.equal(syncGroups[0].severity, "suspicious");

  const asyncGroups = await mediaUtils.detectDuplicateVideosWithProgress([a, b], {
    mode: "special",
    getContentFingerprint: async (video) => `fingerprint-${video.id}`,
  });
  console.log(`[2b] 指纹不一致：组数 ${asyncGroups.length}，等级 ${asyncGroups[0]?.severity}，得分 ${asyncGroups[0]?.score}`);
  assert.equal(asyncGroups.length, 1);
  assert.equal(asyncGroups[0].severity, "suspicious");
}

// 场景 3：名称规范化一致 + 大小/时长/分辨率一致，但指纹不一致 -> 降档
{
  const a = createVideo({ id: "a", name: "Show 01.mkv", relativePath: "A/Show 01.mkv", size: 1000000, duration: 1440, width: 1920, height: 1080 });
  const b = createVideo({ id: "b", name: "Show 01 copy.mkv", relativePath: "B/Show 01 copy.mkv", size: 1000000, duration: 1440, width: 1920, height: 1080 });
  const groups = await mediaUtils.detectDuplicateVideosWithProgress([a, b], {
    mode: "special",
    getContentFingerprint: async (video) => `different-${video.id}`,
  });
  console.log(`[3] 同元数据但指纹不一致：组数 ${groups.length}，等级 ${groups[0]?.severity}，得分 ${groups[0]?.score}，原因 ${JSON.stringify(groups[0]?.reasons)}`);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].severity, "suspicious");
  assert.ok(groups[0].reasons.includes("元数据高度重合但内容指纹未验证"));
  assert.ok(!groups[0].reasons.includes("大小一致但名称不同"), "内部信号不应出现在用户可见原因里");
}

// 场景 4：追番方括号集数格式 + 跨季身份
{
  const s1e1 = createVideo({ id: "a", name: "Frieren.S01E01.1080p.mkv", relativePath: "Anime/Frieren.S01E01.1080p.mkv", size: 1000000, duration: 1440, width: 1920, height: 1080 });
  const s1e2 = createVideo({ id: "b", name: "Frieren.S01E02.1080p.mkv", relativePath: "Anime/Frieren.S01E02.1080p.mkv", size: 1001000, duration: 1441, width: 1920, height: 1080 });
  const s2e1 = createVideo({ id: "c", name: "Frieren.S02E01.1080p.mkv", relativePath: "Anime/Frieren.S02E01.1080p.mkv", size: 1001000, duration: 1441, width: 1920, height: 1080 });
  const sameSeason = await mediaUtils.detectDuplicateVideosWithProgress([s1e1, s1e2], { mode: "anime", getContentFingerprint: async () => "same" });
  const crossSeason = await mediaUtils.detectDuplicateVideosWithProgress([s1e1, s2e1], { mode: "anime", getContentFingerprint: async () => "same" });
  console.log(`[4a] 同季不同集：组数 ${sameSeason.length}（应为 0）`);
  console.log(`[4b] 跨季同集号：组数 ${crossSeason.length}，等级 ${crossSeason[0]?.severity}（指纹一致，按内容处理）`);
  assert.equal(sameSeason.length, 0);
  assert.equal(crossSeason.length, 1);
}

const bracketA = createVideo({ id: "a", name: "葬送的芙莉莲 [01][1080p].mkv", relativePath: "Anime/葬送的芙莉莲 [01][1080p].mkv", size: 1000000, duration: 1440, width: 1920, height: 1080 });
const bracketB = createVideo({ id: "b", name: "葬送的芙莉莲 [02][1080p].mkv", relativePath: "Anime/葬送的芙莉莲 [02][1080p].mkv", size: 1001000, duration: 1441, width: 1920, height: 1080 });
const bracketGroups = await mediaUtils.detectDuplicateVideosWithProgress([bracketA, bracketB], { mode: "anime", getContentFingerprint: async () => "same" });
console.log(`[4c] 方括号集数 [01]/[02]：组数 ${bracketGroups.length}（应为 0，说明集数已可解析）`);
assert.equal(bracketGroups.length, 0);

// 场景 5：覆盖率说明
{
  const videos = Array.from({ length: 300 }, (_, index) =>
    createVideo({
      id: `v${index}`,
      name: `影片 ${index}.mkv`,
      relativePath: `Lib/影片 ${index}.mkv`,
      size: 1000000 + index,
      duration: 600 + index,
      width: 1920,
      height: 1080,
    }),
  );
  let lastCoverage = null;
  const groups = await mediaUtils.detectDuplicateVideosWithProgress(videos, {
    mode: "special",
    maxFingerprintVideos: 4,
    getContentFingerprint: async () => `fp-${Math.random()}`,
    onProgress: (progress) => {
      lastCoverage = progress.coverage ?? lastCoverage;
    },
  });
  const note = lastCoverage ? mediaUtils.formatDuplicateDetectionCoverageNote(lastCoverage) : "";
  console.log(`[5] 覆盖率：${JSON.stringify(lastCoverage)}`);
  console.log(`    说明文案：${note}`);
  assert.ok(lastCoverage);
  assert.equal(lastCoverage.truncated, true);
}

console.log("\n全部 P0/P1 行为断言通过。");
