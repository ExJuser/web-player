import { resolveActorGender, type ActorGender } from "../shared/actorProfileMetadata.mjs";
import type { ActorInsight } from "./actorUtils";
import type { ActorProfile } from "./playerTypes";
import { normalizeDirectorKey } from "./videoStudioDirector";

/**
 * 演员合作索引：`actorId -> (coActorId -> 共同影片数)`。
 *
 * 两侧都记一份，因为详情页需要从任意一位演员出发；同一部影片只记一次，
 * 一部片里出现两次同名演员也不会把合作数算成两次。
 */
export type ActorCollaborationIndex = Map<string, Map<string, number>>;

export type ActorCollaborationSort = "count" | "recent" | "name";

export type ActorCollaborator = {
  actor: ActorProfile;
  /** 合作演员自己的代表影片：封面加载失败时回退到影片缩略图。 */
  representativeVideo: ActorInsight["representativeVideo"];
  gender: ActorGender;
  /** 与当前演员共同出演的影片；用于"同框"筛选，按当前演员的观看状态计。 */
  sharedVideoIds: string[];
  sharedUnwatchedCount: number;
  lastSharedModified: number;
};

export type ActorCollaborationSummary = {
  collaborators: ActorCollaborator[];
  totalCount: number;
  femaleCount: number;
  maleCount: number;
  unknownCount: number;
  /** 至少和一位其他演员同片的影片数（独演影片不计入）。 */
  sharedVideoCount: number;
};

export function createActorCollaborationIndex(): ActorCollaborationIndex {
  return new Map();
}

/** 记录一部影片的演员表；调用方保证同一部影片只调用一次。 */
export function recordActorCollaboration(index: ActorCollaborationIndex, actorIds: readonly string[]) {
  const uniqueActorIds = Array.from(new Set(actorIds.filter((actorId): actorId is string => typeof actorId === "string" && Boolean(actorId))));
  if (uniqueActorIds.length < 2) return;
  for (let left = 0; left < uniqueActorIds.length; left += 1) {
    for (let right = left + 1; right < uniqueActorIds.length; right += 1) {
      addActorCollaboration(index, uniqueActorIds[left], uniqueActorIds[right]);
      addActorCollaboration(index, uniqueActorIds[right], uniqueActorIds[left]);
    }
  }
}

function addActorCollaboration(index: ActorCollaborationIndex, actorId: string, coActorId: string) {
  const collaborators = index.get(actorId) ?? new Map<string, number>();
  collaborators.set(coActorId, (collaborators.get(coActorId) ?? 0) + 1);
  index.set(actorId, collaborators);
}

/**
 * 把一位演员的合作关系整理成可直接渲染的名单。
 *
 * 计数从索引来，但共同影片、未看数与最近合作时间用双方实际的影片条目求交集：
 * 索引只负责"谁和谁同片"，展示口径必须与出演目录一致，不能各算一套。
 */
export function summarizeActorCollaborations({
  actor,
  actors,
  index,
}: {
  actor: ActorInsight;
  actors: readonly ActorInsight[];
  index: ReadonlyMap<string, ReadonlyMap<string, number>>;
}): ActorCollaborationSummary | null {
  const collaborationCounts = index.get(actor.actor.id);
  if (!collaborationCounts?.size) return null;

  const insightsById = new Map(actors.map((entry) => [entry.actor.id, entry] as const));
  const currentEntriesByVideoId = new Map(actor.videos.map((entry) => [entry.video.id, entry] as const));
  const collaborators: ActorCollaborator[] = [];
  const sharedVideoIds = new Set<string>();

  collaborationCounts.forEach((count, coActorId) => {
    if (!count || coActorId === actor.actor.id) return;
    const coActor = insightsById.get(coActorId);
    if (!coActor) return;
    const sharedEntries = coActor.videos.flatMap((entry) => {
      const currentEntry = currentEntriesByVideoId.get(entry.video.id);
      return currentEntry ? [{ entry, currentEntry }] : [];
    });
    if (!sharedEntries.length) return;

    const collaboratorVideoIds = sharedEntries.map(({ entry }) => entry.video.id);
    collaboratorVideoIds.forEach((videoId) => sharedVideoIds.add(videoId));
    collaborators.push({
      actor: coActor.actor,
      representativeVideo: coActor.representativeVideo,
      gender: resolveActorGender(coActor.actor),
      sharedVideoIds: collaboratorVideoIds,
      sharedUnwatchedCount: sharedEntries.filter(({ currentEntry }) => currentEntry.watched === "unwatched").length,
      lastSharedModified: sharedEntries.reduce((latest, { entry }) => Math.max(latest, entry.video.lastModified), 0),
    });
  });

  if (!collaborators.length) return null;

  collaborators.sort(compareCollaboratorsByCount);
  const femaleCount = collaborators.filter((collaborator) => collaborator.gender === "female").length;
  const maleCount = collaborators.filter((collaborator) => collaborator.gender === "male").length;
  const unknownCount = collaborators.length - femaleCount - maleCount;

  return {
    collaborators,
    totalCount: collaborators.length,
    femaleCount,
    maleCount,
    unknownCount,
    sharedVideoCount: sharedVideoIds.size,
  };
}

export function sortActorCollaborators(
  collaborators: readonly ActorCollaborator[],
  sort: ActorCollaborationSort,
): ActorCollaborator[] {
  return [...collaborators].sort((left, right) => {
    if (sort === "name") return compareCollaboratorNames(left, right);
    if (sort === "recent") {
      return right.lastSharedModified - left.lastSharedModified
        || right.sharedVideoIds.length - left.sharedVideoIds.length
        || compareCollaboratorNames(left, right);
    }
    return compareCollaboratorsByCount(left, right);
  });
}

function compareCollaboratorsByCount(left: ActorCollaborator, right: ActorCollaborator) {
  return right.sharedVideoIds.length - left.sharedVideoIds.length
    || right.lastSharedModified - left.lastSharedModified
    || compareCollaboratorNames(left, right);
}

function compareCollaboratorNames(left: ActorCollaborator, right: ActorCollaborator) {
  return left.actor.name.localeCompare(right.actor.name, undefined, { numeric: true, sensitivity: "base" });
}

/** 一位合作导演：没有档案实体，所以只有归一化身份、展示名与共同影片。 */
export type ActorDirectorCollaborator = {
  key: string;
  name: string;
  sharedVideoIds: string[];
  sharedUnwatchedCount: number;
  lastSharedModified: number;
};

export type ActorDirectorCollaborationSummary = {
  directors: ActorDirectorCollaborator[];
  totalCount: number;
  /** 至少有一位导演的影片数（没刮到 `<director>` 的影片不计入）。 */
  sharedVideoCount: number;
};

/**
 * 把一位演员合作过的导演整理成 chip 条可用的名单。
 *
 * 不像演员合作那样建全局索引：导演没有 `ActorInsight`（没有档案、封面、性别），
 * 能求交集的只有这位演员自己的影片，因此直接遍历 `actor.videos` 与
 * `directorsByVideoId` 即可，比多维护一份两两索引更省也更容易与出演目录对齐。
 *
 * 展示名取出现次数最多的原值：NFO 里 `肉尊(にくそん)` 与 `肉尊` 归一到同一 key，
 * 但 chip 上只该出现一个名字。
 */
export function summarizeActorDirectorCollaborations({
  actor,
  directorsByVideoId,
}: {
  actor: ActorInsight;
  directorsByVideoId: Readonly<Record<string, string[] | undefined>>;
}): ActorDirectorCollaborationSummary | null {
  const byKey = new Map<string, {
    nameCounts: Map<string, number>;
    sharedVideoIds: string[];
    sharedUnwatchedCount: number;
    lastSharedModified: number;
  }>();

  actor.videos.forEach((entry) => {
    const seenKeys = new Set<string>();
    (directorsByVideoId[entry.video.id] ?? []).forEach((name) => {
      const key = normalizeDirectorKey(name);
      // 同一部片里重复写同一个导演不算两次合作。
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      const bucket = byKey.get(key) ?? {
        nameCounts: new Map<string, number>(),
        sharedVideoIds: [],
        sharedUnwatchedCount: 0,
        lastSharedModified: 0,
      };
      bucket.nameCounts.set(name, (bucket.nameCounts.get(name) ?? 0) + 1);
      bucket.sharedVideoIds.push(entry.video.id);
      if (entry.watched === "unwatched") bucket.sharedUnwatchedCount += 1;
      bucket.lastSharedModified = Math.max(bucket.lastSharedModified, entry.video.lastModified);
      byKey.set(key, bucket);
    });
  });

  if (!byKey.size) return null;

  const directors: ActorDirectorCollaborator[] = Array.from(byKey, ([key, bucket]) => ({
    key,
    name: pickMostFrequentName(bucket.nameCounts),
    sharedVideoIds: bucket.sharedVideoIds,
    sharedUnwatchedCount: bucket.sharedUnwatchedCount,
    lastSharedModified: bucket.lastSharedModified,
  }));
  directors.sort(compareDirectorCollaborators);

  return {
    directors,
    totalCount: directors.length,
    sharedVideoCount: new Set(directors.flatMap((director) => director.sharedVideoIds)).size,
  };
}

function pickMostFrequentName(nameCounts: Map<string, number>) {
  let best = "";
  let bestCount = -1;
  nameCounts.forEach((count, name) => {
    // 次数相同取更短的名字：`肉尊` 比 `肉尊(にくそん)` 更适合放在 chip 上。
    if (count > bestCount || (count === bestCount && name.length < best.length)) {
      best = name;
      bestCount = count;
    }
  });
  return best;
}

function compareDirectorCollaborators(left: ActorDirectorCollaborator, right: ActorDirectorCollaborator) {
  return right.sharedVideoIds.length - left.sharedVideoIds.length
    || right.lastSharedModified - left.lastSharedModified
    || left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
}
