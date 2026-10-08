import { useCallback, useState } from "react";

import type {
  AmbiguousMediaRootPrompt,
  AmbiguousMediaRootResolution,
  ExistingMediaRootPrompt,
  MediaRootLabelPrompt,
} from "./appTypes";
import type { LocalMediaRoot } from "./mediaRootScanCache";

export function useMediaRootPrompts() {
  const [mediaRootLabelPrompt, setMediaRootLabelPrompt] = useState<MediaRootLabelPrompt | null>(null);
  const [existingMediaRootPrompt, setExistingMediaRootPrompt] = useState<ExistingMediaRootPrompt | null>(null);
  const [ambiguousMediaRootPrompt, setAmbiguousMediaRootPrompt] = useState<AmbiguousMediaRootPrompt | null>(null);

  const requestMediaRootLabel = useCallback((directoryName: string, mediaKind: "video" | "photo" = "video") => {
    return new Promise<string | null>((resolve) => {
      setMediaRootLabelPrompt({ directoryName, mediaKind, value: directoryName, resolve });
    });
  }, []);

  const requestExistingMediaRootRescan = useCallback((directoryName: string, mediaRootLabel: string, mediaKind: "video" | "photo" = "video") => {
    return new Promise<boolean>((resolve) => {
      setExistingMediaRootPrompt({ directoryName, mediaRootLabel, mediaKind, resolve });
    });
  }, []);

  const requestAmbiguousMediaRootResolution = useCallback((directoryName: string, candidates: LocalMediaRoot[]) => {
    return new Promise<AmbiguousMediaRootResolution>((resolve) => {
      setAmbiguousMediaRootPrompt({ directoryName, candidates, resolve });
    });
  }, []);

  const closeExistingMediaRootPrompt = useCallback(
    (shouldRescan: boolean) => {
      if (!existingMediaRootPrompt) return;
      existingMediaRootPrompt.resolve(shouldRescan);
      setExistingMediaRootPrompt(null);
    },
    [existingMediaRootPrompt],
  );

  const closeAmbiguousMediaRootPrompt = useCallback(
    (resolution: AmbiguousMediaRootResolution) => {
      if (!ambiguousMediaRootPrompt) return;
      ambiguousMediaRootPrompt.resolve(resolution);
      setAmbiguousMediaRootPrompt(null);
    },
    [ambiguousMediaRootPrompt],
  );

  const closeMediaRootLabelPrompt = useCallback(
    (value: string | null) => {
      if (!mediaRootLabelPrompt) return;
      mediaRootLabelPrompt.resolve(value);
      setMediaRootLabelPrompt(null);
    },
    [mediaRootLabelPrompt],
  );

  const updateMediaRootLabelPromptValue = useCallback((value: string) => {
    setMediaRootLabelPrompt((previous) => (previous ? { ...previous, value } : previous));
  }, []);

  const submitMediaRootLabelPrompt = useCallback(() => {
    const label = mediaRootLabelPrompt?.value.trim();
    if (!label) return;
    closeMediaRootLabelPrompt(label);
  }, [closeMediaRootLabelPrompt, mediaRootLabelPrompt]);

  return {
    ambiguousMediaRootPrompt,
    closeAmbiguousMediaRootPrompt,
    closeExistingMediaRootPrompt,
    closeMediaRootLabelPrompt,
    existingMediaRootPrompt,
    mediaRootLabelPrompt,
    requestAmbiguousMediaRootResolution,
    requestExistingMediaRootRescan,
    requestMediaRootLabel,
    submitMediaRootLabelPrompt,
    updateMediaRootLabelPromptValue,
  };
}
