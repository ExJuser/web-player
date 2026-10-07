import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { MediaProcessingTaskSnapshot } from "./appTypes";
import type {
  HighlightMontageConfirmState,
  HighlightMontageMode,
  HighlightMontageResultState,
} from "./HighlightMontageDialogs";
import type { MediaProcessingTaskState } from "./MediaProcessingTaskDialog";
import { fetchLocalJson as fetchJson } from "./localApiClient";
import { toMediaProcessingTaskState } from "./mediaProcessingTaskClient";

type UseHighlightMontageControllerOptions = {
  confirm: HighlightMontageConfirmState | null;
  task: MediaProcessingTaskState | null;
  setConfirm: Dispatch<SetStateAction<HighlightMontageConfirmState | null>>;
  setResult: Dispatch<SetStateAction<HighlightMontageResultState | null>>;
  setTask: Dispatch<SetStateAction<MediaProcessingTaskState | null>>;
  setMessage: (message: string) => void;
  /** 发起时把参数交出去：失败后要能按原参数重试（参数只在本次会话里有效）。 */
  onRequest?: (payload: Record<string, unknown>) => void;
};

export function useHighlightMontageController({ confirm, task, setConfirm, setResult, setTask, setMessage, onRequest }: UseHighlightMontageControllerOptions) {
  const createMontage = useCallback(async (mode: HighlightMontageMode) => {
    if (!confirm || task) return;
    const request = confirm;
    setConfirm(null);
    setResult(null);
    const payload = {
      rootId: request.rootId,
      relativePath: request.relativePath,
      sourceVideoId: request.sourceVideoId,
      relationGroupId: request.relationGroupId,
      actorIds: request.actorIds,
      mode,
      segments: request.segments,
      highlights: request.highlights,
    };
    onRequest?.(payload);
    try {
      const response = await fetchJson<{ task: MediaProcessingTaskSnapshot }>("/api/media/highlight-montage", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setTask((current) => toMediaProcessingTaskState(response.task, current));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "生成剪辑版失败。");
    }
  }, [confirm, onRequest, setConfirm, setMessage, setResult, setTask, task]);

  return { createMontage };
}
