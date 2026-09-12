import { useCallback, useEffect, useMemo, useState } from "react";

import { addActorNamesToSelection } from "./actorUtils";
import type {
  ActorProfileStore,
  ActorTagDefinitionStore,
} from "./playerTypes";
import { normalizeTagKey } from "./tagUtils";

export type TagDraftSource = "input" | "quick" | "nfo";
export type TagDialogActorMode = "automatic" | "manual";

export type DraftTag = {
  key: string;
  label: string;
  kind: "system" | "user";
  addedFrom?: TagDraftSource;
  readOnly: boolean;
};

export type TagDialogDiff = {
  addedTags: DraftTag[];
  removedTags: DraftTag[];
  addedActorIds: string[];
  removedActorIds: string[];
  actorModeChanged: boolean;
};

type UseTagDialogDraftOptions = {
  actorProfiles: ActorProfileStore;
  actorTagDefinitions: ActorTagDefinitionStore;
  automaticActorIds: string[];
  currentActorIds: string[];
  currentActorMode: TagDialogActorMode;
  currentTags: string[];
  isOpen: boolean;
  systemTags: string[];
  videoId: string;
};

export function createDraftTags(currentTags: string[], systemTags: string[]): DraftTag[] {
  const seenSystem = new Set<string>();
  const system = systemTags.flatMap((label) => {
    const key = normalizeTagKey(label);
    if (!key || seenSystem.has(key)) return [];
    seenSystem.add(key);
    return [{ key, label, kind: "system" as const, readOnly: true }];
  });
  const seenUser = new Set<string>();
  const user = currentTags.flatMap((label) => {
    const key = normalizeTagKey(label);
    if (!key || seenUser.has(key)) return [];
    seenUser.add(key);
    return [{ key, label, kind: "user" as const, readOnly: false }];
  });
  return [...system, ...user];
}

export function removeDraftTag(tags: DraftTag[], keyOrLabel: string, kind: DraftTag["kind"] = "user") {
  const key = normalizeTagKey(keyOrLabel);
  if (!key) return tags;
  return tags.filter((tag) => tag.kind !== kind || tag.key !== key);
}

function getUserTags(tags: DraftTag[]) {
  return tags.filter((tag) => tag.kind === "user" && !tag.readOnly);
}

function createKey(values: string[]) {
  return values.map((value) => normalizeTagKey(value)).filter(Boolean).join("\u0000");
}

function createActorStoreKey(store: ActorProfileStore | ActorTagDefinitionStore) {
  return Object.values(store)
    .map((entry) => `${entry.key ?? entry.id}\u0000${entry.updatedAt}`)
    .sort()
    .join("\u0000");
}

export function useTagDialogDraft({
  actorProfiles,
  actorTagDefinitions,
  automaticActorIds,
  currentActorIds,
  currentActorMode,
  currentTags,
  isOpen,
  systemTags,
  videoId,
}: UseTagDialogDraftOptions) {
  const currentTagsKey = createKey(currentTags);
  const systemTagsKey = createKey(systemTags);
  const currentActorIdsKey = createKey(currentActorIds);
  const automaticActorIdsKey = createKey(automaticActorIds);
  const actorProfilesKey = createActorStoreKey(actorProfiles);
  const actorTagDefinitionsKey = createActorStoreKey(actorTagDefinitions);
  const initialTags = useMemo(() => createDraftTags(currentTags, systemTags), [currentTags, systemTags]);
  const [draftTags, setDraftTags] = useState<DraftTag[]>(initialTags);
  const [initialDraftTags, setInitialDraftTags] = useState<DraftTag[]>(initialTags);
  const [draftActorIds, setDraftActorIds] = useState<string[]>(() => Array.from(new Set(currentActorIds)));
  const [initialDraftActorIds, setInitialDraftActorIds] = useState<string[]>(() => Array.from(new Set(currentActorIds)));
  const [automaticIds, setAutomaticIds] = useState<string[]>(() => Array.from(new Set(automaticActorIds)));
  const [draftActorMode, setDraftActorMode] = useState<TagDialogActorMode>(currentActorMode);
  const [initialDraftActorMode, setInitialDraftActorMode] = useState<TagDialogActorMode>(currentActorMode);
  const [draftActorProfiles, setDraftActorProfiles] = useState<ActorProfileStore>(actorProfiles);
  const [draftActorTagDefinitions, setDraftActorTagDefinitions] = useState<ActorTagDefinitionStore>(actorTagDefinitions);
  const [actorDataDirty, setActorDataDirty] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const nextTags = createDraftTags(currentTags, systemTags);
    const nextActorIds = Array.from(new Set(currentActorIds));
    const nextAutomaticIds = Array.from(new Set(automaticActorIds));
    setDraftTags(nextTags);
    setInitialDraftTags(nextTags);
    setDraftActorIds(nextActorIds);
    setInitialDraftActorIds(nextActorIds);
    setAutomaticIds(nextAutomaticIds);
    setDraftActorMode(currentActorMode);
    setInitialDraftActorMode(currentActorMode);
    setDraftActorProfiles(actorProfiles);
    setDraftActorTagDefinitions(actorTagDefinitions);
    setActorDataDirty(false);
  }, [
    actorProfilesKey,
    actorTagDefinitionsKey,
    automaticActorIdsKey,
    currentActorIdsKey,
    currentActorMode,
    currentTagsKey,
    isOpen,
    systemTagsKey,
    videoId,
  ]);

  const replaceUserTags = useCallback((nextLabels: string[], addedLabels: string[], addedFrom: TagDraftSource) => {
    const addedKeys = new Set(addedLabels.map(normalizeTagKey).filter(Boolean));
    setDraftTags((current) => {
      const system = current.filter((tag) => tag.readOnly);
      const existingByKey = new Map(getUserTags(current).map((tag) => [tag.key, tag]));
      const nextUser = nextLabels.flatMap((label) => {
        const key = normalizeTagKey(label);
        if (!key) return [];
        const existing = existingByKey.get(key);
        return [existing ?? {
          key,
          label: label.trim(),
          kind: "user" as const,
          addedFrom: addedKeys.has(key) ? addedFrom : undefined,
          readOnly: false,
        }];
      });
      return [...system, ...nextUser];
    });
  }, []);

  const addActorNames = useCallback((names: string[]) => {
    const trimmedNames = names.map((name) => name.trim()).filter(Boolean);
    if (!trimmedNames.length) return;
    const result = addActorNamesToSelection({
      profiles: draftActorProfiles,
      actorIds: draftActorIds,
      names: trimmedNames,
    });
    const nextDefinitions = { ...draftActorTagDefinitions };
    trimmedNames.forEach((name) => {
      const key = normalizeTagKey(name);
      if (key) nextDefinitions[key] = { key, label: name, updatedAt: Date.now() };
    });
    setDraftActorProfiles(result.profiles);
    setDraftActorTagDefinitions(nextDefinitions);
    setActorDataDirty(true);
    setDraftActorIds(result.actorIds);
    setDraftActorMode("manual");
  }, [draftActorProfiles, draftActorIds, draftActorTagDefinitions]);

  const setActorIds = useCallback((nextIds: string[]) => {
    setDraftActorIds(Array.from(new Set(nextIds)));
    setDraftActorMode("manual");
  }, []);

  const restoreAutomaticActors = useCallback(() => {
    setDraftActorIds(automaticIds);
    setDraftActorMode("automatic");
  }, [automaticIds]);

  const removeTag = useCallback((keyOrLabel: string) => {
    setDraftTags((current) => removeDraftTag(current, keyOrLabel));
  }, []);

  const undoTag = useCallback((key: string, kind: "added" | "removed") => {
    if (kind === "added") {
      setDraftTags((current) => current.filter((tag) => tag.readOnly || tag.key !== key));
      return;
    }
    const original = initialDraftTags.find((tag) => tag.kind === "user" && tag.key === key);
    if (!original) return;
    setDraftTags((current) => current.some((tag) => tag.kind === "user" && tag.key === key) ? current : [...current, original]);
  }, [initialDraftTags]);

  const undoActor = useCallback((actorId: string, kind: "added" | "removed") => {
    const originalHasActor = initialDraftActorIds.includes(actorId);
    const next = new Set(draftActorIds);
    if (kind === "added" && !originalHasActor) next.delete(actorId);
    if (kind === "removed" && originalHasActor) next.add(actorId);
    const nextIds = Array.from(next);
    setDraftActorIds(nextIds);
    const isBackToInitial = nextIds.length === initialDraftActorIds.length
      && nextIds.every((id) => initialDraftActorIds.includes(id));
    if (isBackToInitial) {
      setDraftActorMode(initialDraftActorMode);
      setActorDataDirty(false);
    }
  }, [draftActorIds, initialDraftActorIds, initialDraftActorMode]);

  const diff = useMemo<TagDialogDiff>(() => {
    const initialByKey = new Map(getUserTags(initialDraftTags).map((tag) => [tag.key, tag]));
    const currentByKey = new Map(getUserTags(draftTags).map((tag) => [tag.key, tag]));
    const addedTags = getUserTags(draftTags).filter((tag) => !initialByKey.has(tag.key));
    const removedTags = getUserTags(initialDraftTags).filter((tag) => !currentByKey.has(tag.key));
    const initialActors = new Set(initialDraftActorIds);
    const currentActors = new Set(draftActorIds);
    return {
      addedTags,
      removedTags,
      addedActorIds: draftActorIds.filter((actorId) => !initialActors.has(actorId)),
      removedActorIds: initialDraftActorIds.filter((actorId) => !currentActors.has(actorId)),
      actorModeChanged: draftActorMode !== initialDraftActorMode,
    };
  }, [draftActorIds, draftActorMode, draftTags, initialDraftActorIds, initialDraftActorMode, initialDraftTags]);

  const changeCount = diff.addedTags.length + diff.removedTags.length + diff.addedActorIds.length + diff.removedActorIds.length + (diff.actorModeChanged ? 1 : 0) + (actorDataDirty ? 1 : 0);
  const dirty = changeCount > 0;
  const selectedActorProfiles = useMemo(
    () => draftActorIds.map((actorId) => draftActorProfiles[actorId] ?? null),
    [draftActorIds, draftActorProfiles],
  );
  const missingActorIds = useMemo(
    () => draftActorIds.filter((actorId) => !draftActorProfiles[actorId]),
    [draftActorIds, draftActorProfiles],
  );

  const reset = useCallback(() => {
    setDraftTags(initialDraftTags);
    setDraftActorIds(initialDraftActorIds);
    setDraftActorMode(initialDraftActorMode);
    setActorDataDirty(false);
  }, [initialDraftActorIds, initialDraftActorMode, initialDraftTags]);

  const commitTags = useCallback(() => {
    setInitialDraftTags(draftTags);
  }, [draftTags]);

  const commitActors = useCallback(() => {
    setInitialDraftActorIds(draftActorIds);
    setInitialDraftActorMode(draftActorMode);
    setActorDataDirty(false);
  }, [draftActorIds, draftActorMode]);

  return {
    addActorNames,
    automaticActorIds: automaticIds,
    actorDataDirty,
    commitActors,
    commitTags,
    dirty,
    draftActorIds,
    draftActorMode,
    draftActorProfiles,
    draftActorTagDefinitions,
    draftTags,
    draftUserTags: getUserTags(draftTags),
    diff,
    changeCount,
    removeTag,
    replaceUserTags,
    reset,
    restoreAutomaticActors,
    selectedActorProfiles,
    missingActorIds,
    setActorIds,
    undoActor,
    undoTag,
  };
}
