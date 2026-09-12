import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { prepareCastEnhancementShaders } from "../server/casting/castEnhancementShaders.mjs";

test("builds the Anime4K S chain in the documented order and reuses an identical cache", async () => {
  const files = new Map([
    [path.join("project", "assets", "shaders", "anime4k", "Anime4K_Upscale_Denoise_CNN_x2_S.glsl"), "denoise\n"],
    [path.join("project", "assets", "shaders", "anime4k", "Anime4K_Restore_CNN_S.glsl"), "restore\n"],
    [path.join("project", "assets", "shaders", "anime4k", "Anime4K_Upscale_CNN_x2_S.glsl"), "upscale\n"],
  ]);
  const writes = [];
  const renames = [];
  const options = {
    projectRoot: "project",
    cacheRoot: "cache",
    readFileImpl: async (file) => {
      if (!files.has(file)) throw new Error("missing");
      return files.get(file);
    },
    mkdirImpl: async () => undefined,
    writeFileImpl: async (file, content) => { writes.push([file, content]); files.set(file, content); },
    renameImpl: async (from, to) => { renames.push([from, to]); files.set(to, files.get(from)); },
  };
  const first = await prepareCastEnhancementShaders(options);
  const second = await prepareCastEnhancementShaders(options);
  assert.equal(first.anime, path.join("cache", "casting", "shaders", "cast-anime-s.hook"));
  assert.equal(first.general, path.join("project", "assets", "shaders", "cast-general.hook"));
  assert.deepEqual(first, second);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][1], "denoise\n\nrestore\n\nupscale\n");
  assert.equal(renames.length, 1);
});

