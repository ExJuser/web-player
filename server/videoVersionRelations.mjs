const roleRank = { original: 0, edit: 1, restored: 2 };
const confidenceRank = { inferred: 0, explicit: 1, manual: 2 };

function normalizePath(value) {
  return String(value ?? "").replaceAll("\\", "/").normalize("NFKC").toLocaleLowerCase();
}

function splitStem(fileName) {
  const extensionIndex = String(fileName ?? "").lastIndexOf(".");
  return extensionIndex > 0 ? String(fileName).slice(0, extensionIndex) : String(fileName ?? "");
}

function parentPath(relativePath) {
  const normalized = normalizePath(relativePath);
  const separatorIndex = normalized.lastIndexOf("/");
  return separatorIndex >= 0 ? normalized.slice(0, separatorIndex) : "";
}

function hashString(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function parseVideoVersion(fileName) {
  const stem = splitStem(fileName);
  const restoredMatch = stem.match(/^(.*?)\.restored(?:-(\d+))?$/i);
  if (restoredMatch?.[1]) {
    const restorationSource = restoredMatch[1].replace(/\.highlights$/i, "");
    const sourceEditMatch = restorationSource.match(/^(.*?)-edit(?:-(\d+))?$/i);
    return {
      baseName: sourceEditMatch?.[1] || restorationSource,
      role: "restored",
      sequence: Number(restoredMatch[2] || 1),
    };
  }
  const editMatch = stem.match(/^(.*?)-edit(?:-(\d+))?$/i);
  return editMatch?.[1]
    ? { baseName: editMatch[1], role: "edit", sequence: Number(editMatch[2] || 1) }
    : null;
}

export function createVideoVersionRelationGroupId(video, baseName = splitStem(video.name)) {
  return `vvg-${hashString([video.mediaRootId ?? "", parentPath(video.relativePath), normalizePath(baseName)].join("\u0000"))}`;
}

function memberSort(left, right) {
  return roleRank[left.role] - roleRank[right.role] || left.sequence - right.sequence || left.videoId.localeCompare(right.videoId);
}

function normalizeMember(member) {
  if (!member || typeof member.videoId !== "string" || !member.videoId.trim()) return null;
  if (!Object.hasOwn(roleRank, member.role)) return null;
  const source = ["generated", "filename", "manual"].includes(member.source) ? member.source : "manual";
  return {
    videoId: member.videoId,
    role: member.role,
    sequence: Math.max(1, Math.floor(Number(member.sequence) || 1)),
    source,
  };
}

export function normalizeVideoVersionRelationGroup(group, fallbackId = "") {
  const id = typeof group?.id === "string" && /^[A-Za-z0-9._~-]{1,240}$/.test(group.id) ? group.id : fallbackId;
  if (!id || !Array.isArray(group?.members)) return null;
  const membersByVideoId = new Map();
  group.members.forEach((member) => {
    const normalized = normalizeMember(member);
    if (normalized) membersByVideoId.set(normalized.videoId, normalized);
  });
  const members = Array.from(membersByVideoId.values()).sort(memberSort);
  if (!members.length) return null;
  const confidence = Object.hasOwn(confidenceRank, group.confidence) ? group.confidence : "inferred";
  const sourceVideoId = typeof group.sourceVideoId === "string" && members.some((member) => member.videoId === group.sourceVideoId && member.role === "original")
    ? group.sourceVideoId
    : members.find((member) => member.role === "original")?.videoId ?? null;
  return {
    id,
    sourceVideoId,
    members,
    confidence,
    createdAt: Number(group.createdAt) || Date.now(),
    updatedAt: Number(group.updatedAt) || Date.now(),
  };
}

export function inferVideoVersionRelationGroups(videos) {
  const groups = new Map();
  const originals = new Map();
  for (const video of Array.isArray(videos) ? videos : []) {
    if (!video || typeof video.id !== "string" || typeof video.name !== "string" || typeof video.relativePath !== "string") continue;
    const parsed = parseVideoVersion(video.name);
    if (parsed) {
      const id = createVideoVersionRelationGroupId(video, parsed.baseName);
      const group = groups.get(id) ?? {
        id,
        sourceVideoId: null,
        members: [],
        confidence: "inferred",
        createdAt: 0,
        updatedAt: 0,
      };
      group.members.push({ videoId: video.id, role: parsed.role, sequence: parsed.sequence, source: "filename" });
      groups.set(id, group);
    } else {
      originals.set(createVideoVersionRelationGroupId(video), { videoId: video.id, role: "original", sequence: 1, source: "filename" });
    }
  }
  originals.forEach((member, id) => {
    const group = groups.get(id);
    if (!group) return;
    group.members.push(member);
    group.sourceVideoId = member.videoId;
  });
  return Array.from(groups.values())
    .filter((group) => group.members.some((member) => member.role !== "original"))
    .map((group) => ({ ...group, members: group.members.sort(memberSort) }));
}

export function mergeVideoVersionRelationGroups(videos, persistedGroups = []) {
  const groups = new Map();
  const assigned = new Map();
  for (const rawGroup of Array.isArray(persistedGroups) ? persistedGroups : []) {
    const group = normalizeVideoVersionRelationGroup(rawGroup);
    if (!group) continue;
    groups.set(group.id, group);
    group.members.forEach((member) => {
      const currentId = assigned.get(member.videoId);
      const current = currentId ? groups.get(currentId) : null;
      if (!current || confidenceRank[group.confidence] > confidenceRank[current.confidence]) assigned.set(member.videoId, group.id);
    });
  }
  for (const inferred of inferVideoVersionRelationGroups(videos)) {
    const group = groups.get(inferred.id)
      ?? Array.from(groups.values()).find((candidate) => inferred.sourceVideoId && candidate.sourceVideoId === inferred.sourceVideoId)
      ?? inferred;
    if (!groups.has(group.id)) groups.set(group.id, group);
    const existing = new Map(group.members.map((member) => [member.videoId, member]));
    inferred.members.forEach((member) => {
      const assignedId = assigned.get(member.videoId);
      if (assignedId && assignedId !== group.id) return;
      const current = existing.get(member.videoId);
      if (group.confidence === "manual" && !current) return;
      if (!current || current.source === "filename") existing.set(member.videoId, current ? { ...current, ...member } : member);
      assigned.set(member.videoId, group.id);
    });
    group.members = Array.from(existing.values()).sort(memberSort);
    group.sourceVideoId ??= inferred.sourceVideoId;
  }
  return Array.from(groups.values()).map((group) => ({ ...group, members: group.members.slice().sort(memberSort) }));
}
