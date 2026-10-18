import { normalizeActorKey } from "./actorNfoCore.mjs";
import {
  normalizeActorProfileMetadata,
  type ActorGender,
  type ActorProfileMetadata,
} from "../shared/actorProfileMetadata.mjs";
import type { ActorProfileStore } from "./playerTypes";

/**
 * Amane 演员目录 → 本地演员档案的同步逻辑。
 *
 * 影片刮削只负责影片；性别 / 身高 / 三围来自 Amane 的演员实体。这里只做只读同步：
 * 按归一化姓名 + 别名把 Amane 演员对到本地档案上，补字段、补别名，绝不新建档案
 * （本地档案的身份仍由 NFO / 演员标签决定）。
 */

export type AmaneActorRecord = {
  amaneId: number;
  name: string;
  aliases: string[];
  gender: ActorGender;
  height: number | null;
  bust: number | null;
  waist: number | null;
  hip: number | null;
  cup: string | null;
  birthday: string | null;
  birthplace: string | null;
  /** Amane 是否存有该演员头像；false 时客户端不请求 actor-images。 */
  hasImage: boolean;
  updatedAt: string | null;
};

export type AmaneActorDirectoryResponse = {
  configured: boolean;
  baseUrl: string;
  fetchedAt: number;
  stale: boolean;
  warning: string;
  items: AmaneActorRecord[];
};

export type ActorProfileSyncStatus = "idle" | "loading" | "ready" | "error" | "disabled";

export type ActorProfileSyncState = {
  status: ActorProfileSyncStatus;
  /** 上一次成功同步的时间；失败时保留旧值。 */
  syncedAt: number | null;
  message: string;
};

export class AmaneActorDirectoryError extends Error {
  status: number;
  code: string;

  constructor(message: string, { status = 0, code = "" } = {}) {
    super(message);
    this.name = "AmaneActorDirectoryError";
    this.status = status;
    this.code = code;
  }
}

const maxAliasCount = 30;
const maxAliasLength = 160;
const maxActorNameLength = 160;

function cleanText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text && text.length <= maxLength ? text : "";
}

function toActorGender(value: unknown): ActorGender {
  return value === "male" || value === "female" ? value : "unknown";
}

export function normalizeAmaneActorRecord(source: unknown): AmaneActorRecord | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const value = source as Record<string, unknown>;
  const name = cleanText(value.name, maxActorNameLength);
  if (!name) return null;
  const metadata = normalizeActorProfileMetadata({
    ...value,
    amaneActorId: value.amaneId ?? value.amaneActorId ?? value.id,
  });
  const aliases = Array.isArray(value.aliases)
    ? Array.from(new Set(
      value.aliases
        .map((alias) => cleanText(alias, maxAliasLength))
        .filter((alias) => alias && alias !== name),
    )).slice(0, maxAliasCount)
    : [];
  return {
    amaneId: Number.isFinite(Number(metadata.amaneActorId)) ? Number(metadata.amaneActorId) : 0,
    name,
    aliases,
    gender: toActorGender(metadata.gender),
    height: metadata.height ?? null,
    bust: metadata.bust ?? null,
    waist: metadata.waist ?? null,
    hip: metadata.hip ?? null,
    cup: metadata.cup ?? null,
    birthday: metadata.birthday ?? null,
    birthplace: metadata.birthplace ?? null,
    hasImage: Boolean(value.hasImage),
    updatedAt: typeof value.updatedAt === "string"
      ? value.updatedAt
      : typeof value.updated_at === "string" ? value.updated_at : null,
  };
}

export async function fetchAmaneActorDirectory({ refresh = false, signal }: { refresh?: boolean; signal?: AbortSignal } = {}) {
  const response = await fetch(`/api/metadata/actors${refresh ? "?refresh=1" : ""}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const body = payload && typeof payload === "object" ? payload as { error?: unknown; code?: unknown } : {};
    const message = typeof body.error === "string" && body.error ? body.error : response.statusText;
    throw new AmaneActorDirectoryError(message || "读取 Amane 演员资料失败。", {
      status: response.status,
      code: typeof body.code === "string" ? body.code : "",
    });
  }
  const directory = payload && typeof payload === "object" ? payload as Partial<AmaneActorDirectoryResponse> : {};
  return {
    configured: directory.configured !== false,
    baseUrl: typeof directory.baseUrl === "string" ? directory.baseUrl : "",
    fetchedAt: Number(directory.fetchedAt) || Date.now(),
    stale: Boolean(directory.stale),
    warning: typeof directory.warning === "string" ? directory.warning : "",
    items: Array.isArray(directory.items)
      ? directory.items.map(normalizeAmaneActorRecord).filter((item): item is AmaneActorRecord => Boolean(item))
      : [],
  } satisfies AmaneActorDirectoryResponse;
}

export type MergeAmaneActorProfilesResult = {
  profiles: ActorProfileStore;
  /** Amane 演员里能对到本地档案的数量。 */
  matchedCount: number;
  /** 真正写入了新字段/别名的本地档案数量。 */
  updatedCount: number;
};

/**
 * 把 Amane 演员资料合并进本地档案。
 *
 * 匹配键是归一化姓名 + 别名：
 * - 一个 Amane 演员同时命中多个本地档案（重名/别名冲突）时不做任何修改，宁缺毋滥；
 * - 命中唯一档案才写字段；Amane 缺字段时保留本地旧值，避免一次失败同步把已有资料清空；
 * - 新别名只在该 key 尚未被任何档案占用时追加，避免 `actor_aliases` 的主键冲突和身份串台。
 */
export function mergeAmaneActorProfiles(
  profiles: ActorProfileStore,
  records: readonly AmaneActorRecord[],
  { now = Date.now() }: { now?: number } = {},
): MergeAmaneActorProfilesResult {
  const next: ActorProfileStore = { ...profiles };
  const ownerByKey = new Map<string, string>();
  // 和 createActorAliasIndex 一样以姓名为主：先铺别名，再用姓名覆盖同名 key。
  for (const profile of Object.values(profiles)) {
    for (const alias of profile.aliases) {
      if (alias.key) ownerByKey.set(alias.key, profile.id);
    }
  }
  for (const profile of Object.values(profiles)) {
    const nameKey = normalizeActorKey(profile.name);
    if (nameKey) ownerByKey.set(nameKey, profile.id);
  }

  const sortedRecords = [...records].sort((a, b) => a.amaneId - b.amaneId || a.name.localeCompare(b.name));
  const updatedActorIds = new Set<string>();
  let matchedCount = 0;

  for (const record of sortedRecords) {
    // 姓名优先：Amane 的别名列表偶尔会带进另一个演员的名字（数据源串台），
    // 不能因为一个错别名就把整条记录判成"歧义"而放弃主姓名能对上的档案。
    let actorId = ownerByKey.get(normalizeActorKey(record.name)) ?? "";
    if (!actorId) {
      const aliasOwnerIds = new Set<string>();
      for (const alias of record.aliases) {
        const ownerId = ownerByKey.get(normalizeActorKey(alias));
        if (ownerId) aliasOwnerIds.add(ownerId);
      }
      if (aliasOwnerIds.size === 1) actorId = aliasOwnerIds.values().next().value as string;
      else if (aliasOwnerIds.size > 1) continue;
    }
    if (!actorId) continue;
    const current = next[actorId];
    if (!current || updatedActorIds.has(actorId)) continue;
    matchedCount += 1;

    const metadata: ActorProfileMetadata = {};
    let changed = false;
    const assignNumber = (key: "height" | "bust" | "waist" | "hip", value: number | null) => {
      if (value === null || current[key] === value) return;
      metadata[key] = value;
      changed = true;
    };
    const assignText = (key: "cup" | "birthday" | "birthplace", value: string | null) => {
      if (!value || current[key] === value) return;
      metadata[key] = value;
      changed = true;
    };

    // 明确性别才覆盖；unknown 只用来标记"已同步过但资料未知"，不覆盖已有值。
    if (record.gender === "male" || record.gender === "female") {
      if (current.gender !== record.gender) {
        metadata.gender = record.gender;
        changed = true;
      }
    } else if (!current.gender) {
      metadata.gender = "unknown";
      changed = true;
    }
    assignNumber("height", record.height);
    assignNumber("bust", record.bust);
    assignNumber("waist", record.waist);
    assignNumber("hip", record.hip);
    assignText("cup", record.cup);
    assignText("birthday", record.birthday);
    assignText("birthplace", record.birthplace);
    if (record.amaneId > 0 && current.amaneActorId !== record.amaneId) {
      metadata.amaneActorId = record.amaneId;
      changed = true;
    }
    if (current.amaneHasImage !== record.hasImage) {
      metadata.amaneHasImage = record.hasImage;
      changed = true;
    }

    const aliases = [...current.aliases];
    for (const alias of record.aliases) {
      const key = normalizeActorKey(alias);
      if (!key || ownerByKey.has(key)) continue;
      ownerByKey.set(key, actorId);
      aliases.push({ key, label: alias });
      changed = true;
    }

    if (!changed) continue;
    next[actorId] = { ...current, ...metadata, aliases, updatedAt: now };
    updatedActorIds.add(actorId);
  }

  return { profiles: next, matchedCount, updatedCount: updatedActorIds.size };
}
