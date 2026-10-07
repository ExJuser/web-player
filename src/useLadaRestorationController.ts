import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { MediaProcessingTaskSnapshot } from "./appTypes";
import type { LadaRestorationConfirmState, LadaRestorationResultState } from "./LadaRestorationDialogs";
import { writeStoredLadaOptions } from "./ladaPreferences";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import { toMediaProcessingTaskState } from "./mediaProcessingTaskClient";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";

type UseLadaRestorationControllerOptions = {
  confirm: LadaRestorationConfirmState | null;
  task: MediaProcessingTaskState | null;
  setConfirm: Dispatch<SetStateAction<LadaRestorationConfirmState | null>>;
  setResult: Dispatch<SetStateAction<LadaRestorationResultState | null>>;
  setTask: Dispatch<SetStateAction<MediaProcessingTaskState | null>>;
  setMessage: (message: string) => void;
  /** 发起时把参数交出去：失败后要能按原参数重试（参数只在本次会话里有效）。 */
  onRequest?: (payload: Record<string, unknown>) => void;
};

export function useLadaRestorationController({
  confirm,
  task,
  setConfirm,
  setResult,
  setTask,
  setMessage,
  onRequest,
}: UseLadaRestorationControllerOptions) {
  const createRestoration = useCallback(async () => {
    if (!confirm?.options || task) return;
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
      setTask((current) => toMediaProcessingTaskState(response.task, current));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "马赛克修复失败。");
    }
  }, [confirm, onRequest, setConfirm, setMessage, setResult, setTask, task]);

  return { createRestoration };
}
