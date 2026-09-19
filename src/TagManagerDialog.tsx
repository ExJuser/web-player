import { Check, EyeOff, RotateCcw, Search, Tags, Trash2, Type, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { ModalDialog } from "./ModalDialog";
import { maxManagedTagLength, type TagManagerEntry } from "./tagManager";
import { normalizeTagKey } from "./tagUtils";

type TagManagerDialogProps = {
  isOpen: boolean;
  entries: TagManagerEntry[];
  hiddenCount: number;
  isSaving: boolean;
  message: string;
  onClose: () => void;
  onRenameTag: (entry: TagManagerEntry, nextLabel: string) => void;
  onHideTag: (entry: TagManagerEntry) => void;
  onRestoreTag: (entry: TagManagerEntry) => void;
  onRestoreAllTags: () => void;
  onClearMessage: () => void;
};

/** 一次渲染的标签行数：全库标签可能上千，先渲染一批，"显示更多"再追加。 */
const tagManagerPageSize = 60;

export function TagManagerDialog({
  isOpen,
  entries,
  hiddenCount,
  isSaving,
  message,
  onClose,
  onRenameTag,
  onHideTag,
  onRestoreTag,
  onRestoreAllTags,
  onClearMessage,
}: TagManagerDialogProps) {
  const [query, setQuery] = useState("");
  const [showHiddenOnly, setShowHiddenOnly] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(tagManagerPageSize);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [pendingHide, setPendingHide] = useState<TagManagerEntry | null>(null);
  const [pendingRename, setPendingRename] = useState<{ entry: TagManagerEntry; nextLabel: string; target: TagManagerEntry } | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setEditingKey(null);
      setEditingLabel("");
      setPendingHide(null);
      setPendingRename(null);
      return;
    }
    setQuery("");
    setShowHiddenOnly(false);
    setVisibleLimit(tagManagerPageSize);
    setEditingKey(null);
    setEditingLabel("");
    setPendingHide(null);
    setPendingRename(null);
  }, [isOpen]);

  const filteredEntries = useMemo(() => {
    const queryKey = normalizeTagKey(query);
    return entries.filter((entry) => {
      if (showHiddenOnly && !entry.isHidden) return false;
      if (queryKey && !normalizeTagKey(entry.label).includes(queryKey)) return false;
      return true;
    });
  }, [entries, query, showHiddenOnly]);

  useEffect(() => {
    setVisibleLimit(tagManagerPageSize);
  }, [query, showHiddenOnly]);

  const visibleEntries = filteredEntries.slice(0, visibleLimit);
  const totalVideoCount = useMemo(
    () => entries.reduce((total, entry) => total + entry.videoCount, 0),
    [entries],
  );

  const startRename = (entry: TagManagerEntry) => {
    if (isSaving || entry.isActorTag) return;
    onClearMessage();
    setEditingKey(entry.key);
    setEditingLabel(entry.label);
  };
  const cancelRename = () => {
    setEditingKey(null);
    setEditingLabel("");
  };
  const commitRename = (entry: TagManagerEntry) => {
    if (isSaving) return;
    const nextLabel = editingLabel.trim();
    if (!nextLabel || nextLabel === entry.label) {
      cancelRename();
      return;
    }
    const target = entries.find((candidate) => candidate.key === normalizeTagKey(nextLabel));
    setEditingKey(null);
    if (target && target.key !== entry.key) {
      setPendingRename({ entry, nextLabel, target });
      return;
    }
    onRenameTag(entry, nextLabel);
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>, entry: TagManagerEntry) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename(entry);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelRename();
    }
  };

  return (
    <>
      <ModalDialog
        open={isOpen}
        labelledBy="tag-manager-title"
        describedBy="tag-manager-description"
        onClose={onClose}
        busy={isSaving}
        dialogRef={dialogRef}
        backdropClassName="tag-dialog-backdrop"
        className="tag-manager-dialog"
      >
        <header className="tag-manager-header">
          <span className="tag-manager-mark" aria-hidden="true"><Tags size={19} /></span>
          <div className="tag-manager-heading">
            <h2 id="tag-manager-title">标签管理</h2>
            <p id="tag-manager-description">
              全库 {entries.length} 个影片标签 · 覆盖 {totalVideoCount} 条标注
              {hiddenCount ? ` · 已删除 ${hiddenCount} 个` : ""}
            </p>
          </div>
          <button className="dialog-close" type="button" onClick={onClose} disabled={isSaving} title="关闭" aria-label="关闭标签管理" data-dialog-initial-focus>
            <X size={18} />
          </button>
        </header>

        <div className="tag-manager-toolbar">
          <label className="tag-manager-search">
            <Search size={15} aria-hidden="true" />
            <input
              value={query}
              maxLength={maxManagedTagLength}
              placeholder="搜索标签名"
              aria-label="搜索标签名"
              onChange={(event) => setQuery(event.target.value)}
            />
            {query ? <button type="button" aria-label="清空标签搜索" onClick={() => setQuery("")}><X size={13} /></button> : null}
          </label>
          <div className="tag-manager-filter" role="group" aria-label="标签范围">
            <button className={showHiddenOnly ? "" : "active"} type="button" aria-pressed={!showHiddenOnly} onClick={() => setShowHiddenOnly(false)}>全部</button>
            <button className={showHiddenOnly ? "active" : ""} type="button" aria-pressed={showHiddenOnly} onClick={() => setShowHiddenOnly(true)}>
              <EyeOff size={13} aria-hidden="true" />已删除 {hiddenCount}
            </button>
          </div>
        </div>

        <div className="tag-manager-body custom-scrollbar">
          {visibleEntries.length ? (
            <ul className="tag-manager-list">
              {visibleEntries.map((entry) => {
                const isEditing = editingKey === entry.key;
                // 改成已有标签名等于一次合并：保存前就说清楚，不要让用户以为只是改名。
                const editingKey2 = isEditing ? normalizeTagKey(editingLabel) : "";
                const mergeTarget = editingKey2 && editingKey2 !== entry.key
                  ? entries.find((candidate) => candidate.key === editingKey2) ?? null
                  : null;
                const renameSuggestions = isEditing && editingKey2
                  ? entries.filter((candidate) => candidate.key !== entry.key && normalizeTagKey(candidate.label).includes(editingKey2)).slice(0, 6)
                  : [];
                return (
                  <li className={`tag-manager-row${entry.isHidden ? " is-hidden" : ""}`} key={entry.key}>
                    <div className="tag-manager-row-main">
                      {isEditing ? (
                        <input
                          className="tag-manager-rename-input"
                          value={editingLabel}
                          maxLength={maxManagedTagLength}
                          autoFocus
                          aria-label={`重命名标签${entry.label}`}
                          onChange={(event) => setEditingLabel(event.target.value)}
                          onKeyDown={(event) => handleRenameKeyDown(event, entry)}
                        />
                      ) : (
                        <span className="tag-manager-label" title={entry.label}>{entry.label}</span>
                      )}
                      <span className="tag-manager-badges">
                        <small>{entry.videoCount ? `${entry.videoCount} 部影片` : "没有影片使用"}</small>
                        {isEditing && mergeTarget ? <em className="tag-manager-badge merge">将合并到“{mergeTarget.label}”</em> : null}
                        {entry.isActorTag ? <em className="tag-manager-badge actor">演员标签</em> : null}
                        {entry.isHidden ? <em className="tag-manager-badge hidden">已删除</em> : null}
                      </span>
                      {renameSuggestions.length ? (
                        <div className="tag-manager-rename-suggestions" role="listbox" aria-label="可合并的已有标签">
                          <span>已有标签，点击填入完整名称后合并</span>
                          {renameSuggestions.map((candidate) => (
                            <button
                              key={candidate.key}
                              type="button"
                              role="option"
                              aria-selected={candidate.key === editingKey2}
                              onClick={() => setEditingLabel(candidate.label)}
                            >
                              <strong>{candidate.label}</strong>
                              <small>{candidate.videoCount ? `${candidate.videoCount} 部影片` : "没有影片使用"}</small>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div className="tag-manager-row-actions">
                      {isEditing ? (
                        <>
                          <button className="primary-button compact-button" type="button" disabled={isSaving} onClick={() => commitRename(entry)}>
                            <Check size={14} aria-hidden="true" />保存
                          </button>
                          <button className="secondary-button compact-button" type="button" disabled={isSaving} onClick={cancelRename}>取消</button>
                        </>
                      ) : entry.isHidden ? (
                        <button
                          className="secondary-button compact-button"
                          type="button"
                          disabled={isSaving}
                          title={`恢复标签“${entry.label}”`}
                          onClick={() => onRestoreTag(entry)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />恢复
                        </button>
                      ) : (
                        <>
                          <button
                            className="secondary-button compact-button"
                            type="button"
                            disabled={isSaving || entry.isActorTag}
                            title={entry.isActorTag ? "演员标签请在演员视图里维护" : `重命名标签“${entry.label}”`}
                            aria-label={`重命名标签${entry.label}`}
                            onClick={() => startRename(entry)}
                          >
                            <Type size={14} aria-hidden="true" />重命名
                          </button>
                          <button
                            className="danger-button compact-button"
                            type="button"
                            disabled={isSaving || entry.isActorTag}
                            title={entry.isActorTag ? "演员标签请在演员视图里维护" : `删除标签“${entry.label}”`}
                            aria-label={`删除标签${entry.label}`}
                            onClick={() => { onClearMessage(); setPendingHide(entry); }}
                          >
                            <Trash2 size={14} aria-hidden="true" />删除
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="tag-manager-empty">
              {entries.length ? "没有匹配的标签。" : "当前媒体库还没有影片标签；在影片元数据里添加标签后会出现在这里。"}
            </div>
          )}
          {visibleEntries.length < filteredEntries.length ? (
            <button className="expand-inline-button tag-manager-more" type="button" onClick={() => setVisibleLimit((limit) => limit + tagManagerPageSize)}>
              显示更多（已显示 {visibleEntries.length} / {filteredEntries.length}）
            </button>
          ) : null}
        </div>

        <footer className="tag-manager-footer">
          <div className="tag-manager-status">
            <span>{isSaving ? "正在保存标签更改…" : "删除只影响显示：影片标签与播放数据都不会被改动，看图标签在图集里单独维护。"}</span>
            {message ? <span className="tag-manager-message" role="alert">{message}</span> : null}
          </div>
          <div className="tag-manager-footer-actions">
            {hiddenCount ? (
              <button className="secondary-button" type="button" disabled={isSaving} onClick={onRestoreAllTags}>
                <RotateCcw size={15} aria-hidden="true" />恢复全部
              </button>
            ) : null}
            <button className="primary-button" type="button" disabled={isSaving} onClick={onClose}>关闭</button>
          </div>
        </footer>
      </ModalDialog>

      <ModalDialog
        open={Boolean(pendingHide)}
        nested
        labelledBy="tag-manager-hide-title"
        describedBy="tag-manager-hide-description"
        className="tag-manager-confirm"
        onClose={() => setPendingHide(null)}
      >
        <div className="tag-manager-confirm-head">
          <span className="tag-manager-confirm-mark" aria-hidden="true"><Trash2 size={17} /></span>
          <div>
            <h2 id="tag-manager-hide-title">删除标签“{pendingHide?.label}”？</h2>
            <p id="tag-manager-hide-description">
              {pendingHide?.videoCount
                ? `使用它的 ${pendingHide.videoCount} 部影片不会被改动：标签仍留在影片数据里，只是不再显示、不再参与统计与搜索。`
                : "当前没有影片使用它，删除后只是从标签清单里隐藏。"}
              随时可以在“已删除”里恢复。
            </p>
          </div>
        </div>
        <div className="tag-manager-confirm-actions">
          <button className="secondary-button" type="button" onClick={() => setPendingHide(null)}>取消</button>
          <button
            className="danger-button"
            type="button"
            onClick={() => {
              const entry = pendingHide;
              setPendingHide(null);
              if (entry) onHideTag(entry);
            }}
          >
            <Trash2 size={15} aria-hidden="true" />删除标签
          </button>
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(pendingRename)}
        nested
        labelledBy="tag-manager-rename-title"
        describedBy="tag-manager-rename-description"
        className="tag-manager-confirm"
        onClose={() => setPendingRename(null)}
      >
        <div className="tag-manager-confirm-head">
          <span className="tag-manager-confirm-mark" aria-hidden="true"><Tags size={17} /></span>
          <div>
            <h2 id="tag-manager-rename-title">合并标签“{pendingRename?.entry.label}”到“{pendingRename?.target.label}”？</h2>
            <p id="tag-manager-rename-description">
              标签库中已存在“{pendingRename?.target.label}”。确认后，使用“{pendingRename?.entry.label}”的影片都会改关联到“{pendingRename?.target.label}”；原本同时拥有两个标签的影片只保留一个。影片播放时长、进度等数据按影片保留，不会丢失。
            </p>
          </div>
        </div>
        <div className="tag-manager-confirm-actions">
          <button className="secondary-button" type="button" onClick={() => setPendingRename(null)}>取消</button>
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              const rename = pendingRename;
              setPendingRename(null);
              if (rename) onRenameTag(rename.entry, rename.nextLabel);
            }}
          >
            <Check size={15} aria-hidden="true" />确认合并
          </button>
        </div>
      </ModalDialog>
    </>
  );
}
