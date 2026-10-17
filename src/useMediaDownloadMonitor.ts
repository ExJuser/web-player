import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { selectRemovedDownloadItems } from "./mediaDownloadCompletion.mjs";
import type { LocalMediaRoot } from "./mediaRootScanCache";
import type { MediaDownloadItem, MediaDownloadsResponse } from "./mediaDownloadTypes";

type MonitorStatus = "idle" | "loading" | "ready" | "unavailable" | "error";

type UseMediaDownloadMonitorArgs = {
  enabled: boolean;
  mediaRoots: LocalMediaRoot[];
  fetchJson: <T>(url: string, init?: RequestInit) => Promise<T>;
  /**
   * 有下载条目从列表里消失时调用（参数是全部消失条目，不只是完成态）。
   * 调用方需要结合刷新后的媒体库判断是不是真的下载完成：用户在迅雷里删任务
   * 也会让条目消失，不能只看"消失了"就提示下载完成。
   */
  onItemsRemoved?: (removedItems: MediaDownloadItem[]) => void | Promise<void>;
  /**
   * 本轮轮询里**首次出现**、且服务端判定"库里已经有同名影片"的下载条目。
   *
   * 提示只给一次：迅雷任务第二次轮询就变成"已知"，重复提示等于每次刷新都弹一遍。
   * 判定结果来自服务端（用与播放列表相同的番号口径），这里不重新算。
   */
  onNewDownloadMatches?: (items: MediaDownloadItem[]) => void;
};

type UseMediaDownloadMonitorResult = {
  downloads: MediaDownloadItem[];
  monitorStatus: MonitorStatus;
  lastUpdatedAt: number | null;
  refreshNow: () => Promise<void>;
};

const ACTIVE_POLL_INTERVAL_MS = 2_000;
const IDLE_POLL_INTERVAL_MS = 30_000;
const INACTIVE_POLL_INTERVAL_MS = 15_000;
const ERROR_POLL_INTERVAL_MS = 60_000;

function isPageVisible() {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function isActiveDownload(item: MediaDownloadItem) {
  return item.state === "downloading" || item.state === "finishing";
  // "unconfirmed"（已完成但没找到文件）故意不算活跃：它可能永远等不到文件，
  // 不该一直按 2 秒轮询；按非活跃节奏继续轮询即可，文件稍后落盘仍会被接进媒体库。
}

export function useMediaDownloadMonitor({
  enabled,
  mediaRoots,
  fetchJson,
  onItemsRemoved,
  onNewDownloadMatches,
}: UseMediaDownloadMonitorArgs): UseMediaDownloadMonitorResult {
  const [downloads, setDownloads] = useState<MediaDownloadItem[]>([]);
  const [monitorStatus, setMonitorStatus] = useState<MonitorStatus>("idle");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const downloadsRef = useRef<MediaDownloadItem[]>([]);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const failureCountRef = useRef(0);
  const previousItemIdsRef = useRef<Set<string> | null>(null);
  const refreshRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const fetchJsonRef = useRef(fetchJson);
  const onItemsRemovedRef = useRef(onItemsRemoved);
  const onNewDownloadMatchesRef = useRef(onNewDownloadMatches);
  fetchJsonRef.current = fetchJson;
  onItemsRemovedRef.current = onItemsRemoved;
  onNewDownloadMatchesRef.current = onNewDownloadMatches;

  const rootIdsKey = useMemo(
    () => mediaRoots.map((root) => root.id).sort().join("\u001f"),
    [mediaRoots],
  );
  const canMonitor = enabled && mediaRoots.length > 0;

  const clearScheduledWork = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const scheduleNext = useCallback((delayMs: number) => {
    if (!canMonitor || !isPageVisible()) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void refreshRef.current();
    }, delayMs);
  }, [canMonitor]);

  const refreshNow = useCallback(async () => {
    if (!canMonitor || !isPageVisible()) return;

    clearScheduledWork();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    abortRef.current = controller;
    setMonitorStatus((current) => current === "ready" ? current : "loading");

    try {
      const payload = await fetchJsonRef.current<MediaDownloadsResponse>("/api/media-roots/downloads", {
        signal: controller.signal,
      });
      if (runId !== runIdRef.current || controller.signal.aborted) return;

      const allowedRootIds = new Set(mediaRoots.map((root) => root.id));
      const readError = payload.error && payload.error !== "notInstalled";
      const nextItems = readError
        ? downloadsRef.current
        : Array.isArray(payload.items)
          ? payload.items.filter((item) => item && allowedRootIds.has(item.mediaRootId))
          : [];
      const previousItemIds = readError ? null : previousItemIdsRef.current;
      const nextItemIds = new Set(nextItems.map((item) => item.id));
      const previousItems = downloadsRef.current;
      const removedItems = !readError && previousItemIds
        ? selectRemovedDownloadItems(previousItems, nextItems)
        : [];
      const newLibraryMatches = !readError && previousItemIds
        ? nextItems.filter((item) => item.libraryMatch && !previousItemIds.has(item.id))
        : [];
      if (!readError) previousItemIdsRef.current = nextItemIds;
      if (readError) failureCountRef.current += 1;
      else failureCountRef.current = 0;
      downloadsRef.current = nextItems;
      setDownloads(nextItems);
      if (!readError) setLastUpdatedAt(Number.isFinite(payload.updatedAt) ? payload.updatedAt : Date.now());
      setMonitorStatus(payload.available ? "ready" : readError ? "error" : "unavailable");
      if (newLibraryMatches.length) onNewDownloadMatchesRef.current?.(newLibraryMatches);
      if (!readError && removedItems.length) await onItemsRemovedRef.current?.(removedItems);
      if (runId !== runIdRef.current || controller.signal.aborted) return;

      const delay = readError
        ? failureCountRef.current >= 3 ? ERROR_POLL_INTERVAL_MS : INACTIVE_POLL_INTERVAL_MS
        : nextItems.some(isActiveDownload)
        ? ACTIVE_POLL_INTERVAL_MS
        : nextItems.length
          ? INACTIVE_POLL_INTERVAL_MS
          : IDLE_POLL_INTERVAL_MS;
      scheduleNext(delay);
    } catch (error) {
      if (controller.signal.aborted || runId !== runIdRef.current) return;
      failureCountRef.current += 1;
      setMonitorStatus("error");
      scheduleNext(failureCountRef.current >= 3 ? ERROR_POLL_INTERVAL_MS : INACTIVE_POLL_INTERVAL_MS);
    } finally {
      if (runId === runIdRef.current && abortRef.current === controller) abortRef.current = null;
    }
  }, [canMonitor, clearScheduledWork, mediaRoots, scheduleNext]);

  refreshRef.current = refreshNow;

  useEffect(() => {
    previousItemIdsRef.current = null;
  }, [rootIdsKey]);

  useEffect(() => {
    if (!canMonitor) {
      clearScheduledWork();
      runIdRef.current += 1;
      previousItemIdsRef.current = null;
      downloadsRef.current = [];
      setDownloads([]);
      setLastUpdatedAt(null);
      setMonitorStatus("idle");
      return undefined;
    }

    void refreshNow();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshRef.current();
      else clearScheduledWork();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearScheduledWork();
      runIdRef.current += 1;
    };
  }, [canMonitor, clearScheduledWork, refreshNow, rootIdsKey]);

  return { downloads, monitorStatus, lastUpdatedAt, refreshNow };
}
