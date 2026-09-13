import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const animeShaderFiles = [
  "Anime4K_Denoise_Bilateral_Mode.glsl",
  "Anime4K_Restore_CNN_S.glsl",
  "Anime4K_Upscale_CNN_x2_S.glsl",
];

/**
 * libplacebo 的文件缓存不写进 `shader_cache` 指定的那一个文件，而是把每个编译产物
 * 写成 `<指定路径><16 位签名>` 的兄弟文件。每个来源尺寸/目标尺寸/着色器版本的组合
 * 都会新增一个条目，长期使用会一直涨，所以按前缀限量回收最旧的那些。
 * 删掉仍在用的条目最多让下一次投屏重新编译一遍，不会失败。
 */
export const castShaderCacheEntryLimit = 64;

async function pruneShaderCacheEntries({
  directory,
  entryPrefix,
  limit,
  readdirImpl,
  statImpl,
  rmImpl,
}) {
  const names = await readdirImpl(directory).catch(() => []);
  const entries = names.filter((name) => name.startsWith(entryPrefix));
  if (entries.length <= limit) return 0;
  const described = await Promise.all(entries.map(async (name) => {
    const filePath = path.join(directory, name);
    const info = await statImpl(filePath).catch(() => null);
    return info ? { filePath, mtimeMs: info.mtimeMs } : null;
  }));
  const sorted = described.filter(Boolean).sort((left, right) => left.mtimeMs - right.mtimeMs);
  const stale = sorted.slice(0, sorted.length - limit);
  await Promise.all(stale.map((entry) => rmImpl(entry.filePath, { force: true }).catch(() => undefined)));
  return stale.length;
}

export async function prepareCastEnhancementShaders({
  projectRoot,
  cacheRoot,
  readFileImpl = readFile,
  mkdirImpl = mkdir,
  writeFileImpl = writeFile,
  renameImpl = rename,
  readdirImpl = readdir,
  statImpl = stat,
  rmImpl = rm,
  cacheEntryLimit = castShaderCacheEntryLimit,
} = {}) {
  const assetRoot = path.join(projectRoot, "assets", "shaders");
  const animeRoot = path.join(assetRoot, "anime4k");
  const generatedRoot = path.join(cacheRoot, "casting", "shaders");
  const animePath = path.join(generatedRoot, "cast-anime-s.hook");
  const parts = await Promise.all(animeShaderFiles.map((file) => readFileImpl(path.join(animeRoot, file), "utf8")));
  const content = parts.map((part) => part.trimEnd()).join("\n\n") + "\n";
  const current = await readFileImpl(animePath, "utf8").catch(() => null);
  if (current !== content) {
    await mkdirImpl(generatedRoot, { recursive: true });
    const temporaryPath = `${animePath}.${process.pid}.part`;
    await writeFileImpl(temporaryPath, content, "utf8");
    await renameImpl(temporaryPath, animePath);
  }
  // 编译缓存必须和着色器放在同一个已存在的目录里：目录不存在时 libplacebo 会静默放弃
  // 缓存（不影响出画，只是每次投屏/跳转都要重新编译一遍着色器）。
  await mkdirImpl(generatedRoot, { recursive: true });
  const shaderCache = {
    general: path.join(generatedRoot, "cast-general.cache"),
    anime: path.join(generatedRoot, "cast-anime.cache"),
  };
  for (const cachePath of Object.values(shaderCache)) {
    await pruneShaderCacheEntries({
      directory: generatedRoot,
      entryPrefix: path.basename(cachePath),
      limit: cacheEntryLimit,
      readdirImpl,
      statImpl,
      rmImpl,
    });
  }
  return {
    general: path.join(assetRoot, "cast-general.hook"),
    anime: animePath,
    // ffmpeg 的 `shader_cache` 要的是文件而不是目录。缓存按着色器内容与 pass 参数做键，
    // 所以改了着色器只会让旧条目落空重新编译，不需要为了正确性手动清理。
    shaderCache,
  };
}
