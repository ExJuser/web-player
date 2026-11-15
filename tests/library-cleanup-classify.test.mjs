import assert from "node:assert/strict";
import test from "node:test";

import {
  CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES,
  CLEANUP_VIDEO_EXTENSIONS,
  CLEANUP_IMAGE_EXTENSIONS,
  CLEANUP_SERVER_TRANSCODE_IMAGE_EXTENSIONS,
  classifyOutOfLibraryEntry,
  canPreviewCleanupEntry,
  getCleanupPreviewKind,
  getOutOfLibraryCategory,
  isLibraryEligibleVideo,
  isMetadataMaterialName,
  isProtectedLibraryFile,
  normalizeCleanupRelativePath,
  OUT_OF_LIBRARY_CATEGORIES,
  summarizeOutOfLibraryEntries,
} from "../src/libraryCleanupCore.mjs";
import { isVideoFileEligibleForLibrary } from "../server/mediaRoots.mjs";

const MiB = 1024 * 1024;
const bigSize = 200 * MiB;
const smallSize = 8 * MiB;

test("类别定义完整且 id 唯一", () => {
  const ids = OUT_OF_LIBRARY_CATEGORIES.map((category) => category.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["metadata-material", "ephemeral-download", "small-unknown", "anime-extras",
    "unsupported-video", "archive", "subtitle-unsupported", "audio", "font", "image-extra",
    "disc-misc", "other"]) {
    assert.ok(ids.includes(id), `缺少类别 ${id}`);
    const category = getOutOfLibraryCategory(id);
    assert.equal(category.id, id);
    assert.ok(category.label.length > 0);
    assert.ok(category.note.length > 0);
    assert.ok(category.riskNote.length > 0);
  }
  assert.equal(getOutOfLibraryCategory("不存在的类别").id, "other");
});

test("未知扩展名兜底到 other", () => {
  assert.equal(classifyOutOfLibraryEntry({ name: "mystery.xyz", relativePath: "a/mystery.xyz", size: 1 }).category, "other");
  assert.equal(classifyOutOfLibraryEntry({ name: "README", relativePath: "a/README", size: 1 }).category, "other");
});

test("fanart vs fanart1：两种命名都算素材，但只有明确素材目录才是低风险", () => {
  assert.equal(isMetadataMaterialName("fanart.mp4"), true);
  assert.equal(isMetadataMaterialName("fanart1.mp4"), true);
  assert.equal(isMetadataMaterialName("fanart12.webp"), true);
  assert.equal(isMetadataMaterialName("fanart_pack.zip"), false);
  assert.equal(isMetadataMaterialName("my-fanart.jpg"), false);
  assert.equal(isMetadataMaterialName("theme_video.mp4"), true);
  assert.equal(isMetadataMaterialName("theme.mp4"), true);
  assert.equal(isMetadataMaterialName("theme_video_pack.rar"), false);
  assert.equal(isMetadataMaterialName("trailer.mp4"), true);
  assert.equal(isMetadataMaterialName("trailer2.mkv"), true);
  assert.equal(isMetadataMaterialName("trailered.mp4"), false);

  // 仅按名命中：列出但不建议
  const byNameOnly = classifyOutOfLibraryEntry({ name: "fanart1.mp4", relativePath: "JULIA/BEB-016/fanart1.mp4", size: smallSize });
  assert.equal(byNameOnly.category, "metadata-material");
  assert.equal(byNameOnly.selectionRisk, "medium");

  // 明确素材目录：低风险建议项
  for (const directory of ["behind the scenes", "backdrops", "extrafanart"]) {
    const entry = classifyOutOfLibraryEntry({
      name: "shot-01.jpg",
      relativePath: `JULIA/BEB-016/${directory}/shot-01.jpg`,
      size: smallSize,
    });
    assert.equal(entry.category, "metadata-material", `${directory} 应归素材`);
    assert.equal(entry.selectionRisk, "low", `${directory} 里的素材是低风险建议项`);
  }

  // 目录名大小写不敏感
  assert.equal(
    classifyOutOfLibraryEntry({ name: "a.jpg", relativePath: "X/Behind The Scenes/a.jpg", size: 1 }).selectionRisk,
    "low",
  );
});

test("theme_video / trailer 与大小无关，但不自动选择", () => {
  for (const name of ["trailer.mp4", "theme_video.mp4"]) {
    const protectedResult = isProtectedLibraryFile({ name, relativePath: `X/${name}`, size: bigSize });
    assert.equal(protectedResult, null, `${name} 即使很大也不是库内影片，不该受保护`);
    const entry = classifyOutOfLibraryEntry({ name, relativePath: `X/${name}`, size: bigSize });
    assert.equal(entry.category, "metadata-material");
    assert.equal(entry.selectionRisk, "medium", `${name} 只列出、不建议`);
  }
  // 真库内影片（大且不是忽略名）必须受保护
  assert.equal(isProtectedLibraryFile({ name: "movie.mp4", relativePath: "X/movie.mp4", size: bigSize })?.reason, "library-video");
});

test("menu / SP / sample 归周边，不归垃圾", () => {
  for (const name of ["menu.mp4", "menu01.m2ts", "NCOP.mp4", "NCED2.mkv", "PV01.mp4", "SP.mp4", "SP01.mkv",
    "oad.mp4", "特典01.mp4", "sample.mp4", "preview.mp4"]) {
    const entry = classifyOutOfLibraryEntry({ name, relativePath: `Anime/Show/${name}`, size: smallSize });
    assert.equal(entry.category, "anime-extras", `${name} 应归周边`);
    assert.equal(entry.selectionRisk, "medium");
  }
  // 目录名命中
  assert.equal(
    classifyOutOfLibraryEntry({ name: "00001.m2ts", relativePath: "Anime/Show/MENU/00001.m2ts", size: smallSize }).category,
    "anime-extras",
  );
  // 不要把普通影片名误判成周边
  assert.equal(classifyOutOfLibraryEntry({ name: "special.mp4", relativePath: "X/special.mp4", size: smallSize }).category, "small-unknown");
  assert.equal(classifyOutOfLibraryEntry({ name: "S1E01.mp4", relativePath: "X/S1E01.mp4", size: smallSize }).category, "small-unknown");
});

test("白名单小视频是未知小视频，真短片不会被自动建议", () => {
  const entry = classifyOutOfLibraryEntry({ name: "_source.mp4", relativePath: "F/国产/_source.mp4", size: 36 * MiB });
  assert.equal(entry.category, "small-unknown");
  assert.equal(entry.selectionRisk, "medium");
});

test("重叠扩展名保留分类优先级：ogg 先按媒体库视频处理", () => {
  assert.deepEqual(
    classifyOutOfLibraryEntry({ name: "clip.ogg", relativePath: "show/clip.ogg", size: 1024 }),
    { category: "small-unknown", selectionRisk: "medium" },
  );
});

test("未支持视频后缀单独成类", () => {
  for (const name of ["movie.rmvb", "clip.ts", "old.vob", "disc.iso", "x.divx"]) {
    assert.equal(
      classifyOutOfLibraryEntry({ name, relativePath: `X/${name}`, size: smallSize }).category,
      "unsupported-video",
      `${name} 应归其他视频后缀`,
    );
  }
});

test("压缩包、其他字幕、音频、字体、图片、光盘附属各归各类", () => {
  const cases = [
    ["pack.rar", "archive"],
    ["pack.zip", "archive"],
    ["pack.7z", "archive"],
    ["sub.sub", "subtitle-unsupported"],
    ["sub.sup", "subtitle-unsupported"],
    ["sub.idx", "subtitle-unsupported"],
    ["track.flac", "audio"],
    ["track.mp3", "audio"],
    ["font.ttf", "font"],
    ["font.otf", "font"],
    ["still.jpg", "image-extra"],
    ["still.png", "image-extra"],
    ["disc.torrent", "disc-misc"],
    ["disc.cue", "disc-misc"],
    ["notes.txt", "other"],
    ["backup.old", "other"],
    ["partial.tmp", "other"],
    ["frag.bak", "other"],
  ];
  for (const [name, category] of cases) {
    assert.equal(
      classifyOutOfLibraryEntry({ name, relativePath: `X/${name}`, size: smallSize }).category,
      category,
      `${name} 应归 ${category}`,
    );
  }
});

test("下载器临时后缀单独成类，并且是 blocked 不是 low", () => {
  for (const name of ["movie.mp4.xltd", "movie.mp4.!qb", "movie.crdownload", "movie.downloading", "movie.aria2"]) {
    const entry = classifyOutOfLibraryEntry({ name, relativePath: `X/${name}`, size: 16 * 1024 * MiB });
    assert.equal(entry.category, "ephemeral-download", `${name} 应归下载/临时残留`);
    assert.equal(entry.selectionRisk, "blocked");
  }
  // 通用临时后缀属于 other，不是下载器专有
  assert.equal(classifyOutOfLibraryEntry({ name: "movie.part", relativePath: "X/movie.part", size: 1 }).category, "other");
});

test("-poster / .nfo / 字幕与库内影片受保护，且理由分开", () => {
  const protectedCases = [
    [{ name: "BEB-016-poster.jpg", relativePath: "X/BEB-016-poster.jpg", size: 1024 }, "artwork"],
    [{ name: "BEB-016-fanart.webp", relativePath: "X/BEB-016-fanart.webp", size: 1024 }, "artwork"],
    [{ name: "BEB-016-thumb.png", relativePath: "X/BEB-016-thumb.png", size: 1024 }, "artwork"],
    [{ name: "BEB-016.nfo", relativePath: "X/BEB-016.nfo", size: 1024 }, "metadata"],
    [{ name: "BEB-016.srt", relativePath: "X/BEB-016.srt", size: 1024 }, "subtitle"],
    [{ name: "BEB-016.vtt", relativePath: "X/BEB-016.vtt", size: 1024 }, "subtitle"],
    [{ name: "BEB-016.ass", relativePath: "X/BEB-016.ass", size: 1024 }, "subtitle"],
    [{ name: "BEB-016.SSA", relativePath: "X/BEB-016.SSA", size: 1024 }, "subtitle"],
    [{ name: "BEB-016.mp4", relativePath: "X/BEB-016.mp4", size: bigSize }, "library-video"],
    [{ name: "BEB-016.mkv", relativePath: "X/BEB-016.mkv", size: bigSize }, "library-video"],
  ];
  for (const [input, reason] of protectedCases) {
    const result = isProtectedLibraryFile(input);
    assert.equal(result?.protected, true, `${input.name} 应受保护`);
    assert.equal(result.reason, reason);
    assert.ok(result.label.length > 0);
  }

  // 同名图片但不在 -poster/-fanart/-thumb 后缀里 → 不保护（正是类别 E）
  assert.equal(isProtectedLibraryFile({ name: "cover.jpg", relativePath: "X/cover.jpg", size: 1024 }), null);
  // 小视频不是库内影片 → 不受保护
  assert.equal(isProtectedLibraryFile({ name: "small.mp4", relativePath: "X/small.mp4", size: smallSize }), null);
  // trailer 受忽略名影响不是库内影片 → 不受保护
  assert.equal(isProtectedLibraryFile({ name: "trailer.mp4", relativePath: "X/trailer.mp4", size: bigSize }), null);
});

test("保护判定与 server/mediaRoots 的库内影片口径完全一致（两端口径一致性）", () => {
  const names = [
    "movie.mp4", "movie.mkv", "movie.webm", "movie.m4v", "movie.mov", "movie.ogg",
    "movie.wmv", "movie.avi", "movie.flv", "movie.rmvb", "movie.ts",
    "trailer.mp4", "theme_video.mp4", "TRAILER.MP4", "Theme_Video.mkv",
    "BEB-016.mp4", "BEB-016-poster.jpg", "BEB-016.srt", "BEB-016.nfo",
    "clip.MP4", "clip.MKV",
  ];
  const sizes = [smallSize, CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES - 1, CLEANUP_SMALL_VIDEO_THRESHOLD_BYTES, bigSize];
  for (const name of names) {
    for (const size of sizes) {
      const serverVerdict = isVideoFileEligibleForLibrary(name, size);
      const cleanupVerdict = isProtectedLibraryFile({ name, relativePath: `X/${name}`, size })?.reason === "library-video";
      assert.equal(
        cleanupVerdict,
        serverVerdict,
        `「${name}」@${size}B：清理侧 ${cleanupVerdict} 与服务端 ${serverVerdict} 不一致`,
      );
    }
  }
});

test("清理侧的视频白名单与服务端 videoExtensions 同步", () => {
  for (const extension of CLEANUP_VIDEO_EXTENSIONS) {
    assert.equal(
      isVideoFileEligibleForLibrary(`probe${extension}`, bigSize),
      true,
      `${extension} 在服务端白名单里应能入库`,
    );
  }
  assert.equal(isVideoFileEligibleForLibrary("probe.rmvb", bigSize), false);
});

test("normalizeCleanupRelativePath 吃掉分隔符差异", () => {
  assert.equal(normalizeCleanupRelativePath("a\\b\\c.mp4"), "a/b/c.mp4");
  assert.equal(normalizeCleanupRelativePath("./a//b/c.mp4"), "a/b/c.mp4");
  assert.equal(normalizeCleanupRelativePath(""), "");
});

test("canPreviewCleanupEntry 支持白名单视频、常见图片和服务端转码图片", () => {
  assert.equal(canPreviewCleanupEntry({ name: "clip.mp4" }), true);
  assert.equal(canPreviewCleanupEntry({ name: "clip.MKV" }), true);
  assert.equal(canPreviewCleanupEntry({ name: "clip.rmvb" }), false);
  assert.equal(canPreviewCleanupEntry({ name: "cover.jpg" }), true);
  assert.equal(canPreviewCleanupEntry({ name: "cover.tif" }), true);
  assert.equal(canPreviewCleanupEntry({ name: "cover.tiff" }), true);
  assert.equal(canPreviewCleanupEntry({ name: "pack.rar" }), false);
});

test("TIFF 走服务端转码预览，常见图片走浏览器直出", () => {
  assert.equal(getCleanupPreviewKind({ name: "cover.tif" }), "image-transcode");
  assert.equal(getCleanupPreviewKind({ name: "封面.TIFF" }), "image-transcode");
  assert.equal(getCleanupPreviewKind({ name: "cover.jpg" }), "image");
  assert.equal(getCleanupPreviewKind({ name: "clip.mp4" }), "video");
  assert.equal(getCleanupPreviewKind({ name: "pack.rar" }), null);
  // 转码预览的扩展名必须是「图片」，但绝不能并进浏览器直出那一套（并进去就是一张裂图）。
  for (const extension of CLEANUP_SERVER_TRANSCODE_IMAGE_EXTENSIONS) {
    assert.ok(CLEANUP_IMAGE_EXTENSIONS.includes(extension), `${extension} 要按图片归类`);
    assert.ok(!CLEANUP_VIDEO_EXTENSIONS.includes(extension), `${extension} 不是视频`);
    assert.equal(classifyOutOfLibraryEntry({ name: `scan${extension}`, size: 1024 }).category, "image-extra");
  }
});

test("summarizeOutOfLibraryEntries 按类别归并并单列低风险建议", () => {
  const entries = [
    { category: "metadata-material", selectionRisk: "low", size: 100 },
    { category: "metadata-material", selectionRisk: "medium", size: 200 },
    { category: "small-unknown", selectionRisk: "medium", size: 50 },
    { category: "不存在的类别", selectionRisk: "medium", size: 1 },
  ];
  const summary = summarizeOutOfLibraryEntries(entries);
  assert.equal(summary.count, 4);
  assert.equal(summary.bytes, 351);
  assert.equal(summary.suggestedCount, 1);
  assert.equal(summary.suggestedBytes, 100);
  assert.deepEqual(summary.byCategory.get("metadata-material"), { count: 2, bytes: 300, suggestedCount: 1, suggestedBytes: 100 });
  assert.deepEqual(summary.byCategory.get("small-unknown"), { count: 1, bytes: 50, suggestedCount: 0, suggestedBytes: 0 });
  assert.equal(summary.byCategory.get("other").count, 1);
});
