import { Check, Copy, Search, UserRound, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ModalDialog } from "./ModalDialog";
import {
  filterActorCopyNames,
  normalizeActorCopyNames,
  shouldShowActorCopyFilter,
  type ActorCopyMode,
} from "./actorCopyCore.mjs";

type ActorCopyDialogProps = {
  isOpen: boolean;
  names: readonly string[];
  /**
   * 第一位（通常是主演员）的档案入口：多演员时顶栏没有唯一的档案目标，
   * 由弹窗补一个"查看 TA 的演员档案"出口，避免多演员影片完全没有入口。
   */
  primaryActor?: { id: string; name: string } | null;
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
export function ActorCopyDialog({ isOpen, names, primaryActor, onOpenActorArchive, onClose, onCopy }: ActorCopyDialogProps) {
  const [query, setQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<CopiedKey>("");
  const resetCopiedTimerRef = useRef<number | null>(null);
  const normalizedNames = useMemo(() => normalizeActorCopyNames(names), [names]);
  const count = normalizedNames.length;
  const filteredNames = useMemo(() => filterActorCopyNames(normalizedNames, query), [normalizedNames, query]);
  const showFilter = shouldShowActorCopyFilter(count);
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
      open={isOpen && count > 0}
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
          共 {count} 位演员。点击姓名只复制这一位，也可以一次复制整份演员表。
        </p>
      </div>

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
          return (
            <button
              className={`actor-copy-row${isCopied ? " is-copied" : ""}`}
              key={name}
              type="button"
              title={`复制演员名：${name}`}
              onClick={() => void copyNames([name], "inline", `name:${name}`)}
            >
              <span>{name}</span>
              {isCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            </button>
          );
        })}
        {!filteredNames.length ? <p className="actor-copy-empty">没有匹配的演员名。</p> : null}
      </div>

      {primaryActor && onOpenActorArchive ? (
        <div className="actor-copy-archive-entry">
          <button
            className="secondary-button actor-copy-archive-button"
            type="button"
            onClick={() => {
              onClose();
              onOpenActorArchive(primaryActor.id);
            }}
          >
            <UserRound size={14} aria-hidden="true" />
            查看 {primaryActor.name} 的演员档案
          </button>
        </div>
      ) : null}

      <div className="actor-copy-actions">
        <span className="actor-copy-actions-note">
          {showFilter ? "筛选只影响列表，整份复制仍然是全部演员。" : "演员名会按当前顺序复制。"}
        </span>
        <button
          className="secondary-button actor-copy-inline-button"
          type="button"
          title="用顿号连接成一行"
          onClick={() => void copyNames(normalizedNames, "inline", "inline")}
        >
          {isCopiedAllInline ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {isCopiedAllInline ? "已复制为一行" : "复制为一行"}
        </button>
        <button
          className="primary-button actor-copy-all-button"
          data-dialog-initial-focus={showFilter ? undefined : true}
          type="button"
          title="每位演员一行"
          onClick={() => void copyNames(normalizedNames, "lines", "lines")}
        >
          {isCopiedAllLines ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {isCopiedAllLines ? "已复制整份" : `复制全部（${count} 位）`}
        </button>
      </div>
    </ModalDialog>
  );
}
