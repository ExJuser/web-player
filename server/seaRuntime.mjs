// 打包 exe 时的内嵌资源读取：dist 直接从 SEA 资源表按需取（不落盘），
// 着色器仍解压到 exe 同级的 `assets/shaders`，因为投屏增强按 `<projectRoot>/assets/shaders` 读取。
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getAsset, getRawAsset } from "node:sea";

import { createEmbeddedStaticSite } from "./staticSite.mjs";

export function readSeaRuntimeManifest() {
  // Node 24 的 `getAsset` 在未指定编码时返回 ArrayBuffer（不是字符串），
  // 直接 JSON.parse 会被隐式转成 "[object ArrayBuffer]"。
  const asset = getAsset("runtime-manifest.json");
  const text = typeof asset === "string" ? asset : Buffer.from(asset).toString("utf8");
  return JSON.parse(text);
}

function resolveInside(root, relativePath) {
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new Error(`内嵌资源路径越界：${relativePath}`);
  }
  return target;
}

export function createSeaStaticSite(manifest, { getRawAssetImpl = getRawAsset } = {}) {
  const files = new Map();
  for (const file of manifest.staticFiles) {
    let cached = null;
    files.set(file.path, {
      size: file.size,
      read() {
        cached ??= Buffer.from(getRawAssetImpl(`dist/${file.path}`));
        return cached;
      },
    });
  }
  return createEmbeddedStaticSite({ buildId: manifest.buildId, files });
}

async function fileExists(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * 把 SEA 内嵌的着色器解压到 `<projectRoot>/assets/shaders`。
 * 用 buildId 做标记：同一次构建只写一次，升级 exe 后自动覆盖成新版本。
 */
export async function ensureSeaShaderAssets(manifest, { projectRoot, getRawAssetImpl = getRawAsset } = {}) {
  const shaderRoot = path.join(projectRoot, "assets", "shaders");
  const markerPath = path.join(projectRoot, ".local-web-player-data", "runtime-shaders.json");

  let marker = null;
  try {
    marker = JSON.parse(await readFile(markerPath, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }

  if (marker?.buildId !== manifest.buildId) {
    for (const file of manifest.shaderFiles) {
      const target = resolveInside(shaderRoot, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, Buffer.from(getRawAssetImpl(`assets/shaders/${file.path}`)));
    }
    await mkdir(path.dirname(markerPath), { recursive: true });
    await writeFile(markerPath, `${JSON.stringify({ buildId: manifest.buildId })}\n`, "utf8");
  }

  // 着色器目录是投屏增强的硬依赖：缺文件时 ffmpeg 会静默不出增强效果。
  // 这里只确认入口文件存在，避免启动阶段把每个文件再 stat 一遍。
  if (!(await fileExists(path.join(shaderRoot, "cast-general.hook")))) {
    throw new Error(`着色器解压不完整：${path.join(shaderRoot, "cast-general.hook")}`);
  }
  return shaderRoot;
}
