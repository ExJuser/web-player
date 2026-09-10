import { Airplay, Cast, LoaderCircle, Pause, Play, RefreshCw, RotateCcw, RotateCw, Square, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { CastController } from "./useCastController";

type CastControlProps = {
  controller: CastController;
  disabledReason: string;
  hasLocalSubtitles: boolean;
};

export function CastControl({ controller, disabledReason, hasLocalSubtitles }: CastControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [isSeeking, setIsSeeking] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const session = controller.session;
  const duration = session?.duration ?? 0;
  const currentTime = seekPreview ?? session?.currentTime ?? 0;
  const formatTime = (seconds: number) => {
    const value = Math.max(0, Math.floor(seconds || 0));
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const remaining = value % 60;
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}` : `${minutes}:${String(remaining).padStart(2, "0")}`;
  };

  useEffect(() => {
    if (!isSeeking) setSeekPreview(null);
  }, [isSeeking, session?.currentTime]);

  const commitSeek = () => {
    if (seekPreview !== null) void controller.seek(seekPreview);
    setIsSeeking(false);
    setSeekPreview(null);
  };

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

          {session ? (
            <>
              <div className="cast-active-device">
              <Tv size={22} aria-hidden="true" />
              <span><strong>{session.deviceName}</strong><small>{session.state === "paused" ? "远端已暂停" : "正在投屏"}</small></span>
              <button type="button" onClick={() => void controller.stop()} disabled={session.state === "stopping"}>
                <Square size={15} aria-hidden="true" />
                {session.state === "stopping" ? "停止中" : "停止"}
              </button>
              </div>
              <section className="cast-remote-controls" aria-label="远端播放控制">
                <div className="cast-progress-label"><span>{formatTime(currentTime)}</span><span>{duration ? formatTime(duration) : "--:--"}</span></div>
                <input
                  className="cast-progress-slider"
                  type="range"
                  min="0"
                  max={duration || 0}
                  step="1"
                  value={Math.min(currentTime, duration || currentTime)}
                  disabled={!session.canSeek || !duration}
                  aria-label="投屏播放进度"
                  onPointerDown={() => setIsSeeking(true)}
                  onChange={(event) => setSeekPreview(Number(event.target.value))}
                  onPointerUp={commitSeek}
                  onKeyUp={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") commitSeek(); }}
                />
                <div className="cast-remote-action-row">
                  <button type="button" onClick={() => void controller.seek(Math.max(0, (session.currentTime || 0) - 10))} disabled={!session.canSeek} title="后退 10 秒" aria-label="后退 10 秒"><RotateCcw size={17} />10</button>
                  <button type="button" className="cast-remote-play" onClick={() => void controller.togglePlay()} disabled={!session.canPause} title={session.state === "paused" ? "播放" : "暂停"} aria-label={session.state === "paused" ? "播放" : "暂停"}>{session.state === "paused" ? <Play size={18} fill="currentColor" /> : <Pause size={18} fill="currentColor" />}</button>
                  <button type="button" onClick={() => void controller.seek(Math.min(duration || Number.MAX_SAFE_INTEGER, (session.currentTime || 0) + 10))} disabled={!session.canSeek} title="前进 10 秒" aria-label="前进 10 秒"><RotateCw size={17} />10</button>
                  <label className="cast-rate-select">倍速<select value={session.playbackRate} disabled={!session.canSetPlaybackRate} onChange={(event) => void controller.setPlaybackRate(Number(event.target.value))}><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
                </div>
              </section>
            </>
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

          {controller.error ? <p className="cast-error">{controller.error}</p> : null}
          {hasLocalSubtitles ? <p className="cast-note">首版投屏不发送外挂字幕或弹幕。</p> : null}
        </div>
      ) : null}
    </div>
  );
}
