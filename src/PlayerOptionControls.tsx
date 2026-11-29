import { RefreshCw, Settings2, Trash2, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ControlSelect } from "./ControlSelect";
import type { PlaybackMode, SubtitleStylePreferences } from "./playerTypes";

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

/** 面板宽度（桌面档）；窄屏吃满视口两侧各留 12px。 */
const PANEL_WIDTH = 344;
const PANEL_GUTTER = 12;
/** 面板下沿与齿轮之间的气口。 */
const ANCHOR_GAP = 10;
/** 低于这个宽度改成贴底整宽浮层，否则 344px 的浮层会横跨整个小窗。 */
const SHEET_WIDTH_THRESHOLD = 720;

type PanelBox = { top: number; left: number; width: number };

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
  onChangeHoldPlaybackRate,
  onChangePlaybackMode,
  onChangeSeekStep,
  onChangeSourceChoice,
  onDeleteCompatibleMedia,
  onCreateCompatibleMedia,
  onChangeSubtitleStyle,
}: PlayerOptionControlsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [panelBox, setPanelBox] = useState<PanelBox | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // 面板挂在 app-shell（或全屏元素）下，而不是齿轮旁边：控制条有 overflow 收起动画、
  // 坞本身还有 backdrop-filter 的层叠上下文，留在里面既会被裁切也压不住其它浮层。
  useEffect(() => {
    const resolvePortalTarget = () => {
      const fullscreenElement = document.fullscreenElement;
      if (fullscreenElement instanceof HTMLElement) {
        setPortalTarget(fullscreenElement);
        return;
      }
      setPortalTarget(document.querySelector<HTMLElement>(".app-shell") ?? document.body);
    };

    resolvePortalTarget();
    document.addEventListener("fullscreenchange", resolvePortalTarget);
    return () => document.removeEventListener("fullscreenchange", resolvePortalTarget);
  }, []);

  const closePanel = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    setPanelBox(null);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  /** 定位自己算：桌面贴着齿轮向上、放不下翻到下方，窄屏贴底整宽，四边永远留 12px。 */
  const positionPanel = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const isSheet = viewportWidth < SHEET_WIDTH_THRESHOLD;
    const width = Math.max(
      0,
      Math.min(isSheet ? viewportWidth - PANEL_GUTTER * 2 : PANEL_WIDTH, viewportWidth - PANEL_GUTTER * 2),
    );

    // 先把宽度写死再量高度：换行会改变高度，量两次会让面板在第一帧跳一下。
    panel.style.width = `${width}px`;
    const panelHeight = panel.getBoundingClientRect().height;

    const anchor = trigger.getBoundingClientRect();
    const above = anchor.top - ANCHOR_GAP - panelHeight;
    const below = anchor.bottom + ANCHOR_GAP;
    // 上方放得下就贴着齿轮往上长；放不下才翻到下面，且无论如何夹在视口里。
    // 窄屏也走同一套：面板永远不压住触发它的那条控制栏。
    const top = above >= PANEL_GUTTER
      ? above
      : Math.min(below, Math.max(PANEL_GUTTER, viewportHeight - PANEL_GUTTER - panelHeight));
    const left = isSheet
      ? PANEL_GUTTER
      : Math.min(
        Math.max(PANEL_GUTTER, anchor.right - width),
        Math.max(PANEL_GUTTER, viewportWidth - PANEL_GUTTER - width),
      );

    setPanelBox({ left, top: Math.max(PANEL_GUTTER, top), width });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen || !portalTarget) return;

    positionPanel();
    // 面板在 DOM 尾部（portal），不主动接焦的话 Tab 会从控制栏一路走到别处再落回来。
    panelRef.current?.focus({ preventScroll: true });

    // 内容变了（多出「片源」行、说明卡展开）高度就变，跟着重量一次。
    const panel = panelRef.current;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => positionPanel());
    if (panel && observer) observer.observe(panel);
    // 面板自己滚的时候别重定位（否则一边滚一边量高度，位置会抖）。
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      positionPanel();
    };
    window.addEventListener("resize", positionPanel);
    document.addEventListener("scroll", handleScroll, true);
    document.addEventListener("fullscreenchange", positionPanel);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionPanel);
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("fullscreenchange", positionPanel);
    };
  }, [isOpen, portalTarget, positionPanel]);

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

  const panelStyle: CSSProperties = panelBox
    ? { top: panelBox.top, left: panelBox.left, width: panelBox.width }
    : { top: 0, left: 0, width: PANEL_WIDTH, visibility: "hidden" };

  const panel = isOpen && portalTarget
    ? createPortal(
        <div
          className="player-options-popover"
          ref={panelRef}
          role="dialog"
          aria-label="播放设置"
          tabIndex={-1}
          style={panelStyle}
        >
          <header className="player-options-header">
            <span className="player-options-title">播放设置</span>
            <button
              className="player-options-close"
              type="button"
              onClick={() => closePanel(true)}
              aria-label="关闭播放设置"
              title="关闭播放设置"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="player-options-body">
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
        aria-label="播放设置"
        title="播放设置"
      >
        <Settings2 size={18} />
      </button>
      {panel}
    </div>
  );
}
