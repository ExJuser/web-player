import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createFanartTimelineService } from "../server/fanartTimelineService.mjs";

test("fanartTimelineService reports actionable diagnostic details when media root is missing", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "fanart-root-diag-"));
  const errors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const mediaDir = path.join(tempRoot, "library");
    await mkdir(mediaDir, { recursive: true });
    const service = createFanartTimelineService({
      loadConfig: async () => ({
        media: {
          roots: [
            {
              id: "known-root",
              label: "JAV",
              path: mediaDir,
              source: "local",
            },
          ],
        },
      }),
      getStore: async () => ({}),
      getTools: async () => ({ ffmpeg: true, ffprobe: true }),
    });

    await assert.rejects(
      () => service.query({ rootId: "missing-root", relativePath: "sample/SAMPLE-001.mp4" }),
      (error) => {
        assert.equal(error.code, "UNKNOWN_MEDIA_ROOT");
        assert.equal(error.statusCode, 400);
        assert.match(error.message, /missing-root/u);
        assert.match(error.message, /1 个媒体库/u);
        return true;
      },
    );

    await assert.rejects(
      () => service.start({ rootId: "missing-root", relativePath: "sample/SAMPLE-001.mp4" }),
      (error) => {
        assert.equal(error.code, "UNKNOWN_MEDIA_ROOT");
        assert.equal(error.statusCode, 400);
        assert.match(error.message, /missing-root/u);
        return true;
      },
    );

    assert.equal(errors.length, 2);
    assert.match(errors[0], /\[fanart-timeline\] Unknown media root/u);
    assert.match(errors[0], /missing-root/u);
    assert.match(errors[0], /known-root/u);
  } finally {
    console.error = originalConsoleError;
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("fanartTimelineService trims surrounding whitespace on rootId before resolving", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "fanart-root-trim-"));
  try {
    const movieDir = path.join(tempRoot, "sample");
    await mkdir(path.join(movieDir, "extrafanart"), { recursive: true });
    await writeFile(path.join(movieDir, "SAMPLE-001.mp4"), Buffer.from("fake-mp4"));
    await writeFile(path.join(movieDir, "extrafanart", "1.jpg"), Buffer.from("fake-jpg"));

    const service = createFanartTimelineService({
      loadConfig: async () => ({
        media: {
          roots: [
            {
              id: "known-root",
              label: "JAV",
              path: tempRoot,
              source: "local",
            },
          ],
        },
      }),
      getStore: async () => ({
        getFanartTimelineCache: () => null,
      }),
      getTools: async () => ({ ffmpeg: true, ffprobe: true }),
    });

    const result = await service.query({
      rootId: "  known-root  ",
      relativePath: "sample/SAMPLE-001.mp4",
    });
    assert.equal(result.status, "idle");
    assert.equal(result.fanartCount, 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
