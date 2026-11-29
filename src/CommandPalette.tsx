import { CornerDownLeft, Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { ModalDialog } from "./ModalDialog";
import type { CommandPaletteRow } from "./useCommandPaletteController";

type CommandPaletteProps = {
  isOpen: boolean;
  rows: CommandPaletteRow[];
  query: string;
  activeIndex: number;
  message: string;
  onQueryChange: (value: string) => void;
  onActiveIndexChange: (index: number) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  onRunIndex: (index: number) => void;
  onClose: () => void;
};

export function CommandPalette({
  isOpen,
  rows,
  query,
  activeIndex,
  message,
  onQueryChange,
  onActiveIndexChange,
  onKeyDown,
  onRunIndex,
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
        搜索命令，或用拼音首字母快速跳转。
      </p>

      <div className="command-palette-search">
        <Search size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          className="command-palette-input"
          type="text"
          value={query}
          placeholder="例如：高能 / gn / 字幕"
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

      <div className="command-palette-list" id="command-palette-list" role="listbox" aria-label="命令结果" ref={listRef}>
        {rows.length ? (
          rows.map((row, index) => {
            const isActive = index === activeIndex;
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
          <p className="command-palette-empty">没有匹配的命令，试试更短的关键词或拼音首字母。</p>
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
        <span className="command-palette-status">{message || "拼音首字母也能搜，例如「gn」"}</span>
      </div>
    </ModalDialog>
  );
}
