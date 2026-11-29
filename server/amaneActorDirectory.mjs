/**
 * 从 Amane 拉取演员目录（性别 / 身高 / 三围等），供本应用的演员档案补全字段。
 *
 * 只读、只映射需要的字段：Amane 的演员列表带 raw / field_sources 等大字段，
 * 整包下发会让每次启动多传几百 KB。缓存放在进程内，刷新由用户在演员视图显式触发。
 */

import { normalizeActorProfileMetadata } from "../shared/actorProfileMetadata.mjs";

export const amaneActorDirectoryTtlMs = 5 * 60 * 1000;
const maxAmaneActorsPerPage = 200;
const maxAmaneActorPages = 100;
const maxActorNameLength = 160;
const maxActorAliasCount = 30;

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text && text.length <= maxLength ? text : "";
}

/** 把 Amane 的 ActorResponse 压成本应用需要的字段；缺字段保持为空，不编造。 */
export function mapAmaneActorRecord(actor) {
  if (!actor || typeof actor !== "object") return null;
  const name = cleanText(actor.name, maxActorNameLength);
  if (!name) return null;
  const metadata = normalizeActorProfileMetadata({
    ...actor,
    amaneActorId: actor.id,
  });
  const aliases = Array.isArray(actor.aliases)
    ? Array.from(new Set(
      actor.aliases
        .map((alias) => cleanText(alias, maxActorNameLength))
        .filter((alias) => alias && alias !== name),
    )).slice(0, maxActorAliasCount)
    : [];
  return {
    amaneId: Number(actor.id) || 0,
    name,
    aliases,
    gender: metadata.gender ?? "unknown",
    height: metadata.height ?? null,
    bust: metadata.bust ?? null,
    waist: metadata.waist ?? null,
    hip: metadata.hip ?? null,
    cup: metadata.cup ?? null,
    birthday: metadata.birthday ?? null,
    birthplace: metadata.birthplace ?? null,
    hasImage: Array.isArray(actor.image_urls) && actor.image_urls.some((url) => typeof url === "string" && url.trim()),
    updatedAt: typeof actor.updated_at === "string" ? actor.updated_at : null,
  };
}

/**
 * 目录加载器：同一次请求内只跑一趟，5 分钟内的重复请求直接吃缓存。
 * 刷新失败时如果手里有旧快照，返回旧数据并带 `stale`，不要让演员视图瞬间退回无性别状态。
 */
export function createAmaneActorDirectoryLoader({
  client,
  ttlMs = amaneActorDirectoryTtlMs,
  now = Date.now,
} = {}) {
  if (!client) throw new Error("amane actor directory loader requires a client.");
  let cache = null;
  let inFlight = null;

  const fetchAll = async () => {
    const items = [];
    for (let page = 0; page < maxAmaneActorPages; page += 1) {
      const result = await client.listActors({ limit: maxAmaneActorsPerPage, offset: page * maxAmaneActorsPerPage });
      const pageItems = Array.isArray(result?.items) ? result.items : [];
      for (const actor of pageItems) {
        const record = mapAmaneActorRecord(actor);
        if (record) items.push(record);
      }
      const total = Number(result?.total);
      if (pageItems.length < maxAmaneActorsPerPage) break;
      if (Number.isFinite(total) && (page + 1) * maxAmaneActorsPerPage >= total) break;
    }
    return items;
  };

  const load = async ({ force = false } = {}) => {
    if (!force && cache && now() - cache.fetchedAt < ttlMs) {
      return { ...cache, stale: false, warning: "" };
    }
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const items = await fetchAll();
        cache = { fetchedAt: now(), items };
        return { ...cache, stale: false, warning: "" };
      } catch (error) {
        if (cache) {
          return {
            ...cache,
            stale: true,
            warning: `读取 Amane 演员资料失败，暂时使用上次同步的数据：${error instanceof Error ? error.message : String(error)}`,
          };
        }
        throw error;
      }
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };

  return {
    load,
    peek: () => cache,
  };
}

export const amaneActorProfileTtlMs = 10 * 60 * 1000;
const maxOverviewLength = 4000;
const maxTaglineLength = 160;
const maxActorProfileCacheEntries = 400;

/**
 * 演员的人物简介（Amane 的 `overview` / `tagline` / 来源站链接）。
 *
 * 列表接口不填简介（文档写明只填卡片字段），所以只能按 id 拉详情；633 位演员全量拉
 * 是 633 次请求、且九成简介不会被打开看。这里只做按需拉取 + 进程内 TTL 缓存。
 */
export function mapAmaneActorProfile(actor) {
  if (!actor || typeof actor !== "object") return null;
  const name = cleanText(actor.name, maxActorNameLength);
  if (!name) return null;
  const overview = typeof actor.overview === "string" ? actor.overview.trim().slice(0, maxOverviewLength) : "";
  const tagline = cleanText(actor.tagline, maxTaglineLength);
  const sourceUrls = {};
  if (actor.source_urls && typeof actor.source_urls === "object" && !Array.isArray(actor.source_urls)) {
    for (const [provider, url] of Object.entries(actor.source_urls)) {
      const text = typeof url === "string" ? url.trim() : "";
      // 只放行 http(s)，避免把 javascript: 之类的内容原样交给前端渲染成链接。
      if (text && /^https?:\/\//iu.test(text)) sourceUrls[provider] = text;
    }
  }
  return {
    amaneId: Number(actor.id) || 0,
    name,
    overview,
    tagline,
    sourceUrls,
    updatedAt: typeof actor.updated_at === "string" ? actor.updated_at : null,
  };
}

export function createAmaneActorProfileLoader({
  client,
  ttlMs = amaneActorProfileTtlMs,
  now = Date.now,
} = {}) {
  if (!client) throw new Error("amane actor profile loader requires a client.");
  /** amaneId → { fetchedAt, profile }；超过上限时先删最早的一条，够用了。 */
  const cache = new Map();
  const inFlight = new Map();

  const load = async (amaneId) => {
    const id = Number(amaneId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const cached = cache.get(id);
    if (cached && now() - cached.fetchedAt < ttlMs) return cached.profile;
    const running = inFlight.get(id);
    if (running) return running;
    const task = (async () => {
      const profile = mapAmaneActorProfile(await client.getActor(id));
      if (!profile) return null;
      if (cache.size >= maxActorProfileCacheEntries && !cache.has(id)) {
        const oldest = cache.keys().next();
        if (!oldest.done) cache.delete(oldest.value);
      }
      cache.set(id, { fetchedAt: now(), profile });
      return profile;
    })();
    inFlight.set(id, task);
    try {
      return await task;
    } finally {
      inFlight.delete(id);
    }
  };

  return {
    load,
    clear: () => cache.clear(),
  };
}
