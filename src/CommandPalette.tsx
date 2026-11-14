import { CornerDownLeft, Loader2, Search, Sparkles, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { formatCommandSeconds } from "./aiCommandClient";
import { ModalDialog } from "./ModalDialog";
import type { CommandIntent } from "./commandTypes";
import type { CommandPaletteRow } from "./useCommandPaletteController";

type CommandPaletteProps = {
  isOpen: boolean;
  rows: CommandPaletteRow[];
  query: string;
  activeIndex: number;
  intent: CommandIntent | null;
  isIntentPending: boolean;
  message: string;
  isAiConfigured: boolean;
  onQueryChange: (value: string) => void;
  onActiveIndexChange: (index: number) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  onRunIndex: (index: number) => void;
  onResolveIntent: () => void;
  onClose: () => void;
};

function describeIntentPayload(intent: CommandIntent) {
  if (typeof intent.seconds === "number") return `跳到 ${formatCommandSeconds(intent.seconds)}`;
  if (intent.text) return `参数「${intent.text}」`;
  return "";
}

export function CommandPalette({
  isOpen,
  rows,
  query,
  activeIndex,
  intent,
  isIntentPending,
  message,
  isAiConfigured,
  onQueryChange,
  onActiveIndexChange,
  onKeyDown,
  onRunIndex,
  onResolveIntent,
  onClose,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  // 关闭后不把焦点还给浮层按钮（否则会抢走紧接着打开的面板焦点），
  // 交给 DialogStack 决定：有新的顶层面板就聚焦它，否则回到 body。
  const restoreFocusRef = useRef<HTMLElement | null>(typeof document === "undefined" ? null : document.body);

  useEffect(() => {
    if (!isOpen) return;
    const target = listRef.current?.querySelector<HTMLElement>(`[data-command-index="${activeIndex}"]`);
    target?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen, rows.length]);

  const optionId = (index: number) => `command-palette-option-${index}`;
  const payloadLabel = intent ? describeIntentPayload(intent) : "";

  return (
    <ModalDialog
      open={isOpen}
      labelledBy="command-palette-title"
      describedBy="command-palette-description"
      onClose={onClose}
      className="command-palette"
      backdropClassName="command-palette-backdrop"
      initialFocusRef={inputRef}
      restoreFocusRef={restoreFocusRef}
    >
      <h2 id="command-palette-title" className="command-palette-title">
        命令面板
      </h2>
      <p id="command-palette-description" className="command-palette-description">
        搜索命令、用拼音首字母跳转，或直接用一句话描述你想做的事。
      </p>

      <div className="command-palette-search">
        <Search size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          className="command-palette-input"
          type="text"
          value={query}
          placeholder="例如：高能 / gn / 跳到 12:30"
          aria-label="搜索命令"
          aria-controls="command-palette-list"
          aria-activedescendant={rows.length ? optionId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className="command-palette-close" type="button" aria-label="关闭命令面板" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {intent ? (
        <div className="command-palette-intent">
          <span className="command-palette-intent-badge">
            <Sparkles size={14} aria-hidden="true" />
            AI 意图
          </span>
          {intent.reason ? <span className="command-palette-intent-reason">{intent.reason}</span> : null}
          {payloadLabel ? <span className="command-palette-intent-payload">{payloadLabel}</span> : null}
          <span className="command-palette-intent-hint">回车执行 · Backspace 重新输入</span>
        </div>
      ) : null}

      <div className="command-palette-list" id="command-palette-list" role="listbox" aria-label="命令结果" ref={listRef}>
        {rows.length ? (
          rows.map((row, index) => {
            const isActive = index === activeIndex;
            if (row.kind === "ai") {
              return (
                <button
                  key="command-palette-ai"
                  id={optionId(index)}
                  data-command-index={index}
                  className={`command-palette-item is-ai ${isActive ? "is-active" : ""}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={isActive}
                  onMouseEnter={() => onActiveIndexChange(index)}
                  onClick={onResolveIntent}
                >
                  {isIntentPending ? (
                    <Loader2 className="command-palette-spinner" size={16} aria-hidden="true" />
                  ) : (
                    <Sparkles size={16} aria-hidden="true" />
                  )}
                  <span className="command-palette-item-title">
                    {isIntentPending ? "AI 正在理解…" : `让 AI 理解「${query.trim()}」`}
                  </span>
                  <span className="command-palette-item-meta">自然语言</span>
                </button>
              );
            }

            const { command } = row;
            const isDisabled = Boolean(command.disabledReason);
            return (
              <button
                key={command.id}
                id={optionId(index)}
                data-command-index={index}
                className={`command-palette-item ${isActive ? "is-active" : ""} ${isDisabled ? "is-disabled" : ""}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isActive}
                aria-disabled={isDisabled}
                disabled={isDisabled}
                title={command.disabledReason ?? command.title}
                onMouseEnter={() => onActiveIndexChange(index)}
                onClick={() => onRunIndex(index)}
              >
                <span className="command-palette-item-title">{command.title}</span>
                <span className="command-palette-item-meta">
                  {isDisabled ? command.disabledReason : command.hint ? `${command.hint} · ${command.group}` : command.group}
                </span>
              </button>
            );
          })
        ) : (
          <p className="command-palette-empty">
            {isIntentPending ? "AI 正在理解…" : "没有匹配的命令，试试更短的关键词或拼音首字母。"}
          </p>
        )}
      </div>

      <div className="command-palette-footer">
        <span className="command-palette-hint">
          <kbd>↑</kbd>
          <kbd>↓</kbd> 选择
          <kbd>
            <CornerDownLeft size={12} aria-hidden="true" />
          </kbd>
          执行
          <kbd>Esc</kbd> 关闭
        </span>
        <span className="command-palette-status">
          {message || (isAiConfigured ? "支持自然语言，例如「跳到 12:30」" : "未配置 DEEPSEEK_API_KEY，自然语言命令不可用")}
        </span>
      </div>
    </ModalDialog>
  );
}
