import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { requestCommandIntent } from "./aiCommandClient";
import { createCommandSearchDocuments, rankCommands } from "./commandSearch";
import { pushRecentCommandId, readRecentCommandIds, writeRecentCommandIds } from "./commandPaletteStorage";
import { findCommandById } from "./commandRegistry";
import { createCommandIntentCandidates } from "./commandTypes";
import type { AppCommand, CommandIntent, CommandIntentContext, CommandPayload } from "./commandTypes";
import { moveListboxIndex, type ListboxNavigationKey } from "./listboxNavigation";
import { createPinyinSearchVariants, preloadPinyinSearch } from "./tagUtils";

/** 面板最多渲染多少条命中的命令（再多就靠继续输入收窄） */
export const commandPaletteResultLimit = 40;
/** 自然语言意图的最短输入长度，避免每敲一个字就调用模型 */
export const commandIntentMinQueryLength = 2;
/** 无命中时的自动意图解析延迟（毫秒） */
export const commandIntentAutoDelay = 600;

export type CommandPaletteRow = { kind: "command"; command: AppCommand } | { kind: "ai" };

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
  isAiConfigured: boolean;
  /** 每次解析前现取上下文，避免把一堆状态塞进 hook 依赖 */
  getIntentContext: () => CommandIntentContext;
};

export function useCommandPaletteController({ commands, isAiConfigured, getIntentContext }: CommandPaletteControllerInput) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [pinyinReady, setPinyinReady] = useState(false);
  const [intent, setIntent] = useState<CommandIntent | null>(null);
  const [isIntentPending, setIsIntentPending] = useState(false);
  const [message, setMessage] = useState("");

  const isOpenRef = useRef(isOpen);
  const recentIdsRef = useRef(recentIds);
  const isIntentPendingRef = useRef(isIntentPending);
  const commandsRef = useRef(commands);
  const queryRef = useRef(query);

  // 镜像到 ref，供事件回调读取最新值，避免把大量状态塞进 useCallback 依赖
  useEffect(() => {
    isOpenRef.current = isOpen;
    recentIdsRef.current = recentIds;
    isIntentPendingRef.current = isIntentPending;
    commandsRef.current = commands;
    queryRef.current = query;
  });

  // 命令文档：拼音模块按需加载，未就绪时拼音匹配降级为空（标题/关键词匹配不受影响）
  const documents = useMemo(
    () => createCommandSearchDocuments(commands, pinyinReady ? resolveCommandPinyin : undefined),
    [commands, pinyinReady],
  );

  const rankedCommands = useMemo(() => {
    if (intent) {
      const target = intent.commandId ? findCommandById(commands, intent.commandId) : null;
      return target ? [target] : [];
    }
    const byId = new Map(commands.map((command) => [command.id, command]));
    return rankCommands(query, documents, { recentIds, limit: commandPaletteResultLimit })
      .map((document) => byId.get(document.id))
      .filter((command): command is AppCommand => Boolean(command));
  }, [commands, documents, intent, query, recentIds]);

  const rows = useMemo<CommandPaletteRow[]>(() => {
    const commandRows: CommandPaletteRow[] = rankedCommands.map((command) => ({ kind: "command", command }));
    if (intent) return commandRows;
    if (isAiConfigured && query.trim().length >= commandIntentMinQueryLength) {
      return [...commandRows, { kind: "ai" }];
    }
    return commandRows;
  }, [intent, isAiConfigured, query, rankedCommands]);

  // —— 打开/关闭 ——
  const open = useCallback(() => {
    setRecentIds(readRecentCommandIds());
    setQuery("");
    setIntent(null);
    setMessage("");
    setActiveIndex(0);
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setIntent(null);
    setIsIntentPending(false);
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

  // 输入变化即回到第一条，并清掉上一轮的意图/提示
  useEffect(() => {
    setActiveIndex(0);
    setIntent(null);
    setMessage("");
  }, [query]);

  // 结果变少时收回越界的选中项
  useEffect(() => {
    setActiveIndex((current) => (current < rows.length ? current : 0));
  }, [rows.length]);

  const resolveIntent = useCallback(async () => {
    const text = query.trim();
    if (!text || isIntentPendingRef.current) return;
    if (!isAiConfigured) {
      setMessage("未配置 DEEPSEEK_API_KEY，暂时只能用关键词搜索命令。");
      return;
    }
    isIntentPendingRef.current = true;
    setIsIntentPending(true);
    setMessage("");
    // 意图解析是异步的：结果回来时用户可能已经改了输入或关掉了面板。
    // 那样的旧结果绝不能设成当前意图——面板会把 AI 命中的那条命令盖到新输入上，
    // 用户再按回车就会执行一条自己没选的命令。
    const isStillCurrent = () => isOpenRef.current && queryRef.current.trim() === text;
    try {
      const result = await requestCommandIntent({
        query: text,
        commands: createCommandIntentCandidates(commandsRef.current),
        context: getIntentContext(),
      });
      if (!isStillCurrent()) return;
      if (result.commandId) {
        setIntent(result);
        setActiveIndex(0);
      } else {
        setIntent(null);
        setMessage("AI 没有找到匹配的命令，换个说法或直接用关键词搜索。");
      }
    } catch (error) {
      if (!isStillCurrent()) return;
      setIntent(null);
      setMessage(error instanceof Error ? error.message : "AI 解析失败。");
    } finally {
      // 无论结果是否被采用都要解锁，否则过期请求会把后续解析永久挡住。
      isIntentPendingRef.current = false;
      setIsIntentPending(false);
    }
  }, [getIntentContext, isAiConfigured, query]);

  // 完全没有命中时自动尝试一次意图解析，省掉一次点击
  useEffect(() => {
    if (!isOpen || intent || !isAiConfigured || isIntentPending) return undefined;
    if (query.trim().length < commandIntentMinQueryLength) return undefined;
    if (rankedCommands.length) return undefined;
    const timer = window.setTimeout(() => {
      void resolveIntent();
    }, commandIntentAutoDelay);
    return () => window.clearTimeout(timer);
  }, [intent, isAiConfigured, isIntentPending, isOpen, query, rankedCommands.length, resolveIntent]);

  const runCommand = useCallback((command: AppCommand, payload?: CommandPayload) => {
    if (command.disabledReason) {
      setMessage(command.disabledReason);
      return;
    }
    const nextRecent = writeRecentCommandIds(pushRecentCommandId(recentIdsRef.current, command.id));
    recentIdsRef.current = nextRecent;
    setRecentIds(nextRecent);
    setIsOpen(false);
    setIntent(null);
    setIsIntentPending(false);
    setMessage("");
    // 让 ModalDialog 的焦点归还先完成，再执行会打开新面板的命令
    void command.run(payload);
  }, []);

  const runActive = useCallback(() => {
    const row = rows[activeIndex];
    if (!row) return;
    if (row.kind === "ai") {
      void resolveIntent();
      return;
    }
    runCommand(row.command, intent ? { seconds: intent.seconds, text: intent.text } : undefined);
  }, [activeIndex, intent, resolveIntent, rows, runCommand]);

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
        return;
      }
      if (event.key === "Backspace" && intent) {
        event.preventDefault();
        setIntent(null);
      }
    },
    [intent, rows.length, runActive],
  );

  const runByIndex = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row || row.kind === "ai") return;
      runCommand(row.command, intent ? { seconds: intent.seconds, text: intent.text } : undefined);
    },
    [intent, rows, runCommand],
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
    intent,
    isIntentPending,
    message,
    isAiConfigured,
    recentIds,
    handleKeyDown,
    runActive,
    runByIndex,
    resolveIntent,
  };
}
