/**
 * Amane 演员头像的本地缓存。
 *
 * 客户端只认 `<img src="/api/player-data/actor-images/<id>">`，真正的外部图片由
 * Amane 的资源代理下载后落到 `.local-web-player-data/amane-actor-covers/`：
 * - Amane 关掉/断网时演员封面仍能显示；
 * - 同一个头像不会每次打开演员视图都重新回源；
 * - 不把外部 URL 或 token 暴露给浏览器。
 *
 * Amane 的 `image_urls` 往往是多张（不同时期的宣发照）。主图缓存 key 仍是
 * `<actorId>`，候选图用 `<actorId>.c<index>`：同一演员的不同候选各自独立落盘，
 * 既不会互相覆盖，也不会因为多存几张大图而让主图那条链路变慢。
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

function isValidCandidateIndex(index) {
  return Number.isInteger(index) && index >= 0;
}

/** 候选图的缓存 key：与主图的 `<actorId>` 并存且不会撞名。 */
export function createAmaneActorImageCacheKey(actorId, index = null) {
  return isValidCandidateIndex(index) ? `${actorId}.c${index}` : String(actorId);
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

  const blobPath = (cacheKey) => path.join(cacheRoot, `${cacheKey}.blob`);
  const typePath = (cacheKey) => path.join(cacheRoot, `${cacheKey}${contentTypeFileExtension}`);

  const readCached = async (cacheKey) => {
    try {
      const info = await stat(blobPath(cacheKey));
      const buffer = await readFile(blobPath(cacheKey));
      if (!buffer.length) return null;
      const contentType = (await readFile(typePath(cacheKey), "utf8").catch(() => "")).trim() || "image/jpeg";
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

  const writeCached = async (cacheKey, image) => {
    await mkdir(cacheRoot, { recursive: true });
    const temporaryPath = path.join(cacheRoot, `.${cacheKey}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporaryPath, image.buffer);
      await rename(temporaryPath, blobPath(cacheKey));
      await writeFile(typePath(cacheKey), image.contentType, "utf8");
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  /**
   * 主图与候选图共用的一套取图流程：磁盘缓存 → 负缓存 → 同 key 合并。
   * 这里只认字符串 key，具体取哪张图由调用方的 `loader` 决定。
   */
  const loadWithKey = async (cacheKey, loader) => {
    const cached = await readCached(cacheKey);
    if (cached && !cached.stale) return cached;
    const negative = negativeUntil.get(cacheKey);
    if (negative && now() < negative) return cached ?? null;
    if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

    const promise = (async () => {
      try {
        const image = await loader();
        if (!image?.buffer?.length) {
          negativeUntil.set(cacheKey, now() + negativeTtl);
          return cached ?? null;
        }
        if (!String(image.contentType ?? "").startsWith("image/") || image.buffer.length > maxAmaneActorImageBytes) {
          negativeUntil.set(cacheKey, now() + negativeTtl);
          return cached ?? null;
        }
        await writeCached(cacheKey, image);
        negativeUntil.delete(cacheKey);
        return { buffer: image.buffer, contentType: image.contentType, cached: false, stale: false };
      } catch (error) {
        // 已有旧图时宁可继续用旧图，也不要因为 Amane 暂时连不上让封面全空。
        if (cached) {
          negativeUntil.set(cacheKey, now() + negativeTtl);
          return cached;
        }
        // 失败也记一个短负缓存：479 位没头像的演员不该每刷新一次页面都去问 Amane。
        negativeUntil.set(cacheKey, now() + negativeTtl);
        throw error;
      }
    })();
    inFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(cacheKey);
    }
  };

  const load = async (actorId) => {
    if (!isValidActorId(actorId)) return null;
    return loadWithKey(createAmaneActorImageCacheKey(actorId), () => client.fetchActorImage(actorId));
  };

  /** 按候选下标取图：下标来自 `listCandidates`，与 `image_urls` 原始下标一致。 */
  const loadCandidate = async (actorId, index) => {
    if (!isValidActorId(actorId) || !isValidCandidateIndex(index)) return null;
    return loadWithKey(
      createAmaneActorImageCacheKey(actorId, index),
      () => client.fetchActorImage(actorId, { index }),
    );
  };

  /**
   * 这位演员在 Amane 上共有哪些可选图（原始下标）。
   *
   * 只回下标不回 URL：前端拼出来的永远是本机代理地址，外部地址留在服务端。
   * 客户端没有候选接口时按"只有主图"处理，避免旧客户端/旧服务端混跑时抛错。
   */
  const listCandidates = async (actorId) => {
    if (!isValidActorId(actorId)) return [];
    if (typeof client.listActorImageCandidateIndexes !== "function") return [];
    try {
      const indexes = await client.listActorImageCandidateIndexes(actorId);
      return Array.isArray(indexes) ? indexes.filter(isValidCandidateIndex) : [];
    } catch {
      return [];
    }
  };

  return {
    load,
    loadCandidate,
    listCandidates,
    cachePath: (actorId, index = null) => blobPath(createAmaneActorImageCacheKey(actorId, index)),
  };
}
