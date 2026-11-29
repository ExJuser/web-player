import { ChevronRight } from "lucide-react";

/**
 * 设置面板里的「画面」分区。
 *
 * 这些原来占着底栏一排无字图标（旋转/影院/隐私各一个），谁也认不出来；现在统一变成
 * 带中文标签的行，和「播放」「字幕样式」共用同一套行规格——所以不在这里再画一次容器，
 * 只交出各行，由 PlayerOptionControls 的 OptionRow 排列。
 */

type ViewSettingSwitchProps = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
};

/** 一行开关：左标签右开关，开关自己带 开/关 字样，不靠颜色去猜。 */
export function ViewSettingSwitch({ label, checked, disabled = false, onChange }: ViewSettingSwitchProps) {
  return (
    <button
      className={`view-setting-switch ${checked ? "is-on" : ""}`}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
    >
      <span className="view-setting-switch-track" aria-hidden="true">
        <span className="view-setting-switch-knob" />
      </span>
      <span className="view-setting-switch-state" aria-hidden="true">{checked ? "开" : "关"}</span>
    </button>
  );
}

export type ViewSettings = {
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

/** 画面旋转是"循环 90°"而不是开关，所以右边给的是当前角度，点一下再转一格。 */
export function ViewRotationControl({
  hasCurrentVideo,
  isCasting,
  normalizedVideoRotation,
  onRotateVideo,
}: Pick<ViewSettings, "isCasting" | "normalizedVideoRotation" | "onRotateVideo"> & { hasCurrentVideo: boolean }) {
  return (
    <button
      className={`view-setting-action ${normalizedVideoRotation ? "is-on" : ""}`}
      type="button"
      onClick={onRotateVideo}
      disabled={!hasCurrentVideo || isCasting}
      title={normalizedVideoRotation ? `再转 90°（当前 ${normalizedVideoRotation}°）` : "顺时针旋转 90°"}
    >
      {normalizedVideoRotation ? `已转 ${normalizedVideoRotation}°` : "未旋转"}
    </button>
  );
}

/** 「键盘快捷键」是跳转项而不是开关，所以整行可点、右侧给箭头。 */
export function ShortcutRow({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      className="player-options-row view-setting-row-action"
      type="button"
      onClick={onOpen}
    >
      <span className="player-options-row-label">键盘快捷键</span>
      <ChevronRight size={16} aria-hidden="true" className="view-setting-chevron" />
    </button>
  );
}
