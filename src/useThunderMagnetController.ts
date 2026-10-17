import { useCallback, useMemo, useRef, useState } from "react";

import {
  describeMagnetLink,
  extractMagnetLinksFromText,
  parseMagnetLinks,
  type ThunderMagnetCandidate,
} from "./thunderMagnetCore.mjs";
import { readClipboardTextForMagnet, requestLaunchThunderMagnets } from "./thunderMagnetClient";

export type ThunderMagnetDialogMode = "select" | "manual";

type ThunderMagnetDialogState = {
  isOpen: boolean;
  mode: ThunderMagnetDialogMode;
  candidates: ThunderMagnetCandidate[];
  selectedLinks: string[];
  draft: string;
  message: string;
};

export type ThunderMagnetDialogView = ThunderMagnetDialogState & {
  manualCandidates: ThunderMagnetCandidate[];
  isLaunching: boolean;
  canLaunch: boolean;
  launchCount: number;
};

type ThunderMagnetControllerOptions = {
  setMessage: (text: string, tone?: "info" | "warning" | "error" | "progress") => void;
  /** 隐私模式不把弹窗里的任务名带进全局提示条。 */
  isPrivacyMode?: boolean;
};

const closedDialog: ThunderMagnetDialogState = {
  isOpen: false,
  mode: "select",
  candidates: [],
  selectedLinks: [],
  draft: "",
  message: "",
};

/**
 * 「剪贴板磁力链接 → 一键拉起迅雷」的交互控制器。
 *
 * 快路径是一条链接：读剪贴板 → 直接拉起，不弹窗。
 * 需要弹窗的只有两种情况：
 * - 剪贴板里有多条链接：让用户选，避免一次误下十几部；
 * - 浏览器拒绝/不支持读剪贴板：给手动粘贴框，不能只回一句"不允许"。
 * 拉起失败时保留同一条弹窗用于重试，而不是关掉后让用户重新复制。
 */
export function useThunderMagnetController({ setMessage, isPrivacyMode = false }: ThunderMagnetControllerOptions) {
  const [dialog, setDialog] = useState<ThunderMagnetDialogState>(closedDialog);
  const [isLaunching, setIsLaunching] = useState(false);
  const busyRef = useRef(false);

  const launchLinks = useCallback(async (links: string[]) => {
    if (busyRef.current) return;
    const candidates = links
      .map((link) => describeMagnetLink(link))
      .filter((item): item is ThunderMagnetCandidate => Boolean(item));
    if (!candidates.length) {
      setMessage("没有可用的磁力链接。", "warning");
      return;
    }

    busyRef.current = true;
    setIsLaunching(true);
    setMessage("正在拉起迅雷…", "progress");
    try {
      const result = await requestLaunchThunderMagnets(candidates.map((item) => item.magnetUrl));
      const launched = result.launched ?? [];
      const failed = result.failed ?? [];
      if (!launched.length && failed.length) {
        const reason = failed[0]?.error || "迅雷没有接受这个任务。";
        setDialog((current) => current.isOpen && current.mode === "manual"
          ? { ...current, message: reason }
          : {
              isOpen: true,
              mode: "select",
              candidates,
              selectedLinks: candidates.map((item) => item.magnetUrl),
              draft: "",
              message: reason,
            });
        setMessage(reason, "error");
        return;
      }

      setDialog(closedDialog);
      if (failed.length) {
        setMessage(`已交给迅雷 ${launched.length} 个，${failed.length} 个失败：${failed[0]?.error ?? "未知原因"}`, "warning");
        return;
      }
      if (launched.length === 1) {
        setMessage(isPrivacyMode ? "已交给迅雷下载。" : `已交给迅雷下载：${launched[0]?.displayName || "磁力任务"}`);
        return;
      }
      setMessage(`已把 ${launched.length} 个磁力链接交给迅雷下载。`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "拉起迅雷失败。";
      setDialog((current) => current.isOpen && current.mode === "manual"
        ? { ...current, message: reason }
        : {
            isOpen: true,
            mode: "select",
            candidates,
            selectedLinks: candidates.map((item) => item.magnetUrl),
            draft: "",
            message: reason,
          });
      setMessage(reason, "error");
    } finally {
      busyRef.current = false;
      setIsLaunching(false);
    }
  }, [isPrivacyMode, setMessage]);

  const requestFromClipboard = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsLaunching(true);
    setMessage("正在读取剪贴板…", "progress");

    let text = "";
    try {
      text = await readClipboardTextForMagnet();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "读取剪贴板失败。";
      setDialog({ isOpen: true, mode: "manual", candidates: [], selectedLinks: [], draft: "", message: reason });
      setMessage(reason, "warning");
      return;
    } finally {
      busyRef.current = false;
      setIsLaunching(false);
    }

    const links = extractMagnetLinksFromText(text);
    if (!links.length) {
      setMessage("剪贴板里没有磁力链接。先复制 magnet:?xt=… 再点一次。", "warning");
      return;
    }
    if (links.length === 1) {
      await launchLinks(links);
      return;
    }

    const candidates = links
      .map((link) => describeMagnetLink(link))
      .filter((item): item is ThunderMagnetCandidate => Boolean(item));
    setDialog({
      isOpen: true,
      mode: "select",
      candidates,
      selectedLinks: candidates.map((item) => item.magnetUrl),
      draft: "",
      message: "",
    });
    setMessage(`从剪贴板读到 ${candidates.length} 个磁力链接，请选择要交给迅雷的任务。`);
  }, [launchLinks, setMessage]);

  const closeDialog = useCallback(() => {
    if (busyRef.current) return;
    setDialog(closedDialog);
  }, []);

  const toggleCandidate = useCallback((link: string) => {
    setDialog((current) => {
      if (current.mode !== "select") return current;
      const selectedLinks = current.selectedLinks.includes(link)
        ? current.selectedLinks.filter((item) => item !== link)
        : [...current.selectedLinks, link];
      return { ...current, selectedLinks, message: "" };
    });
  }, []);

  const toggleAllCandidates = useCallback(() => {
    setDialog((current) => {
      if (current.mode !== "select" || !current.candidates.length) return current;
      const allSelected = current.candidates.every((item) => current.selectedLinks.includes(item.magnetUrl));
      return {
        ...current,
        selectedLinks: allSelected ? [] : current.candidates.map((item) => item.magnetUrl),
        message: "",
      };
    });
  }, []);

  const updateDraft = useCallback((value: string) => {
    setDialog((current) => current.mode === "manual" ? { ...current, draft: value, message: "" } : current);
  }, []);

  const launchSelected = useCallback(async () => {
    if (busyRef.current) return;
    const links = dialog.mode === "manual"
      ? parseMagnetLinks(dialog.draft).map((item) => item.magnetUrl)
      : dialog.selectedLinks;
    if (!links.length) {
      setDialog((current) => ({ ...current, message: "还没有识别到磁力链接。" }));
      return;
    }
    await launchLinks(links);
  }, [dialog, launchLinks]);

  const manualCandidates = useMemo(
    () => dialog.mode === "manual" ? parseMagnetLinks(dialog.draft) : [],
    [dialog.mode, dialog.draft],
  );
  const launchCount = dialog.mode === "manual" ? manualCandidates.length : dialog.selectedLinks.length;

  const dialogView: ThunderMagnetDialogView = {
    ...dialog,
    manualCandidates,
    isLaunching,
    canLaunch: launchCount > 0,
    launchCount,
  };

  return {
    isLaunching,
    dialog: dialogView,
    requestFromClipboard,
    closeDialog,
    toggleCandidate,
    toggleAllCandidates,
    updateDraft,
    launchSelected,
  };
}
