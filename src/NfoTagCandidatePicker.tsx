import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import type { NfoTagCandidate } from "./tagUtils";

type NfoTagCandidatePickerProps = {
  candidates: NfoTagCandidate[];
  isPending: boolean;
  resetKey: string;
  onAdd: (labels: string[]) => void | Promise<void>;
};

export function NfoTagCandidatePicker({ candidates, isPending, resetKey, onAdd }: NfoTagCandidatePickerProps) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setSelectedKeys(new Set());
  }, [resetKey]);

  useEffect(() => {
    setSelectedKeys((current) => {
      const next = new Set(Array.from(current).filter((key) => candidates.some((candidate) => candidate.key === key && !candidate.isAlreadyAdded)));
      if (next.size === current.size && Array.from(next).every((key) => current.has(key))) return current;
      return next;
    });
  }, [candidates]);

  if (!candidates.length) return null;

  const selectableCandidates = candidates.filter((candidate) => !candidate.isAlreadyAdded);
  const selectedCandidates = selectableCandidates.filter((candidate) => selectedKeys.has(candidate.key));
  const sourceLabel = (candidate: NfoTagCandidate) => candidate.sources
    .map((source) => source === "tag" ? "TAG" : "类型")
    .join(" · ");

  return (
    <details className="nfo-tag-candidate-picker">
      <summary className="nfo-tag-candidate-header">
        <div>
          <strong id="nfo-tag-candidate-title">NFO 标签候选（{candidates.length}）</strong>
          <span>来自同名 NFO，可选择后添加</span>
        </div>
        <span className="nfo-tag-candidate-summary-meta">
          <small>{selectableCandidates.length ? `${selectableCandidates.length} 项未添加` : "均已添加"}</small>
          <ChevronDown className="nfo-tag-candidate-chevron" aria-hidden="true" size={16} />
        </span>
      </summary>
      <div className="nfo-tag-candidate-actions">
        <button
          className="nfo-tag-candidate-action"
          type="button"
          disabled={!selectableCandidates.length || isPending}
          onClick={() => setSelectedKeys(new Set(selectableCandidates.map((candidate) => candidate.key)))}
        >
          全选未添加
        </button>
        <button
          className="nfo-tag-candidate-action"
          type="button"
          disabled={!selectedKeys.size || isPending}
          onClick={() => setSelectedKeys(new Set())}
        >
          清空
        </button>
        <button
          className={`primary-button nfo-tag-candidate-submit${isPending ? " loading" : ""}`}
          type="button"
          disabled={!selectedCandidates.length || isPending}
          onClick={() => void onAdd(selectedCandidates.map((candidate) => candidate.label))}
        >
          {isPending ? <RefreshCw aria-hidden="true" size={14} /> : <Check aria-hidden="true" size={14} />}
          {isPending ? "处理中" : `添加已选（${selectedCandidates.length}）`}
        </button>
      </div>
      <div className="nfo-tag-candidate-list custom-scrollbar">
        {candidates.map((candidate) => (
          <label className={`nfo-tag-candidate${candidate.isAlreadyAdded ? " is-added" : ""}`} key={candidate.key}>
            <input
              type="checkbox"
              checked={candidate.isAlreadyAdded || selectedKeys.has(candidate.key)}
              disabled={candidate.isAlreadyAdded || isPending}
              onChange={() => setSelectedKeys((current) => {
                const next = new Set(current);
                if (next.has(candidate.key)) next.delete(candidate.key); else next.add(candidate.key);
                return next;
              })}
            />
            <span className="nfo-tag-candidate-label">{candidate.label}</span>
            <small className="nfo-tag-candidate-source">{candidate.isAlreadyAdded ? "已添加" : sourceLabel(candidate)}</small>
          </label>
        ))}
      </div>
    </details>
  );
}
