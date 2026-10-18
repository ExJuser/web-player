import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createVideoThumbnailFfmpegArgs,
  createVideoThumbnailService,
} from "../server/videoThumbnailService.mjs";

test("video thumbnail ffmpeg args produce a bounded jpeg frame", () => {
  const args = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg");

  assert.deepEqual(args.slice(-4), ["-f", "image2", "-y", "thumbnail.jpg"]);
  assert.ok(args.includes("thumbnail=60,scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2:color=0x050607"));
});

test("playlist thumbnail ffmpeg args use even list dimensions", () => {
  const args = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg", { variant: "playlist" });

  // 目标尺寸必须保持偶数：yuv420p 下 pad 不接受奇数尺寸（历史上的 240x135 让
  // 所有真实影片都报 "Padded dimensions cannot be smaller than input dimensions"）。
  assert.ok(args.includes("thumbnail=60,scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=0x050607"));
  assert.doesNotMatch(args[args.indexOf("-vf") + 1], /format=yuv444p/);
});

test("even thumbnail dimensions pad in the source pixel format", () => {
  const standard = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg");
  const playlist = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg", { variant: "playlist" });
  const resume = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg", { seekTime: 10, variant: "resume" });

  assert.doesNotMatch(standard[standard.indexOf("-vf") + 1], /format=yuv444p/);
  assert.doesNotMatch(playlist[playlist.indexOf("-vf") + 1], /format=yuv444p/);
  assert.doesNotMatch(resume[resume.indexOf("-vf") + 1], /format=yuv444p/);
});

test("resume thumbnail ffmpeg args seek to the playback position without representative-frame sampling", () => {
  const args = createVideoThumbnailFfmpegArgs("source.mp4", "thumbnail.jpg", { seekTime: 143.25, variant: "resume" });
  const filter = args[args.indexOf("-vf") + 1];

  assert.equal(args[args.indexOf("-ss") + 1], "143.25");
  assert.ok(filter.includes("scale=960:540:force_original_aspect_ratio=decrease"));
  assert.doesNotMatch(filter, /thumbnail=/u);
});

test("video thumbnail service dedupes cache ids and serializes ffmpeg jobs", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "web-player-thumbnails-"));
  let activeProcesses = 0;
  let maximumActiveProcesses = 0;
  const calls = [];
  const runProcess = async (command, args) => {
    activeProcesses += 1;
    maximumActiveProcesses = Math.max(maximumActiveProcesses, activeProcesses);
    calls.push({ command, args });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await writeFile(args.at(-1), `thumbnail-${calls.length}`);
    activeProcesses -= 1;
  };

  try {
    const service = createVideoThumbnailService({ cacheRoot, runProcess, maxConcurrency: 1 });
    const first = service.generate({ thumbnailId: "first", sourcePath: "first.mp4" });
    const duplicate = service.generate({ thumbnailId: "first", sourcePath: "first.mp4" });
    const second = service.generate({ thumbnailId: "second", sourcePath: "second.mp4" });

    assert.equal(first, duplicate);
    assert.equal(service.getStatus("first"), "rendering");
    assert.equal(service.getStatus("second"), "queued");
    assert.deepEqual(service.getStats(), { queued: 1, rendering: 1, concurrency: 1 });
    const [firstResult, duplicateResult, secondResult] = await Promise.all([first, duplicate, second]);
    assert.deepEqual(firstResult, duplicateResult);
    assert.equal(firstResult.cached, false);
    assert.equal(secondResult.cached, false);
    assert.equal(calls.length, 2);
    assert.equal(maximumActiveProcesses, 1);
    assert.equal(calls[0].command, "ffmpeg");
    assert.equal(await readFile(firstResult.filePath, "utf8"), "thumbnail-1");
    assert.equal(service.getStatus("first"), null);
    assert.deepEqual(service.getStats(), { queued: 0, rendering: 0, concurrency: 1 });

    const cachedResult = await service.generate({ thumbnailId: "first", sourcePath: "first.mp4" });
    assert.equal(cachedResult.cached, true);
    assert.equal(calls.length, 2);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("failed thumbnail job clears its queue state", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "web-player-thumbnail-failure-"));
  try {
    const service = createVideoThumbnailService({
      cacheRoot,
      runProcess: async () => { throw new Error("ffmpeg exploded"); },
    });

    await assert.rejects(
      () => service.generate({ thumbnailId: "broken", sourcePath: "broken.mp4" }),
      /ffmpeg exploded/u,
    );
    assert.equal(service.getStatus("broken"), null);
    assert.deepEqual(service.getStats(), { queued: 0, rendering: 0, concurrency: 1 });
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test("resume thumbnail generation replaces the stable cached frame", async () => {
  const cacheRoot = await mkdtemp(path.join(tmpdir(), "web-player-resume-thumbnail-"));
  let callCount = 0;
  const runProcess = async (_command, args) => {
    callCount += 1;
    await writeFile(args.at(-1), `resume-${callCount}`);
  };

  try {
    const service = createVideoThumbnailService({ cacheRoot, runProcess });
    await service.generate({ force: true, seekTime: 10, thumbnailId: "resume", sourcePath: "video.mp4", variant: "resume" });
    const result = await service.generate({ force: true, seekTime: 20, thumbnailId: "resume", sourcePath: "video.mp4", variant: "resume" });

    assert.equal(callCount, 2);
    assert.equal(result.cached, false);
    assert.equal(await readFile(result.filePath, "utf8"), "resume-2");
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});
