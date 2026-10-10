import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import { fetchLocalJson as fetchJson } from "./localApiClient";
import { normalizeClientLocalConfig } from "./localConfigClient";
import { localRootPathForMediaRoot } from "./mediaPathUtils";
import type { MediaRootEditDialog } from "./appTypes";
import type {
  LocalConfig,
  LocalMediaRoot,
  UpdateMediaRootInfoResponse,
} from "./mediaRootScanCache";
import type { PlayerMediaRootStatus } from "./playerTypes";

type UseMediaRootEditDialogParams = {
  localConfigRef: MutableRefObject<LocalConfig | null>;
  setLocalConfig: Dispatch<SetStateAction<LocalConfig | null>>;
  setMediaRootStatuses: Dispatch<SetStateAction<PlayerMediaRootStatus[]>>;
  setMessage: (message: string) => void;
};

function serverPathForRoot(root: LocalMediaRoot) {
  // 本机路径口径只有一份（browser 源取 localPath、local 源取 path）：见 mediaPathUtils.ts。
  return localRootPathForMediaRoot(root) ?? "";
}

export function useMediaRootEditDialog({
  localConfigRef,
  setLocalConfig,
  setMediaRootStatuses,
  setMessage,
}: UseMediaRootEditDialogParams) {
  const [mediaRootEditDialog, setMediaRootEditDialog] = useState<MediaRootEditDialog | null>(null);

  const openMediaRootEditDialog = useCallback((root: LocalMediaRoot) => {
    setMediaRootEditDialog({
      root,
      label: root.label,
      serverPath: serverPathForRoot(root),
      error: "",
      isSaving: false,
    });
  }, []);

  const closeMediaRootEditDialog = useCallback(() => {
    setMediaRootEditDialog((previous) => (previous?.isSaving ? previous : null));
  }, []);

  const updateMediaRootEditLabel = useCallback((label: string) => {
    setMediaRootEditDialog((previous) => (previous ? { ...previous, label, error: "" } : previous));
  }, []);

  const updateMediaRootEditServerPath = useCallback((serverPath: string) => {
    setMediaRootEditDialog((previous) => (previous ? { ...previous, serverPath, error: "" } : previous));
  }, []);

  const submitMediaRootEdit = useCallback(async () => {
    if (!mediaRootEditDialog || mediaRootEditDialog.isSaving) return;
    const label = mediaRootEditDialog.label.trim();
    const serverPath = mediaRootEditDialog.serverPath.trim();
    if (!label) {
      setMediaRootEditDialog((previous) => (previous ? { ...previous, error: "请输入媒体库名称。" } : previous));
      return;
    }
    if (mediaRootEditDialog.root.source !== "browser" && !serverPath) {
      setMediaRootEditDialog((previous) => (previous ? { ...previous, error: "本地媒体库必须填写本机真实路径。" } : previous));
      return;
    }

    const originalServerPath = serverPathForRoot(mediaRootEditDialog.root);
    if (label === mediaRootEditDialog.root.label.trim() && serverPath === originalServerPath) return;

    setMediaRootEditDialog((previous) => (previous ? { ...previous, isSaving: true, error: "" } : previous));
    try {
      const response = await fetchJson<UpdateMediaRootInfoResponse>("/api/local-config/media-root", {
        method: "PATCH",
        body: JSON.stringify({
          id: mediaRootEditDialog.root.id,
          label,
          serverPath,
        }),
      });
      const nextConfig = normalizeClientLocalConfig(response);
      setLocalConfig(nextConfig);
      localConfigRef.current = nextConfig;
      setMediaRootStatuses((previous) => previous.map((status) => (
        status.id === response.mediaRoot.id
          ? { ...status, label: response.mediaRoot.label }
          : status
      )));
      setMediaRootEditDialog(null);
      setMessage(
        response.changes.serverPathChanged
          ? "已更新媒体库信息，请刷新媒体库以确认新路径内容。"
          : response.changes.labelChanged
            ? "已更新媒体库名称。"
            : "已保存媒体库信息。",
      );
    } catch (error) {
      setMediaRootEditDialog((previous) => (
        previous
          ? {
              ...previous,
              isSaving: false,
              error: error instanceof Error ? error.message : "保存媒体库信息失败。",
            }
          : previous
      ));
    }
  }, [localConfigRef, mediaRootEditDialog, setLocalConfig, setMediaRootStatuses, setMessage]);

  return {
    closeMediaRootEditDialog,
    mediaRootEditDialog,
    openMediaRootEditDialog,
    submitMediaRootEdit,
    updateMediaRootEditLabel,
    updateMediaRootEditServerPath,
  };
}
