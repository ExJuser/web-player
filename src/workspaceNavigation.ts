import type { ActiveView } from "./playerTypes";

export type AppWorkspaceId = "home" | "library" | "photos" | "actors" | "overview" | "player";

export type WorkspaceNavItem = {
  id: AppWorkspaceId;
  label: string;
  available: boolean;
  isCurrent: boolean;
};

const workspaceLabels: Record<AppWorkspaceId, string> = {
  home: "首页",
  library: "片库",
  photos: "书架",
  actors: "演员",
  overview: "概览",
  player: "播放器",
};

/**
 * 将路由级 activeView + 探索子标签归一为顶栏工作区身份。
 *
 * `photoViewer` 属于 `photos`（书架）工作区，让用户在阅读页也能一眼看到自己处于书架链路。
 */
export function resolveActiveWorkspace(input: {
  activeView: ActiveView;
  exploreSection?: "overview" | "actors" | null;
}): AppWorkspaceId {
  switch (input.activeView) {
    case "home":
      return "home";
    case "library":
      return "library";
    case "photos":
    case "photoViewer":
      return "photos";
    case "explore":
      return input.exploreSection === "actors" ? "actors" : "overview";
    case "player":
      return "player";
  }
}

export function getWorkspaceLabel(workspace: AppWorkspaceId): string {
  return workspaceLabels[workspace];
}

/**
 * 构建顶栏工作区直达列表，由分段切换器与模式下拉菜单共用。
 *
 * 顺序按日常使用动线排列：首页 → 片库 → 书架 → 演员 → 概览（以及有在播影片时的「播放器」）。
 */
export function buildWorkspaceNavItems(input: {
  activeWorkspace: AppWorkspaceId;
  canShowExplore: boolean;
  hasCurrentVideo: boolean;
}): WorkspaceNavItem[] {
  const candidates: Array<{ id: AppWorkspaceId; available: boolean }> = [
    { id: "home", available: true },
    { id: "library", available: true },
    { id: "photos", available: true },
    { id: "actors", available: input.canShowExplore },
    { id: "overview", available: input.canShowExplore },
    { id: "player", available: input.hasCurrentVideo },
  ];

  return candidates
    .filter((item) => item.available)
    .map((item) => ({
      id: item.id,
      label: workspaceLabels[item.id],
      available: item.available,
      isCurrent: item.id === input.activeWorkspace,
    }));
}
