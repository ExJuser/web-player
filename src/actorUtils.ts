import { isMaleActorProfile } from "../shared/actorProfileMetadata.mjs";
import { createActorCollaborationIndex, recordActorCollaboration } from "./actorCollaboration";
import { isUnknownActorName, normalizeActorKey } from "./actorNfoCore.mjs";
import { createVideoStatsKey } from "./playerUiState";
import { normalizeTagKey } from "./tagUtils";
import type {
  ActorProfile,
  ActorProfileStore,
  ActorSource,
  ActorTagDefinitionStore,
  PlaybackProgress,
  ProgressStore,
  VideoActorOverrideStore,
  VideoItem,
  VideoStatsStore,
  VideoTagStore,
  WatchActivityStore,
} from "./playerTypes";

export type ResolvedVideoActors = {
  actorIds: string[];
  source: ActorSource | null;
};

export type VideoActorMetadata = {
  names: string[];
  aliases: string[];
};

/**
 * 按 videoId 缓存的演员元数据解析器：大媒体库上每次"收藏切换/标签编辑"等都会
 * 触发全量重算，逐视频缓存（key 含输入身份）后只有真正变化的视频才重新解析。
 * 返回的 resolver 是状态ful 的，通常在组件内用 ref 持有一份。
 *
 * `identity` 是"解析结果会依赖的那些数据源"（演员档案 / 演员标签定义 / 逐影片覆盖），
 * 按**引用**比较：以前调用方在渲染期维护一个自增的版本号传进来（渲染期副作用，
 * StrictMode 与并发渲染下会重复自增），现在把身份本身交进来，调用方不需要再维护计数器。
 */
export function createVideoActorMetadataResolver() {
  const cache = new Map<string, { identity: readonly unknown[]; tagsKey: string; value: VideoActorMetadata }>();
  // 一次全量解析会对同一份档案调用上千次：索引按档案引用缓存，不要每部影片重建。
  let aliasIndexProfiles: ActorProfileStore | null = null;
  let aliasIndex = new Map<string, string>();
  return function resolveVideoActorMetadata(input: {
    video: VideoItem;
    profiles: ActorProfileStore;
    tagDefinitions: ActorTagDefinitionStore;
    overrides: VideoActorOverrideStore;
    tags: string[];
    identity: readonly unknown[];
  }): VideoActorMetadata {
    const tagsKey = input.tags.join("\u0000");
    const cached = cache.get(input.video.id);
    if (cached && cached.tagsKey === tagsKey && isSameIdentity(cached.identity, input.identity)) return cached.value;
    if (aliasIndexProfiles !== input.profiles) {
      aliasIndexProfiles = input.profiles;
      aliasIndex = createActorAliasIndex(input.profiles);
    }
    const resolved = resolveVideoActors({
      video: input.video,
      profiles: input.profiles,
      videoTags: { [input.video.id]: input.tags },
      actorTagDefinitions: input.tagDefinitions,
      videoActorOverrides: input.overrides,
      aliasIndex,
    });
    const profiles = resolved.actorIds.flatMap((actorId) => input.profiles[actorId] ? [input.profiles[actorId]] : []);
    const value: VideoActorMetadata = {
      names: profiles.map((profile) => profile.name),
      aliases: profiles.flatMap((profile) => profile.aliases.map((alias) => alias.label)),
    };
    cache.set(input.video.id, { identity: input.identity, tagsKey, value });
    return value;
  };
}

/** 数据源逐个按引用比较：任一换了引用就要让缓存失效。 */
function isSameIdentity(previous: readonly unknown[], next: readonly unknown[]) {
  if (previous.length !== next.length) return false;
  return previous.every((value, index) => value === next[index]);
}

export type ActorProfileVital = {
  key: "height" | "bust" | "cup" | "waist" | "hip" | "birthday" | "birthplace";
  label: string;
  value: string;
};

/**
 * 演员档案是否进入"可浏览"列表。
 *
 * 只在 Amane 明确给出 `male` 时隐藏；性别未知（没同步到资料 / Amane 没收录）一律保留，
 * 否则一次同步失败就会把整个演员视图清空。
 */
export function isActorBrowsable(profile: Pick<ActorProfile, "gender">) {
  return !isMaleActorProfile(profile);
}

/** 演员档案页展示的身高/三围等；没有的字段不占位。 */
export function buildActorProfileVitals(
  profile: Pick<ActorProfile, "height" | "bust" | "waist" | "hip" | "cup" | "birthday" | "birthplace">,
): ActorProfileVital[] {
  const vitals: ActorProfileVital[] = [];
  if (profile.height) vitals.push({ key: "height", label: "身高", value: `${profile.height} cm` });
  if (profile.bust) vitals.push({ key: "bust", label: "胸围", value: `${profile.bust} cm` });
  if (profile.cup) vitals.push({ key: "cup", label: "罩杯", value: profile.cup });
  if (profile.waist) vitals.push({ key: "waist", label: "腰围", value: `${profile.waist} cm` });
  if (profile.hip) vitals.push({ key: "hip", label: "臀围", value: `${profile.hip} cm` });
  if (profile.birthday) vitals.push({ key: "birthday", label: "生日", value: profile.birthday });
  if (profile.birthplace) vitals.push({ key: "birthplace", label: "出生地", value: profile.birthplace });
  return vitals;
}

export type ActorProfileFactKey = ActorProfileVital["key"] | "age";
export type ActorProfileFact = {
  key: ActorProfileFactKey;
  label: string;
  value: string;
};

/**
 * 生日 → 周岁。
 *
 * 只认 Amane 的 `YYYY-MM-DD` 口径（允许后面跟时间），解析不出、日期非法或在未来时返回 null：
 * 用"当前年 - 出生年"糊一个数字会在生日还没到的月份差一岁，宁可先不显示。
 */
export function calculateActorAge(birthday: string | null | undefined, now = new Date()): number | null {
  const text = typeof birthday === "string" ? birthday.trim() : "";
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/u.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
  const birthdayHasPassed = now.getMonth() > month - 1
    || (now.getMonth() === month - 1 && now.getDate() >= day);
  const age = now.getFullYear() - year - (birthdayHasPassed ? 0 : 1);
  return age >= 0 && age <= 120 ? age : null;
}

/**
 * 档案首屏的资料项：年龄 / 身高 / 三围 / 罩杯 / 生日 / 出生地。
 * 性别不占一项（档案列表默认就是女性，男演员会在标题旁注明）。
 * 顺序保持 age 在前、vitals 在后，档案页再按"身体 / 档案"两组重排展示。
 */
export function buildActorProfileFacts(
  profile: Pick<ActorProfile, "height" | "bust" | "waist" | "hip" | "cup" | "birthday" | "birthplace">,
  now = new Date(),
): ActorProfileFact[] {
  const facts: ActorProfileFact[] = [];
  const age = calculateActorAge(profile.birthday, now);
  if (age !== null) facts.push({ key: "age", label: "年龄", value: `${age} 岁` });
  return [...facts, ...buildActorProfileVitals(profile)];
}

export type ActorVideoEntry = {
  video: VideoItem;
  source: ActorSource;
  lastWatchedAt: number | null;
  /** 这部影片看没看过：用于档案里的"未看"筛选与统计，口径与首页「未看」一致。 */
  watched: ActorVideoWatchedState;
};

/**
 * 演员档案里每部影片的观看状态。
 *
 * 口径与首页的"未看"一致：没有进度记录就是没看过；完成标记只信播放进度的
 * `completed`，不拿播放次数反推——播几秒也算一次播放，用它当"看过"会让档案虚高。
 */
export type ActorVideoWatchedState = "unwatched" | "inProgress" | "completed";

export function resolveActorVideoWatchedState(progress: PlaybackProgress | undefined): ActorVideoWatchedState {
  if (!progress) return "unwatched";
  return progress.completed ? "completed" : "inProgress";
}

export type ActorInsight = {
  actor: ActorProfile;
  videos: ActorVideoEntry[];
  latestModified: number;
  representativeVideo: VideoItem;
  commonTags: string[];
  stats: {
    emissionCount: number;
    playCount: number;
    totalPlayedSeconds: number;
    lastWatchedAt: number | null;
    /** 名下还没有播放记录的影片数：卡片首屏最该回答的问题。 */
    unwatchedCount: number;
    completedCount: number;
  };
};

function createActorId(key: string) {
  return `actor:${key}`;
}

export function createActorAliasIndex(profiles: ActorProfileStore) {
  const index = new Map<string, string>();
  Object.values(profiles).forEach((profile) => {
    profile.aliases.forEach((alias) => {
      if (alias.key) index.set(alias.key, profile.id);
    });
    const nameKey = normalizeActorKey(profile.name);
    if (nameKey) index.set(nameKey, profile.id);
  });
  return index;
}

function ensureActorProfile(
  profiles: ActorProfileStore,
  aliasIndex: Map<string, string>,
  label: string,
  timestamp: number,
) {
  if (isUnknownActorName(label)) return null;
  const key = normalizeActorKey(label);
  if (!key) return null;
  const existingId = aliasIndex.get(key);
  if (existingId) return existingId;
  const id = createActorId(key);
  const existingProfile = profiles[id];
  profiles[id] = existingProfile ?? {
    id,
    name: label.trim(),
    aliases: [{ key, label: label.trim() }],
    updatedAt: timestamp,
  };
  aliasIndex.set(key, id);
  return id;
}

function cloneActorProfiles(profiles: ActorProfileStore, dropUnknown: boolean): ActorProfileStore {
  return Object.fromEntries(
    Object.entries(profiles)
      .filter(([, profile]) => !dropUnknown || !isUnknownActorName(profile.name))
      .map(([id, profile]) => [id, { ...profile, aliases: [...profile.aliases] }]),
  );
}

export function addActorProfile(profiles: ActorProfileStore, label: string, now = Date.now()) {
  const nextProfiles = cloneActorProfiles(profiles, false);
  const actorId = ensureActorProfile(nextProfiles, createActorAliasIndex(nextProfiles), label, now);
  return { profiles: nextProfiles, actorId };
}

export function addActorNamesToSelection(input: {
  profiles: ActorProfileStore;
  actorIds: string[];
  names: string[];
  now?: number;
}) {
  const profiles = cloneActorProfiles(input.profiles, true);
  const aliasIndex = createActorAliasIndex(profiles);
  const actorIds = new Set(input.actorIds.filter((actorId) => Boolean(profiles[actorId])));
  const timestamp = input.now ?? Date.now();
  input.names.forEach((name) => {
    const actorId = ensureActorProfile(profiles, aliasIndex, name, timestamp);
    if (actorId) actorIds.add(actorId);
  });
  return { profiles, actorIds: Array.from(actorIds) };
}

export function reconcileActorProfiles(input: {
  profiles: ActorProfileStore;
  videos: VideoItem[];
  videoTags: VideoTagStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  now?: number;
}) {
  const profiles = cloneActorProfiles(input.profiles, true);
  const aliasIndex = createActorAliasIndex(profiles);
  const timestamp = input.now ?? Date.now();
  input.videos.forEach((video) => {
    video.actorHints?.names.forEach((name) => ensureActorProfile(profiles, aliasIndex, name, timestamp));
    (input.videoTags[video.id] ?? []).forEach((tag) => {
      if (input.actorTagDefinitions[normalizeTagKey(tag)]) ensureActorProfile(profiles, aliasIndex, tag, timestamp);
    });
  });
  return profiles;
}

export function resolveVideoActors(input: {
  video: VideoItem;
  profiles: ActorProfileStore;
  videoTags: VideoTagStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  videoActorOverrides: VideoActorOverrideStore;
  /** 批量解析时传入已建好的索引，避免每部影片都重扫一遍演员档案。 */
  aliasIndex?: ReadonlyMap<string, string>;
}): ResolvedVideoActors {
  const override = input.videoActorOverrides[input.video.id];
  if (override) {
    return {
      actorIds: Array.from(new Set(override.actorIds.filter((actorId) => Boolean(input.profiles[actorId])))),
      source: "manual",
    };
  }

  const aliasIndex = input.aliasIndex ?? createActorAliasIndex(input.profiles);
  const nfoActorIds = (input.video.actorHints?.names ?? [])
    .map((name) => aliasIndex.get(normalizeActorKey(name)))
    .filter((actorId): actorId is string => Boolean(actorId));
  if (nfoActorIds.length) return { actorIds: Array.from(new Set(nfoActorIds)), source: "nfo" };

  const tagActorIds = (input.videoTags[input.video.id] ?? [])
    .filter((tag) => Boolean(input.actorTagDefinitions[normalizeTagKey(tag)]))
    .map((tag) => aliasIndex.get(normalizeActorKey(tag)))
    .filter((actorId): actorId is string => Boolean(actorId));
  if (tagActorIds.length) return { actorIds: Array.from(new Set(tagActorIds)), source: "tag" };
  return { actorIds: [], source: null };
}

export function buildActorInsights(input: {
  videos: VideoItem[];
  profiles: ActorProfileStore;
  videoTags: VideoTagStore;
  /**
   * 用于"常用标签"展示的标签（已剔除被软删除的标签）。
   * 演员归属仍按 videoTags 原始数据解析：隐藏标签不该改变影片的演员身份；
   * 缺省时与 videoTags 相同。
   */
  visibleVideoTags?: VideoTagStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  videoActorOverrides: VideoActorOverrideStore;
  videoStats?: VideoStatsStore;
  watchActivity?: WatchActivityStore;
  /**
   * 播放进度：只用于回答"这部看过没有"。
   * 不传时所有影片按"未看"计（旧的调用点与测试不必改），传了才有可解释的未看/看完数。
   */
  progressStore?: Readonly<ProgressStore>;
}) {
  const entriesByActor = new Map<string, ActorVideoEntry[]>();
  const unresolvedVideos: VideoItem[] = [];
  const collaborationByActor = createActorCollaborationIndex();
  const lastWatchedAtByVideoId = new Map<string, number>();
  Object.values(input.watchActivity ?? {}).forEach((activity) => {
    if (activity.watchedSeconds <= 0 && activity.playCount <= 0) return;
    const previous = lastWatchedAtByVideoId.get(activity.videoId) ?? 0;
    if (activity.updatedAt > previous) lastWatchedAtByVideoId.set(activity.videoId, activity.updatedAt);
  });
  const actorAliasIndex = createActorAliasIndex(input.profiles);
  // 常用标签统计只看可见标签：软删除的标签不该继续出现在演员视图里。
  const visibleVideoTags = input.visibleVideoTags ?? input.videoTags;
  input.videos.forEach((video) => {
    const resolved = resolveVideoActors({ ...input, video, aliasIndex: actorAliasIndex });
    if (!resolved.actorIds.length || !resolved.source) {
      unresolvedVideos.push(video);
      return;
    }
    recordActorCollaboration(collaborationByActor, resolved.actorIds);
    resolved.actorIds.forEach((actorId) => {
      const entries = entriesByActor.get(actorId) ?? [];
      entries.push({
        video,
        source: resolved.source!,
        lastWatchedAt: lastWatchedAtByVideoId.get(video.id) ?? null,
        watched: resolveActorVideoWatchedState(input.progressStore?.[video.id]),
      });
      entriesByActor.set(actorId, entries);
    });
  });

  const actors: ActorInsight[] = [];
  entriesByActor.forEach((entries, actorId) => {
    const actor = input.profiles[actorId];
    if (!actor || !entries.length) return;
    const sortedEntries = [...entries].sort((a, b) => b.video.lastModified - a.video.lastModified);
    const tagCounts = new Map<string, { label: string; count: number }>();
    let emissionCount = 0;
    let playCount = 0;
    let totalPlayedSeconds = 0;
    let lastWatchedAt = 0;
    let unwatchedCount = 0;
    let completedCount = 0;
    sortedEntries.forEach(({ video, lastWatchedAt: videoLastWatchedAt, watched }) => {
      if (watched === "unwatched") unwatchedCount += 1;
      else if (watched === "completed") completedCount += 1;
      const seenTagKeys = new Set<string>();
      (visibleVideoTags[video.id] ?? []).forEach((tag) => {
        const key = normalizeTagKey(tag);
        if (!key || seenTagKeys.has(key) || input.actorTagDefinitions[key] || actorAliasIndex.has(normalizeActorKey(tag))) return;
        seenTagKeys.add(key);
        const current = tagCounts.get(key);
        tagCounts.set(key, { label: current?.label ?? tag, count: (current?.count ?? 0) + 1 });
      });
      const stats = input.videoStats?.[createVideoStatsKey(video)];
      emissionCount += stats?.emissionCount ?? 0;
      playCount += stats?.playCount ?? 0;
      totalPlayedSeconds += stats?.totalPlayedSeconds ?? 0;
      lastWatchedAt = Math.max(lastWatchedAt, videoLastWatchedAt ?? 0);
    });
    actors.push({
      actor,
      videos: sortedEntries,
      latestModified: sortedEntries[0].video.lastModified,
      representativeVideo: sortedEntries[0].video,
      commonTags: Array.from(tagCounts.values())
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }))
        .slice(0, 5)
        .map((tag) => tag.label),
      stats: {
        emissionCount,
        playCount,
        totalPlayedSeconds,
        lastWatchedAt: lastWatchedAt || null,
        unwatchedCount,
        completedCount,
      },
    });
  });
  return { actors, unresolvedVideos: unresolvedVideos.sort((a, b) => b.lastModified - a.lastModified), collaborationByActor };
}
