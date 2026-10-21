import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AvidCheckEntry, AvidCheckFoundEntry, AvidCheckResult } from "./avidCheckCore.mjs";
import type { ClipboardIntentAnalysis } from "./clipboardIntentCore.mjs";
import { clipboardPathFileName } from "./clipboardIntentCore.mjs";
import { readClipboardText } from "./clipboardText";
import { requestLaunchThunderLinks, type ThunderLinkDuplicate } from "./thunderLinkClient";

type ClipboardMessageTone = "info" | "warning" | "error" | "progress";

/** 搜索浮层里最多内联展示/用方向键选中的番号命中行；更多交给“查看全部”弹窗。 */
export const clipboardIntentVisibleAvidRows = 6;

export type ClipboardIntentAvidItem = {
  entry: AvidCheckFoundEntry;
  match: AvidCheckFoundEntry["matches"][number];
};

type ClipboardIntentControllerOptions = {
  analysis: ClipboardIntentAnalysis;
  isPrivacyMode: boolean;
  setMessage: (text: string, tone?: ClipboardMessageTone) => void;
  setQuery: (value: string) => void;
  setRawText: (value: string) => void;
  clearSearch: () => void;
  setKeywordMode: (value: boolean) => void;
  openVideo: (videoId: string) => void;
  requestReveal: (rootId: string, relativePath: string) => Promise<{ absolutePath: string; directory: string }>;
  openFullAvidResult: (result: AvidCheckResult, draft: string) => void;
  openAvidManual: (text?: string) => void;
  copyMissingAvids: (missing: readonly AvidCheckEntry[]) => Promise<void>;
  openDownloadSelection: (candidates: ClipboardIntentAnalysis["downloads"]) => void;
  openDownloadManual: (text?: string) => void;
  openInternalRoute: (hashRoute: string) => void;
  isThunderDialogBusy: boolean;
  /**
   * 粘贴内容是否交给搜索框接管。
   *
   * 返回 false 时不 preventDefault，让浏览器按原生行为插入/替换选区；
   * 只有多行原文、下载链接、路径、URL、精确番号这类结构化粘贴才需要接管
   * （多行尤其重要：input 会把换行折叠成一行）。
   */
  shouldTakeOverPaste?: (text: string) => boolean;
};

type DownloadLaunchState = {
  links: string[];
  duplicates: ThunderLinkDuplicate[];
  error: string;
};

export type ClipboardIntentController = {
  analysis: ClipboardIntentAnalysis;
  avidItems: ClipboardIntentAvidItem[];
  activeIndex: number;
  hint: string;
  isReading: boolean;
  isLaunching: boolean;
  downloadState: DownloadLaunchState | null;
  isBusy: boolean;
  readFromClipboard: () => Promise<void>;
  handlePasteText: (text: string) => "handled" | void;
  handlePasteImage: () => void;
  moveActive: (delta: number) => void;
  activateActive: () => void;
  runPrimaryAction: () => void;
  showKeywordResults: () => void;
  showAvidResults: () => void;
  openAvidVideo: (videoId: string) => void;
  copyMissingAvids: () => Promise<void>;
  editAvidText: () => void;
  launchDownloadLinks: (links: string[]) => Promise<void>;
  retryWithDuplicates: () => Promise<void>;
  openDuplicateVideo: () => void;
  cancelDuplicateWarning: () => void;
  openDownloadSelection: () => void;
  editDownloadText: () => void;
  clearSearch: () => void;
  openPathVideo: () => void;
  revealPath: () => Promise<void>;
  copyPath: () => Promise<void>;
  searchPathFileName: () => void;
  openUrl: () => void;
  copyUrl: () => Promise<void>;
  searchText: () => void;
  copyUnsupportedText: () => Promise<void>;
  clearHint: () => void;
};

function describeDuplicates(duplicates: ThunderLinkDuplicate[], isPrivacyMode: boolean) {
  if (isPrivacyMode) return "库里疑似已有同名影片，已停在拉起迅雷前等你确认。";
  const avids = Array.from(new Set(duplicates.map((item) => item.avid).filter(Boolean)));
  const avidText = avids.length ? `（${avids.slice(0, 3).join("、")}${avids.length > 3 ? " 等" : ""}）` : "";
  if (duplicates.length === 1) return `库里疑似已有${avidText || "同名影片"}，已停在拉起迅雷前等你确认。`;
  return `${duplicates.length} 个任务在库里疑似已有${avidText}，已停在拉起迅雷前等你确认。`;
}

/**
 * 首页搜索框的统一剪贴板入口。
 *
 * 识别在 `clipboardIntentCore`（纯逻辑）；这里只负责：
 * - 粘贴 / 读剪贴板后把文本交给搜索框；
 * - 把识别结果变成可执行动作（打开影片、拉起迅雷、定位路径、开网址）；
 * - 管理内联面板的 busy / duplicate / active 状态。
 *
 * 多条下载链接与完整番号清单仍复用现有弹窗：它们需要勾选/逐条确认，
 * 在搜索浮层里堆两套选择 UI 只会让状态更难收口。
 */
export function useClipboardIntentController({
  analysis,
  isPrivacyMode,
  setMessage,
  setQuery,
  setRawText,
  clearSearch,
  setKeywordMode,
  openVideo,
  requestReveal,
  openFullAvidResult,
  openAvidManual,
  copyMissingAvids,
  openDownloadSelection,
  openDownloadManual,
  openInternalRoute,
  isThunderDialogBusy,
  shouldTakeOverPaste,
}: ClipboardIntentControllerOptions): ClipboardIntentController {
  const [hint, setHint] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [downloadState, setDownloadState] = useState<DownloadLaunchState | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const readingRef = useRef(false);
  const launchingRef = useRef(false);

  const avidItems = useMemo<ClipboardIntentAvidItem[]>(
    () => analysis.avid
      ? analysis.avid.found.flatMap((entry) => entry.matches.map((match) => ({ entry, match })))
      : [],
    [analysis.avid],
  );

  // 新的粘贴/新的文本必须清掉上一轮的查重结论、错误和活动项，避免把旧链接的确认带到新内容上。
  useEffect(() => {
    setDownloadState(null);
    setHint("");
    setActiveIndex(0);
  }, [analysis.text]);

  useEffect(() => {
    const limit = Math.min(avidItems.length, clipboardIntentVisibleAvidRows);
    if (activeIndex < limit) return;
    setActiveIndex(limit ? limit - 1 : 0);
  }, [activeIndex, avidItems.length]);

  const focusSearchInput = useCallback(() => {
    if (typeof document === "undefined") return;
    // 只认首页 popup 实例：命令从播放器视图发起时首页还没挂载，这里不聚焦，
    // 交给 App 的 focusRequestToken 在搜索框挂载后再聚焦；否则会先抢到侧栏那个输入框。
    const input = document.querySelector<HTMLInputElement>(".video-search-popup .video-search-form input");
    input?.focus();
  }, []);

  const applyText = useCallback((text: string) => {
    const raw = String(text ?? "");
    const folded = raw.replace(/\s+/gu, " ").trim();
    if (!folded) {
      setHint("剪贴板里没有文本。");
      return;
    }
    setKeywordMode(false);
    // 先写查询再写原始文本：查询变化后的同步 effect 只会清掉与它不匹配的旧原文。
    setQuery(folded);
    setRawText(/\r?\n/u.test(raw) ? raw : "");
    setHint("");
    focusSearchInput();
  }, [focusSearchInput, setKeywordMode, setQuery, setRawText]);

  const readFromClipboard = useCallback(async () => {
    if (readingRef.current) return;
    readingRef.current = true;
    setIsReading(true);
    try {
      if (typeof window !== "undefined" && window.isSecureContext === false) {
        setHint("当前通过 http://… 访问，浏览器不允许网页直接读剪贴板。按 Ctrl+V 粘贴到搜索框即可，识别能力一样。");
        focusSearchInput();
        return;
      }
      const text = await readClipboardText("请把内容粘贴到搜索框。");
      applyText(text);
    } catch (error) {
      setHint(error instanceof Error ? error.message : "读取剪贴板失败，请按 Ctrl+V 粘贴。");
    } finally {
      readingRef.current = false;
      setIsReading(false);
    }
  }, [applyText, focusSearchInput]);

  const handlePasteText = useCallback((text: string) => {
    const raw = String(text ?? "");
    if (!raw.trim()) return;
    // 普通关键词不接管：让原生粘贴把内容插到光标/选区，再由 onChange 更新查询。
    // 同时丢掉上一轮的“按关键词搜索”强制模式与多行原文：新粘贴应重新自动识别。
    if (shouldTakeOverPaste && !shouldTakeOverPaste(raw)) {
      setKeywordMode(false);
      setRawText("");
      return;
    }
    applyText(raw);
    return "handled" as const;
  }, [applyText, setKeywordMode, setRawText, shouldTakeOverPaste]);

  const handlePasteImage = useCallback(() => {
    setHint("剪贴板里是图片；当前入口只识别文本（番号、磁力/ed2k 链接、路径或网址）。");
  }, []);

  const launchDownloadLinks = useCallback(async (links: string[]) => {
    if (launchingRef.current || isThunderDialogBusy) return;
    const normalized = Array.from(new Set(links.filter(Boolean)));
    if (!normalized.length) {
      setHint("没有可用的下载链接。");
      return;
    }
    launchingRef.current = true;
    setIsLaunching(true);
    setHint("");
    setMessage("正在拉起迅雷…", "progress");
    try {
      const result = await requestLaunchThunderLinks(normalized);
      if (result.kind === "duplicates") {
        setDownloadState({ links: normalized, duplicates: result.duplicates, error: "" });
        setMessage(describeDuplicates(result.duplicates, isPrivacyMode), "warning");
        return;
      }
      const launched = result.summary.launched ?? [];
      const failed = result.summary.failed ?? [];
      if (!launched.length && failed.length) {
        const reason = failed[0]?.error || "迅雷没有接受这个任务。";
        setDownloadState({ links: normalized, duplicates: [], error: reason });
        setMessage(reason, "error");
        return;
      }
      setDownloadState(null);
      clearSearch();
      if (failed.length) {
        setMessage(`已交给迅雷 ${launched.length} 个，${failed.length} 个失败：${failed[0]?.error ?? "未知原因"}`, "warning");
      } else if (launched.length === 1) {
        setMessage(isPrivacyMode ? "已交给迅雷下载。" : `已交给迅雷下载：${launched[0]?.displayName || "下载任务"}`);
      } else {
        setMessage(`已把 ${launched.length} 个下载链接交给迅雷下载。`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "拉起迅雷失败。";
      setDownloadState({ links: normalized, duplicates: [], error: reason });
      setMessage(reason, "error");
    } finally {
      launchingRef.current = false;
      setIsLaunching(false);
    }
  }, [clearSearch, isPrivacyMode, isThunderDialogBusy, setMessage]);

  const retryWithDuplicates = useCallback(async () => {
    const links = downloadState?.links ?? [];
    if (!links.length) return;
    // 用户已经看过警告并明确点“仍然下载”：只对这一组链接放行。
    if (launchingRef.current) return;
    launchingRef.current = true;
    setIsLaunching(true);
    setMessage("正在拉起迅雷…", "progress");
    try {
      const result = await requestLaunchThunderLinks(links, { allowDuplicates: true });
      if (result.kind === "duplicates") {
        setDownloadState({ links, duplicates: result.duplicates, error: "" });
        setMessage(describeDuplicates(result.duplicates, isPrivacyMode), "warning");
        return;
      }
      const launched = result.summary.launched ?? [];
      const failed = result.summary.failed ?? [];
      if (!launched.length && failed.length) {
        const reason = failed[0]?.error || "迅雷没有接受这个任务。";
        setDownloadState({ links, duplicates: [], error: reason });
        setMessage(reason, "error");
        return;
      }
      setDownloadState(null);
      clearSearch();
      setMessage(isPrivacyMode ? "已交给迅雷下载。" : `已交给迅雷下载：${launched[0]?.displayName || "下载任务"}`, failed.length ? "warning" : "info");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "拉起迅雷失败。";
      setDownloadState({ links, duplicates: [], error: reason });
      setMessage(reason, "error");
    } finally {
      launchingRef.current = false;
      setIsLaunching(false);
    }
  }, [clearSearch, isPrivacyMode, downloadState?.links, setMessage]);

  const openDuplicateVideo = useCallback(() => {
    const videoId = downloadState?.duplicates[0]?.libraryMatch.videos[0]?.videoId;
    if (videoId) openVideo(videoId);
  }, [downloadState?.duplicates, openVideo]);

  const openDownloadSelectionPanel = useCallback(() => {
    if (analysis.downloads.length > 1) {
      openDownloadSelection(analysis.downloads);
      return;
    }
    if (analysis.downloads.length === 1) {
      void launchDownloadLinks([analysis.downloads[0].url]);
    }
  }, [analysis.downloads, launchDownloadLinks, openDownloadSelection]);

  const editDownloadText = useCallback(() => {
    openDownloadManual(analysis.text);
  }, [analysis.text, openDownloadManual]);

  const moveActive = useCallback((delta: number) => {
    const limit = Math.min(avidItems.length, clipboardIntentVisibleAvidRows);
    if (!limit) return;
    setActiveIndex((current) => {
      const next = current + delta;
      if (next < 0) return limit - 1;
      if (next >= limit) return 0;
      return next;
    });
  }, [avidItems.length]);

  const openAvidVideo = useCallback((videoId: string) => {
    openVideo(videoId);
  }, [openVideo]);

  const activateActive = useCallback(() => {
    const item = avidItems[activeIndex] ?? avidItems[0];
    if (item) openVideo(item.match.videoId);
  }, [activeIndex, avidItems, openVideo]);

  const showKeywordResults = useCallback(() => {
    setKeywordMode(true);
  }, [setKeywordMode]);

  const showAvidResults = useCallback(() => {
    if (analysis.avid) openFullAvidResult(analysis.avid, analysis.text);
  }, [analysis.avid, analysis.text, openFullAvidResult]);

  const copyMissing = useCallback(async () => {
    if (analysis.avid?.missing.length) await copyMissingAvids(analysis.avid.missing);
  }, [analysis.avid?.missing, copyMissingAvids]);

  const editAvidText = useCallback(() => {
    openAvidManual(analysis.text);
  }, [analysis.text, openAvidManual]);

  const openPathVideo = useCallback(() => {
    if (analysis.path?.videoId) openVideo(analysis.path.videoId);
  }, [analysis.path?.videoId, openVideo]);

  const revealPath = useCallback(async () => {
    const pathIntent = analysis.path;
    if (!pathIntent?.rootId) {
      setHint("这条路径不在已配置媒体库内，无法直接定位。");
      return;
    }
    if (!pathIntent.relativePath) {
      setHint("这是媒体库根目录，当前定位接口只能打开库内的文件或子目录。");
      return;
    }
    try {
      const revealed = await requestReveal(pathIntent.rootId, pathIntent.relativePath);
      setMessage(revealed.directory || revealed.absolutePath
        ? `已在文件管理器中打开：${revealed.directory || revealed.absolutePath}`
        : "已打开所在位置。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "打开所在位置失败。", "warning");
    }
  }, [analysis.path, requestReveal, setMessage]);

  const copyPath = useCallback(async () => {
    const value = analysis.path?.absolutePath;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setMessage("已复制路径。");
    } catch {
      setHint("浏览器不允许写入剪贴板，请手动复制。");
    }
  }, [analysis.path?.absolutePath, setMessage]);

  const searchPathFileName = useCallback(() => {
    const value = analysis.path ? clipboardPathFileName(analysis.path.absolutePath) : "";
    if (!value) return;
    // 这个出口的语义是“按文件名找片”，不是“把文件名当番号核对”。
    setKeywordMode(true);
    setRawText("");
    setQuery(value);
    setHint("");
  }, [analysis.path, setKeywordMode, setQuery, setRawText]);

  const openUrl = useCallback(() => {
    const url = analysis.url;
    if (!url) return;
    const isSameOrigin = !url.host || url.host === window.location.host;
    if (url.hashRoute && isSameOrigin) {
      // 内部路由会切走视图：先清掉查询，否则播放器侧栏会拿这段路由当关键词再搜一遍。
      clearSearch();
      openInternalRoute(url.hashRoute);
      return;
    }
    window.open(url.href, "_blank", "noopener,noreferrer");
  }, [analysis.url, clearSearch, openInternalRoute]);

  const copyUrl = useCallback(async () => {
    if (!analysis.url?.href) return;
    try {
      await navigator.clipboard.writeText(analysis.url.href);
      setMessage("已复制链接。");
    } catch {
      setHint("浏览器不允许写入剪贴板，请手动复制。");
    }
  }, [analysis.url?.href, setMessage]);

  const searchText = useCallback(() => {
    setKeywordMode(true);
  }, [setKeywordMode]);

  const copyUnsupportedText = useCallback(async () => {
    if (!analysis.trimmed) return;
    try {
      await navigator.clipboard.writeText(analysis.trimmed);
      setMessage("已复制原始内容。");
    } catch {
      setHint("浏览器不允许写入剪贴板，请手动复制。");
    }
  }, [analysis.trimmed, setMessage]);

  const runPrimaryAction = useCallback(() => {
    if (isLaunching || isReading || isThunderDialogBusy) return;
    switch (analysis.primaryKind) {
      case "download":
        if (downloadState?.duplicates.length) {
          setHint("库里疑似已有同名影片；要下载请点「仍然下载」。");
          return;
        }
        openDownloadSelectionPanel();
        return;
      case "avid":
        activateActive();
        return;
      case "path":
        if (analysis.path?.videoId) openPathVideo();
        else void revealPath();
        return;
      case "url":
        openUrl();
        return;
      case "unsupported":
        return;
      default:
        return;
    }
  }, [
    activateActive,
    analysis.path?.videoId,
    analysis.primaryKind,
    isLaunching,
    isReading,
    isThunderDialogBusy,
    downloadState?.duplicates.length,
    openDownloadSelectionPanel,
    openPathVideo,
    openUrl,
    revealPath,
  ]);

  return {
    analysis,
    avidItems,
    activeIndex,
    hint,
    isReading,
    isLaunching,
    downloadState,
    isBusy: isReading || isLaunching || isThunderDialogBusy,
    readFromClipboard,
    handlePasteText,
    handlePasteImage,
    moveActive,
    activateActive,
    runPrimaryAction,
    showKeywordResults,
    showAvidResults,
    openAvidVideo,
    copyMissingAvids: copyMissing,
    editAvidText,
    launchDownloadLinks,
    retryWithDuplicates,
    openDuplicateVideo,
    cancelDuplicateWarning: () => setDownloadState(null),
    openDownloadSelection: openDownloadSelectionPanel,
    editDownloadText,
    clearSearch,
    openPathVideo,
    revealPath,
    copyPath,
    searchPathFileName,
    openUrl,
    copyUrl,
    searchText,
    copyUnsupportedText,
    clearHint: () => setHint(""),
  };
}
