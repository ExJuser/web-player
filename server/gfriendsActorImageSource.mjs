/**
 * Gfriends 开源官图库（github.com/gfriends/gfriends）的本地缓存源。
 *
 * 定位是「第二图源」：Amane 只给一张头图的演员，靠这个库补近期宣发照。
 * 索引是一个 `Filetree.json`（片商目录 → 演员名 → 文件清单），图片在同一个仓库里，
 * 所以整条链路只有两个 GET：一次拉索引、一次拉选中的那张图，都在服务端完成并落盘。
 *
 * 设计约束：
 * - 不把 GitHub 地址交给浏览器：客户端只拿 `id`，取图走本机 `/api/player-data/...`；
 * - `id` 是相对路径的 base64url 编码，解码后必须仍然落在 `Content/` 下，避免被当成任意 URL 代理；
 * - 索引和图片都允许失败：拿不到就返回空列表/旧缓存，演员封面的主链路（Amane + 本地上传）不受影响；
 * - fetch / now 可注入，测试不联网。
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const gfriendsRepositoryRawUrl = "https://raw.githubusercontent.com/gfriends/gfriends/master";
export const gfriendsIndexUrl = `${gfriendsRepositoryRawUrl}/Filetree.json`;
export const defaultGfriendsIndexTtlMs = 24 * 60 * 60 * 1000;
const maxGfriendsImageBytes = 12 * 1024 * 1024;
const indexFileName = "filetree.json";
const indexMetaFileName = "filetree.meta.json";

/**
 * 演员显示名/别名的归一化口径：Gfriends 的目录名是全名（多为日文原名），
 * 本库的显示名可能是中文译名，所以只能做"去空白 + 大小写/宽度归一"，
 * 匹配不上就是没图，不做拼音或翻译猜测。
 */
export function normalizeGfriendsActorKey(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, "");
}

function isSafeRelativePath(value) {
  const raw = String(value ?? "");
  if (!raw || raw.includes("\\") || raw.includes("\0")) return false;
  if (!raw.startsWith("Content/")) return false;
  return raw.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

export function encodeGfriendsImageId(relativePath) {
  return Buffer.from(String(relativePath ?? ""), "utf8").toString("base64url");
}

export function decodeGfriendsImageId(id) {
  const raw = String(id ?? "").trim();
  if (!raw) return "";
  const decoded = Buffer.from(raw, "base64url").toString("utf8");
  return isSafeRelativePath(decoded) ? decoded : "";
}

/**
 * 把 `Filetree.json` 摊平成 { 演员名, 相对路径, 时间 }。
 *
 * 仓库的目录层级是 `Content/<片商>/<演员>/<文件>`，但片商下面也可能再分层，
 * 所以演员名统一取"文件名前一段"，不假设固定深度。
 */
export function flattenGfriendsFiletree(tree) {
  const entries = [];
  const walk = (node, trail) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        const file = typeof item === "string" ? item : item?.File ?? item?.file;
        if (typeof file !== "string" || !file) continue;
        const relativePath = [...trail, file].join("/");
        if (!isSafeRelativePath(relativePath)) continue;
        const time = String((typeof item === "object" && (item?.Time ?? item?.time)) ?? "");
        entries.push({ name: trail.at(-1) ?? "", relativePath, time });
      }
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) walk(value, [...trail, key]);
    }
  };
  walk(tree, []);
  return entries;
}

export function createGfriendsActorImageSource({
  cacheRoot,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  indexTtlMs = defaultGfriendsIndexTtlMs,
  indexUrl = gfriendsIndexUrl,
  imageBaseUrl = gfriendsRepositoryRawUrl,
} = {}) {
  if (!cacheRoot) throw new Error("gfriends actor image source requires a cache root.");
  if (typeof fetchImpl !== "function") throw new Error("gfriends actor image source requires fetch.");

  let indexPromise = null;
  let indexEntries = null;
  let indexLoadedAt = 0;

  const indexCachePath = path.join(cacheRoot, indexFileName);
  const indexMetaPath = path.join(cacheRoot, indexMetaFileName);
  const imageCachePath = (id) => path.join(cacheRoot, `img-${createHash("sha1").update(id).digest("hex")}.blob`);
  const imageTypePath = (id) => `${imageCachePath(id)}.type`;

  const readCachedIndex = async () => {
    try {
      const [raw, metaRaw] = await Promise.all([
        readFile(indexCachePath, "utf8"),
        readFile(indexMetaPath, "utf8").catch(() => ""),
      ]);
      const meta = metaRaw ? JSON.parse(metaRaw) : null;
      return { entries: JSON.parse(raw), fetchedAt: Number(meta?.fetchedAt) || 0 };
    } catch {
      return null;
    }
  };

  const writeCachedIndex = async (entries) => {
    await mkdir(cacheRoot, { recursive: true });
    const temporaryPath = `${indexCachePath}.${process.pid}.tmp`;
    try {
      await writeFile(temporaryPath, JSON.stringify(entries), "utf8");
      await rename(temporaryPath, indexCachePath);
      await writeFile(indexMetaPath, JSON.stringify({ fetchedAt: now() }), "utf8");
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  /** 索引按 TTL 复用；过期后拉取失败也要退回旧索引，而不是让整个图源空掉。 */
  const loadIndex = async ({ force = false } = {}) => {
    if (!force && indexEntries && now() - indexLoadedAt < indexTtlMs) return indexEntries;
    if (!force && indexPromise) return indexPromise;
    const cached = await readCachedIndex();
    if (!force && cached?.entries?.length && now() - cached.fetchedAt < indexTtlMs) {
      indexEntries = cached.entries;
      indexLoadedAt = cached.fetchedAt;
      return indexEntries;
    }
    indexPromise = (async () => {
      try {
        const response = await fetchImpl(indexUrl, { headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error(`gfriends 索引返回 HTTP ${response.status}。`);
        const entries = flattenGfriendsFiletree(await response.json());
        await writeCachedIndex(entries);
        indexEntries = entries;
        indexLoadedAt = now();
        return entries;
      } catch {
        if (cached?.entries?.length) {
          indexEntries = cached.entries;
          indexLoadedAt = cached.fetchedAt;
          return indexEntries;
        }
        return [];
      }
    })();
    try {
      return await indexPromise;
    } finally {
      indexPromise = null;
    }
  };

  /**
   * 按演员名 + 别名找官图。
   *
   * 同一演员跨片商/移籍常有 2~8 张不同时期的图，按索引里的时间倒序排（新的在前），
   * 前端因此可以"先看最新的那张"。
   */
  const listCandidates = async ({ name, aliases = [] } = {}) => {
    const keys = new Set(
      [name, ...aliases].map(normalizeGfriendsActorKey).filter(Boolean),
    );
    if (!keys.size) return [];
    const entries = await loadIndex();
    return entries
      .filter((entry) => keys.has(normalizeGfriendsActorKey(entry.name)))
      .sort((left, right) => String(right.time).localeCompare(String(left.time)))
      .map((entry) => ({
        id: encodeGfriendsImageId(entry.relativePath),
        label: String(entry.name ?? ""),
        time: String(entry.time ?? ""),
      }));
  };

  /** 取候选图本体：落盘缓存，二次请求不再回源。 */
  const loadImage = async (id) => {
    const relativePath = decodeGfriendsImageId(id);
    if (!relativePath) return null;
    const blobPath = imageCachePath(id);
    try {
      const buffer = await readFile(blobPath);
      if (buffer.length) {
        const contentType = (await readFile(imageTypePath(id), "utf8").catch(() => "")).trim() || "image/jpeg";
        return { buffer, contentType };
      }
    } catch {
      // 未缓存，往下回源。
    }
    try {
      const url = `${imageBaseUrl}/${relativePath.split("/").map(encodeURIComponent).join("/")}`;
      const response = await fetchImpl(url, { headers: { Accept: "image/*" } });
      if (!response.ok) return null;
      const contentType = String(response.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!contentType.startsWith("image/")) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length || buffer.length > maxGfriendsImageBytes) return null;
      await mkdir(cacheRoot, { recursive: true });
      await writeFile(blobPath, buffer);
      await writeFile(imageTypePath(id), contentType, "utf8");
      return { buffer, contentType };
    } catch {
      return null;
    }
  };

  return {
    loadIndex,
    listCandidates,
    loadImage,
    cachePath: imageCachePath,
  };
}
