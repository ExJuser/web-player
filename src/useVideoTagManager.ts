import { useCallback, useMemo, useRef, useState, type MutableRefObject } from "react";

import type { ActorTagDefinitionStore, HiddenVideoTag, PlayerDataStore, PlayerPreferences, VideoTagStore } from "./playerTypes";
import {
  createTagManagerEntries,
  hideVideoTag,
  maxManagedTagLength,
  renameRecentVideoTags,
  renameVideoTag,
  restoreVideoTags,
  type TagManagerEntry,
} from "./tagManager";

/**
 * 标签管理（重命名 / 删除）的控制器。
 *
 * 删除是软删除：只改偏好里的隐藏清单，影片标签与播放时长数据一律不动。
 * 重命名是真改：一次保存里同时写回 videoTags 与偏好（最近使用标签要跟着改名，
 * 隐藏清单里同名项也要同步），避免出现"改了名但快捷添加里还是旧标签"。
 */
export type VideoTagManagerInput = {
  videoTags: VideoTagStore;
  videoTagsRef: MutableRefObject<VideoTagStore>;
  playerPreferencesRef: MutableRefObject<PlayerPreferences>;
  hiddenVideoTags: HiddenVideoTag[];
  setHiddenVideoTags: (hiddenTags: HiddenVideoTag[]) => void;
  setVideoTags: (videoTags: VideoTagStore) => void;
  actorTagDefinitions: ActorTagDefinitionStore;
  saveCurrentPlayerDataStore: (overrides?: Partial<PlayerDataStore>) => Promise<void>;
  setMessage: (text: string, tone?: "info" | "error" | "progress") => void;
  /** 弹一条带"撤销"的提示条；删除是软删除，就地撤销比让用户重新找入口更可靠。 */
  notifyNotice?: (text: string, action: { label: string; run: () => void }) => void;
  /** 重命名成功后通知 App 同步按标签筛出来的播放列表等派生状态。 */
  onTagRenamed?: (fromKey: string, toLabel: string) => void;
};

export type VideoTagManagerController = {
  isOpen: boolean;
  isSaving: boolean;
  message: string;
  entries: TagManagerEntry[];
  hiddenCount: number;
  open: () => void;
  close: () => void;
  clearMessage: () => void;
  renameTag: (entry: TagManagerEntry, nextLabel: string) => Promise<void>;
  hideTag: (entry: TagManagerEntry) => Promise<void>;
  restoreTag: (entry: TagManagerEntry) => Promise<void>;
  restoreAllTags: () => Promise<void>;
};

export function useVideoTagManager({
  videoTags,
  videoTagsRef,
  playerPreferencesRef,
  hiddenVideoTags,
  setHiddenVideoTags,
  setVideoTags,
  actorTagDefinitions,
  saveCurrentPlayerDataStore,
  setMessage,
  notifyNotice,
  onTagRenamed,
}: VideoTagManagerInput): VideoTagManagerController {
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setManagerMessage] = useState("");
  const isSavingRef = useRef(false);
  const hiddenVideoTagsRef = useRef(hiddenVideoTags);
  hiddenVideoTagsRef.current = hiddenVideoTags;

  const entries = useMemo(
    () => createTagManagerEntries({ videoTags, hiddenTags: hiddenVideoTags, actorTagDefinitions }),
    [actorTagDefinitions, hiddenVideoTags, videoTags],
  );
  const hiddenCount = useMemo(() => entries.filter((entry) => entry.isHidden).length, [entries]);

  const persistHiddenTags = useCallback(async (nextHiddenTags: HiddenVideoTag[], logText: string) => {
    const nextPreferences: PlayerPreferences = {
      ...playerPreferencesRef.current,
      hiddenVideoTags: nextHiddenTags,
    };
    await saveCurrentPlayerDataStore({ preferences: nextPreferences });
    playerPreferencesRef.current = nextPreferences;
    hiddenVideoTagsRef.current = nextHiddenTags;
    setHiddenVideoTags(nextHiddenTags);
    setManagerMessage("");
    setMessage(logText);
  }, [playerPreferencesRef, saveCurrentPlayerDataStore, setHiddenVideoTags, setMessage]);

  const renameTag = useCallback(async (entry: TagManagerEntry, rawNextLabel: string) => {
    if (isSavingRef.current) return;
    const nextLabel = rawNextLabel.normalize("NFKC").replace(/\s+/gu, " ").trim();
    if (!nextLabel) {
      setManagerMessage("请输入新的标签名。");
      return;
    }
    if (nextLabel === entry.label) {
      setManagerMessage("标签名没有变化。");
      return;
    }
    if (nextLabel.length > maxManagedTagLength) {
      setManagerMessage(`标签名最多 ${maxManagedTagLength} 个字符。`);
      return;
    }
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const renamed = renameVideoTag({ videoTags: videoTagsRef.current, fromKey: entry.key, toLabel: nextLabel });
      if (!renamed.toKey || renamed.toKey === entry.key) {
        setManagerMessage("标签名没有变化。");
        return;
      }
      const restHiddenTags = hiddenVideoTagsRef.current.filter(
        (hidden) => hidden.key !== entry.key && hidden.key !== renamed.toKey,
      );
      const nextHiddenTags = entry.isHidden
        ? hideVideoTag(restHiddenTags, { key: renamed.toKey, label: renamed.nextLabel }, Date.now())
        : restHiddenTags;
      const nextPreferences: PlayerPreferences = {
        ...playerPreferencesRef.current,
        recentVideoTags: renameRecentVideoTags(playerPreferencesRef.current.recentVideoTags, entry.key, renamed.nextLabel),
        hiddenVideoTags: nextHiddenTags,
      };
      await saveCurrentPlayerDataStore({ videoTags: renamed.videoTags, preferences: nextPreferences });
      videoTagsRef.current = renamed.videoTags;
      playerPreferencesRef.current = nextPreferences;
      hiddenVideoTagsRef.current = nextHiddenTags;
      setVideoTags(renamed.videoTags);
      setHiddenVideoTags(nextHiddenTags);
      onTagRenamed?.(entry.key, renamed.nextLabel);
      setManagerMessage("");
      const affectedCount = renamed.affectedVideoIds.length;
      setMessage(
        renamed.mergedVideoCount
          ? `已把标签“${entry.label}”合并到“${renamed.nextLabel}”，涉及 ${affectedCount} 部影片。`
          : affectedCount
            ? `已把标签“${entry.label}”重命名为“${renamed.nextLabel}”，涉及 ${affectedCount} 部影片。`
            : `已把标签“${entry.label}”重命名为“${renamed.nextLabel}”（当前没有影片在使用它）。`,
      );
    } catch {
      setManagerMessage("标签重命名没有保存成功，请稍后重试。");
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [onTagRenamed, playerPreferencesRef, saveCurrentPlayerDataStore, setHiddenVideoTags, setMessage, setVideoTags, videoTagsRef]);

  // 恢复走同一份实现：弹窗里的"恢复"、批量恢复、提示条上的"撤销"都调它，
  // 撤销时要能拿一个"当前已隐藏"的条目（列表里的那一个是隐藏前的快照，isHidden 还是 false）。
  const applyRestore = useCallback(async (
    hiddenEntries: readonly { key: string; label: string }[],
    logText: string,
  ) => {
    if (isSavingRef.current || !hiddenEntries.length) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const nextHiddenTags = restoreVideoTags(hiddenVideoTagsRef.current, hiddenEntries.map((entry) => entry.key));
      await persistHiddenTags(nextHiddenTags, logText);
    } catch {
      setManagerMessage("标签恢复没有保存成功，请稍后重试。");
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [persistHiddenTags]);

  const hideTag = useCallback(async (entry: TagManagerEntry) => {
    if (isSavingRef.current) return;
    if (entry.isActorTag) {
      setManagerMessage(`“${entry.label}”是演员标签，请在演员视图里维护。`);
      return;
    }
    if (entry.isHidden) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const nextHiddenTags = hideVideoTag(hiddenVideoTagsRef.current, entry);
      const logText = entry.videoCount
        ? `已删除标签“${entry.label}”：${entry.videoCount} 部影片的数据不变，只是不再显示。`
        : `已删除标签“${entry.label}”。`;
      await persistHiddenTags(nextHiddenTags, logText);
      // 删除是不可见的软删除，最容易"点错了找不到回来"：提示条上直接给一次撤销。
      notifyNotice?.(logText, {
        label: "撤销",
        run: () => {
          void applyRestore(
            [{ key: entry.key, label: entry.label }],
            `已恢复标签“${entry.label}”。`,
          );
        },
      });
    } catch {
      setManagerMessage("标签删除没有保存成功，请稍后重试。");
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [applyRestore, notifyNotice, persistHiddenTags]);

  const restoreTag = useCallback(async (entry: TagManagerEntry) => {
    if (!entry.isHidden) return;
    await applyRestore(
      [entry],
      entry.videoCount
        ? `已恢复标签“${entry.label}”，重新在 ${entry.videoCount} 部影片上显示。`
        : `已恢复标签“${entry.label}”，当前没有影片在使用它。`,
    );
  }, [applyRestore]);

  const restoreAllTags = useCallback(async () => {
    const hiddenEntries = hiddenVideoTagsRef.current;
    if (!hiddenEntries.length) return;
    await applyRestore(hiddenEntries, `已恢复全部 ${hiddenEntries.length} 个被删除的标签。`);
  }, [applyRestore]);

  const open = useCallback(() => {
    setManagerMessage("");
    setIsOpen(true);
  }, []);
  const close = useCallback(() => {
    if (isSavingRef.current) return;
    setIsOpen(false);
    setManagerMessage("");
  }, []);
  const clearMessage = useCallback(() => setManagerMessage(""), []);

  return {
    isOpen,
    isSaving,
    message,
    entries,
    hiddenCount,
    open,
    close,
    clearMessage,
    renameTag,
    hideTag,
    restoreTag,
    restoreAllTags,
  };
}
