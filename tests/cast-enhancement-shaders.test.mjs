import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { prepareCastEnhancementShaders } from "../server/casting/castEnhancementShaders.mjs";

test("builds the Anime4K S chain in the documented order and reuses an identical cache", async () => {
  const files = new Map([
    [path.join("project", "assets", "shaders", "anime4k", "Anime4K_Denoise_Bilateral_Mode.glsl"), "denoise\n"],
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
  assert.deepEqual(first.shaderCache, {
    general: path.join("cache", "casting", "shaders", "cast-general.cache"),
    anime: path.join("cache", "casting", "shaders", "cast-anime.cache"),
  });
  assert.deepEqual(first, second);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][1], "denoise\n\nrestore\n\nupscale\n");
  assert.equal(renames.length, 1);
});

test("reclaims the oldest shader cache entries and never the shader files themselves", async () => {
  const generatedRoot = path.join("cache", "casting", "shaders");
  const mtimes = new Map([
    [path.join(generatedRoot, "cast-general.cache0001"), 1],
    [path.join(generatedRoot, "cast-general.cache0002"), 2],
    [path.join(generatedRoot, "cast-general.cache0003"), 3],
    [path.join(generatedRoot, "cast-anime-s.hook"), 9],
    [path.join(generatedRoot, "cast-general.hook"), 9],
  ]);
  const removed = [];
  await prepareCastEnhancementShaders({
    projectRoot: "project",
    cacheRoot: "cache",
    readFileImpl: async (file) => (file.endsWith(".glsl") ? "shader\n" : ""),
    mkdirImpl: async () => undefined,
    writeFileImpl: async () => undefined,
    renameImpl: async () => undefined,
    cacheEntryLimit: 1,
    readdirImpl: async () => [...mtimes.keys()].map((file) => path.basename(file)),
    statImpl: async (file) => ({ mtimeMs: mtimes.get(file) }),
    rmImpl: async (file) => { removed.push(path.basename(file)); },
  });
  // 只回收超出上限的最旧缓存条目；`.hook` 本体不是缓存条目，绝不能删。
  assert.deepEqual(removed.sort(), ["cast-general.cache0001", "cast-general.cache0002"]);
});

test("the general profile ships the AMD RCAS hook instead of a hand-written sharpener", async () => {
  const source = await readFile(new URL("../assets/shaders/cast-general.hook", import.meta.url), "utf8");
  // 钩子点与触发条件必须和在产链路口径一致：MAIN 是放大前的非线性 RGB，且只在放大时执行。
  assert.match(source, /^\/\/!DESC Cast-General-RCAS$/m);
  assert.match(source, /^\/\/!HOOK MAIN$/m);
  assert.match(source, /^\/\/!BIND HOOKED$/m);
  assert.match(source, /^\/\/!WHEN OUTPUT\.w HOOKED\.w >$/m);
  // 上游算法常量照抄，改了就不再是"受限的对比度自适应锐化"。
  assert.match(source, /^#define CAST_RCAS_LIMIT \(0\.25 - \(1\.0 \/ 16\.0\)\)$/m);
  assert.match(source, /FsrRcasF/);
  const sharpness = Number(/^#define CAST_RCAS_SHARPNESS ([\d.]+)$/m.exec(source)?.[1]);
  assert.ok(Number.isFinite(sharpness), "必须保留可标定的 CAST_RCAS_SHARPNESS");
  assert.ok(sharpness >= 0 && sharpness <= 2, "标定值应落在 0（AMD 最强）到 2 档之间");
});

test("third-party notices and the vendored licence cover the FidelityFX RCAS port", async () => {
  const notices = await readFile(new URL("../assets/shaders/THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
  const license = await readFile(new URL("../assets/shaders/fsr1/LICENSE", import.meta.url), "utf8");
  assert.match(notices, /AMD FidelityFX Super Resolution 1/);
  assert.match(notices, /ffx_fsr1\.h/);
  assert.match(license, /Advanced Micro Devices/);
  assert.match(license, /Permission is hereby granted/);
});
