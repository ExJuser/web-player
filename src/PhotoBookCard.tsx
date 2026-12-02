import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, MoreHorizontal } from "lucide-react";
import type { PhotoReadState } from "./photoShelfState";
import { usePhotoCoverThumb } from "./photoCoverThumbs";

/**
 * 书架卡片与卡片菜单。
 *
 * 卡面只回答两个问题：这是什么（封面 + 书名）、读到哪（一行进度）。
 * 路径、大小、更新时间、标签、收藏、从头读、删除都在 `.photo-book-menu` 里，
 * 菜单数据由 App 侧组装（`PhotoBookCardModel.menu`），组件本身不认识图集。
 */

export type PhotoBookMenuItem = {
  id: string;
  label: string;
  /** 资料性说明，例如「这本书会从书架上消失」。 */
  detail?: string;
  danger?: boolean;
  checked?: boolean;
  disabledReason?: string;
  onSelect: () => void;
};

export type PhotoBookMenuDetails = {
  title: string;
  path: string;
  meta: string;
  tags: string[];
  moreTags: number;
};

export type PhotoBookMenuModel = {
  details: PhotoBookMenuDetails;
  actions: PhotoBookMenuItem[];
};

export type PhotoBookCardModel = {
  id: string;
  kind: "album" | "series";
  title: string;
  /** 左上角标：系列「12 话」、单本「348 张」。 */
  badge: string;
  state: PhotoReadState;
  /** 右上状态：在读「37%」、已读「✓ 已读」、未读为空串。 */
  stateBadge: string;
  /** 标题下那一行：`看到 37 / 180 页` / `未读 · 348 张`。 */
  line: string;
  coverImageUrl: string | null;
  /** 系列层里读完的那一话把封面压暗。 */
  isReadThrough?: boolean;
  menu: PhotoBookMenuModel;
  onOpen: () => void;
};

type PhotoBookCardProps = {
  model: PhotoBookCardModel;
  onOpenMenu: (model: PhotoBookCardModel, anchor: HTMLElement) => void;
};

function PhotoBookCardView({ model, onOpenMenu }: PhotoBookCardProps) {
  const openLabel = model.kind === "series" ? `打开系列「${model.title}」` : `打开「${model.title}」`;
  // 封面走浏览器侧缩略图：原图直接进网格会把几十张大位图同时解码，滚动就掉帧。
  const cover = usePhotoCoverThumb(model.coverImageUrl);
  const coverSrc = cover.thumbUrl ?? (cover.isPending ? null : model.coverImageUrl);
  // 封面按原图比例占位：横图不再被裁成 3:4，瀑布流按这个比例决定卡片高度。
  // 缩略图还没解码出来时先按 3:4 占位，拿到原图宽高比后再撑开。
  const coverStyle = cover.ratio ? ({ "--photo-cover-ratio": String(cover.ratio) } as React.CSSProperties) : undefined;
  const handleContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    onOpenMenu(model, event.currentTarget);
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const isMenuKey = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
    if (!isMenuKey) return;
    event.preventDefault();
    onOpenMenu(model, event.currentTarget);
  };

  return (
    <article
      className={`photo-album-card photo-book-card${model.isReadThrough ? " is-read-through" : ""}`}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
    >
      <div className="photo-album-cover photo-book-cover" style={coverStyle}>
        {coverSrc ? <img alt="" decoding="async" loading="lazy" src={coverSrc} /> : null}
        <span className="photo-book-badge">{model.badge}</span>
        {model.stateBadge ? (
          <span className={`photo-book-state is-${model.state}`}>{model.stateBadge}</span>
        ) : null}
        <span className="photo-book-hover" aria-hidden="true">
          {model.kind === "series" ? "继续读" : "打开"}
        </span>
      </div>
      <div className="photo-book-copy">
        <p className="photo-book-title" title={model.title}>
          {model.title}
        </p>
        <p className="photo-book-line">{model.line}</p>
      </div>
      <button
        className="photo-book-open"
        type="button"
        aria-label={openLabel}
        onClick={model.onOpen}
      />
      <button
        className="photo-book-more"
        type="button"
        aria-haspopup="menu"
        aria-label={`「${model.title}」的更多操作`}
        onClick={(event) => onOpenMenu(model, event.currentTarget)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
    </article>
  );
}

/** 网格里同屏几十张卡，模型对象由 App 侧 useMemo 稳住，这里跳过无变化的重复渲染。 */
export const PhotoBookCard = memo(PhotoBookCardView);

type PhotoBookMenuProps = {
  menu: PhotoBookMenuModel;
  anchorRect: DOMRect;
  onClose: (options?: { restoreFocus?: boolean }) => void;
};

const MENU_VIEWPORT_MARGIN = 8;

export function PhotoBookMenu({ menu, anchorRect, onClose }: PhotoBookMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    let left = anchorRect.right - width;
    if (left < MENU_VIEWPORT_MARGIN) left = anchorRect.left;
    if (left + width > window.innerWidth - MENU_VIEWPORT_MARGIN) {
      left = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - MENU_VIEWPORT_MARGIN - width);
    }
    let top = anchorRect.bottom + 6;
    if (top + height > window.innerHeight - MENU_VIEWPORT_MARGIN) {
      top = Math.max(MENU_VIEWPORT_MARGIN, anchorRect.top - height - 6);
    }
    setPosition({ left, top });
  }, [anchorRect]);

  useEffect(() => {
    itemRefs.current[0]?.focus();
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onClose({ restoreFocus: false });
    };
    const handleScroll = () => onClose({ restoreFocus: false });
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const moveFocus = useCallback((offset: number) => {
    const items = itemRefs.current.filter((item): item is HTMLButtonElement => Boolean(item));
    if (items.length === 0) return;
    const current = items.findIndex((item) => item === document.activeElement);
    const next = current === -1 ? 0 : (current + offset + items.length) % items.length;
    items[next]?.focus();
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose({ restoreFocus: true });
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(-1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      itemRefs.current[0]?.focus();
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const items = itemRefs.current.filter(Boolean);
      items[items.length - 1]?.focus();
      return;
    }
    if (event.key === "Tab") {
      onClose({ restoreFocus: false });
    }
  };

  const { details, actions } = menu;
  const style = position
    ? { left: `${position.left}px`, top: `${position.top}px` }
    : { left: `${anchorRect.left}px`, top: `${anchorRect.top}px`, visibility: "hidden" as const };

  return createPortal(
    <div
      ref={menuRef}
      className="photo-book-menu"
      role="menu"
      aria-label={`「${details.title}」的操作`}
      style={style}
      onKeyDown={handleKeyDown}
    >
      <div className="photo-book-menu-head">
        <strong>{details.title}</strong>
        <span className="photo-book-menu-path">{details.path}</span>
        <span className="photo-book-menu-meta">{details.meta}</span>
        {details.tags.length > 0 ? (
          <span className="photo-book-menu-tags">
            {details.tags.map((tag) => (
              <span className="tag-chip" key={tag}>
                {tag}
              </span>
            ))}
            {details.moreTags > 0 ? (
              <span className="tag-chip photo-book-menu-more-tags">+{details.moreTags}</span>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="photo-book-menu-actions">
        {actions.map((action, index) => (
          <button
            key={action.id}
            ref={(node) => {
              itemRefs.current[index] = node;
            }}
            type="button"
            role="menuitem"
            className={`photo-book-menu-item${action.danger ? " is-danger" : ""}${
              action.checked ? " is-checked" : ""
            }`}
            title={action.disabledReason}
            onClick={() => {
              onClose({ restoreFocus: false });
              action.onSelect();
            }}
          >
            <span className="photo-book-menu-item-copy">
              <span className="photo-book-menu-item-label">{action.label}</span>
              {action.detail ? (
                <span className="photo-book-menu-item-detail">{action.detail}</span>
              ) : null}
            </span>
            {action.checked ? <Check size={13} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
