import { parseAppRoute, serializeAppRoute, type AppRoute } from "./appRoute";

export type AppRouteNavigationOptions = {
  replace?: boolean;
};

export type AppRouteBrowserAdapter = {
  getLocation: () => {
    hash: string;
    pathname: string;
    search: string;
  };
  getHistoryState: () => unknown;
  pushState: (state: unknown, title: string, url: string) => void;
  replaceState: (state: unknown, title: string, url: string) => void;
  addEventListener: (type: "popstate" | "hashchange", listener: () => void) => void;
  removeEventListener: (type: "popstate" | "hashchange", listener: () => void) => void;
};

export type AppRouteStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => string;
  getCurrentRoute: () => AppRoute;
  navigate: (route: AppRoute, options?: AppRouteNavigationOptions) => void;
};

function createBrowserAdapter(): AppRouteBrowserAdapter {
  if (typeof window === "undefined") {
    return {
      getLocation: () => ({ hash: "#/home", pathname: "/", search: "" }),
      getHistoryState: () => null,
      pushState: () => undefined,
      replaceState: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  }

  return {
    getLocation: () => ({
      hash: window.location.hash,
      pathname: window.location.pathname,
      search: window.location.search,
    }),
    getHistoryState: () => window.history.state,
    pushState: (state, title, url) => window.history.pushState(state, title, url),
    replaceState: (state, title, url) => window.history.replaceState(state, title, url),
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
  };
}

export function createAppRouteStore(adapter: AppRouteBrowserAdapter = createBrowserAdapter()): AppRouteStore {
  const listeners = new Set<() => void>();
  let lastPublishedHash: string | null = null;
  let isListening = false;

  const publishIfHashChanged = () => {
    const nextHash = adapter.getLocation().hash;
    if (nextHash === lastPublishedHash) return;
    lastPublishedHash = nextHash;
    listeners.forEach((listener) => listener());
  };

  const handleLocationChange = () => {
    publishIfHashChanged();
  };

  const subscribe = (listener: () => void) => {
    const wasEmpty = listeners.size === 0;
    listeners.add(listener);
    if (wasEmpty && !isListening) {
      lastPublishedHash = adapter.getLocation().hash;
      adapter.addEventListener("popstate", handleLocationChange);
      adapter.addEventListener("hashchange", handleLocationChange);
      isListening = true;
    }

    return () => {
      listeners.delete(listener);
      if (listeners.size || !isListening) return;
      adapter.removeEventListener("popstate", handleLocationChange);
      adapter.removeEventListener("hashchange", handleLocationChange);
      isListening = false;
    };
  };

  const getSnapshot = () => adapter.getLocation().hash;

  const getCurrentRoute = () => parseAppRoute(getSnapshot());

  const navigate = (route: AppRoute, options?: AppRouteNavigationOptions) => {
    const nextHash = serializeAppRoute(route);
    const currentLocation = adapter.getLocation();
    if (currentLocation.hash === nextHash) return;

    const nextUrl = `${currentLocation.pathname}${currentLocation.search}${nextHash}`;
    if (options?.replace) {
      adapter.replaceState(adapter.getHistoryState(), "", nextUrl);
    } else {
      adapter.pushState(adapter.getHistoryState(), "", nextUrl);
    }
    publishIfHashChanged();
  };

  return { subscribe, getSnapshot, getCurrentRoute, navigate };
}

const appRouteStore = createAppRouteStore();

export const subscribeAppRoute = appRouteStore.subscribe;
export const getAppRouteHashSnapshot = appRouteStore.getSnapshot;
export const getCurrentAppRoute = appRouteStore.getCurrentRoute;
export const navigateAppRoute = appRouteStore.navigate;
