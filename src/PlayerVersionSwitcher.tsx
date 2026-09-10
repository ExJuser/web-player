import { ChevronDown, Settings2 } from "lucide-react";

import type { VideoVersionRelationMember, VideoVersionRole } from "./playerTypes";

export type PlayerVersionSwitcherItem = VideoVersionRelationMember & {
  name: string;
};

type PlayerVersionSwitcherProps = {
  currentVideoId: string;
  items: PlayerVersionSwitcherItem[];
  onManage: () => void;
  onSelect: (videoId: string) => void;
};

const roleOrder: VideoVersionRole[] = ["original", "edit", "restored"];

function roleLabel(role: VideoVersionRole) {
  return role === "original" ? "原版" : role === "edit" ? "剪辑版" : "修复版";
}

export function PlayerVersionSwitcher({ currentVideoId, items, onManage, onSelect }: PlayerVersionSwitcherProps) {
  const grouped = roleOrder
    .map((role) => ({ role, items: items.filter((item) => item.role === role).sort((left, right) => left.sequence - right.sequence) }))
    .filter((group) => group.items.length);
  if (!grouped.length) return null;

  return (
    <div className="player-version-switcher" aria-label="影片版本切换">
      <span className="player-version-switcher-label">版本</span>
      {grouped.map((group) => {
        const current = group.items.find((item) => item.videoId === currentVideoId);
        if (group.items.length === 1) {
          const item = group.items[0];
          return (
            <button
              className={`player-version-button${current ? " active" : ""}`}
              key={group.role}
              type="button"
              disabled={Boolean(current)}
              aria-current={current ? "true" : undefined}
              aria-label={current ? `当前版本：${roleLabel(group.role)}` : `切换到${roleLabel(group.role)}`}
              title={current ? `当前版本：${item.name}` : `切换到${item.name}`}
              onClick={() => onSelect(item.videoId)}
            >
              {roleLabel(group.role)}
            </button>
          );
        }

        return (
          <details className="player-version-menu" key={group.role} data-dismiss-on-outside>
            <summary className={`player-version-button${current ? " active" : ""}`} aria-label={`${roleLabel(group.role)}，${group.items.length} 个版本`} title={current ? `当前版本：${current.name}` : roleLabel(group.role)}>
              {roleLabel(group.role)}<ChevronDown size={15} aria-hidden="true" />
            </summary>
            <div className="player-version-menu-popover" role="menu" aria-label={`${roleLabel(group.role)}版本`}>
              {group.items.map((item) => (
                <button
                  className={item.videoId === currentVideoId ? "active" : ""}
                  key={item.videoId}
                  type="button"
                  role="menuitem"
                  aria-current={item.videoId === currentVideoId ? "true" : undefined}
                  onClick={() => onSelect(item.videoId)}
                >
                  <span>{roleLabel(item.role)}{item.sequence > 1 ? ` ${item.sequence}` : ""}</span>
                  <small>{item.name}</small>
                </button>
              ))}
            </div>
          </details>
        );
      })}
      <button className="player-version-manage" type="button" aria-label="管理影片版本关系" title="管理影片版本关系" onClick={onManage}>
        <Settings2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
