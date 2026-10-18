import { useCallback, useMemo, useRef, useState } from "react";

import {
  avidCheckMaxEntries,
  avidCheckMaxUnrecognized,
  checkAvidText,
  createAvidLibraryIndex,
  extractAvidEntriesFromText,
  type AvidCheckEntry,
  type AvidCheckMatch,
  type AvidCheckResult,
  type AvidCheckVideo,
} from "./avidCheckCore.mjs";
import { readClipboardText } from "./clipboardText";

export type AvidCheckDialogMode = "result" | "manual";

type AvidCheckDialogState = {
  isOpen: boolean;
  mode: AvidCheckDialogMode;
  draft: string;
  result: AvidCheckResult | null;
  message: string;
};

export type AvidCheckDialogView = AvidCheckDialogState & {
  isChecking: boolean;
  manualEntries: AvidCheckEntry[];
  manualUnrecognized: string[];
  canCheckDraft: boolean;
  maxEntries: number;
  maxUnrecognized: number;
};

type AvidCheckControllerOptions = {
  videos: readonly AvidCheckVideo[];
  setMessage: (text: string, tone?: "info" | "warning" | "error" | "progress") => void;
  openVideo: (videoId: string) => void;
};

const closedDialog: AvidCheckDialogState = {
  isOpen: false,
  mode: "result",
  draft: "",
  result: null,
  message: "",
};

/**
 * 剪贴板番号核对的交互控制器。
 *
 * 主路径：点击按钮 → 读剪贴板 → 解析 → 用当前媒体库索引比对 → 弹结果。
 * 剪贴板读不到或没识别出番号时切到手动粘贴，避免只回一句"没找到"。
 * 结果弹窗里可以重新读取、改用手动粘贴、复制缺失番号，或直接打开命中的影片。
 */
export function useAvidCheckController({ videos, setMessage, openVideo }: AvidCheckControllerOptions) {
  const [dialog, setDialog] = useState<AvidCheckDialogState>(closedDialog);
  const [isChecking, setIsChecking] = useState(false);
  const busyRef = useRef(false);
  // 索引按需构建并缓存，不放进渲染期：大库首次进入应用时不必为这个弹窗先跑一遍番号解析。
  const indexCacheRef = useRef<{ videos: readonly AvidCheckVideo[]; index: Map<string, AvidCheckMatch[]> } | null>(null);
  const getLibraryIndex = useCallback(() => {
    const cached = indexCacheRef.current;
    if (cached?.videos === videos) return cached.index;
    const index = createAvidLibraryIndex(videos);
    indexCacheRef.current = { videos, index };
    return index;
  }, [videos]);

  const runCheck = useCallback((text: string) => {
    if (!videos.length) {
      setMessage("当前媒体库还没有影片，先扫描媒体库后再核对番号。", "warning");
      return;
    }
    const result = checkAvidText({ text, index: getLibraryIndex() });
    if (!result.entries.length && !result.unrecognized.length) {
      setDialog({
        isOpen: true,
        mode: "manual",
        draft: text,
        result: null,
        message: "没有识别到番号。可以直接修改下面的内容再核对。",
      });
      setMessage("没有识别到番号。", "warning");
      return;
    }

    setDialog({ isOpen: true, mode: "result", draft: text, result, message: "" });
    if (!result.entries.length) {
      setMessage(`没有识别到可核对的番号，另有 ${result.unrecognized.length} 行未识别。`, "warning");
      return;
    }
    setMessage(`核对完成：已在库 ${result.found.length}，缺失 ${result.missing.length}。`);
  }, [getLibraryIndex, setMessage, videos.length]);

  const requestFromClipboard = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsChecking(true);
    setMessage("正在读取剪贴板…", "progress");
    try {
      const text = await readClipboardText("请把番号粘贴到下面的输入框。");
      runCheck(text);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "读取剪贴板失败。";
      setDialog({ isOpen: true, mode: "manual", draft: "", result: null, message: reason });
      setMessage(reason, "warning");
    } finally {
      busyRef.current = false;
      setIsChecking(false);
    }
  }, [runCheck, setMessage]);

  const checkDraft = useCallback(() => {
    if (busyRef.current) return;
    runCheck(dialog.draft);
  }, [dialog.draft, runCheck]);

  const updateDraft = useCallback((value: string) => {
    setDialog((current) => current.mode === "manual" ? { ...current, draft: value, message: "" } : current);
  }, []);

  const editAsText = useCallback(() => {
    setDialog((current) => ({ ...current, mode: "manual", message: "" }));
  }, []);

  const closeDialog = useCallback(() => {
    if (busyRef.current) return;
    setDialog(closedDialog);
  }, []);

  /** 打开一个已经算好的结果：首页内联面板点“查看全部”时不再重新读剪贴板/重建索引。 */
  const openResult = useCallback((result: AvidCheckResult, draft = "") => {
    setDialog({ isOpen: true, mode: "result", draft, result, message: "" });
  }, []);

  /** 打开手动粘贴，并可带上原文：首页“编辑原文”出口复用同一个弹窗。 */
  const openManual = useCallback((text = "") => {
    setDialog({
      isOpen: true,
      mode: "manual",
      draft: String(text ?? ""),
      result: null,
      message: "",
    });
  }, []);

  const copyMissingEntries = useCallback(async (missing: readonly AvidCheckEntry[]) => {
    if (!missing.length) return;
    try {
      await navigator.clipboard.writeText(missing.map((entry) => entry.avid).join("\n"));
      setMessage(`已复制 ${missing.length} 个缺失番号。`);
    } catch {
      const reason = "浏览器不允许写入剪贴板，请手动复制。";
      setMessage(reason, "warning");
      setDialog((current) => current.isOpen ? { ...current, message: reason } : current);
    }
  }, [setMessage]);

  const copyMissing = useCallback(async () => {
    await copyMissingEntries(dialog.result?.missing ?? []);
  }, [copyMissingEntries, dialog.result?.missing]);

  const openMatch = useCallback((videoId: string) => {
    setDialog(closedDialog);
    openVideo(videoId);
  }, [openVideo]);

  const manualPreview = useMemo(
    () => dialog.mode === "manual" ? extractAvidEntriesFromText(dialog.draft) : { entries: [], unrecognized: [] },
    [dialog.draft, dialog.mode],
  );
  const canCheckDraft = manualPreview.entries.length > 0 || manualPreview.unrecognized.length > 0;

  const dialogView: AvidCheckDialogView = {
    ...dialog,
    isChecking,
    manualEntries: manualPreview.entries,
    manualUnrecognized: manualPreview.unrecognized,
    canCheckDraft,
    maxEntries: avidCheckMaxEntries,
    maxUnrecognized: avidCheckMaxUnrecognized,
  };

  return {
    isChecking,
    dialog: dialogView,
    requestFromClipboard,
    checkDraft,
    updateDraft,
    editAsText,
    closeDialog,
    copyMissing,
    copyMissingEntries,
    openResult,
    openManual,
    openMatch,
  };
}
