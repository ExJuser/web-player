import { Search, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ModalDialog } from "./ModalDialog";
import type { ActorProfileStore } from "./playerTypes";

type BatchActorAssignDialogProps = {
  isOpen: boolean;
  /** 这次要指定的影片数：文案里说清楚，避免选完才发现数量不对。 */
  videoCount: number;
  /** 正在落盘：按钮显示"保存中"，避免重复提交。 */
  isPending?: boolean;
  profiles: ActorProfileStore;
  onClose: () => void;
  /** 传空 actorIds + newActorName 表示新建一位演员。 */
  onAssign: (actorIds: string[], newActorName?: string) => void;
};

/**
 * 待归档片目的批量指定演员弹窗。
 *
 * 只选一位：批量场景下"这批片都是 A 和 B"容易把选错的人一起写进所有影片，
 * 多演员影片仍然走单部影片的「纠正演员」。输入不存在的名字时按"新建并指定"处理。
 */
export function BatchActorAssignDialog({ isOpen, isPending = false, videoCount, profiles, onClose, onAssign }: BatchActorAssignDialogProps) {
  const [query, setQuery] = useState("");
  const [selectedActorId, setSelectedActorId] = useState<string | null>(null);
  const [newActorName, setNewActorName] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setSelectedActorId(null);
    setNewActorName("");
  }, [isOpen]);

  const actors = useMemo(
    () => Object.values(profiles).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })),
    [profiles],
  );
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase();
  const matchedActors = normalizedQuery
    ? actors.filter((actor) => [actor.name, ...actor.aliases.map((alias) => alias.label)].some((name) => name.normalize("NFKC").toLocaleLowerCase().includes(normalizedQuery)))
    : actors;
  const isCreatingActor = Boolean(normalizedQuery) && !matchedActors.length && Boolean(newActorName.trim());
  const canSubmit = Boolean(selectedActorId) || isCreatingActor;

  return (
    <ModalDialog open={isOpen} labelledBy="batch-actor-assign-title" describedBy="batch-actor-assign-description" onClose={onClose} className="actor-edit-dialog batch-actor-assign-dialog">
      <button className="dialog-close" type="button" aria-label="关闭" onClick={onClose}><X size={18} /></button>
      <div className="dialog-copy">
        <h2 id="batch-actor-assign-title">为 {videoCount} 部影片指定演员</h2>
        <p id="batch-actor-assign-description">所选影片都会写入同一位演员的人工名单；之后仍可在单部影片里纠正。</p>
      </div>
      <label className="actor-new-field">
        <span>搜索演员姓名或别名</span>
        <div className="tag-composer-input-wrap">
          <Search size={15} aria-hidden="true" />
          <input
            data-dialog-initial-focus
            value={query}
            maxLength={120}
            placeholder="输入姓名筛选，或直接输入新演员名"
            aria-label="搜索或新增演员"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </label>
      <div className="actor-checkbox-list custom-scrollbar" role="radiogroup" aria-label="演员列表">
        {matchedActors.map((actor) => (
          <label key={actor.id}>
            <input
              type="radio"
              name="batch-assign-actor"
              checked={selectedActorId === actor.id}
              onChange={() => { setSelectedActorId(actor.id); setNewActorName(""); }}
            />
            <span>{actor.name}</span>
          </label>
        ))}
        {!matchedActors.length ? (
          <div className="ai-empty-state">
            {normalizedQuery
              ? "没有匹配的演员。确认姓名无误后，会按输入的名字新建一位。"
              : "还没有任何演员，请先在下方输入姓名。"}
          </div>
        ) : null}
      </div>
      <label className="actor-new-field">
        <span>或新建一位演员</span>
        <input
          value={newActorName}
          maxLength={120}
          placeholder="输入新演员姓名"
          aria-label="新建演员姓名"
          onChange={(event) => { setNewActorName(event.target.value); if (event.target.value.trim()) setSelectedActorId(null); }}
        />
        {isCreatingActor ? <small>将新建演员「{newActorName.trim()}」并指定给这 {videoCount} 部影片。</small> : <small>输入已存在的姓名时，请直接在上方列表选择。</small>}
      </label>
      <div className="dialog-actions">
        <button
          className="primary-button"
          type="button"
          disabled={!canSubmit || isPending}
          onClick={() => {
            if (selectedActorId) onAssign([selectedActorId]);
            else if (isCreatingActor) onAssign([], newActorName.trim());
          }}
        >
          <UserPlus size={16} /> {isPending ? "保存中…" : `指定给 ${videoCount} 部影片`}
        </button>
        <button className="secondary-button" type="button" onClick={onClose}>取消</button>
      </div>
    </ModalDialog>
  );
}
