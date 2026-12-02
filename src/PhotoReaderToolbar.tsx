import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Images, Maximize2, Minimize2, MoreHorizontal, RotateCcw, SkipBack, SkipForward, Star, Tags, Trash2 } from "lucide-react";

import { PhotoReaderSettings } from "./PhotoReaderSettings";
import { getPhotoReaderSettingsGroups } from "./photoReaderState";
import type { PhotoReaderActions, PhotoReaderState } from "./usePhotoReaderController";

/**
 * 阅读器顶栏与沉浸悬浮条共用这一份动作表。
 *
 * `variant` 只决定三件事：容器类名、是否给「返回 / 上一本 / 下一本」、
 * 文案长短（宽屏写全「单页阅读」，悬浮条只写「单页」）。
 * 动作本身与禁用判定写在这里一次，别再各写一份。
 */
export type PhotoReaderToolbarProps = {
  variant: "bar" | "floating";
  state: PhotoReaderState;
  actions: PhotoReaderActions;
  /** 仅 floating 用：沉浸设置浮层的开合由外层（沉浸 hook）掌管。 */
  isSettingsOpen?: boolean;
  onSettingsOpenChange?: (isOpen: boolean) => void;
  /** 仅 floating 用：指针在悬浮条上移动时把控件留住。 */
  onPointerMove?: () => void;
};

export function PhotoReaderToolbar({
  variant,
  state,
  actions,
  isSettingsOpen,
  onSettingsOpenChange,
  onPointerMove,
}: PhotoReaderToolbarProps) {
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isActionMenuOpen) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!actionMenuRef.current?.contains(event.target as Node)) setIsActionMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsActionMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isActionMenuOpen]);

  const settingsGroups = getPhotoReaderSettingsGroups({
    isContinuousReading: state.mode === "continuous",
    readerBackground: state.background,
    pageGap: state.pageGap,
    singleFitMode: state.fitMode,
  });

  const toggleReadingMode = () => {
    actions.setReadingMode(state.mode === "continuous" ? "single" : "continuous");
  };

  if (variant === "floating") {
    return (
      <div className="photo-immersive-toolbar" onPointerMove={onPointerMove}>
        <button type="button" onClick={toggleReadingMode}>
          <Images size={16} />
          {state.mode === "continuous" ? "单页" : "竖向"}
        </button>
        <button className={state.isFavorite ? "active" : ""} type="button" onClick={actions.toggleFavorite}>
          <Star size={16} fill={state.isFavorite ? "currentColor" : "none"} />
          {state.isFavorite ? "已收藏" : "收藏"}
        </button>
        <PhotoReaderSettings
          groups={settingsGroups}
          isOpen={isSettingsOpen}
          onOpenChange={onSettingsOpenChange}
          onPageGapChange={actions.setPageGap}
          onReaderBackgroundChange={actions.setBackground}
          onResetDisplaySettings={actions.resetDisplaySettings}
          onSingleFitModeChange={actions.setFitMode}
          triggerLabel="设置"
          variant="menu"
        />
        <button type="button" onClick={actions.exitImmersive} title="退出沉浸阅读（Esc）">
          <Minimize2 size={16} />
          退出
        </button>
      </div>
    );
  }

  return (
    <header className="photo-viewer-header">
      <div className="photo-viewer-navigation">
        <button className="secondary-button" type="button" onClick={actions.back}>
          <ArrowLeft size={17} />
          返回
        </button>
        <button
          aria-label="上一个图集"
          className="secondary-button"
          type="button"
          disabled={!state.hasPreviousAlbum}
          onClick={(event) => {
            event.currentTarget.blur();
            actions.moveAlbum(-1);
          }}
          title="上一个图集"
        >
          <SkipBack size={16} />
        </button>
        <button
          aria-label="下一个图集"
          className="secondary-button"
          type="button"
          disabled={!state.hasNextAlbum}
          onClick={(event) => {
            event.currentTarget.blur();
            actions.moveAlbum(1);
          }}
          title="下一个图集"
        >
          <SkipForward size={16} />
        </button>
        <button className="secondary-button" type="button" onClick={actions.enterImmersive}>
          <Maximize2 size={16} />
          沉浸阅读
        </button>
        <button className="secondary-button" type="button" onClick={toggleReadingMode}>
          <Images size={16} />
          {state.mode === "continuous" ? "单页阅读" : "竖向阅读"}
        </button>
      </div>
      {state.statusMessage ? (
        <p className={`photo-viewer-status is-${state.statusTone ?? "info"}`} role="status" aria-live="polite" title={state.statusMessage}>
          {state.statusMessage}
        </p>
      ) : null}
      <div className="photo-viewer-actions">
        <PhotoReaderSettings
          groups={settingsGroups}
          onPageGapChange={actions.setPageGap}
          onReaderBackgroundChange={actions.setBackground}
          onResetDisplaySettings={actions.resetDisplaySettings}
          onSingleFitModeChange={actions.setFitMode}
          triggerClassName="secondary-button"
          triggerLabel="阅读设置"
          variant="menu"
        />
        <button className={`secondary-button ${state.isFavorite ? "active" : ""}`} type="button" onClick={actions.toggleFavorite}>
          <Star size={16} fill={state.isFavorite ? "currentColor" : "none"} />
          {state.isFavorite ? "已收藏" : "收藏"}
        </button>
        <button
          aria-pressed={state.isCompleted}
          className={`secondary-button ${state.isCompleted ? "active" : ""}`}
          disabled={state.isCompleted}
          type="button"
          onClick={actions.markCompleted}
        >
          <CheckCircle2 size={16} />
          {state.isCompleted ? "已读完" : "标记已读"}
        </button>
        <button className="secondary-button" type="button" onClick={actions.resetProgress}>
          <RotateCcw size={16} />
          重读
        </button>
        <div className="photo-action-menu" ref={actionMenuRef}>
          <button
            aria-expanded={isActionMenuOpen}
            aria-haspopup="menu"
            className="secondary-button photo-more-button"
            title="更多图集操作"
            type="button"
            onClick={() => setIsActionMenuOpen((isOpen) => !isOpen)}
          >
            <MoreHorizontal size={17} />
            更多
          </button>
          {isActionMenuOpen ? (
            <div className="photo-action-options" role="menu">
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setIsActionMenuOpen(false);
                  actions.editTags();
                }}
              >
                <Tags size={15} />
                编辑标签
              </button>
              <button
                disabled={!state.photo || state.isCoverCurrent}
                role="menuitem"
                type="button"
                onClick={() => {
                  setIsActionMenuOpen(false);
                  actions.setCover();
                }}
              >
                <Images size={15} />
                {state.isCoverCurrent ? "已是当前封面" : "设为封面"}
              </button>
              <button
                className="danger-option"
                disabled={!state.photo}
                role="menuitem"
                type="button"
                onClick={() => {
                  setIsActionMenuOpen(false);
                  actions.deletePhoto();
                }}
              >
                <Trash2 size={15} />
                删除当前图片
              </button>
              <button
                className="danger-option"
                role="menuitem"
                type="button"
                onClick={() => {
                  setIsActionMenuOpen(false);
                  actions.deleteAlbum();
                }}
              >
                <Images size={15} />
                删除整个图集
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
