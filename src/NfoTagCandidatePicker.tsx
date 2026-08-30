import { Check, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { NfoTagCandidate } from "./tagUtils";

type NfoCandidateFilter = "all" | "pending" | "added";

type NfoTagCandidatePickerProps = {
  candidates: NfoTagCandidate[];
  isPending: boolean;
  resetKey: string;
  onAdd: (labels: string[]) => void | Promise<void>;
};

export function NfoTagCandidatePicker({ candidates, isPending, resetKey, onAdd }: NfoTagCandidatePickerProps) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<NfoCandidateFilter>("pending");
  const [visibleLimit, setVisibleLimit] = useState(100);

  useEffect(() => {
    setSelectedKeys(new Set());
    setFilter("pending");
    setVisibleLimit(100);
  }, [resetKey]);

  useEffect(() => {
    setSelectedKeys((current) => {
      const next = new Set(Array.from(current).filter((key) => candidates.some((candidate) => candidate.key === key && !candidate.isAlreadyAdded)));
      if (next.size === current.size && Array.from(next).every((key) => current.has(key))) return current;
      return next;
    });
  }, [candidates]);

  const selectableCandidates = candidates.filter((candidate) => !candidate.isAlreadyAdded);
  const selectedCandidates = selectableCandidates.filter((candidate) => selectedKeys.has(candidate.key));
  const visibleCandidates = useMemo(() => candidates
    .filter((candidate) => filter === "all" || (filter === "added" ? candidate.isAlreadyAdded : !candidate.isAlreadyAdded))
    .sort((a, b) => Number(a.isAlreadyAdded) - Number(b.isAlreadyAdded)), [candidates, filter]);
  const sourceLabel = (candidate: NfoTagCandidate) => candidate.sources
    .map((source) => source === "tag" ? "TAG" : "类型")
    .join(" · ");

  const selectAllPending = () => setSelectedKeys(new Set(selectableCandidates.map((candidate) => candidate.key)));

  return (
    <section className="nfo-workspace-panel" aria-labelledby="nfo-tag-candidate-title">
      <div className="nfo-workspace-heading">
        <div>
          <span className="tag-section-kicker">外部元数据</span>
          <h3 id="nfo-tag-candidate-title">NFO 候选</h3>
          <p>{selectableCandidates.length ? `${selectableCandidates.length} 项尚未加入当前标签` : candidates.length ? "NFO 候选均已在当前标签中" : "当前影片没有可导入的 NFO 候选"}</p>
        </div>
        <span className="tag-count-badge">{selectableCandidates.length}</span>
      </div>

      <div className="nfo-filter-row" role="group" aria-label="NFO 候选筛选">
        {([
          ["all", `全部 ${candidates.length}`],
          ["pending", `未添加 ${selectableCandidates.length}`],
          ["added", `已存在 ${candidates.length - selectableCandidates.length}`],
        ] as const).map(([value, label]) => (
          <button
            aria-pressed={filter === value}
            className={`nfo-filter-button${filter === value ? " active" : ""}`}
            key={value}
            type="button"
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="nfo-candidate-toolbar">
        <button className="nfo-toolbar-button" type="button" disabled={!selectableCandidates.length || isPending} onClick={selectAllPending}>
          <Check size={14} aria-hidden="true" /> 选择全部未添加
        </button>
        <span className="nfo-selection-count">已选 {selectedCandidates.length} 项</span>
        <button
          className={`primary-button nfo-candidate-submit${isPending ? " loading" : ""}`}
          type="button"
          disabled={!selectedCandidates.length || isPending}
          onClick={() => void onAdd(selectedCandidates.map((candidate) => candidate.label))}
        >
          {isPending ? <RefreshCw aria-hidden="true" size={14} /> : <Check aria-hidden="true" size={14} />}
          {isPending ? "加入中" : `添加已选（${selectedCandidates.length}）`}
        </button>
      </div>

      {filter === "pending" && !selectableCandidates.length ? (
        <div className="tag-panel-empty nfo-complete-state"><Check size={18} aria-hidden="true" /><span>NFO 候选均已在当前标签中</span></div>
      ) : visibleCandidates.length ? (
        <div className="nfo-candidate-grid custom-scrollbar" role="list" aria-label="NFO 标签候选">
          {visibleCandidates.slice(0, visibleLimit).map((candidate) => (
            <label className={`nfo-candidate-row${candidate.isAlreadyAdded ? " is-added" : ""}`} key={candidate.key}>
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
              <span className="nfo-candidate-rail" aria-hidden="true" />
              <span className="nfo-candidate-copy">
                <strong>{candidate.label}</strong>
                <small>{candidate.isAlreadyAdded ? "已存在" : sourceLabel(candidate)}</small>
              </span>
            </label>
          ))}
          {visibleCandidates.length > visibleLimit ? <button className="expand-inline-button" type="button" onClick={() => setVisibleLimit((limit) => limit + 100)}>继续显示 100 项</button> : null}
        </div>
      ) : (
        <div className="tag-panel-empty">没有符合当前筛选的候选。</div>
      )}
    </section>
  );
}
