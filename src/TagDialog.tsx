import { ArrowLeft, Check, ChevronRight, Eye, Plus, RefreshCw, RotateCcw, Search, Tags, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import { ModalDialog } from "./ModalDialog";
import type { ActorProfile, ActorProfileStore, ActorSource } from "./playerTypes";
import { NfoTagCandidatePicker } from "./NfoTagCandidatePicker";
import type { TagDialogActorMode, TagDialogDiff } from "./useTagDialogDraft";
import { normalizeActorKey } from "./actorNfoCore.mjs";
import { createPinyinSearchVariants, normalizeTagKey, preloadPinyinSearch, type NfoTagCandidate, type TagInputSuggestion, type TagMergeSuggestion } from "./tagUtils";

type DialogOffset = {
  x: number;
  y: number;
};

export type TagDialogMergePrompt = {
  pendingTags: string[];
  suggestion: TagMergeSuggestion;
};

type TagDialogTask = "tags" | "nfo" | "actors";
type TagInputOption =
  | { type: "suggestion"; suggestion: TagInputSuggestion }
  | { type: "create" };

type TagDialogProps = {
  isOpen: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  isDragging: boolean;
  offset: DialogOffset;
  currentVideoId: string;
  currentVideoName: string;
  currentVideoTags: string[];
  systemTags: string[];
  /** 已被标签管理软删除（隐藏）的标签 key：在编辑面里仍可见，但要标出来，避免"我明明删了它还在这儿"的困惑。 */
  hiddenTagKeys: ReadonlySet<string>;
  nfoTagCandidates: NfoTagCandidate[];
  nfoActorIds: string[];
  commonTags: Array<{ label: string; count: number }>;
  allTags: Array<{ label: string; count: number }>;
  recentTags: Array<{ label: string; count: number }>;
  actorProfiles: ActorProfileStore;
  selectedActorProfiles: Array<ActorProfile | null>;
  missingActorIds: string[];
  currentActorIds: string[];
  currentActorSource: ActorSource | null;
  actorDraftMode: TagDialogActorMode;
  tagDiff: TagDialogDiff;
  changeCount: number;
  isTagInputActor: boolean;
  tagInput: string;
  tagInputSuggestions: TagInputSuggestion[];
  tagQuery: string;
  resolvedActiveTagSuggestionIndex: number;
  activeTagSuggestionId?: string;
  isTagSuggestionLoading: boolean;
  hasActorTagSuggestions: boolean;
  tagMergePrompt: TagDialogMergePrompt | null;
  tagMessage: string;
  hasCurrentVideo: boolean;
  isSaving: boolean;
  isDirty: boolean;
  onClose: () => void;
  onResetDraft: () => void;
  onSaveChanges: () => void;
  onRemoveTag: (tag: string) => void;
  onAddNfoTags: (tags: string[]) => void | Promise<void>;
  onQuickAddTag: (tag: string) => void;
  onActorIdsChange: (actorIds: string[]) => void;
  onCreateActor: (name: string) => void;
  onRestoreAutomaticActors: () => void;
  onUndoTag: (key: string, kind: "added" | "removed") => void;
  onUndoActor: (actorId: string, kind: "added" | "removed") => void;
  onSubmitActorName: (name: string) => void;
  onSubmitActorNameAsNewTag: () => void;
  onSubmitTagInput: () => void;
  onTagInputChange: (value: string) => void;
  onTagInputActorChange: (value: boolean) => void;
  onActiveTagSuggestionIndexChange: (updater: (index: number) => number) => void;
  onSelectTagSuggestion: (tag: string) => void;
  onApplyTagMergeSuggestion: () => void;
  onKeepTagMergeSuggestion: () => void;
  onCancelTagMergeSuggestion: () => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
};

function actorSourceLabel(source: ActorSource | null) {
  return source === "manual" ? "人工" : source === "nfo" ? "NFO" : source === "tag" ? "演员标签" : "未识别";
}

function actorModeLabel(mode: TagDialogActorMode) {
  return mode === "manual" ? "人工维护" : "自动识别";
}

function ChangeLedger({
  actorProfiles,
  currentActorIds,
  currentTags,
  diff,
  isMobile = false,
  nfoActorIds,
  onClose,
  onUndoActor,
  onUndoTag,
  onViewCurrent,
  showCurrentData,
  systemTags,
  currentActorSource,
  draftActorMode,
}: {
  actorProfiles: ActorProfileStore;
  currentActorIds: string[];
  currentTags: string[];
  diff: TagDialogDiff;
  isMobile?: boolean;
  onClose?: () => void;
  onUndoActor: (actorId: string, kind: "added" | "removed") => void;
  onUndoTag: (key: string, kind: "added" | "removed") => void;
  onViewCurrent: () => void;
  showCurrentData: boolean;
  systemTags: string[];
  currentActorSource: ActorSource | null;
  draftActorMode: TagDialogActorMode;
  nfoActorIds: string[];
}) {
  const addedCount = diff.addedTags.length + diff.addedActorIds.length;
  const removedCount = diff.removedTags.length + diff.removedActorIds.length;
  const actorName = (actorId: string) => actorProfiles[actorId]?.name ?? actorId;

  return (
    <aside className={`tag-change-ledger${isMobile ? " tag-change-ledger-mobile" : " tag-change-ledger-desktop"}`} aria-label="本次变更">
      <div className="ledger-heading">
        <div>
          <span className="tag-section-kicker">编辑决策表</span>
          <h3>本次变更</h3>
        </div>
        {isMobile && onClose ? <button className="icon-button ledger-close" type="button" aria-label="关闭变更" onClick={onClose}><X size={16} /></button> : null}
        <span className="ledger-totals"><b>+{addedCount}</b><b>−{removedCount}</b></span>
      </div>

      {diff.addedTags.length || diff.removedTags.length ? (
        <section className="ledger-group">
          <h4>标签</h4>
          {diff.addedTags.map((tag) => (
            <LedgerRow key={`tag-added:${tag.key}`} tone="added" label={tag.label} meta={tag.addedFrom === "nfo" ? "NFO" : tag.addedFrom === "quick" ? "快捷" : "手动"} onUndo={() => onUndoTag(tag.key, "added")} />
          ))}
          {diff.removedTags.map((tag) => (
            <LedgerRow key={`tag-removed:${tag.key}`} tone="removed" label={tag.label} meta="人工" onUndo={() => onUndoTag(tag.key, "removed")} />
          ))}
        </section>
      ) : null}

      {diff.addedActorIds.length || diff.removedActorIds.length || diff.actorModeChanged ? (
        <section className="ledger-group">
          <h4>演员</h4>
          {diff.addedActorIds.map((actorId) => (
            <LedgerRow key={`actor-added:${actorId}`} tone="added" label={actorName(actorId)} meta={nfoActorIds.includes(actorId) ? "NFO → 人工" : "人工"} onUndo={() => onUndoActor(actorId, "added")} />
          ))}
          {diff.removedActorIds.map((actorId) => (
            <LedgerRow key={`actor-removed:${actorId}`} tone="removed" label={actorName(actorId)} meta="人工" onUndo={() => onUndoActor(actorId, "removed")} />
          ))}
          {diff.actorModeChanged ? <div className="ledger-mode-change"><span className="ledger-signal neutral">↔</span><span>演员来源</span><small>{actorSourceLabel(currentActorSource)} → {actorModeLabel(draftActorMode)}</small></div> : null}
        </section>
      ) : null}

      {!diff.addedTags.length && !diff.removedTags.length && !diff.addedActorIds.length && !diff.removedActorIds.length && !diff.actorModeChanged ? (
        <div className="ledger-empty">尚未修改</div>
      ) : null}
      <button className="ledger-view-current" type="button" onClick={onViewCurrent}><Eye size={14} aria-hidden="true" />查看当前完整数据</button>
      {showCurrentData ? (
        <div className="ledger-current-data" role="dialog" aria-label="当前完整数据">
          <div className="ledger-current-heading"><strong>当前完整数据</strong><button className="icon-button" type="button" aria-label="关闭当前完整数据" onClick={onViewCurrent}><X size={14} /></button></div>
          <h5>标签 · {systemTags.length + currentTags.length}</h5>
          <div className="ledger-current-chips">{[...systemTags, ...currentTags].map((tag) => <span key={tag}>{tag}</span>)}</div>
          <h5>演员 · {currentActorIds.length}</h5>
          <div className="ledger-current-actors">{currentActorIds.length ? currentActorIds.map((actorId) => <span key={actorId}>{actorName(actorId)}</span>) : <small>暂无演员</small>}</div>
        </div>
      ) : null}
    </aside>
  );
}

function LedgerRow({ label, meta, onUndo, tone }: { label: string; meta: string; onUndo: () => void; tone: "added" | "removed" }) {
  return (
    <div className="ledger-row">
      <span className={`ledger-signal ${tone}`}>{tone === "added" ? "+" : "−"}</span>
      <span className="ledger-row-copy"><strong>{label}</strong><small>{meta}</small></span>
      <button className="ledger-undo" type="button" onClick={onUndo}>撤销</button>
    </div>
  );
}

export function TagDialog({
  isOpen,
  dialogRef,
  isDragging,
  offset,
  currentVideoId,
  currentVideoName,
  currentVideoTags,
  systemTags,
  hiddenTagKeys,
  nfoTagCandidates,
  nfoActorIds,
  commonTags,
  allTags,
  recentTags,
  actorProfiles,
  selectedActorProfiles,
  missingActorIds,
  currentActorIds,
  currentActorSource,
  actorDraftMode,
  tagDiff,
  changeCount,
  isTagInputActor,
  tagInput,
  tagInputSuggestions,
  tagQuery,
  resolvedActiveTagSuggestionIndex,
  activeTagSuggestionId,
  isTagSuggestionLoading,
  hasActorTagSuggestions,
  tagMergePrompt,
  tagMessage,
  hasCurrentVideo,
  isSaving,
  isDirty,
  onClose,
  onResetDraft,
  onSaveChanges,
  onRemoveTag,
  onAddNfoTags,
  onQuickAddTag,
  onActorIdsChange,
  onCreateActor,
  onRestoreAutomaticActors,
  onUndoTag,
  onUndoActor,
  onSubmitActorName,
  onSubmitActorNameAsNewTag,
  onSubmitTagInput,
  onTagInputChange,
  onTagInputActorChange,
  onActiveTagSuggestionIndexChange,
  onSelectTagSuggestion,
  onApplyTagMergeSuggestion,
  onKeepTagMergeSuggestion,
  onCancelTagMergeSuggestion,
  onPointerCancel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: TagDialogProps) {
  const [activeTask, setActiveTask] = useState<TagDialogTask>("tags");
  const [actorQuery, setActorQuery] = useState("");
  const [actorResultLimit, setActorResultLimit] = useState(20);
  const [showAllTags, setShowAllTags] = useState(false);
  const [allTagQuery, setAllTagQuery] = useState("");
  const [showCurrentTags, setShowCurrentTags] = useState(false);
  const [showCurrentTagSearch, setShowCurrentTagSearch] = useState(false);
  const [currentTagQuery, setCurrentTagQuery] = useState("");
  const [showLedger, setShowLedger] = useState(false);
  const [showCurrentData, setShowCurrentData] = useState(false);
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const [showActorNotice, setShowActorNotice] = useState(false);
  const [pinyinReady, setPinyinReady] = useState(false);
  const tagInputSuggestionsRef = useRef<HTMLDivElement>(null);
  const taskOrder: TagDialogTask[] = ["tags", "nfo", "actors"];
  const normalizedTagQuery = normalizeTagKey(tagQuery);
  const systemTagKeys = useMemo(() => new Set(systemTags.map(normalizeTagKey)), [systemTags]);
  const visibleCurrentTags = useMemo(
    () => currentVideoTags.filter((tag) => !systemTagKeys.has(normalizeTagKey(tag))),
    [currentVideoTags, systemTagKeys],
  );
  const filteredCurrentTags = useMemo(() => {
    const query = normalizeTagKey(currentTagQuery);
    return query ? visibleCurrentTags.filter((tag) => normalizeTagKey(tag).includes(query)) : visibleCurrentTags;
  }, [currentTagQuery, visibleCurrentTags]);
  const filteredAllTags = useMemo(() => {
    const query = normalizeTagKey(allTagQuery);
    return query ? allTags.filter((tag) => normalizeTagKey(tag.label).includes(query)) : allTags;
  }, [allTagQuery, allTags]);
  const hasExactTagSuggestion = visibleCurrentTags.some((tag) => normalizeTagKey(tag) === normalizedTagQuery)
    || tagInputSuggestions.some((tag) => tag.kind !== "actor" && tag.key === normalizedTagQuery);
  const shouldOfferCreateTag = !hasExactTagSuggestion && !hasActorTagSuggestions;
  const hasTagSearchResults = tagInputSuggestions.length > 0 || shouldOfferCreateTag;
  const tagInputOptions: TagInputOption[] = hasActorTagSuggestions
    ? tagInputSuggestions.flatMap<TagInputOption>((suggestion, index) => index === 0
      ? [{ type: "suggestion", suggestion }, { type: "create" }]
      : [{ type: "suggestion", suggestion }])
    : tagInputSuggestions.map((suggestion) => ({ type: "suggestion", suggestion }));
  const tagInputOptionCount = tagInputOptions.length;
  const actorList = useMemo(
    () => Object.values(actorProfiles).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
    [actorProfiles],
  );
  const normalizedActorQuery = normalizeTagKey(actorQuery);
  const normalizedActorNameQuery = normalizeActorKey(actorQuery);
  const actorSearchEntries = useMemo(() => actorList.map((actor) => ({
    actor,
    nameKey: normalizeActorKey(actor.name),
    nameTagKey: normalizeTagKey(actor.name),
    aliases: actor.aliases.map((alias) => ({ ...alias, actorKey: normalizeActorKey(alias.label), tagKey: normalizeTagKey(alias.label), pinyin: pinyinReady ? createPinyinSearchVariants(alias.label) : null })),
    pinyin: pinyinReady ? createPinyinSearchVariants(actor.name) : null,
  })), [actorList, pinyinReady]);
  const actorMatches = useMemo(() => {
    if (!normalizedActorQuery) return [];
    const matches = actorSearchEntries.flatMap(({ actor, aliases, nameKey, nameTagKey, pinyin }) => {
      if (currentActorIds.includes(actor.id)) return [];
      const exactName = nameKey === normalizedActorNameQuery || nameTagKey === normalizedActorQuery;
      const exactAlias = aliases.find((alias) => alias.actorKey === normalizedActorNameQuery || alias.tagKey === normalizedActorQuery);
      const prefixName = nameKey.startsWith(normalizedActorNameQuery) || nameTagKey.startsWith(normalizedActorQuery);
      const prefixAlias = aliases.find((alias) => alias.actorKey.startsWith(normalizedActorNameQuery) || alias.tagKey.startsWith(normalizedActorQuery));
      const nameContains = nameKey.includes(normalizedActorNameQuery) || nameTagKey.includes(normalizedActorQuery);
      const containsAlias = aliases.find((alias) => alias.actorKey.includes(normalizedActorNameQuery) || alias.tagKey.includes(normalizedActorQuery));
      const pinyinName = pinyin && (pinyin.fullPinyin.startsWith(normalizedActorQuery) || pinyin.initials.startsWith(normalizedActorQuery));
      const pinyinAlias = aliases.find((alias) => alias.pinyin && (alias.pinyin.fullPinyin.startsWith(normalizedActorQuery) || alias.pinyin.initials.startsWith(normalizedActorQuery)));
      const rank = exactName ? 0 : exactAlias ? 1 : prefixName ? 2 : prefixAlias ? 3 : nameContains || containsAlias ? 4 : pinyinName || pinyinAlias ? 5 : 99;
      const hit = rank < 99;
      if (!hit) return [];
      const reason = exactAlias || prefixAlias || containsAlias || pinyinAlias ? `别名：${exactAlias?.label ?? prefixAlias?.label ?? containsAlias?.label ?? pinyinAlias?.label}`
        : rank === 0 ? "精确姓名" : rank === 2 ? "姓名前缀" : rank === 5 ? "拼音匹配" : "姓名包含";
      return [{ actor, reason, rank }];
    });
    return matches.sort((a, b) => a.rank - b.rank || a.actor.name.localeCompare(b.actor.name, undefined, { numeric: true, sensitivity: "base" }));
  }, [actorSearchEntries, currentActorIds, normalizedActorNameQuery, normalizedActorQuery]);
  const nfoActors = nfoActorIds.flatMap((actorId) => actorProfiles[actorId] && !currentActorIds.includes(actorId) ? [actorProfiles[actorId]] : []);
  const recentActors = actorList
    .filter((actor) => !currentActorIds.includes(actor.id) && !nfoActorIds.includes(actor.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);

  useEffect(() => {
    if (!isOpen) {
      setShowDiscardDialog(false);
      return;
    }
    setActiveTask("tags");
    setActorQuery("");
    setActorResultLimit(20);
    setShowAllTags(false);
    setAllTagQuery("");
    setShowCurrentTags(false);
    setShowCurrentTagSearch(false);
    setCurrentTagQuery("");
    setShowLedger(false);
    setShowCurrentData(false);
    setShowDiscardDialog(false);
    setShowActorNotice(false);
  }, [currentVideoId, isOpen]);
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    void preloadPinyinSearch().then((ready) => {
      if (!cancelled) setPinyinReady(ready);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);
  useEffect(() => {
    tagInputSuggestionsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [resolvedActiveTagSuggestionIndex]);
  useEffect(() => {
    if (!isOpen) return;
    const selector = activeTask === "tags" ? (showAllTags ? ".all-tags-search-input" : '[data-dialog-initial-focus="true"]') : activeTask === "nfo" ? ".nfo-filter-button" : 'input[aria-label="搜索演员"]';
    window.requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }));
  }, [activeTask, dialogRef, isOpen, showAllTags]);

  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setShowDiscardDialog(true);
    else onClose();
  };
  const changeActors = (nextIds: string[]) => {
    if (actorDraftMode !== "manual") setShowActorNotice(true);
    onActorIdsChange(nextIds);
  };
  const createActor = () => {
    if (!actorQuery.trim()) return;
    if (actorDraftMode !== "manual") setShowActorNotice(true);
    onCreateActor(actorQuery.trim());
    setActorQuery("");
  };
  const submitActiveTagInputOption = () => {
    const option = tagInputOptions[resolvedActiveTagSuggestionIndex];
    if (option?.type === "create") {
      onSubmitActorNameAsNewTag();
      return;
    }
    const suggestion = option?.suggestion;
    if (suggestion?.kind === "actor") onSubmitActorName(suggestion.label);
    else if (suggestion) onSelectTagSuggestion(suggestion.label);
  };
  const handleTaskKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, task: TagDialogTask) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = taskOrder.indexOf(task);
    const nextIndex = (index + (event.key === "ArrowRight" ? 1 : -1) + taskOrder.length) % taskOrder.length;
    setActiveTask(taskOrder[nextIndex]);
  };
  const actorSource = actorDraftMode === "manual" ? "人工" : actorSourceLabel(currentActorSource);

  return (
    <>
      <ModalDialog
        open={isOpen}
        labelledBy="tag-dialog-title"
        describedBy="tag-dialog-description"
        onClose={requestClose}
        busy={isSaving}
        dialogRef={dialogRef}
        backdropClassName="tag-dialog-backdrop"
        className={`tag-dialog${isDragging ? " dragging" : ""}`}
        surfaceProps={{ style: { transform: `translate(${offset.x}px, ${offset.y}px)` } }}
      >
        <div className="tag-workbench-shell">
          <button aria-label="关闭" className="dialog-close" type="button" onClick={requestClose}><X size={18} /></button>
          <header
            className="tag-dialog-header"
            onPointerCancel={onPointerCancel}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          >
            <div className="tag-dialog-title-mark"><Tags size={19} /></div>
            <div className="dialog-copy">
              <h2 id="tag-dialog-title">编辑影片元数据</h2>
              <p id="tag-dialog-description">{currentVideoName || "未选择视频"}</p>
              <span className="tag-dialog-summary">{systemTags.length + visibleCurrentTags.length} 个标签 · {currentActorIds.length} 位演员 · 演员来源 {actorSource}</span>
            </div>
          </header>

          <nav className="tag-task-nav" aria-label="元数据编辑任务" role="tablist">
            <TaskTab active={activeTask === "tags"} id="tag-task-tab-tags" label="标签" count={systemTags.length + visibleCurrentTags.length} panelId="tag-task-panel-tags" onClick={() => setActiveTask("tags")} onKeyDown={(event) => handleTaskKeyDown(event, "tags")} />
            <TaskTab active={activeTask === "nfo"} id="tag-task-tab-nfo" label="NFO 候选" count={nfoTagCandidates.filter((candidate) => !candidate.isAlreadyAdded).length} panelId="tag-task-panel-nfo" onClick={() => setActiveTask("nfo")} onKeyDown={(event) => handleTaskKeyDown(event, "nfo")} />
            <TaskTab active={activeTask === "actors"} id="tag-task-tab-actors" label="演员" count={currentActorIds.length} panelId="tag-task-panel-actors" onClick={() => setActiveTask("actors")} onKeyDown={(event) => handleTaskKeyDown(event, "actors")} />
          </nav>

          <div className="tag-workbench-body">
            <main className="tag-workspace" id={`tag-task-panel-${activeTask}`} role="tabpanel" aria-labelledby={`tag-task-tab-${activeTask}`}>
              {activeTask === "tags" ? (
                <section className="tag-task-panel" aria-labelledby="tag-panel-title">
                  {showAllTags ? <AllTagsWorkspaceView allTags={filteredAllTags} hasCurrentVideo={hasCurrentVideo} isTagSuggestionLoading={isTagSuggestionLoading} query={allTagQuery} totalCount={allTags.length} onBack={() => { setShowAllTags(false); setAllTagQuery(""); }} onQueryChange={setAllTagQuery} onQuickAddTag={onQuickAddTag} /> : <>
                  <div className="tag-panel-heading"><div><span className="tag-section-kicker">人工输入</span><h3 id="tag-panel-title">添加标签</h3></div><span className="tag-panel-hint">按 Enter 确认</span></div>
                  <form
                    className="tag-composer"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (hasActorTagSuggestions) submitActiveTagInputOption(); else onSubmitTagInput();
                    }}
                  >
                    <div className="tag-composer-input-wrap"><Search size={16} aria-hidden="true" /><input data-dialog-initial-focus value={tagInput} placeholder="输入标签、演员名或拼音" onChange={(event) => onTagInputChange(event.target.value)} onKeyDown={(event) => {
                      if (tagInputOptionCount && event.key === "ArrowDown") { event.preventDefault(); onActiveTagSuggestionIndexChange((index) => (index + 1) % tagInputOptionCount); return; }
                      if (tagInputOptionCount && event.key === "ArrowUp") { event.preventDefault(); onActiveTagSuggestionIndexChange((index) => (index - 1 + tagInputOptionCount) % tagInputOptionCount); return; }
                      if (tagInputOptionCount && event.key === "Enter") { event.preventDefault(); submitActiveTagInputOption(); return; }
                      if (event.key === "Escape" && tagInput) { event.preventDefault(); onTagInputChange(""); }
                    }} disabled={!hasCurrentVideo} role="combobox" aria-autocomplete="list" aria-expanded={Boolean(tagQuery)} aria-controls={tagQuery ? "tag-input-suggestions" : undefined} aria-activedescendant={activeTagSuggestionId} /></div>
                    <button className={`primary-button tag-composer-submit${isTagSuggestionLoading ? " loading" : ""}`} type="submit" disabled={!hasCurrentVideo || !tagInput.trim() || isTagSuggestionLoading}>{isTagSuggestionLoading ? <RefreshCw size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}{isTagSuggestionLoading ? "查询中" : "添加"}</button>
                  </form>
                  <label className="tag-actor-toggle"><input type="checkbox" checked={isTagInputActor} onChange={(event) => onTagInputActorChange(event.target.checked)} /><span aria-hidden="true" className="tag-actor-toggle-box" /><span>将本次输入识别为演员名</span></label>

                  {tagQuery && hasTagSearchResults ? (
                    <section className="tag-search-results" aria-labelledby="tag-search-results-title"><strong id="tag-search-results-title">候选</strong><div ref={tagInputSuggestionsRef} className="tag-input-suggestions custom-scrollbar" id="tag-input-suggestions" role="listbox" aria-label="演员或标签候选">
                      {tagInputOptions.map((option, index) => option.type === "create" ? <button className={`tag-suggestion-row${index === resolvedActiveTagSuggestionIndex ? " active" : ""}`} id={`tag-input-suggestion-${index}`} key="create-actor-name-tag" type="button" role="option" aria-selected={index === resolvedActiveTagSuggestionIndex} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => onActiveTagSuggestionIndexChange(() => index)} onClick={onSubmitActorNameAsNewTag}><span>新建标签“{tagQuery}”</span><small>仅作为普通标签</small></button> : <button className={`tag-suggestion-row${index === resolvedActiveTagSuggestionIndex ? " active" : ""}`} id={`tag-input-suggestion-${index}`} key={`${option.suggestion.kind ?? "tag"}:${option.suggestion.actorId ?? ""}:${option.suggestion.key}`} type="button" role="option" aria-selected={index === resolvedActiveTagSuggestionIndex} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => onActiveTagSuggestionIndexChange(() => index)} onClick={() => option.suggestion.kind === "actor" ? onSubmitActorName(option.suggestion.label) : onSelectTagSuggestion(option.suggestion.label)}><span>{option.suggestion.kind === "actor" ? `命中演员名“${option.suggestion.label}”` : option.suggestion.label}</span><small>{option.suggestion.kind === "actor" ? "添加为影片演员" : `${option.suggestion.count} 部`}</small></button>)}
                      {shouldOfferCreateTag ? <button className="tag-suggestion-row create" type="button" onMouseDown={(event) => event.preventDefault()} onClick={onSubmitTagInput}><span>新建标签“{tagQuery}”</span></button> : null}
                    </div></section>
                  ) : null}
                  {tagMergePrompt ? <div className="tag-merge-prompt inline"><div><strong>发现相近标签</strong><p>“{tagMergePrompt.suggestion.newTag}” 和已有标签 “{tagMergePrompt.suggestion.existingTag}” 可能是{tagMergePrompt.suggestion.reason}。</p></div><div className="tag-merge-actions"><button className="primary-button" type="button" onClick={onApplyTagMergeSuggestion}>采用已有标签</button><button className="secondary-button" type="button" onClick={onKeepTagMergeSuggestion}>保留新标签</button><button className="secondary-button" type="button" onClick={onCancelTagMergeSuggestion}>取消</button></div></div> : null}

                  <section className="tag-current-section" aria-labelledby="current-tag-title"><div className="tag-panel-subheading"><div><span className="tag-section-kicker">当前草稿</span><h3 id="current-tag-title">当前标签 <small>{systemTags.length + visibleCurrentTags.length}</small></h3></div><button className="text-button" type="button" disabled={!visibleCurrentTags.length} onClick={() => setShowCurrentTagSearch((open) => !open)}>{showCurrentTagSearch ? "关闭搜索" : "搜索当前标签"}</button></div>{showCurrentTagSearch ? <div className="inline-search-field"><Search size={14} aria-hidden="true" /><input value={currentTagQuery} placeholder="筛选当前标签" onChange={(event) => setCurrentTagQuery(event.target.value)} /></div> : null}<div className={`current-tag-list${showCurrentTags ? " expanded" : ""}`}>{systemTags.map((tag) => <div className="tag-editor-chip current-tag-chip system" key={`system:${tag}`}><span>{tag}</span><small>系统</small></div>)}{(showCurrentTags ? filteredCurrentTags : filteredCurrentTags.slice(0, 14)).map((tag) => { const isHiddenTag = hiddenTagKeys.has(normalizeTagKey(tag)); return <div className={`tag-editor-chip current-tag-chip${isHiddenTag ? " is-hidden-tag" : ""}`} key={normalizeTagKey(tag)} title={isHiddenTag ? "该标签已在标签管理里删除（只影响显示）；在这里移除才会真正删掉它" : undefined}><span>{tag}</span>{isHiddenTag ? <small>已删除</small> : null}<button className="tag-chip-remove" type="button" aria-label={`移除标签${tag}`} onClick={() => onRemoveTag(tag)}><X size={12} /></button></div>; })}</div>{filteredCurrentTags.length > 14 && !showCurrentTags ? <button className="expand-inline-button" type="button" onClick={() => setShowCurrentTags(true)}>展开其余 {filteredCurrentTags.length - 14} 个</button> : null}{!systemTags.length && !visibleCurrentTags.length ? <div className="tag-panel-empty">当前视频还没有标签。</div> : null}{visibleCurrentTags.length > 0 && !filteredCurrentTags.length ? <div className="tag-panel-empty">没有匹配的当前标签。</div> : null}</section>

                  {(recentTags.length || commonTags.length || allTags.length) ? <section className="quick-tag-section" aria-label="快捷标签"><div className="tag-panel-subheading"><div><span className="tag-section-kicker">快速归档</span><h3>快捷添加</h3></div><span className="tag-panel-hint">点击即可加入草稿</span></div>{recentTags.length ? <QuickTagGroup label="最近使用" tags={recentTags.slice(0, 8)} disabled={!hasCurrentVideo || isTagSuggestionLoading} onQuickAddTag={onQuickAddTag} /> : null}{commonTags.length ? <QuickTagGroup label="常用标签" tags={commonTags.slice(0, 12)} disabled={!hasCurrentVideo || isTagSuggestionLoading} onQuickAddTag={onQuickAddTag} /> : null}{allTags.length ? <div className="all-tags-browser"><button className="all-tags-toggle" type="button" onClick={() => setShowAllTags(true)}><span><Tags size={14} aria-hidden="true" />浏览全部标签</span><small>{allTags.length} 个<ChevronRight size={14} aria-hidden="true" /></small></button></div> : null}</section> : null}
                  </>}
                </section>
              ) : activeTask === "nfo" ? <NfoTagCandidatePicker candidates={nfoTagCandidates} isPending={isTagSuggestionLoading} resetKey={`${currentVideoId}:${isOpen ? "open" : "closed"}`} onAdd={onAddNfoTags} /> : (
                <section className="actor-workspace-panel" aria-labelledby="actor-panel-title">
                  <div className="actor-panel-heading"><div><span className="tag-section-kicker">人物关联</span><h3 id="actor-panel-title">演员管理</h3><p>{actorDraftMode === "manual" ? "修改将在保存后作为人工名单使用" : "当前名单来自自动识别"}</p></div>{actorDraftMode === "manual" ? <button className="secondary-button compact-button" type="button" onClick={onRestoreAutomaticActors}><RotateCcw size={14} aria-hidden="true" />恢复自动</button> : null}</div>
                  <section className="selected-actor-section" aria-labelledby="current-actors-title"><div className="selected-actor-heading"><div><span className="tag-section-kicker">当前名单</span><h3 id="current-actors-title">当前演员 <small>（{currentActorIds.length}）</small></h3></div><span className="actor-source-badge">{actorSource}</span></div>{missingActorIds.length ? <div className="actor-data-warning" role="alert">有 {missingActorIds.length} 个演员资料无法读取：{missingActorIds.join("、")}。请检查演员数据。</div> : null}{selectedActorProfiles.length ? <div className="selected-actor-tray">{selectedActorProfiles.map((actor, index) => actor ? <span className="actor-chip" key={actor.id}><UserRound size={13} aria-hidden="true" />{actor.name}<button type="button" aria-label={`移除演员 ${actor.name}`} onClick={() => changeActors(currentActorIds.filter((actorId) => actorId !== actor.id))}><X size={12} /></button></span> : <span className="actor-chip actor-chip-missing" key={`missing:${currentActorIds[index]}`}><UserRound size={13} aria-hidden="true" />资料缺失 · {currentActorIds[index]}</span>)}</div> : <div className="tag-panel-empty">暂未选择演员</div>}</section>
                  <form className="actor-search-composer" onSubmit={(event) => event.preventDefault()}><div className="tag-composer-input-wrap"><Search size={16} aria-hidden="true" /><input value={actorQuery} maxLength={120} placeholder="搜索姓名、别名或拼音" onChange={(event) => { setActorQuery(event.target.value); setActorResultLimit(20); }} disabled={!hasCurrentVideo} aria-label="搜索演员" /></div><button className="primary-button" type="button" onClick={createActor} disabled={!normalizedActorQuery || Boolean(actorMatches.length) || !hasCurrentVideo}><Plus size={15} aria-hidden="true" />新增</button></form>
                  {showActorNotice ? <div className="actor-mode-notice" role="status">修改后将改为人工维护，继续操作即可。</div> : null}
                  {normalizedActorQuery ? <section className="actor-result-section" aria-label="演员搜索结果"><div className="tag-panel-subheading"><div><span className="tag-section-kicker">本地索引</span><h3>搜索结果 <small>{actorMatches.length}</small></h3></div></div>{actorMatches.length ? <div className="actor-result-list custom-scrollbar">{actorMatches.slice(0, actorResultLimit).map(({ actor, reason }) => <button className="actor-result-row" key={actor.id} type="button" onClick={() => { changeActors([...currentActorIds, actor.id]); setActorQuery(""); }}><span className="actor-result-main"><strong>{actor.name}</strong><small>{reason}</small></span><Plus size={15} aria-hidden="true" /></button>)}{actorMatches.length > actorResultLimit ? <button className="expand-inline-button" type="button" onClick={() => setActorResultLimit((limit) => limit + 20)}>继续显示 20 条</button> : null}</div> : <div className="actor-create-empty"><span>没有匹配演员</span><button className="secondary-button" type="button" onClick={createActor}>新增演员“{actorQuery.trim()}”</button></div>}</section> : <><ActorSuggestionGroup title="NFO 建议" actors={nfoActors} emptyText="当前 NFO 没有新的演员建议" onAdd={(actorId) => changeActors([...currentActorIds, actorId])} /><ActorSuggestionGroup title="近期更新" actors={recentActors} emptyText="暂无近期更新演员，请搜索姓名、别名或拼音" onAdd={(actorId) => changeActors([...currentActorIds, actorId])} /></>}
                </section>
              )}
            </main>
            <ChangeLedger actorProfiles={actorProfiles} currentActorIds={currentActorIds} currentTags={currentVideoTags} currentActorSource={currentActorSource} draftActorMode={actorDraftMode} diff={tagDiff} nfoActorIds={nfoActorIds} onUndoActor={onUndoActor} onUndoTag={onUndoTag} onViewCurrent={() => setShowCurrentData((open) => !open)} showCurrentData={showCurrentData} systemTags={systemTags} />
          </div>

          {showLedger ? <ChangeLedger actorProfiles={actorProfiles} currentActorIds={currentActorIds} currentTags={currentVideoTags} currentActorSource={currentActorSource} draftActorMode={actorDraftMode} diff={tagDiff} nfoActorIds={nfoActorIds} isMobile onClose={() => setShowLedger(false)} onUndoActor={onUndoActor} onUndoTag={onUndoTag} onViewCurrent={() => setShowCurrentData((open) => !open)} showCurrentData={showCurrentData} systemTags={systemTags} /> : null}
          <footer className="tag-dialog-footer"><button className="mobile-ledger-button" type="button" onClick={() => setShowLedger(true)}><span>变更</span>{changeCount ? <b>{changeCount}</b> : null}</button><div className="tag-dialog-status"><span>{isSaving ? "正在保存更改…" : changeCount ? `已修改 ${changeCount} 项` : "尚未修改"}</span>{tagMessage ? <span className="tag-dialog-message" role="alert">{tagMessage}</span> : null}</div><div className="tag-dialog-footer-actions"><button className="secondary-button" type="button" onClick={requestClose} disabled={isSaving}>取消</button><button className="primary-button save-changes-button" type="button" disabled={!isDirty || isSaving || Boolean(tagMergePrompt)} onClick={onSaveChanges}>{isSaving ? <RefreshCw size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}{isSaving ? "保存中" : "保存更改"}</button></div></footer>
        </div>
      </ModalDialog>
      <ModalDialog open={showDiscardDialog} nested labelledBy="tag-discard-title" describedBy="tag-discard-description" onClose={() => setShowDiscardDialog(false)} className="tag-discard-dialog">
        <div className="tag-discard-content"><div className="tag-dialog-title-mark"><X size={17} /></div><div><h2 id="tag-discard-title">放弃 {changeCount} 项更改？</h2><p id="tag-discard-description">当前草稿还没有保存，关闭后这些更改会丢失。</p></div></div><div className="tag-dialog-footer-actions"><button className="secondary-button" type="button" onClick={() => setShowDiscardDialog(false)}>继续编辑</button><button className="danger-button" type="button" onClick={() => { onResetDraft(); setShowDiscardDialog(false); onClose(); }}>放弃更改</button></div>
      </ModalDialog>
    </>
  );
}

function TaskTab({ active, count, id, label, onClick, onKeyDown, panelId }: { active: boolean; count: number; id: string; label: string; onClick: () => void; onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void; panelId: string }) {
  return <button aria-controls={panelId} aria-selected={active} className={`tag-task-tab${active ? " active" : ""}`} id={id} role="tab" type="button" onClick={onClick} onKeyDown={onKeyDown}><span>{label}</span><b>{count}</b></button>;
}

function AllTagsWorkspaceView({ allTags, hasCurrentVideo, isTagSuggestionLoading, onBack, onQueryChange, onQuickAddTag, query, totalCount }: { allTags: Array<{ label: string; count: number }>; hasCurrentVideo: boolean; isTagSuggestionLoading: boolean; onBack: () => void; onQueryChange: (value: string) => void; onQuickAddTag: (tag: string) => void; query: string; totalCount: number }) {
  return <div className="all-tags-workspace-view"><div className="all-tags-view-heading"><button className="text-button all-tags-back-button" type="button" onClick={onBack}><ArrowLeft size={14} aria-hidden="true" />返回标签工作台</button><div><span className="tag-section-kicker">全库索引</span><h3 id="tag-panel-title">全部标签 <small>{totalCount}</small></h3></div></div><label className="inline-search-field all-tags-search-field"><Search size={14} aria-hidden="true" /><input className="all-tags-search-input" value={query} placeholder="搜索全部标签" onChange={(event) => onQueryChange(event.target.value)} /></label>{allTags.length ? <div className="all-tags-list">{allTags.map((tag) => <button className="quick-tag-chip" key={normalizeTagKey(tag.label)} type="button" disabled={!hasCurrentVideo || isTagSuggestionLoading} onClick={() => onQuickAddTag(tag.label)}><span>{tag.label}</span><small>{tag.count ? `${tag.count} 部` : "未统计"}</small></button>)}</div> : <div className="tag-panel-empty">没有匹配的标签。</div>}</div>;
}

function QuickTagGroup({ disabled, label, onQuickAddTag, tags }: { disabled: boolean; label: string; onQuickAddTag: (tag: string) => void; tags: Array<{ label: string; count: number }> }) {
  return <div className="quick-tag-group"><div className="quick-tag-heading"><span>{label}</span><small>{tags.length} 个</small></div><div className="quick-tag-list">{tags.map((tag) => <button className="quick-tag-chip" key={normalizeTagKey(tag.label)} type="button" disabled={disabled} onClick={() => onQuickAddTag(tag.label)}><span>{tag.label}</span><small>{tag.count ? `${tag.count} 部` : "刚刚使用"}</small></button>)}</div></div>;
}

function ActorSuggestionGroup({ actors, emptyText, onAdd, title }: { actors: Array<{ id: string; name: string }>; emptyText: string; onAdd: (actorId: string) => void; title: string }) {
  return <section className="actor-suggestion-group"><div className="quick-tag-heading"><span>{title}</span><small>{actors.length}</small></div>{actors.length ? <div className="actor-suggestion-list">{actors.map((actor) => <button className="actor-suggestion-row" key={actor.id} type="button" onClick={() => onAdd(actor.id)}><span>{actor.name}</span><Plus size={14} aria-hidden="true" /></button>)}</div> : <div className="actor-suggestion-empty">{emptyText}</div>}</section>;
}
