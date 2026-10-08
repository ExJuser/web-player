import { useCallback, useEffect, useState } from "react";

import { isDocumentVisible, resolvePollingDelayMs } from "./pollingSchedule";
import { cancelMediaRootScan, loadMediaScanStatus, type MediaScanTaskSnapshot } from "./mediaRootScanCache";

/**
 * 媒体库扫描的任务状态（审计文档 E-6）。
 *
 * 以前这些散在 App.tsx 里：`isScanning` state、服务端逐库进度的轮询 effect、扫描结束后
 * 把最后一份进度多留 8 秒的 effect、以及"取消扫描"的动作。三处扫描入口各自
 * `setIsScanning(true)` … `finally setIsScanning(false)`，谁忘了配对就会让界面永远停在"扫描中"。
 *
 * 现在扫描状态只在控制器里，入口用 `beginMediaScan()` / `endMediaScan()` 成对表达意图：
 * `runMediaScan(task)` 是最省心的用法（内部 try/finally，异常也会复位）。
 */

export type MediaScanTaskControllerOptions = {
  /** 给用户看的回执（取消成功/失败）。 */
  setMessage: (text: string, tone: "info" | "error") => void;
};

export function useMediaScanTaskController({ setMessage }: MediaScanTaskControllerOptions) {
  const [isScanning, setIsScanning] = useState(false);
  const [mediaScanStatus, setMediaScanStatus] = useState<MediaScanTaskSnapshot | null>(null);

  // 扫描期间轮询服务端的逐库进度：以前界面只有"扫描中"+转圈，用户无法判断是不是卡住了。
  // 页面不可见时停下（回到可见立刻补一次），别让后台标签页一直打本机接口。
  useEffect(() => {
    if (!isScanning) return undefined;
    let cancelled = false;
    let timerId: number | null = null;
    function schedule() {
      const delay = resolvePollingDelayMs({ visible: isDocumentVisible(), visibleMs: 1500 });
      if (delay === null || cancelled) return;
      timerId = window.setTimeout(() => { void poll(); }, delay);
    }
    async function poll() {
      timerId = null;
      try {
        const snapshot = await loadMediaScanStatus();
        if (cancelled) return;
        setMediaScanStatus(snapshot);
      } catch {
        // 读不到进度不该让轮询停摆，也不该清掉上一次的进度：按节奏重试即可。
      }
      schedule();
    }
    const onVisibilityChange = () => {
      if (isDocumentVisible() && timerId === null && !cancelled) void poll();
    };
    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isScanning]);

  // 扫描结束后把最后一次结果多留一会儿，让用户能看到"扫了多少个文件"。
  useEffect(() => {
    if (isScanning) return undefined;
    const timerId = window.setTimeout(() => setMediaScanStatus(null), 8_000);
    return () => window.clearTimeout(timerId);
  }, [isScanning]);

  const beginMediaScan = useCallback(() => setIsScanning(true), []);
  const endMediaScan = useCallback(() => setIsScanning(false), []);

  /** 扫描入口的统一写法：无论正常结束、抛错还是提前返回，扫描态都会复位。 */
  const runMediaScan = useCallback(async (task: () => Promise<void>) => {
    setIsScanning(true);
    try {
      await task();
    } finally {
      setIsScanning(false);
    }
  }, []);

  /**
   * 取消正在进行的媒体库扫描：服务端 abort 本轮扫描，客户端立刻切成"已取消"。
   * 大库一轮几十分钟，没有这个出口用户只能干等（审计文档 D-3）。
   */
  const cancelRunningMediaScan = useCallback(async () => {
    try {
      await cancelMediaRootScan();
      setIsScanning(false);
      setMediaScanStatus({
        status: "cancelled",
        rootsTotal: 0,
        rootsCompleted: 0,
        visitedFiles: 0,
        reusedFiles: 0,
        changedFiles: 0,
        error: "扫描已取消。",
      });
      setMessage("已取消媒体库扫描。", "info");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "取消媒体库扫描失败。", "error");
    }
  }, [setMessage]);

  return {
    beginMediaScan,
    cancelRunningMediaScan,
    endMediaScan,
    isScanning,
    mediaScanStatus,
    runMediaScan,
  };
}
