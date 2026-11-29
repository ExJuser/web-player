import { RefreshCw, Settings2, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ControlSelect } from "./ControlSelect";
import type { PlaybackMode, SubtitleStylePreferences } from "./playerTypes";
import { ShortcutRow, ViewRotationControl, ViewSettingSwitch, type ViewSettings } from "./PlayerViewSettings";
import { useAnchoredPanel } from "./useAnchoredPanel";

type PlaybackSourceChoice = "compatible" | "original";

type PlayerOptionControlsProps = {
  hasCompatibleMedia: boolean;
  compatibleMediaAction: { visible: boolean; disabled: boolean; canCreate: boolean; label: string };
  isCompatibleMediaBusy: boolean;
  /** 文件本来能播、只是索引/时间戳要修——这才是播放设置该管的事。 */
  isCompatibleMediaRepair: boolean;
  hasCurrentVideo: boolean;
  holdPlaybackRate: number;
  holdRateOptions: Array<{ value: number; label: string }>;
  isDeletingCompatibleMedia: boolean;
  playbackMode: PlaybackMode;
  playbackModeOptions: Array<{ value: PlaybackMode; label: string }>;
  seekStep: number;
  seekStepOptions: Array<{ value: number; label: string }>;
  showPlaybackMode: boolean;
  sourceChoice: PlaybackSourceChoice;
  subtitleStyle: SubtitleStylePreferences;
  /** 画面相关的开关与动作：影院/隐私/旋转/高能开播/快捷键帮助，与播放、字幕共用一个面板。 */
  viewSettings: ViewSettings;
  onChangeHoldPlaybackRate: (rate: number) => void;
  onChangePlaybackMode: (mode: PlaybackMode) => void;
  onChangeSeekStep: (step: number) => void;
  onChangeSourceChoice: (choice: PlaybackSourceChoice) => void;
  onDeleteCompatibleMedia: () => void;
  onCreateCompatibleMedia: () => void;
  onChangeSubtitleStyle: (style: SubtitleStylePreferences) => void;
};

const sourceOptions: Array<{ value: PlaybackSourceChoice; label: string }> = [
  { value: "compatible", label: "兼容版" },
  { value: "original", label: "原版" },
];

const subtitleFontSizeOptions = [12, 14, 16, 18, 22, 26, 32].map((fontSize) => ({
  value: fontSize,
  label: `${fontSize}px`,
}));
const subtitleFontFamilyOptions: Array<{ value: SubtitleStylePreferences["fontFamily"]; label: string }> = [
  { value: "sans-serif", label: "无衬线" },
  { value: "serif", label: "衬线" },
  { value: "monospace", label: "等宽" },
];
const subtitleFontWeightOptions: Array<{ value: SubtitleStylePreferences["fontWeight"]; label: string }> = [
  { value: 400, label: "常规" },
  { value: 600, label: "半粗" },
  { value: 700, label: "粗体" },
];

/** 面板宽度（桌面档）；窄屏由 useAnchoredPanel 改成整宽。 */
const PANEL_WIDTH = 344;

/** 设置面板里的一行：左边名字固定一列，右边控件固定 132px——行高与右沿这才对得上。 */
function OptionRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="player-options-row">
      <span className="player-options-row-label">{label}</span>
      <div className="player-options-row-control">{children}</div>
    </div>
  );
}

export function PlayerOptionControls({
  hasCompatibleMedia,
  compatibleMediaAction,
  isCompatibleMediaBusy,
  isCompatibleMediaRepair,
  hasCurrentVideo,
  holdPlaybackRate,
  holdRateOptions,
  isDeletingCompatibleMedia,
  playbackMode,
  playbackModeOptions,
  seekStep,
  seekStepOptions,
  showPlaybackMode,
  sourceChoice,
  subtitleStyle,
  viewSettings,
  onChangeHoldPlaybackRate,
  onChangePlaybackMode,
  onChangeSeekStep,
  onChangeSourceChoice,
  onDeleteCompatibleMedia,
  onCreateCompatibleMedia,
  onChangeSubtitleStyle,
}: PlayerOptionControlsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // 挂载点、定位、宽度自适应都在 useAnchoredPanel 里，播放设置的画面菜单共用同一份。
  const { portalTarget, panelStyle } = useAnchoredPanel({
    isOpen,
    triggerRef,
    panelRef,
    width: PANEL_WIDTH,
  });

  const closePanel = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  // 面板在 DOM 尾部（portal），不主动接焦的话 Tab 会从控制栏一路走到别处再落回来。
  useEffect(() => {
    if (!isOpen || !portalTarget) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [isOpen, portalTarget]);

  useEffect(() => {
    if (!isOpen) return;

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      closePanel(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 面板里还有展开的下拉时，第一下 Escape 只收那个列表，别把整个面板一起关掉。
      if (panelRef.current?.querySelector(".control-select-list")) return;
      closePanel(true);
    };

    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [closePanel, isOpen]);

  const panel = isOpen && portalTarget
    ? createPortal(
        <div
          className="player-options-popover"
          ref={panelRef}
          role="dialog"
          aria-label="播放与画面设置"
          tabIndex={-1}
          style={panelStyle}
        >
          <header className="player-options-header">
            <span className="player-options-title">播放与画面</span>
            <button
              className="player-options-close"
              type="button"
              onClick={() => closePanel(true)}
              aria-label="关闭播放与画面设置"
              title="关闭播放与画面设置"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="player-options-body">
            {/* 画面在最上面：影院、清屏这类是"当下就想改"的，翻到最底下才找到会很烦。 */}
            <div className="player-options-section">
              <span className="player-options-section-title">画面</span>
              <div className="player-options-list">
                <OptionRow label="影院模式">
                  <ViewSettingSwitch
                    label="影院模式"
                    checked={viewSettings.isCinemaMode}
                    disabled={!hasCurrentVideo}
                    onChange={viewSettings.onToggleCinemaMode}
                  />
                </OptionRow>
                <OptionRow label="隐私模式">
                  <ViewSettingSwitch
                    label="隐私模式：快速清屏，热键 P"
                    checked={viewSettings.isPrivacyMode}
                    onChange={viewSettings.onTogglePrivacyMode}
                  />
                </OptionRow>
                <OptionRow label="画面旋转">
                  <ViewRotationControl
                    hasCurrentVideo={hasCurrentVideo}
                    isCasting={viewSettings.isCasting}
                    normalizedVideoRotation={viewSettings.normalizedVideoRotation}
                    onRotateVideo={viewSettings.onRotateVideo}
                  />
                </OptionRow>
              </div>
            </div>

            {/* 只有「文件能播、只是索引/时间戳要修」才留在播放设置里；
                「这个格式浏览器播不了」属于画面区状态，走 PlayerStageNotice，不在这里重复一份。 */}
            {!hasCompatibleMedia && isCompatibleMediaRepair ? (
              <div className="player-compatible-create">
                <span className="player-compatible-create-note">
                  文件可以直接播放，但时间戳或索引可能让拖动、投屏进度不准：重新封装一次即可修复。
                </span>
                <button
                  className="secondary-button player-compatible-create-button"
                  type="button"
                  onClick={onCreateCompatibleMedia}
                  disabled={!hasCurrentVideo || isCompatibleMediaBusy}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {isCompatibleMediaBusy ? "正在生成..." : compatibleMediaAction.label || "生成修复 MP4"}
                </button>
              </div>
            ) : null}

            <div className="player-options-section">
              <span className="player-options-section-title">播放</span>
              <div className="player-options-list">
                {hasCompatibleMedia ? (
                  <OptionRow label="片源">
                    <ControlSelect
                      hideLabel
                      label="片源"
                      ariaLabel="播放源"
                      value={sourceChoice}
                      options={sourceOptions}
                      onChange={onChangeSourceChoice}
                      className="source-control"
                      disabled={!hasCurrentVideo}
                      placement="down"
                    />
                    <button
                      className="player-options-row-action"
                      type="button"
                      onClick={onDeleteCompatibleMedia}
                      disabled={!hasCurrentVideo || isDeletingCompatibleMedia}
                      title="删除兼容版"
                      aria-label="删除兼容版"
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </OptionRow>
                ) : null}

                {showPlaybackMode ? (
                  <OptionRow label="播放模式">
                    <ControlSelect
                      hideLabel
                      label="播放模式"
                      ariaLabel="播放模式"
                      value={playbackMode}
                      options={playbackModeOptions}
                      onChange={onChangePlaybackMode}
                      placement="down"
                    />
                  </OptionRow>
                ) : null}

                <OptionRow label="快进/快退">
                  <ControlSelect
                    hideLabel
                    label="快进/快退"
                    ariaLabel="快进/快退时间"
                    value={seekStep}
                    options={seekStepOptions}
                    onChange={onChangeSeekStep}
                  />
                </OptionRow>

                <OptionRow label="长按右方向">
                  <ControlSelect
                    hideLabel
                    label="长按右方向"
                    ariaLabel="长按右方向键倍速"
                    value={holdPlaybackRate}
                    options={holdRateOptions}
                    onChange={onChangeHoldPlaybackRate}
                  />
                </OptionRow>

                {viewSettings.showStartFromHighEnergy ? (
                  <OptionRow label="高能开播">
                    <ViewSettingSwitch
                      label="播放视频时默认从高能片段开始"
                      checked={viewSettings.startFromHighEnergy}
                      onChange={viewSettings.onToggleStartFromHighEnergy}
                    />
                  </OptionRow>
                ) : null}
              </div>
            </div>

            <div className="player-options-section">
              <span className="player-options-section-title">字幕样式</span>
              <div className="player-options-list">
                <OptionRow label="字号">
                  <ControlSelect
                    hideLabel
                    label="字号"
                    ariaLabel="字幕字号"
                    value={subtitleStyle.fontSize}
                    options={subtitleFontSizeOptions}
                    className="font-size-control"
                    onChange={(fontSize) => onChangeSubtitleStyle({ ...subtitleStyle, fontSize })}
                  />
                </OptionRow>
                <OptionRow label="字体">
                  <ControlSelect
                    hideLabel
                    label="字体"
                    ariaLabel="字幕字体"
                    value={subtitleStyle.fontFamily}
                    options={subtitleFontFamilyOptions}
                    onChange={(fontFamily) => onChangeSubtitleStyle({ ...subtitleStyle, fontFamily })}
                  />
                </OptionRow>
                <OptionRow label="粗细">
                  <ControlSelect
                    hideLabel
                    label="粗细"
                    ariaLabel="字幕字体粗细"
                    value={subtitleStyle.fontWeight}
                    options={subtitleFontWeightOptions}
                    onChange={(fontWeight) => onChangeSubtitleStyle({ ...subtitleStyle, fontWeight })}
                  />
                </OptionRow>
              </div>
            </div>

            <div className="player-options-section">
              <span className="player-options-section-title">帮助</span>
              <div className="player-options-list">
                <ShortcutRow
                  onOpen={() => {
                    closePanel(false);
                    viewSettings.onToggleShortcutDialog();
                  }}
                />
              </div>
            </div>
          </div>
        </div>,
        portalTarget,
      )
    : null;

  return (
    <div className="player-options-menu" ref={menuRef}>
      <button
        ref={triggerRef}
        className={`icon-button ${isOpen ? "active" : ""}`}
        type="button"
        onClick={() => (isOpen ? closePanel(true) : setIsOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label="播放与画面设置"
        title="播放与画面设置"
      >
        <Settings2 size={20} />
      </button>
      {panel}
    </div>
  );
}
