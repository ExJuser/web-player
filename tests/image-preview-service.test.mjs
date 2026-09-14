// 库外文件清理的 TIFF 预览：浏览器解不了 TIFF，所以由服务端 ffmpeg 转成 PNG。
// 这里覆盖 参数 / 缓存键 / 排队与缓存命中 / 源文件解析，末尾一条真 ffmpeg 的端到端（不可用则跳过）。
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createImagePreviewCacheId,
  createImagePreviewFfmpegArgs,
  createImagePreviewService,
  imagePreviewMaxEdge,
} from "../server/imagePreviewService.mjs";
import { resolveImagePreviewSourcePath } from "../server/mediaRoots.mjs";
import { runProcess } from "../server/processRunner.mjs";

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test("预览转码参数：只取第一页、按比例缩到上限内、输出 8-bit RGBA PNG", () => {
  const args = createImagePreviewFfmpegArgs("C:\\lib\\cover.tif", "C:\\cache\\out.png");
  assert.deepEqual(args.slice(0, 2), ["-v", "error"]);
  assert.equal(args[args.indexOf("-i") + 1], "C:\\lib\\cover.tif");
  // 多页 TIFF 只转第一页。
  assert.equal(args[args.indexOf("-frames:v") + 1], "1");
  const filter = args[args.indexOf("-vf") + 1];
  assert.match(filter, new RegExp(`min\\(${imagePreviewMaxEdge},iw\\)`));
  assert.match(filter, new RegExp(`min\\(${imagePreviewMaxEdge},ih\\)`));
  assert.match(filter, /force_original_aspect_ratio=decrease/);
  assert.equal(args[args.indexOf("-pix_fmt") + 1], "rgba");
  assert.ok(args.includes("image2"), "要用 image2 输出");
  assert.equal(args.at(-1), "C:\\cache\\out.png");
});

test("预览缓存键跟着媒体库/相对路径/大小/修改时间走", () => {
  const base = createImagePreviewCacheId("root", "a/cover.tif", 100, 1000);
  assert.match(base, /^[a-f0-9]{64}$/u, "缓存键要能直接当文件名");
  assert.equal(createImagePreviewCacheId("root", "a/cover.tif", 100, 1000), base);
  assert.notEqual(createImagePreviewCacheId("other", "a/cover.tif", 100, 1000), base);
  assert.notEqual(createImagePreviewCacheId("root", "a/cover2.tif", 100, 1000), base);
  assert.notEqual(createImagePreviewCacheId("root", "a/cover.tif", 101, 1000), base, "文件变了要重出");
  assert.notEqual(createImagePreviewCacheId("root", "a/cover.tif", 100, 1001), base, "改过时间要重出");
});

test("转码服务：命中缓存不再跑 ffmpeg，force 才重出，同名并发只跑一次", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "image-preview-"));
  const sourcePath = path.join(directory, "cover.tif");
  await writeFile(sourcePath, "fake-tiff");
  const calls = [];
  const service = createImagePreviewService({
    cacheRoot: path.join(directory, "cache"),
    runProcess: async (command, args) => {
      calls.push({ command, args });
      await writeFile(args.at(-1), "png-bytes");
      return "";
    },
  });
  const previewId = createImagePreviewCacheId("root", "cover.tif", 9, 1);
  try {
    const [first, second] = await Promise.all([
      service.generate({ previewId, sourcePath }),
      service.generate({ previewId, sourcePath }),
    ]);
    assert.equal(calls.length, 1, "并发请求必须合并成一次 ffmpeg");
    assert.equal(calls[0].command, "ffmpeg");
    assert.equal(first.cached, false);
    assert.equal(second.filePath, first.filePath);
    assert.deepEqual(await readFile(first.filePath), Buffer.from("png-bytes"));

    const cached = await service.generate({ previewId, sourcePath });
    assert.equal(cached.cached, true);
    assert.equal(calls.length, 1, "第二次必须命中缓存");

    const forced = await service.generate({ force: true, previewId, sourcePath });
    assert.equal(forced.cached, false);
    assert.equal(calls.length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("预览源解析只放行 TIFF，并拦住越界与无本机路径的媒体库", () => {
  const rootPath = path.join(process.cwd(), "preview-fixture-library");
  const config = { media: { roots: [{ id: "lib-1", label: "Lib", path: rootPath, source: "local" }] } };
  assert.equal(
    resolveImagePreviewSourcePath(config, "lib-1", "behind the scenes/cover.tiff"),
    path.join(rootPath, "behind the scenes", "cover.tiff"),
  );
  // 这些必须继续走 /api/media（浏览器直出），不能从转码入口漏出去。
  assert.throws(() => resolveImagePreviewSourcePath(config, "lib-1", "cover.jpg"), /Unsupported image preview file\./u);
  assert.throws(() => resolveImagePreviewSourcePath(config, "lib-1", "clip.mp4"), /Unsupported image preview file\./u);
  assert.throws(() => resolveImagePreviewSourcePath(config, "lib-1", "../../secret.tif"), /Invalid relative path\./u);
  assert.throws(() => resolveImagePreviewSourcePath(config, "missing", "cover.tif"), /Unknown media root\./u);

  const browserConfig = { media: { roots: [{ id: "lib-2", label: "Browser", path: "browser-root", source: "browser" }] } };
  assert.throws(
    () => resolveImagePreviewSourcePath(browserConfig, "lib-2", "cover.tif"),
    /local absolute path/u,
    "浏览器源的库没配本机路径时不能读盘",
  );
});

test("真 ffmpeg 端到端：TIFF 转出的 PNG 能解码且缩到上限内", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "image-preview-ffmpeg-"));
  const sourcePath = path.join(directory, "wide.tif");
  try {
    await runProcess("ffmpeg", [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", `testsrc=size=${imagePreviewMaxEdge + 1440}x100:rate=1`,
      "-frames:v", "1",
      sourcePath,
    ], { timeoutMs: 30_000 });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    t.skip(`本机 ffmpeg 无法生成测试用的 TIFF：${error.message}`);
    return;
  }

  const service = createImagePreviewService({ cacheRoot: path.join(directory, "cache"), runProcess });
  try {
    const previewId = createImagePreviewCacheId("root", "wide.tif", 1, 1);
    const generated = await service.generate({ previewId, sourcePath });
    const bytes = await readFile(generated.filePath);
    assert.deepEqual(bytes.subarray(0, 8), pngSignature, "输出必须是 PNG");
    assert.ok(bytes.length > 100, `预览图不该是空文件，实际 ${bytes.length} 字节`);

    const probe = await runProcess("ffprobe", [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height",
      "-of", "csv=p=0",
      generated.filePath,
    ], { timeoutMs: 30_000 });
    const [width, height] = probe.trim().split(",").map((value) => Number(value));
    assert.equal(width, imagePreviewMaxEdge, "超宽的图要缩到上限");
    assert.ok(height > 0 && height < 100, `高度要按原比例跟着缩，实际 ${height}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
