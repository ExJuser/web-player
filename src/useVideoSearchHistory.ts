import { useCallback, useRef, useState } from "react";

import {
  pushVideoSearchHistoryEntry,
  readVideoSearchHistory,
  writeVideoSearchHistory,
  type VideoSearchHistoryEntry,
} from "./videoSearchHistory";

/**
 * 影片搜索历史的读写。
 *
 * 与命令面板"最近使用命令"同一口径：先算出新数组再写库、再 setState，
 * 不把 localStorage 写进 React 的 state updater（updater 必须是纯函数）。
 * 用 ref 镜像当前值，保证同一轮事件里连续调用（回车提交 + 打开结果）不会互相覆盖。
 */
export function useVideoSearchHistory() {
  const [entries, setEntries] = useState<VideoSearchHistoryEntry[]>(() => readVideoSearchHistory());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const remember = useCallback((query: string) => {
    const next = writeVideoSearchHistory(pushVideoSearchHistoryEntry(entriesRef.current, query));
    entriesRef.current = next;
    setEntries(next);
  }, []);

  const clear = useCallback(() => {
    const next = writeVideoSearchHistory([]);
    entriesRef.current = next;
    setEntries(next);
  }, []);

  return { entries, remember, clear };
}
