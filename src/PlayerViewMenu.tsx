import { ChevronRight, Ellipsis, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useAnchoredPanel } from "./useAnchoredPanel";

/** 菜单比播放设置窄：里面只有短标签和开关，不需要 344px 的控件列。 */
const MENU_WIDTH = 268;

type ViewMenuSwitchProps = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
};

/** 一行开关：左标签右开关，开关自己带 on/off 字样，不靠颜色去猜。 */
function ViewMenuSwitch({ label, checked, disabled = false, onChange }: ViewMenuSwitchProps) {
  return (
    <button
      className={`view-menu-switch ${checked ? "is-on" : ""}`}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
    >
      <span className="view-menu-switch-track" aria-hidden="true">
        <span className="view-menu-switch-knob" />
      </span>
      <span className="view-menu-switch-state" aria-hidden="true">{checked ? "开" : "关"}</span>
    </button>
  );
}

export type PlayerViewMenuProps = {
  hasCurrentVideo: boolean;
  isCinemaMode: boolean;
  isCasting: boolean;
  isPrivacyMode: boolean;
  normalizedVideoRotation: number;
  showStartFromHighEnergy: boolean;
  startFromHighEnergy: boolean;
  onRotateVideo: () => void;
  onToggleCinemaMode: () => void;
  onTogglePrivacyMode: () => void;
  onToggleShortcutDialog: () => void;
  onToggleStartFromHighEnergy: () => void;
};

/**
 * 画面区的「更多」菜单。
 *
 * 底栏右侧原来一排 8 个无字图标（旋转/快捷键/隐私/影院各占一个），挤在一起谁也认不出来。
 * 这里只把"低频 + 需要解释"的项收进来，每项都带中文标签与开关状态；投屏、标签、画中画、
 * 全屏仍留在底栏上，常用动作不多点一层。
 */
export function PlayerViewMenu({
  hasCurrentVideo,
  isCinemaMode,
  isCasting,
  isPrivacyMode,
  normalizedVideoRotation,
  showStartFromHighEnergy,
  startFromHighEnergy,
  onRotateVideo,
  onToggleCinemaMode,
  onTogglePrivacyMode,
  onToggleShortcutDialog,
  onToggleStartFromHighEnergy,
}: PlayerViewMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { portalTarget, panelStyle } = useAnchoredPanel({
    isOpen,
    triggerRef,
    panelRef,
    width: MENU_WIDTH,
  });

  const closePanel = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!isOpen || !portalTarget) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [isOpen, portalTarget]);

  useEffect(() => {
    if (!isOpen) return;

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      closePanel(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closePanel(true);
    };

    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [closePanel, isOpen]);

  const lockRotate = !hasCurrentVideo || isCasting;

  const panel = isOpen && portalTarget
    ? createPortal(
        <div
          className="player-options-popover view-menu"
          ref={panelRef}
          role="dialog"
          aria-label="画面设置"
          tabIndex={-1}
          style={panelStyle}
        >
          <header className="player-options-header">
            <span className="player-options-title">画面设置</span>
            <button
              className="player-options-close"
              type="button"
              onClick={() => closePanel(true)}
              aria-label="关闭画面设置"
              title="关闭画面设置"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="player-options-body">
            <section className="player-options-section">
              <span className="player-options-section-title">画面</span>
              <div className="player-options-row">
                <span className="player-options-row-label">影院模式</span>
                <div className="player-options-row-control">
                  <ViewMenuSwitch
                    label="影院模式"
                    checked={isCinemaMode}
                    disabled={!hasCurrentVideo}
                    onChange={onToggleCinemaMode}
                  />
                </div>
              </div>
              <div className="player-options-row">
                <span className="player-options-row-label" title="隐私模式：快速清屏，热键 P">隐私模式</span>
                <div className="player-options-row-control">
                  <ViewMenuSwitch label="隐私模式" checked={isPrivacyMode} onChange={onTogglePrivacyMode} />
                </div>
              </div>
              <div className="player-options-row">
                <span className="player-options-row-label">画面旋转</span>
                <div className="player-options-row-control">
                  <button
                    className={`view-menu-action ${normalizedVideoRotation ? "is-on" : ""}`}
                    type="button"
                    onClick={onRotateVideo}
                    disabled={lockRotate}
                    title={normalizedVideoRotation ? `再转 90°（当前 ${normalizedVideoRotation}°）` : "顺时针旋转 90°"}
                  >
                    {normalizedVideoRotation ? `已转 ${normalizedVideoRotation}°` : "未旋转"}
                  </button>
                </div>
              </div>
            </section>

            {showStartFromHighEnergy ? (
              <section className="player-options-section">
                <span className="player-options-section-title">开播</span>
                <div className="player-options-row">
                  <span className="player-options-row-label">高能开播</span>
                  <div className="player-options-row-control">
                    <ViewMenuSwitch
                      label="播放视频时默认从高能片段开始"
                      checked={startFromHighEnergy}
                      onChange={onToggleStartFromHighEnergy}
                    />
                  </div>
                </div>
              </section>
            ) : null}

            <section className="player-options-section">
              <span className="player-options-section-title">帮助</span>
              <button
                className="player-options-row view-menu-row-action"
                type="button"
                onClick={() => {
                  closePanel(false);
                  onToggleShortcutDialog();
                }}
              >
                <span className="player-options-row-label">键盘快捷键</span>
                <ChevronRight size={16} aria-hidden="true" className="view-menu-chevron" />
              </button>
            </section>
          </div>
        </div>,
        portalTarget,
      )
    : null;

  return (
    <div className="view-menu-anchor" ref={menuRef}>
      <button
        className={`icon-button view-control-secondary view-menu-trigger ${isOpen ? "is-open" : ""}`}
        ref={triggerRef}
        type="button"
        onClick={() => (isOpen ? closePanel(true) : setIsOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="更多画面设置"
        aria-label="更多画面设置"
      >
        <Ellipsis size={20} />
      </button>
      {panel}
    </div>
  );
}
