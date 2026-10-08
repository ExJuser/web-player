import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { MediaProcessingTaskSnapshot } from "./appTypes";
import type { LadaRestorationConfirmState, LadaRestorationResultState } from "./LadaRestorationDialogs";
import { writeStoredLadaOptions } from "./ladaPreferences";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import { mergeMediaProcessingTaskState } from "./mediaProcessingTaskClient";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

type UseLadaRestorationControllerOptions = {
  confirm: LadaRestorationConfirmState | null;
  setConfirm: Dispatch<SetStateAction<LadaRestorationConfirmState | null>>;
  setResult: Dispatch<SetStateAction<LadaRestorationResultState | null>>;
  setTasks: Dispatch<SetStateAction<MediaProcessingTaskState[]>>;
  setMessage: (message: string) => void;
  /** 发起时把参数交出去：失败后要能按原参数重试（参数只在本次会话里有效）。 */
  onRequest?: (payload: Record<string, unknown>) => void;
};

/**
 * 发起马赛克修复。
 *
 * 这里**不再**拦"已有任务在跑"：服务端已经把它变成队列，第二个任务会排队等前一个跑完，
 * 客户端拦下来只会让用户守着前一个跑完再点一次（队列就白做了）。
 */
export function useLadaRestorationController({
  confirm,
  setConfirm,
  setResult,
  setTasks,
  setMessage,
  onRequest,
}: UseLadaRestorationControllerOptions) {
  const createRestoration = useCallback(async () => {
    if (!confirm?.options) return;
    const request = confirm;
    const requestOptions = confirm.options;
    writeStoredLadaOptions(requestOptions);
    setConfirm(null);
    setResult(null);
    const payload = {
      rootId: request.rootId,
      relativePath: request.relativePath,
      sourceVideoId: request.sourceVideoId,
      relationGroupId: request.relationGroupId,
      highlights: request.highlights,
      highlightsOnly: request.highlightsOnly,
      highlightMontageMode: request.highlightMontageMode,
      options: requestOptions,
    };
    onRequest?.(payload);
    try {
      const response = await fetchJson<{ task: MediaProcessingTaskSnapshot }>("/api/media/lada/restore", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setTasks((current) => mergeMediaProcessingTaskState(current, response.task));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "马赛克修复失败。");
    }
  }, [confirm, onRequest, setConfirm, setMessage, setResult, setTasks]);

  return { createRestoration };
}
