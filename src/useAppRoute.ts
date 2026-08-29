import { useEffect, useMemo, useSyncExternalStore } from "react";

import { parseAppRoute, serializeAppRoute } from "./appRoute";
import {
  getAppRouteHashSnapshot,
  getCurrentAppRoute,
  navigateAppRoute,
  subscribeAppRoute,
} from "./appRouteStore";

export function useAppRoute() {
  const hash = useSyncExternalStore(
    subscribeAppRoute,
    getAppRouteHashSnapshot,
    () => "#/home",
  );
  const appRoute = useMemo(() => parseAppRoute(hash), [hash]);

  useEffect(() => {
    const canonicalHash = serializeAppRoute(appRoute);
    if (hash !== canonicalHash) {
      navigateAppRoute(appRoute, { replace: true });
    }
  }, [appRoute, hash]);

  return { appRoute, navigateAppRoute, getCurrentAppRoute };
}
