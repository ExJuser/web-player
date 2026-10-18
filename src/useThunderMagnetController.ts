import { useCallback, useMemo, useRef, useState } from "react";

import {
  describeMagnetLink,
  extractMagnetLinksFromText,
  parseMagnetLinks,
  type ThunderMagnetCandidate,
} from "./thunderMagnetCore.mjs";
import {
  readClipboardTextForMagnet,
  requestLaunchThunderMagnets,
  type ThunderMagnetDuplicate,
} from "./thunderMagnetClient";

export type ThunderMagnetDialogMode = "select" | "manual";

type ThunderMagnetDialogState = {
  isOpen: boolean;
  mode: ThunderMagnetDialogMode;
  candidates: ThunderMagnetCandidate[];
  selectedLinks: string[];
  draft: string;
  message: string;
  /** 服务端在拉起前查到的库内同名影片；非空时按钮变成"仍然拉起迅雷"。 */
  duplicates: ThunderMagnetDuplicate[];
  /**
   * 上一次被查重拦下的是哪一组链接（排序后拼接的键）。
   * 只有同一组再点一次才带 `allowDuplicates`——用户改了勾选还沿用上次的确认，
   * 就等于跳过了新链接的查重。
   */
  duplicateWarningKey: string;
};

export type ThunderMagnetDialogView = ThunderMagnetDialogState & {
  manualCandidates: ThunderMagnetCandidate[];
  isLaunching: boolean;
  canLaunch: boolean;
  launchCount: number;
  isDuplicateWarning: boolean;
  duplicateLaunchCount: number;
  canSkipDuplicates: boolean;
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
  duplicates: [],
  duplicateWarningKey: "",
};

function createLinkSetKey(links: string[]) {
  return links.slice().sort().join("\n");
}

/** 剪贴板路径下的查重回执：说清"停在哪一步"，不要让用户以为已经交给迅雷了。 */
function describeDuplicateClipboardMessage(duplicates: ThunderMagnetDuplicate[], isPrivacyMode: boolean) {
  if (isPrivacyMode) return "库里疑似已有同名影片，已停在拉起迅雷前等你确认。";
  const avids = Array.from(new Set(duplicates.map((item) => item.avid).filter(Boolean)));
  const avidText = avids.length ? `（${avids.slice(0, 3).join("、")}${avids.length > 3 ? " 等" : ""}）` : "";
  if (duplicates.length === 1) {
    return `库里疑似已有${avidText || "同名影片"}，已停在拉起迅雷前等你确认。`;
  }
  return `${duplicates.length} 个任务在库里疑似已有${avidText}，已停在拉起迅雷前等你确认。`;
}

/**
 * 「剪贴板磁力链接 → 一键拉起迅雷」的交互控制器。
 *
 * 快路径是一条链接：读剪贴板 → 拉起，不弹窗。
 * 需要弹窗的只有三种情况：
 * - 剪贴板里有多条链接：让用户选，避免一次误下十几部；
 * - 浏览器拒绝/不支持读剪贴板：给手动粘贴框，不能只回一句"不允许"；
 * - **拉起前查重命中**：服务端先不启动迅雷，把库里那份交回来，用户确认"仍然拉起"才继续。
 * 拉起失败时保留同一条弹窗用于重试，而不是关掉后让用户重新复制。
 */
export function useThunderMagnetController({ setMessage, isPrivacyMode = false }: ThunderMagnetControllerOptions) {
  const [dialog, setDialog] = useState<ThunderMagnetDialogState>(closedDialog);
  const [isLaunching, setIsLaunching] = useState(false);
  const busyRef = useRef(false);

  const launchLinks = useCallback(async (links: string[], { allowDuplicates = false }: { allowDuplicates?: boolean } = {}) => {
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
    // 统一用归一化后的链接：剪贴板里的 `&amp;`、尾部标点会被 describeMagnetLink 修掉，
    // 后续勾选/确认都按这份字符串比较，不能再拿原始输入去对。
    const candidateLinks = candidates.map((item) => item.magnetUrl);
    try {
      const result = await requestLaunchThunderMagnets(candidateLinks, { allowDuplicates });

      if (result.kind === "duplicates") {
        // 先停住，让用户在应用内看到"库里已经有了"再决定；服务端没有启动迅雷。
        const duplicateWarningKey = createLinkSetKey(candidateLinks);
        setDialog((current) => current.isOpen
          ? {
              ...current,
              candidates,
              selectedLinks: candidateLinks,
              duplicates: result.duplicates,
              duplicateWarningKey,
              message: "",
            }
          : {
              isOpen: true,
              mode: "select",
              candidates,
              selectedLinks: candidateLinks,
              draft: "",
              message: "",
              duplicates: result.duplicates,
              duplicateWarningKey,
            });
        setMessage(describeDuplicateClipboardMessage(result.duplicates, isPrivacyMode), "warning");
        return;
      }

      const summary = result.summary;
      const launched = summary.launched ?? [];
      const failed = summary.failed ?? [];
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
              duplicates: [],
              duplicateWarningKey: "",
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
            duplicates: [],
            duplicateWarningKey: "",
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
      setDialog({
        isOpen: true,
        mode: "manual",
        candidates: [],
        selectedLinks: [],
        draft: "",
        message: reason,
        duplicates: [],
        duplicateWarningKey: "",
      });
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
      duplicates: [],
      duplicateWarningKey: "",
    });
    setMessage(`从剪贴板读到 ${candidates.length} 个磁力链接，请选择要交给迅雷的任务。`);
  }, [launchLinks, setMessage]);

  /** 用首页识别到的候选打开选择弹窗，不再重新读剪贴板。 */
  const openSelection = useCallback((candidates: readonly ThunderMagnetCandidate[], message = "") => {
    const next = candidates.map((item) => ({ ...item }));
    setDialog({
      isOpen: true,
      mode: "select",
      candidates: next,
      selectedLinks: next.map((item) => item.magnetUrl),
      draft: "",
      message,
      duplicates: [],
      duplicateWarningKey: "",
    });
  }, []);

  /** 打开手动粘贴，并可带上首页里的原文。 */
  const openManual = useCallback((text = "", message = "") => {
    setDialog({
      isOpen: true,
      mode: "manual",
      candidates: [],
      selectedLinks: [],
      draft: String(text ?? ""),
      message,
      duplicates: [],
      duplicateWarningKey: "",
    });
  }, []);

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
      // 勾选变了，上一轮的查重结论就不再对应当前这组链接：清掉，重新查。
      return { ...current, selectedLinks, message: "", duplicates: [], duplicateWarningKey: "" };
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
        duplicates: [],
        duplicateWarningKey: "",
      };
    });
  }, []);

  const updateDraft = useCallback((value: string) => {
    setDialog((current) => current.mode === "manual"
      ? { ...current, draft: value, message: "", duplicates: [], duplicateWarningKey: "" }
      : current);
  }, []);

  const resolveLaunchLinks = useCallback(() => (
    dialog.mode === "manual"
      ? parseMagnetLinks(dialog.draft).map((item) => item.magnetUrl)
      : dialog.selectedLinks
  ), [dialog]);

  const launchSelected = useCallback(async () => {
    if (busyRef.current) return;
    const links = resolveLaunchLinks();
    if (!links.length) {
      setDialog((current) => ({ ...current, message: "还没有识别到磁力链接。" }));
      return;
    }
    // 只有"同一组链接"再点一次才算确认过重复；用户改了勾选/粘贴内容会重新查。
    const allowDuplicates = dialog.duplicateWarningKey !== ""
      && dialog.duplicateWarningKey === createLinkSetKey(links);
    await launchLinks(links, { allowDuplicates });
  }, [dialog.duplicateWarningKey, launchLinks, resolveLaunchLinks]);

  /** 多选里只有一部分命中时，给"只下另外几个"的出口，不用用户自己逐个取消勾选。 */
  const launchWithoutDuplicates = useCallback(async () => {
    if (busyRef.current) return;
    const links = resolveLaunchLinks();
    const duplicateHashes = new Set(dialog.duplicates.map((item) => item.infoHash.toLowerCase()));
    const remaining = links.filter((link) => {
      const candidate = describeMagnetLink(link);
      return candidate && !duplicateHashes.has(candidate.infoHash.toLowerCase());
    });
    if (!remaining.length || remaining.length === links.length) return;
    await launchLinks(remaining);
  }, [dialog.duplicates, launchLinks, resolveLaunchLinks]);

  const manualCandidates = useMemo(
    () => dialog.mode === "manual" ? parseMagnetLinks(dialog.draft) : [],
    [dialog.mode, dialog.draft],
  );
  const activeCandidates = useMemo(
    () => dialog.mode === "manual"
      ? manualCandidates
      : dialog.candidates.filter((item) => dialog.selectedLinks.includes(item.magnetUrl)),
    [dialog.candidates, dialog.mode, dialog.selectedLinks, manualCandidates],
  );
  const duplicateHashes = useMemo(
    () => new Set(dialog.duplicates.map((item) => item.infoHash.toLowerCase())),
    [dialog.duplicates],
  );
  const duplicateLaunchCount = activeCandidates.filter(
    (item) => duplicateHashes.has(item.infoHash.toLowerCase()),
  ).length;
  const launchCount = activeCandidates.length;

  const dialogView: ThunderMagnetDialogView = {
    ...dialog,
    manualCandidates,
    isLaunching,
    canLaunch: launchCount > 0,
    launchCount,
    isDuplicateWarning: dialog.duplicates.length > 0,
    duplicateLaunchCount,
    canSkipDuplicates: duplicateLaunchCount > 0 && duplicateLaunchCount < launchCount,
  };

  return {
    isLaunching,
    dialog: dialogView,
    requestFromClipboard,
    openSelection,
    openManual,
    closeDialog,
    toggleCandidate,
    toggleAllCandidates,
    updateDraft,
    launchSelected,
    launchWithoutDuplicates,
  };
}
