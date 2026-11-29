import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { createCommandSearchDocuments, rankCommands } from "./commandSearch";
import { pushRecentCommandId, readRecentCommandIds, writeRecentCommandIds } from "./commandPaletteStorage";
import type { AppCommand } from "./commandTypes";
import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import { createPinyinSearchVariants, preloadPinyinSearch } from "./tagUtils";

/** 面板最多渲染多少条命中的命令（再多就靠继续输入收窄） */
export const commandPaletteResultLimit = 40;

export type CommandPaletteRow = { kind: "command"; command: AppCommand };

/**
 * 命令标题的拼音变体缓存。
 * 命令清单每次渲染都会重建（App 里 80+ 条闭包无法稳定 memo），
 * 没有缓存就会在每个渲染里对每个标题调用一次 pinyin-pro。
 */
const commandPinyinCache = new Map<string, ReturnType<typeof createPinyinSearchVariants>>();

function resolveCommandPinyin(label: string) {
  const cached = commandPinyinCache.get(label);
  if (cached) return cached;
  const variants = createPinyinSearchVariants(label);
  commandPinyinCache.set(label, variants);
  return variants;
}

export type CommandPaletteControllerInput = {
  commands: AppCommand[];
};

export function useCommandPaletteController({ commands }: CommandPaletteControllerInput) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [pinyinReady, setPinyinReady] = useState(false);
  const [message, setMessage] = useState("");

  const isOpenRef = useRef(isOpen);
  const recentIdsRef = useRef(recentIds);

  // 镜像到 ref，供事件回调读取最新值，避免把大量状态塞进 useCallback 依赖
  useEffect(() => {
    isOpenRef.current = isOpen;
    recentIdsRef.current = recentIds;
  });

  // 命令文档：拼音模块按需加载，未就绪时拼音匹配降级为空（标题/关键词匹配不受影响）
  const documents = useMemo(
    () => createCommandSearchDocuments(commands, pinyinReady ? resolveCommandPinyin : undefined),
    [commands, pinyinReady],
  );

  const rankedCommands = useMemo(() => {
    const byId = new Map(commands.map((command) => [command.id, command]));
    return rankCommands(query, documents, { recentIds, limit: commandPaletteResultLimit })
      .map((document) => byId.get(document.id))
      .filter((command): command is AppCommand => Boolean(command));
  }, [commands, documents, query, recentIds]);

  const rows = useMemo<CommandPaletteRow[]>(
    () => rankedCommands.map((command) => ({ kind: "command", command })),
    [rankedCommands],
  );

  // —— 打开/关闭 ——
  const open = useCallback(() => {
    setRecentIds(readRecentCommandIds());
    setQuery("");
    setMessage("");
    setActiveIndex(0);
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setMessage("");
  }, []);

  const toggle = useCallback(() => {
    if (isOpenRef.current) close();
    else open();
  }, [close, open]);

  // 拼音模块只在真正用到面板时加载（约 550KB，不进主包）
  useEffect(() => {
    if (!isOpen || pinyinReady) return undefined;
    let isCancelled = false;
    void preloadPinyinSearch().then((ready) => {
      if (!isCancelled && ready) setPinyinReady(true);
    });
    return () => {
      isCancelled = true;
    };
  }, [isOpen, pinyinReady]);

  // 输入变化即回到第一条，并清掉上一轮的提示
  useEffect(() => {
    setActiveIndex(0);
    setMessage("");
  }, [query]);

  // 结果变少时收回越界的选中项
  useEffect(() => {
    setActiveIndex((current) => (current < rows.length ? current : 0));
  }, [rows.length]);

  const runCommand = useCallback((command: AppCommand) => {
    if (command.disabledReason) {
      setMessage(command.disabledReason);
      return;
    }
    const nextRecent = writeRecentCommandIds(pushRecentCommandId(recentIdsRef.current, command.id));
    recentIdsRef.current = nextRecent;
    setRecentIds(nextRecent);
    setIsOpen(false);
    setMessage("");
    // 让 ModalDialog 的焦点归还先完成，再执行会打开新面板的命令
    void command.run();
  }, []);

  const runActive = useCallback(() => {
    const row = rows[activeIndex];
    if (!row) return;
    runCommand(row.command);
  }, [activeIndex, rows, runCommand]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      const navigationKeys: ListboxNavigationKey[] = ["ArrowUp", "ArrowDown", "Home", "End"];
      if ((navigationKeys as string[]).includes(event.key)) {
        event.preventDefault();
        setActiveIndex((current) => moveListboxIndex(current, rows.length, event.key as ListboxNavigationKey));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        runActive();
      }
    },
    [rows.length, runActive],
  );

  const runByIndex = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row) return;
      runCommand(row.command);
    },
    [rows, runCommand],
  );

  return {
    isOpen,
    open,
    close,
    toggle,
    query,
    setQuery,
    rows,
    activeIndex,
    setActiveIndex,
    message,
    recentIds,
    handleKeyDown,
    runActive,
    runByIndex,
  };
}
