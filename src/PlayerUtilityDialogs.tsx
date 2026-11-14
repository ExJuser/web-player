import type { ComponentProps } from "react";

import { CacheStatusDialog } from "./CacheStatusDialog";
import { CompatibleMediaDialogs } from "./CompatibleMediaDialogs";
import { EmbeddedSubtitleDialog } from "./EmbeddedSubtitleDialog";
import { MediaProcessingTaskDialog } from "./MediaProcessingTaskDialog";

type PlayerUtilityDialogsProps = {
  cacheStatus: ComponentProps<typeof CacheStatusDialog>;
  compatibleMedia: ComponentProps<typeof CompatibleMediaDialogs>;
  embeddedSubtitle: ComponentProps<typeof EmbeddedSubtitleDialog>;
  mediaProcessingTask: ComponentProps<typeof MediaProcessingTaskDialog>;
};

export function PlayerUtilityDialogs({
  cacheStatus,
  compatibleMedia,
  embeddedSubtitle,
  mediaProcessingTask,
}: PlayerUtilityDialogsProps) {
  return (
    <>
      <CompatibleMediaDialogs {...compatibleMedia} />
      <MediaProcessingTaskDialog {...mediaProcessingTask} />
      <EmbeddedSubtitleDialog {...embeddedSubtitle} />
      <CacheStatusDialog {...cacheStatus} />
    </>
  );
}
