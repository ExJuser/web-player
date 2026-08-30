import { useCallback, useEffect, useMemo, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { AiTagMergeSuggestionResponse, TagMergePrompt } from "./appTypes";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import type { LocalConfig } from "./mediaRootScanCache";
import { saveTagMergeDecisions } from "./playerStorage";
import type { ActorProfileStore, PlayerPreferences, TagMergeDecisionStore, VideoItem, VideoTagStore } from "./playerTypes";
import type { TagDraftSource } from "./useTagDialogDraft";
import {
  createTagInputSuggestions,
  createTagSearchIndex,
  createAvailableTagViews,
  createTagAdditionPlan,
  createTagPairKey,
  getActiveTagInputSegment,
  normalizeTagKey,
  parseTagInput,
  preloadPinyinSearch,
} from "./tagUtils";

type UseVideoTagControllerOptions = {
  activeTagSuggestionIndex: number;
  actorProfiles: ActorProfileStore;
  currentVideo: VideoItem | null;
  currentVideoTags: string[];
  isTagDialogOpen: boolean;
  isTagInputActor: boolean;
  isTagSuggestionLoading: boolean;
  isKnownActorName: (name: string) => boolean;
  localConfig: LocalConfig | null;
  onMarkActorTags: (tags: string[], force?: boolean) => void;
  onRemoveDraftTag: (tag: string) => void;
  onReplaceDraftTags: (nextTags: string[], addedTags: string[], addedFrom: TagDraftSource) => void;
  playerPreferencesRef: MutableRefObject<PlayerPreferences>;
  setActiveTagSuggestionIndex: Dispatch<SetStateAction<number>>;
  setIsTagSuggestionLoading: Dispatch<SetStateAction<boolean>>;
  setTagInput: Dispatch<SetStateAction<string>>;
  setTagMergeDecisions: Dispatch<SetStateAction<TagMergeDecisionStore>>;
  setTagMergePrompt: Dispatch<SetStateAction<TagMergePrompt | null>>;
  setTagMessage: Dispatch<SetStateAction<string>>;
  tagInput: string;
  tagMergeDecisionsRef: MutableRefObject<TagMergeDecisionStore>;
  tagMergePrompt: TagMergePrompt | null;
  videoTags: VideoTagStore;
  tagUsageVideoTags: VideoTagStore;
  videoTagsRef: MutableRefObject<VideoTagStore>;
};

export function useVideoTagController({
  activeTagSuggestionIndex,
  actorProfiles,
  currentVideo,
  currentVideoTags,
  isTagDialogOpen,
  isTagInputActor,
  isTagSuggestionLoading,
  isKnownActorName,
  localConfig,
  onMarkActorTags,
  onRemoveDraftTag,
  onReplaceDraftTags,
  playerPreferencesRef,
  setActiveTagSuggestionIndex,
  setIsTagSuggestionLoading,
  setTagInput,
  setTagMergeDecisions,
  setTagMergePrompt,
  setTagMessage,
  tagInput,
  tagMergeDecisionsRef,
  tagMergePrompt,
  videoTags,
  tagUsageVideoTags,
  videoTagsRef,
}: UseVideoTagControllerOptions) {
  const [pinyinReady, setPinyinReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void preloadPinyinSearch().then((ready) => {
      if (ready && !cancelled) setPinyinReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeTagInputSegment = useMemo(() => getActiveTagInputSegment(tagInput), [tagInput]);
  const actorSpecialTags = useMemo(() => {
    const seen = new Set<string>();
    return Object.values(actorProfiles).flatMap((profile) =>
      [profile.name, ...profile.aliases.map((alias) => alias.label)].flatMap((label) => {
        const key = normalizeTagKey(label);
        const identity = `${profile.id}\u0000${key}`;
        if (!key || seen.has(identity)) return [];
        seen.add(identity);
        return [{ actorId: profile.id, count: 0, key, kind: "actor" as const, label }];
      }),
    );
  }, [actorProfiles]);
  const tagSearchIndex = useMemo(
    () => createTagSearchIndex(videoTags, actorSpecialTags),
    // pinyinReady 变化时重建索引，让拼音匹配在模块加载完成后生效
    [actorSpecialTags, pinyinReady, videoTags],
  );
  const tagInputSuggestions = useMemo(() => {
    if (!isTagDialogOpen || !currentVideo || !activeTagInputSegment) return [];
    return createTagInputSuggestions({
      query: activeTagInputSegment,
      tagIndex: tagSearchIndex,
      currentTags: currentVideoTags,
    });
  }, [activeTagInputSegment, currentVideo, currentVideoTags, isTagDialogOpen, tagSearchIndex]);
  const tagViews = useMemo(() => {
    if (!isTagDialogOpen || !currentVideo) return { allTags: [], commonTags: [], recentTags: [] };
    return createAvailableTagViews({
      currentTags: currentVideoTags,
      recentTags: playerPreferencesRef.current.recentVideoTags,
      videoTags: tagUsageVideoTags,
    });
  }, [currentVideo, currentVideoTags, isTagDialogOpen, playerPreferencesRef, tagUsageVideoTags]);
  const { allTags, commonTags, recentTags } = tagViews;
  const hasActorTagSuggestions = tagInputSuggestions.some((suggestion) => suggestion.kind === "actor");
  const tagInputOptionCount = tagInputSuggestions.length + (hasActorTagSuggestions ? 1 : 0);
  const resolvedActiveTagSuggestionIndex = tagInputOptionCount
    ? Math.min(activeTagSuggestionIndex, tagInputOptionCount - 1)
    : 0;
  const activeTagSuggestionId = tagInputOptionCount
    ? `tag-input-suggestion-${resolvedActiveTagSuggestionIndex}`
    : undefined;

  const replaceTagMergeDecisions = useCallback((nextDecisions: TagMergeDecisionStore) => {
    tagMergeDecisionsRef.current = nextDecisions;
    setTagMergeDecisions(nextDecisions);
    saveTagMergeDecisions(nextDecisions).catch(() => {
      setTagMessage("无法保存标签合并选择。");
    });
  }, [setTagMergeDecisions, setTagMessage, tagMergeDecisionsRef]);

  const getAllLibraryTags = useCallback(() => {
    const seen = new Set<string>();
    const tags: string[] = [];
    [...Object.values(videoTagsRef.current).flat(), ...currentVideoTags].forEach((tag) => {
      const key = normalizeTagKey(tag);
      if (!key || seen.has(key)) return;
      seen.add(key);
      tags.push(tag);
    });
    return tags;
  }, [currentVideoTags, videoTagsRef]);

  const addTagsToCurrentVideo = useCallback(async (
    tags: string[],
    options?: { addedFrom?: TagDraftSource; skipActorMatch?: boolean; skipPrompt?: boolean; markAsActor?: boolean },
  ) => {
    if (!currentVideo) return;
    const { addedFrom = "input", markAsActor, skipActorMatch = false, skipPrompt = false } = options ?? {};
    const existingVideoTags = currentVideoTags;
    const allTags = getAllLibraryTags();
    const plan = createTagAdditionPlan({
      allTags,
      existingVideoTags,
      incomingTags: tags,
      isKnownActorName,
      mergeDecisions: tagMergeDecisionsRef.current,
      skipPrompt,
    });
    if (plan.status === "empty") {
      setTagMessage("请输入至少一个标签。");
      return;
    }

    const { addedTags, nextTags, offlineSuggestion, resolvedTags, unmatchedMergeTags } = plan;

    if (!skipPrompt && unmatchedMergeTags.length) {
      if (offlineSuggestion) {
        setTagMergePrompt({ pendingTags: resolvedTags, suggestion: offlineSuggestion, markAsActor });
        setTagMessage("");
        return;
      }

      if (localConfig?.ai.configured && allTags.length) {
        setIsTagSuggestionLoading(true);
        try {
          const aiSuggestion = await fetchJson<AiTagMergeSuggestionResponse>("/api/ai/tags/merge-suggestion", {
            method: "POST",
            body: JSON.stringify({ newTags: unmatchedMergeTags, existingTags: allTags }),
          });
          if (aiSuggestion.newTag && aiSuggestion.existingTag) {
            setTagMergePrompt({
              pendingTags: resolvedTags,
              suggestion: {
                newTag: aiSuggestion.newTag,
                existingTag: aiSuggestion.existingTag,
                reason: "相似标签",
                score: 0.86,
              },
              markAsActor,
            });
            setTagMessage(aiSuggestion.reason || "");
            return;
          }
        } catch {
          setTagMessage("AI 标签合并建议不可用，已使用离线规则。");
        } finally {
          setIsTagSuggestionLoading(false);
        }
      }
    }

    onReplaceDraftTags(nextTags, addedTags, addedFrom);
    setTagMessage(addedTags.length ? `已加入本次更改：${addedTags.join("、")}` : "没有新的标签可添加。");
    if (!skipActorMatch) onMarkActorTags(resolvedTags, markAsActor);
    setTagInput("");
    setTagMergePrompt(null);
  }, [
    currentVideo,
    currentVideoTags,
    getAllLibraryTags,
    isKnownActorName,
    localConfig,
    onMarkActorTags,
    onReplaceDraftTags,
    setIsTagSuggestionLoading,
    setTagInput,
    setTagMergePrompt,
    setTagMessage,
    tagMergeDecisionsRef,
    videoTagsRef,
  ]);

  const submitTagInput = useCallback(() => {
    if (isTagSuggestionLoading) return;
    void addTagsToCurrentVideo(parseTagInput(tagInput), { markAsActor: isTagInputActor });
  }, [addTagsToCurrentVideo, isTagInputActor, isTagSuggestionLoading, tagInput]);

  const submitTagInputSuggestion = useCallback((tag: string) => {
    if (isTagSuggestionLoading) return;
    const resolvedInput = tagInput.replace(/[^\s,，、;；|]*$/u, tag);
    void addTagsToCurrentVideo(parseTagInput(resolvedInput), { markAsActor: isTagInputActor });
  }, [addTagsToCurrentVideo, isTagInputActor, isTagSuggestionLoading, tagInput]);

  const submitActorNameSuggestion = useCallback((name: string) => {
    if (isTagSuggestionLoading || !isKnownActorName(name)) return;
    onMarkActorTags([name]);
    setTagInput("");
    setTagMergePrompt(null);
    setTagMessage("影片演员已添加。");
  }, [
    isKnownActorName,
    isTagSuggestionLoading,
    onMarkActorTags,
    setTagInput,
    setTagMergePrompt,
    setTagMessage,
  ]);

  const submitActorNameAsNewTag = useCallback(() => {
    if (isTagSuggestionLoading) return;
    void addTagsToCurrentVideo(parseTagInput(tagInput), { skipActorMatch: true, skipPrompt: true });
  }, [addTagsToCurrentVideo, isTagSuggestionLoading, tagInput]);

  const addNfoTagsToCurrentVideo = useCallback(async (tags: string[]) => {
    if (isTagSuggestionLoading) return;
    setIsTagSuggestionLoading(true);
    try {
      await addTagsToCurrentVideo(tags, { addedFrom: "nfo", skipActorMatch: true, markAsActor: false });
    } finally {
      setIsTagSuggestionLoading(false);
    }
  }, [addTagsToCurrentVideo, isTagSuggestionLoading, setIsTagSuggestionLoading]);

  useEffect(() => {
    setActiveTagSuggestionIndex(0);
  }, [activeTagInputSegment, setActiveTagSuggestionIndex, tagInputOptionCount]);

  const removeTagFromCurrentVideo = useCallback((tag: string) => {
    if (!currentVideo) return;
    onRemoveDraftTag(tag);
    setTagMessage(`已移除标签“${tag}”，尚未保存。`);
  }, [currentVideo, onRemoveDraftTag, setTagMessage]);

  const applyTagMergeSuggestion = useCallback(() => {
    if (!tagMergePrompt || !currentVideo) return;
    const { suggestion, pendingTags } = tagMergePrompt;
    const pairKey = createTagPairKey(suggestion.newTag, suggestion.existingTag);
    const nextDecisions = {
      ...tagMergeDecisionsRef.current,
      [pairKey]: {
        from: suggestion.newTag,
        to: suggestion.existingTag,
        decision: "merge" as const,
        updatedAt: Date.now(),
      },
    };
    tagMergeDecisionsRef.current = nextDecisions;
    setTagMergeDecisions(nextDecisions);
    const mergedTags = pendingTags.map((tag) =>
      normalizeTagKey(tag) === normalizeTagKey(suggestion.newTag) ? suggestion.existingTag : tag,
    );
    void addTagsToCurrentVideo(mergedTags, { skipPrompt: true, markAsActor: tagMergePrompt.markAsActor });
    saveTagMergeDecisions(nextDecisions).catch(() => setTagMessage("无法保存标签合并选择。"));
  }, [addTagsToCurrentVideo, currentVideo, setTagMergeDecisions, setTagMessage, tagMergeDecisionsRef, tagMergePrompt]);

  const keepTagMergeSuggestion = useCallback(() => {
    if (!tagMergePrompt) return;
    const { suggestion, pendingTags } = tagMergePrompt;
    const pairKey = createTagPairKey(suggestion.newTag, suggestion.existingTag);
    replaceTagMergeDecisions({
      ...tagMergeDecisionsRef.current,
      [pairKey]: {
        from: suggestion.newTag,
        to: suggestion.existingTag,
        decision: "keep",
        updatedAt: Date.now(),
      },
    });
    void addTagsToCurrentVideo(pendingTags, { skipPrompt: true, markAsActor: tagMergePrompt.markAsActor });
  }, [addTagsToCurrentVideo, replaceTagMergeDecisions, tagMergeDecisionsRef, tagMergePrompt]);

  return {
    activeTagInputSegment,
    activeTagSuggestionId,
    addTagsToCurrentVideo,
    addNfoTagsToCurrentVideo,
    allTags,
    applyTagMergeSuggestion,
    commonTags,
    getAllLibraryTags,
    hasActorTagSuggestions,
    keepTagMergeSuggestion,
    recentTags,
    removeTagFromCurrentVideo,
    resolvedActiveTagSuggestionIndex,
    submitActorNameAsNewTag,
    submitActorNameSuggestion,
    submitTagInput,
    submitTagInputSuggestion,
    tagInputSuggestions,
  };
}
