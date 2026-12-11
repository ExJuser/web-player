import type { ComponentProps } from "react";

import { CacheStatusDialog } from "./CacheStatusDialog";

type PlayerUtilityDialogsProps = {
  cacheStatus: ComponentProps<typeof CacheStatusDialog>;
};

export function PlayerUtilityDialogs({
  cacheStatus,
}: PlayerUtilityDialogsProps) {
  return <CacheStatusDialog {...cacheStatus} />;
}
