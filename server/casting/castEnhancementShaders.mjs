import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const animeShaderFiles = [
  "Anime4K_Upscale_Denoise_CNN_x2_S.glsl",
  "Anime4K_Restore_CNN_S.glsl",
  "Anime4K_Upscale_CNN_x2_S.glsl",
];

export async function prepareCastEnhancementShaders({
  projectRoot,
  cacheRoot,
  readFileImpl = readFile,
  mkdirImpl = mkdir,
  writeFileImpl = writeFile,
  renameImpl = rename,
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
  return {
    general: path.join(assetRoot, "cast-general.hook"),
    anime: animePath,
  };
}

