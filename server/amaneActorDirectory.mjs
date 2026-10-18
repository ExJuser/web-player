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
        if (record.name) items.push(record);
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
