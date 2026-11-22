import type { ComponentProps } from "react";

import { CacheStatusDialog } from "./CacheStatusDialog";
import { CompatibleMediaDialogs } from "./CompatibleMediaDialogs";

type PlayerUtilityDialogsProps = {
  cacheStatus: ComponentProps<typeof CacheStatusDialog>;
  compatibleMedia: ComponentProps<typeof CompatibleMediaDialogs>;
};

export function PlayerUtilityDialogs({
  cacheStatus,
  compatibleMedia,
}: PlayerUtilityDialogsProps) {
  return (
    <>
      <CompatibleMediaDialogs {...compatibleMedia} />
      <CacheStatusDialog {...cacheStatus} />
    </>
  );
}
