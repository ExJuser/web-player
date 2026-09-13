import { Sparkles } from "lucide-react";

import { describeCastEnhancementCapability, formatCastEnhancementStatus } from "./castEnhancementUi";
import type { CastEnhancementCapabilities, CastEnhancementMode, CastSession } from "./castTypes";

type CastEnhancementSettingsProps = {
  capabilities: CastEnhancementCapabilities | null;
  mode: CastEnhancementMode;
  /** 上次非 off 的档位：开关重新打开时续上它，而不是一律回落到"自动匹配"。 */
  resumeMode?: CastEnhancementMode;
  /** 开关与档位是否禁用。 */
  disabled?: boolean;
  /** 禁用原因（会直接显示出来；能力不可用时可以只靠下面的能力说明）。 */
  disabledReason?: string;
  isChanging?: boolean;
  /** 当前投屏会话：有会话时同时展示实时档位与倍率/段数。 */
  session?: CastSession | null;
  /** 系统投屏（浏览器原生）拿不到本机增强，这一行说明会替换能力描述。 */
  protocolNote?: string;
  /** 首次投屏提示：能力可用且用户还没做过选择时显示。 */
  showPrompt?: boolean;
  /** 挂机口径：切档会从当前位置重开电视流，需要提前说清。 */
  idle?: boolean;
  onPromptAccept: () => void;
  onPromptDismiss: () => void;
  onChange: (mode: CastEnhancementMode) => void;
};

/**
 * 投屏画质增强的设置区：播放器投屏与挂机投屏**共用同一份实现**，
 * 因为它们读写的是同一份用户偏好与同一份服务端能力，分成两套一定会漂移。
 * 挂机只多一行"切档会从当前位置重开电视流"的提示。
 */
export function CastEnhancementSettings({
  capabilities,
  mode,
  resumeMode = "auto",
  disabled = false,
  disabledReason,
  isChanging = false,
  session = null,
  protocolNote,
  showPrompt = false,
  idle = false,
  onPromptAccept,
  onPromptDismiss,
  onChange,
}: CastEnhancementSettingsProps) {
  const enabled = mode !== "off";
  const isDisabled = disabled || isChanging;

  return (
    <>
      {showPrompt ? (
        <div className="cast-enhancement-prompt">
          <Sparkles size={19} aria-hidden="true" />
          <div>
            <strong>试试实时画质增强？</strong>
            <small>使用本机显卡增强并超分后再投到电视，首次默认关闭。</small>
          </div>
          <div className="cast-enhancement-prompt-actions">
            <button type="button" onClick={onPromptAccept}>开启自动增强</button>
            <button type="button" onClick={onPromptDismiss}>暂不开启</button>
          </div>
        </div>
      ) : null}

      <section className="cast-enhancement-settings" aria-label={idle ? "挂机投屏画质增强" : "投屏画质增强"}>
        <div className="cast-enhancement-heading">
          <span><Sparkles size={17} aria-hidden="true" /><strong>实时画质增强</strong></span>
          <button
            className="cast-enhancement-switch"
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={isDisabled}
            title={disabledReason}
            onClick={() => onChange(enabled ? "off" : resumeMode)}
          >
            <span aria-hidden="true" />
            {isChanging ? "切换中…" : enabled ? "已开启" : "已关闭"}
          </button>
        </div>
        <select
          aria-label="画质增强档位"
          value={enabled ? mode : "auto"}
          disabled={isDisabled || !enabled}
          onChange={(event) => onChange(event.target.value as CastEnhancementMode)}
        >
          <option value="auto">自动匹配内容</option>
          <option value="anime" disabled={!capabilities?.profiles.anime.available}>动画 / 线稿</option>
          <option value="general" disabled={!capabilities?.profiles.general.available}>通用实拍</option>
        </select>
        {session ? <small className="cast-enhancement-metrics">{formatCastEnhancementStatus(session.enhance)}</small> : null}
        <small>{protocolNote ?? describeCastEnhancementCapability(capabilities)}</small>
        {disabledReason && !protocolNote ? <small>{disabledReason}</small> : null}
        {idle ? <small>切换档位会按新档重切当前片段，电视会从当前位置重新起流。</small> : null}
        {session?.enhance?.active ? <small>码率是编码器的实际输出，不代表 Wi-Fi 可用带宽。</small> : null}
        {enabled ? <small>增强流使用首音轨并转为 AAC 双声道；外挂字幕和弹幕不会进入投屏流。</small> : null}
      </section>
    </>
  );
}
