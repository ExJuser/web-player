import { useCallback, useEffect, useRef, useState } from "react";

import { listCastSessions, stopCastSession } from "./castClient";
import type { CastSession } from "./castTypes";

type UseCastSessionsMonitorArgs = {
  enabled: boolean;
  /** 断开成功后回调（例如让挂机界面立刻回到本机挂机，而不是等下一次轮询）。 */
  onStopped?: (sessionId: string) => void;
};

type UseCastSessionsMonitorResult = {
  /** 服务端当前仍在进行的全部 DLNA 投屏会话（含本机界面自己正在控制的那条，由调用方按 id 去重）。 */
  sessions: CastSession[];
  /** 清单读取失败或断开失败的一句话说明；正常时为空串。 */
  notice: string;
  stoppingIds: string[];
  stopSession: (sessionId: string) => Promise<boolean>;
  refreshNow: () => Promise<void>;
};

/** 有会话在投时按活跃节奏问，没有会话时慢下来；读取失败单独用长间隔重试，别把失败刷成噪音。 */
const ACTIVE_POLL_INTERVAL_MS = 3_000;
const IDLE_POLL_INTERVAL_MS = 20_000;
const VISIBLE_ONLY_RETRY_INTERVAL_MS = 8_000;
const FAILURE_POLL_INTERVAL_MS = 30_000;

function isPageVisible() {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "读取投屏会话失败";
}

/**
 * 轮询服务端的投屏会话清单。
 *
 * 挂机投屏是"服务端推进、电视播放"的长任务：网页关掉或异常中断后电视还在播，
 * 只有服务端记得这条会话。没有这份清单，首页后台任务既看不到它、也没法手动断开，
 * 用户再投同一台电视就只会拿到 deviceBusy。
 */
export function useCastSessionsMonitor({ enabled, onStopped }: UseCastSessionsMonitorArgs): UseCastSessionsMonitorResult {
  const [sessions, setSessions] = useState<CastSession[]>([]);
  const [readError, setReadError] = useState("");
  const [stopError, setStopError] = useState("");
  const [stoppingIds, setStoppingIds] = useState<string[]>([]);
  const sessionsRef = useRef<CastSession[]>([]);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const failureCountRef = useRef(0);
  const refreshRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;

  const clearScheduledWork = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const scheduleNext = useCallback((delayMs: number) => {
    if (!enabled || !isPageVisible()) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void refreshRef.current();
    }, delayMs);
  }, [enabled]);

  const refreshNow = useCallback(async () => {
    if (!enabled || !isPageVisible()) return;
    clearScheduledWork();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const payload = await listCastSessions(controller.signal);
      if (runId !== runIdRef.current || controller.signal.aborted) return;
      const next = Array.isArray(payload?.sessions) ? payload.sessions : [];
      failureCountRef.current = 0;
      sessionsRef.current = next;
      // 没有会话时不换新数组：否则空转轮询也会每 20 秒让整个 App 重渲染一次。
      setSessions((prev) => (next.length === 0 && prev.length === 0 ? prev : next));
      setReadError("");
      scheduleNext(next.length ? ACTIVE_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS);
    } catch (reason) {
      if (controller.signal.aborted || runId !== runIdRef.current) return;
      failureCountRef.current += 1;
      // 读取失败时保留上一次的清单：这时候"断开"按钮比"清空列表"更有用。
      setReadError(`无法读取投屏会话：${errorText(reason)}。`);
      scheduleNext(failureCountRef.current >= 3 ? FAILURE_POLL_INTERVAL_MS : VISIBLE_ONLY_RETRY_INTERVAL_MS);
    } finally {
      if (runId === runIdRef.current && abortRef.current === controller) abortRef.current = null;
    }
  }, [clearScheduledWork, enabled, scheduleNext]);

  refreshRef.current = refreshNow;

  useEffect(() => {
    if (!enabled) {
      clearScheduledWork();
      runIdRef.current += 1;
      sessionsRef.current = [];
      setSessions([]);
      setReadError("");
      setStopError("");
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
  }, [clearScheduledWork, enabled, refreshNow]);

  const stopSession = useCallback(async (sessionId: string) => {
    setStoppingIds((ids) => ids.includes(sessionId) ? ids : [...ids, sessionId]);
    setStopError("");
    try {
      await stopCastSession(sessionId);
      sessionsRef.current = sessionsRef.current.filter((session) => session.id !== sessionId);
      setSessions(sessionsRef.current);
      onStoppedRef.current?.(sessionId);
      return true;
    } catch (reason) {
      // 失败必须说出来并保留这一行：静默消失会让用户以为电视已经断开。
      setStopError(`停止投屏失败：${errorText(reason)}。可重试。`);
      return false;
    } finally {
      setStoppingIds((ids) => ids.filter((id) => id !== sessionId));
      void refreshRef.current();
    }
  }, []);

  return {
    sessions,
    notice: stopError || readError,
    stoppingIds,
    stopSession,
    refreshNow,
  };
}
