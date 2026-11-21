import { Check, Copy, Search, UserRound, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ModalDialog } from "./ModalDialog";
import {
  filterActorCopyNames,
  normalizeActorCopyNames,
  partitionActorCopyNamesByGender,
  resolveActorCopyArchiveIds,
  shouldShowActorCopyFilter,
  type ActorCopyMode,
} from "./actorCopyCore.mjs";

export type ActorCopyArchiveTarget = { id: string; name: string; gender?: string };

type ActorCopyDialogProps = {
  isOpen: boolean;
  names: readonly string[];
  /**
   * 每位演员的档案目标：名单里能对上档案的演员，行尾多一个"查看档案"按钮。
   * 以前只给第一位一个出口，名单里其他演员在弹窗里没有任何可达路径。
   */
  archiveTargets?: readonly ActorCopyArchiveTarget[];
  /**
   * 是否在列表与整份复制里过滤男演员。只有档案明确标成 male 的演员会被过滤，
   * 性别未知/缺失的保留；开关本身由调用方持久化。
   */
  hideMaleActors: boolean;
  onToggleHideMaleActors: (hideMaleActors: boolean) => void;
  onOpenActorArchive?: (actorId: string) => void;
  onClose: () => void;
  /** 返回是否真的写进了剪贴板：失败时不点亮"已复制"，让用户知道还要重试。 */
  onCopy: (names: string[], mode: ActorCopyMode) => Promise<boolean>;
};

type CopiedKey = "" | "lines" | "inline" | `name:${string}`;

/**
 * 演员表复制弹窗。
 *
 * 顶栏只放得下"首位 + 剩余人数"，真正要逐个复制时在这里展开。演员可能接近
 * 解析上限（100 位），所以名单自己滚动、超过 8 位才出现筛选框，页脚再给
 * "每行一位 / 顿号一行"两个整份复制出口。
 */
export function ActorCopyDialog({
  isOpen,
  names,
  archiveTargets,
  hideMaleActors,
  onToggleHideMaleActors,
  onOpenActorArchive,
  onClose,
  onCopy,
}: ActorCopyDialogProps) {
  const [query, setQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<CopiedKey>("");
  const resetCopiedTimerRef = useRef<number | null>(null);
  const normalizedNames = useMemo(() => normalizeActorCopyNames(names), [names]);
  const totalCount = normalizedNames.length;
  const { names: nonMaleNames, maleNames } = useMemo(
    () => partitionActorCopyNamesByGender(normalizedNames, archiveTargets),
    [archiveTargets, normalizedNames],
  );
  const maleCount = maleNames.length;
  // 过滤开启时只保留非男性演员；关闭时恢复整份名单。性别未知的演员始终保留。
  const visibleNames = hideMaleActors ? nonMaleNames : normalizedNames;
  const count = visibleNames.length;
  const filteredNames = useMemo(() => filterActorCopyNames(visibleNames, query), [visibleNames, query]);
  const archiveIdByName = useMemo(() => {
    const archiveIds = resolveActorCopyArchiveIds(normalizedNames, archiveTargets);
    return new Map(normalizedNames.map((name, index) => [name, archiveIds[index] ?? null]));
  }, [archiveTargets, normalizedNames]);
  const showFilter = shouldShowActorCopyFilter(count);
  const descriptionSummary = hideMaleActors && maleCount
    ? `共 ${totalCount} 位演员，已过滤 ${maleCount} 位男演员。`
    : `共 ${totalCount} 位演员。`;
  const isCopiedAllLines = copiedKey === "lines";
  const isCopiedAllInline = copiedKey === "inline";

  const clearCopiedTimer = () => {
    if (resetCopiedTimerRef.current === null) return;
    window.clearTimeout(resetCopiedTimerRef.current);
    resetCopiedTimerRef.current = null;
  };

  const markCopied = (key: CopiedKey) => {
    clearCopiedTimer();
    setCopiedKey(key);
    resetCopiedTimerRef.current = window.setTimeout(() => {
      resetCopiedTimerRef.current = null;
      setCopiedKey("");
    }, 1800);
  };

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setCopiedKey("");
    clearCopiedTimer();
  }, [isOpen]);

  useEffect(() => () => clearCopiedTimer(), []);

  const copyNames = async (namesToCopy: string[], mode: ActorCopyMode, key: CopiedKey) => {
    if (!namesToCopy.length) return;
    const didCopy = await onCopy(namesToCopy, mode);
    if (!didCopy) return;
    markCopied(key);
  };

  return (
    <ModalDialog
      open={isOpen && totalCount > 0}
      labelledBy="actor-copy-dialog-title"
      describedBy="actor-copy-dialog-description"
      onClose={onClose}
      className="actor-copy-dialog"
    >
      <button aria-label="关闭" className="dialog-close" type="button" onClick={onClose}>
        <X size={18} aria-hidden="true" />
      </button>

      <div className="dialog-icon"><Users size={26} aria-hidden="true" /></div>
      <div className="dialog-copy">
        <h2 id="actor-copy-dialog-title">复制演员名</h2>
        <p id="actor-copy-dialog-description">
          {descriptionSummary}
          点击姓名只复制这一位，行尾头像按钮打开该演员的档案，也可以一次复制整份演员表。
        </p>
      </div>

      {maleCount > 0 ? (
        <label className="actor-copy-gender-filter">
          <input
            type="checkbox"
            checked={hideMaleActors}
            data-dialog-initial-focus={count === 0 ? true : undefined}
            onChange={(event) => onToggleHideMaleActors(event.currentTarget.checked)}
          />
          <span>过滤男演员</span>
          <span className="actor-copy-gender-filter-count">
            {hideMaleActors ? `已过滤 ${maleCount} 位` : `未过滤 ${maleCount} 位`}
          </span>
        </label>
      ) : null}

      {showFilter ? (
        <label className="actor-copy-filter">
          <Search size={15} aria-hidden="true" />
          <input
            aria-label="筛选演员名"
            data-dialog-initial-focus
            placeholder="筛选演员名"
            type="text"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <span aria-live="polite">{filteredNames.length} / {count}</span>
        </label>
      ) : null}

      <div className="actor-copy-list" role="group" aria-label={`演员表，共 ${count} 位`}>
        {filteredNames.map((name) => {
          const isCopied = copiedKey === `name:${name}`;
          const archiveId = archiveIdByName.get(name) ?? null;
          return (
            <div className={`actor-copy-row${isCopied ? " is-copied" : ""}`} key={name}>
              <button
                className="actor-copy-row-copy"
                type="button"
                title={`复制演员名：${name}`}
                onClick={() => void copyNames([name], "inline", `name:${name}`)}
              >
                <span>{name}</span>
                {isCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              </button>
              {archiveId && onOpenActorArchive ? (
                <button
                  className="actor-copy-row-archive"
                  type="button"
                  title={`查看 ${name} 的演员档案`}
                  aria-label={`查看 ${name} 的演员档案`}
                  onClick={() => {
                    onClose();
                    onOpenActorArchive(archiveId);
                  }}
                >
                  <UserRound size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}
        {!filteredNames.length ? (
          <p className="actor-copy-empty">
            {count
              ? "没有匹配的演员名。"
              : `当前影片的 ${totalCount} 位演员都标记为男性，关闭“过滤男演员”后可查看。`}
          </p>
        ) : null}
      </div>

      <div className="actor-copy-actions">
        <span className="actor-copy-actions-note">
          {hideMaleActors && maleCount
            ? count
              ? `已过滤 ${maleCount} 位男演员，整份复制也只包含其余 ${count} 位。`
              : `已过滤 ${maleCount} 位男演员，当前没有可复制的演员。`
            : showFilter
              ? "筛选只影响列表，整份复制仍然是全部演员。"
              : "演员名会按当前顺序复制。"}
        </span>
        <button
          className="secondary-button actor-copy-inline-button"
          type="button"
          title="用顿号连接成一行"
          disabled={!count}
          onClick={() => void copyNames(visibleNames, "inline", "inline")}
        >
          {isCopiedAllInline ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {isCopiedAllInline ? "已复制为一行" : "复制为一行"}
        </button>
        <button
          className="primary-button actor-copy-all-button"
          data-dialog-initial-focus={showFilter || count === 0 ? undefined : true}
          type="button"
          title="每位演员一行"
          disabled={!count}
          onClick={() => void copyNames(visibleNames, "lines", "lines")}
        >
          {isCopiedAllLines ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {isCopiedAllLines ? "已复制整份" : `复制全部（${count} 位）`}
        </button>
      </div>
    </ModalDialog>
  );
}
