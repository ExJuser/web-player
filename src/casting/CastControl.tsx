import { Airplay, Cast, LoaderCircle, RefreshCw, Square, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CastEnhancementSettings } from "./CastEnhancementSettings";
import { formatCastEnhancementStatus } from "./castEnhancementUi";
import type { CastController } from "./useCastController";

type CastControlProps = {
  controller: CastController;
  disabledReason: string;
  hasLocalSubtitles: boolean;
};

export function CastControl({ controller, disabledReason, hasLocalSubtitles }: CastControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  const open = () => {
    setIsOpen((value) => !value);
    if (!isOpen && !controller.session && !disabledReason) {
      if (!controller.devices.length) void controller.discover();
      void controller.prepareNative();
    }
  };

  const enhancementUnavailable = !controller.enhancementCapabilities?.available;
  const enhancementDisabled = enhancementUnavailable || controller.session?.protocol === "native" || controller.isEnhancementChanging;
  const showEnhancementPrompt = controller.enhancementCapabilities?.available
    && controller.session?.protocol !== "native"
    && !controller.enhancementPreference.prompted;

  return (
    <div className="cast-control" ref={rootRef}>
      <button
        className={`icon-button cast-control-button ${controller.isActive ? "active" : ""}`}
        type="button"
        onClick={open}
        disabled={Boolean(disabledReason) && !controller.session}
        aria-expanded={isOpen}
        aria-label={controller.isActive ? `正在投屏到 ${controller.session?.deviceName}` : "投屏"}
        title={disabledReason || controller.session?.deviceName || "投屏"}
      >
        {controller.isConnecting ? <LoaderCircle className="cast-spinner" size={20} /> : <Cast size={20} />}
      </button>

      {isOpen ? (
        <div className="cast-popover" role="dialog" aria-label="影片投屏">
          <div className="cast-popover-header">
            <div><strong>影片投屏</strong><small>系统投屏或同一局域网 DLNA 设备</small></div>
            <button
              type="button"
              className="icon-button"
              onClick={() => void controller.discover()}
              disabled={controller.isDiscovering || controller.isActive}
              title="重新搜索设备"
              aria-label="重新搜索投屏设备"
            >
              <RefreshCw className={controller.isDiscovering ? "cast-spinner" : ""} size={17} />
            </button>
          </div>

          {controller.session ? (
            <div className="cast-active-device">
              <Tv size={22} aria-hidden="true" />
              <span>
                <strong>{controller.session.deviceName}</strong>
                <small>{controller.session.state === "paused" ? "远端已暂停" : "正在投屏"}</small>
                {controller.session.protocol === "dlna" ? <small className="cast-enhancement-metrics">{formatCastEnhancementStatus(controller.session.enhance)}</small> : null}
              </span>
              <button type="button" onClick={() => void controller.stop()} disabled={controller.session.state === "stopping"}>
                <Square size={15} aria-hidden="true" />
                {controller.session.state === "stopping" ? "停止中" : "停止"}
              </button>
            </div>
          ) : (
            <div className="cast-device-list">
              <button
                className="cast-native-device"
                type="button"
                onClick={controller.startNative}
                disabled={controller.nativeSupport === "none" || !controller.isNativePrepared || controller.isPreparingNative || controller.isConnecting}
              >
                <Airplay size={20} aria-hidden="true" />
                <span>
                  <strong>使用系统投屏</strong>
                  <small>{controller.nativeSupport === "none" ? "当前浏览器不支持" : controller.isPreparingNative ? "正在准备媒体…" : "打开浏览器或 AirPlay 设备选择器"}</small>
                </span>
                {controller.isPreparingNative ? <LoaderCircle className="cast-spinner" size={17} /> : <Airplay size={17} />}
              </button>
              <span className="cast-device-section-label">DLNA 设备</span>
              {controller.devices.map((device) => (
                <button key={device.id} type="button" onClick={() => void controller.startDlna(device.id)} disabled={controller.isConnecting}>
                  <Tv size={20} aria-hidden="true" />
                  <span><strong>{device.name}</strong><small>{device.modelName || device.address}</small></span>
                  {controller.isConnecting ? <LoaderCircle className="cast-spinner" size={17} /> : <Cast size={17} />}
                </button>
              ))}
              {controller.isDiscovering ? <p className="cast-status"><LoaderCircle className="cast-spinner" size={16} />正在搜索设备…</p> : null}
              {!controller.isDiscovering && !controller.devices.length ? <p className="cast-status">暂无可用 DLNA 设备</p> : null}
            </div>
          )}

          <CastEnhancementSettings
            capabilities={controller.enhancementCapabilities}
            mode={controller.enhancementPreference.mode}
            resumeMode={controller.enhancementPreference.resumeMode}
            disabled={enhancementDisabled}
            isChanging={controller.isEnhancementChanging}
            session={controller.session}
            protocolNote={controller.session?.protocol === "native" ? "系统投屏由浏览器直接发送媒体，暂不支持本机增强。" : undefined}
            showPrompt={showEnhancementPrompt}
            onPromptAccept={() => void controller.setEnhancementMode("auto")}
            onPromptDismiss={controller.dismissEnhancementPrompt}
            onChange={(mode) => void controller.setEnhancementMode(mode)}
          />

          {controller.error ? <p className="cast-error">{controller.error}</p> : null}
          {hasLocalSubtitles ? <p className="cast-note">首版投屏不发送外挂字幕或弹幕。</p> : null}
        </div>
      ) : null}
    </div>
  );
}
