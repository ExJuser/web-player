/**
 * Amane 演员头像的本地缓存。
 *
 * 客户端只认 `<img src="/api/player-data/actor-images/<id>">`，真正的外部图片由
 * Amane 的资源代理下载后落到 `.local-web-player-data/amane-actor-covers/`：
 * - Amane 关掉/断网时演员封面仍能显示；
 * - 同一个头像不会每次打开演员视图都重新回源；
 * - 不把外部 URL 或 token 暴露给浏览器。
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const maxAmaneActorImageBytes = 12 * 1024 * 1024;
const negativeCacheTtlMs = 10 * 60 * 1000;
const defaultImageTtlMs = 30 * 24 * 60 * 60 * 1000;
const contentTypeFileExtension = ".type";

function isValidActorId(actorId) {
  return Number.isInteger(actorId) && actorId > 0;
}

export function createAmaneActorImageService({
  client,
  cacheRoot,
  now = Date.now,
  negativeTtlMs: negativeTtl = negativeCacheTtlMs,
  imageTtlMs = defaultImageTtlMs,
} = {}) {
  if (!client) throw new Error("amane actor image service requires a client.");
  if (!cacheRoot) throw new Error("amane actor image service requires a cache root.");
  const inFlight = new Map();
  const negativeUntil = new Map();

  const blobPath = (actorId) => path.join(cacheRoot, `${actorId}.blob`);
  const typePath = (actorId) => path.join(cacheRoot, `${actorId}${contentTypeFileExtension}`);

  const readCached = async (actorId) => {
    try {
      const info = await stat(blobPath(actorId));
      const buffer = await readFile(blobPath(actorId));
      if (!buffer.length) return null;
      const contentType = (await readFile(typePath(actorId), "utf8").catch(() => "")).trim() || "image/jpeg";
      return {
        buffer,
        contentType,
        cached: true,
        stale: now() - Number(info.mtimeMs) > imageTtlMs,
      };
    } catch {
      return null;
    }
  };

  const writeCached = async (actorId, image) => {
    await mkdir(cacheRoot, { recursive: true });
    const temporaryPath = path.join(cacheRoot, `.${actorId}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporaryPath, image.buffer);
      await rename(temporaryPath, blobPath(actorId));
      await writeFile(typePath(actorId), image.contentType, "utf8");
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  const load = async (actorId) => {
    if (!isValidActorId(actorId)) return null;
    const cached = await readCached(actorId);
    if (cached && !cached.stale) return cached;
    const negative = negativeUntil.get(actorId);
    if (negative && now() < negative) return cached ?? null;
    if (inFlight.has(actorId)) return inFlight.get(actorId);

    const promise = (async () => {
      try {
        const image = await client.fetchActorImage(actorId);
        if (!image?.buffer?.length) {
          negativeUntil.set(actorId, now() + negativeTtl);
          return cached ?? null;
        }
        if (!String(image.contentType ?? "").startsWith("image/") || image.buffer.length > maxAmaneActorImageBytes) {
          negativeUntil.set(actorId, now() + negativeTtl);
          return cached ?? null;
        }
        await writeCached(actorId, image);
        negativeUntil.delete(actorId);
        return { buffer: image.buffer, contentType: image.contentType, cached: false, stale: false };
      } catch (error) {
        // 已有旧图时宁可继续用旧图，也不要因为 Amane 暂时连不上让封面全空。
        if (cached) {
          negativeUntil.set(actorId, now() + negativeTtl);
          return cached;
        }
        // 失败也记一个短负缓存：479 位没头像的演员不该每刷新一次页面都去问 Amane。
        negativeUntil.set(actorId, now() + negativeTtl);
        throw error;
      }
    })();
    inFlight.set(actorId, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(actorId);
    }
  };

  return {
    load,
    cachePath: blobPath,
  };
}
