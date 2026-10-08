import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const localConfigClient = await importTsModule(new URL("../src/localConfigClient.ts", import.meta.url));

test("normalizeClientLocalConfig adds default optional service configs", () => {
  const result = localConfigClient.normalizeClientLocalConfig({
    mediaRoots: [],
    ffmpeg: { ffmpeg: false, ffprobe: false },
    ai: { configured: false, model: "deepseek-chat" },
  });

  assert.deepEqual(result.lada, { available: false });
  assert.deepEqual(result.casting, { enabled: true, gatewayPort: 3002 });
});

test("normalizeClientLocalConfig preserves existing lada and casting config", () => {
  const result = localConfigClient.normalizeClientLocalConfig({
    mediaRoots: [],
    ffmpeg: { ffmpeg: true, ffprobe: true },
    ai: { configured: true, model: "deepseek-chat" },
    lada: { available: true },
    casting: { enabled: false, gatewayPort: 4010 },
  });

  assert.deepEqual(result.lada, { available: true });
  assert.deepEqual(result.casting, { enabled: false, gatewayPort: 4010 });
});

test("global media library does not auto-scan configured roots on page load", () => {
  assert.equal(
    localConfigClient.shouldAutoScanGlobalMediaLibrary({
      mediaRoots: [{ id: "anime", path: "D:/Anime", source: "local" }],
    }),
    false,
  );
});

test("server file access is available for local roots and browser roots with localPath", () => {
  assert.equal(localConfigClient.supportsServerFileAccess({ source: "local" }), true);
  assert.equal(localConfigClient.supportsServerFileAccess({ source: "browser", localPath: "D:/Anime" }), true);
  assert.equal(localConfigClient.supportsServerFileAccess({ source: "browser" }), false);
  assert.equal(localConfigClient.supportsServerFileAccess(null), false);
});
