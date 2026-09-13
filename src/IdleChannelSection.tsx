import { ArrowLeft, Cast, Clapperboard, Film, LoaderCircle, Pause, Play, Radio, RefreshCw, RotateCcw, SkipForward, Sparkles, Star, Tag, Tv, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { IdleChannelController } from "./useIdleChannelController";
import { idleQueueTarget } from "./idleChannelQueue";
import { describeIdleFilmMeta, type IdleFilmMeta } from "./idleFilmMeta";
import { formatClock } from "./playerFormatUtils";
import { PlayerFeedbackOverlays } from "./PlayerFeedbackOverlays";
import { CastEnhancementSettings } from "./casting/CastEnhancementSettings";
import { formatCastEnhancementStatus } from "./casting/castEnhancementUi";
import { describeIdleCastStage } from "./casting/castUiState";
import "./idleChannel.css";

export function IdleChannelSection({ controller: c, filmMeta, modeLabel, onOpenVideo, onUpgrade }: { controller: IdleChannelController; filmMeta: IdleFilmMeta | null; modeLabel: string; onOpenVideo: () => void; onUpgrade: () => void }) {
  const preparing = c.phase === "preparing" || c.phase === "preparePaused";
  const castStage = describeIdleCastStage(c.session);
  const source = c.current ? { manual: "人工高能 / 剪辑", signals: "信号分析", behavior: "回看行为", fallback: "预览" }[c.current.source] : "";
  const repeats = c.round > 1 || c.hasRepeats;
  const analysisText = c.analysis ? `待分析 ${c.analysis.outdated} 部 · 目录不可读 ${c.analysis.unavailable} 部 · 分析失败 ${c.analysis.failed} 部。挂机期间全库分析让路。` : "";
  // 设备列表向上弹出（与主播放器投屏浮层同一套 .cast-popover），不再在页脚单独占一行。
  const [isCastMenuOpen, setIsCastMenuOpen] = useState(false);
  // 投屏中设备浮层会自动收起，所以切档另开一个入口，但用的是同一份设置组件。
  const [isEnhanceMenuOpen, setIsEnhanceMenuOpen] = useState(false);
  const castEntryRef = useRef<HTMLDivElement | null>(null);
  const enhanceEntryRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isCastMenuOpen && !isEnhanceMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !castEntryRef.current?.contains(event.target) && !enhanceEntryRef.current?.contains(event.target)) {
        setIsCastMenuOpen(false);
        setIsEnhanceMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setIsCastMenuOpen(false); setIsEnhanceMenuOpen(false); }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isCastMenuOpen, isEnhanceMenuOpen]);

  // 连上电视或正在控制电视时收起设备浮层：这一刻按钮已经变成"停止投屏"。
  useEffect(() => {
    if (c.session || c.castBusy) setIsCastMenuOpen(false);
  }, [c.session, c.castBusy]);

  const enhancementStatus = c.session ? formatCastEnhancementStatus(c.session.enhance) : "";

  const toggleCastMenu = () => {
    const next = !isCastMenuOpen;
    setIsCastMenuOpen(next);
    if (next && !c.devices.length) void c.discover();
  };
  return <section className="idle-channel" aria-label="挂机频道">
    <header className="idle-rail">
      <div className="idle-heading"><Radio size={20} /><strong>挂机频道</strong><span>{modeLabel}</span></div>
      <div className="idle-stats" aria-live="off">
        {/* 两个时长并排比较，必须同形：都用固定 H:MM:SS（formatTime 会在不足 1 小时时省略小时段）。 */}
        <span>本轮剩余 <b>{formatClock(c.remaining)}</b></span><span>已挂 <b>{formatClock(c.elapsed)}</b></span>
        {c.queue.length > 0 && <span>第 {c.round} 轮 · {c.index + 1} / {c.queue.length} 段</span>}
        {/* 统计口径不缩水：三个计数按原名显示，只有单位与"让路"说明收进 title，不再单独占一行。 */}
        {c.analysis && <span className="idle-analysis" title={analysisText}>待分析 {c.analysis.outdated} · 不可读 {c.analysis.unavailable} · 失败 {c.analysis.failed}</span>}
      </div>
      <button type="button" className="secondary-button" disabled={c.castBusy} onClick={c.exit}><ArrowLeft size={16} />退出</button>
    </header>
    {/* 挂机是"人在别处"的场景：画面区滚轮即音量，调完在左下角回显一下，不给操作行塞滑块。 */}
    <div className="idle-stage" onWheel={c.onStageWheel}>
      {c.current ? <>
        <video ref={c.attachVideo} playsInline preload="auto" className={c.session || c.castBusy ? "idle-local-hidden" : ""}
          onTimeUpdate={c.onTimeUpdate} onEnded={c.onEnded} onError={c.onError} onWaiting={c.onWaiting} onStalled={c.onWaiting}
          onSeeking={c.onSeeking} onSeeked={c.onSeeked} />
        {(c.session || c.castBusy) && <div className={`idle-empty is-cast-${castStage?.tone ?? "casting"}`}><Cast size={44} /><h2>{castStage?.title ?? "正在连接电视…"}</h2><p>{c.current.title}</p><p>{castStage?.detail ?? "正在把当前片段发送到电视。"}</p></div>}
      </> : <div className="idle-empty">
        <Radio size={44} /><h2>{preparing ? (c.phase === "preparePaused" ? "准备已暂停" : "正在准备挂机频道") : c.phase === "error" ? "频道准备失败" : "当前模式还没有可用片段"}</h2>
        {preparing && <><p>已检查 {c.progress.done} / {c.progress.total || "待统计"} 个候选 · 已收集 {c.progress.collected} 段（最多 {idleQueueTarget} 段）</p>{c.progress.total > 0 && <progress value={c.progress.done} max={c.progress.total} />}</>}
        <p>仅播放已有高能片段，队列播完后自动循环。</p>
      </div>}
      {!c.session && !c.castBusy && !c.paused && c.queue.length > 1 && <video className="idle-preload" aria-hidden="true" muted playsInline preload="auto"
        key={`${c.queue[(c.index + 1) % c.queue.length].videoId}:${c.queue[(c.index + 1) % c.queue.length].startTime}`}
        src={c.queue[(c.index + 1) % c.queue.length].playbackUrl}
        onLoadedMetadata={(event) => { event.currentTarget.currentTime = c.queue[(c.index + 1) % c.queue.length].startTime; }} />}
      <PlayerFeedbackOverlays doubleClickFeedback={null} playerOverlayFeedback={c.overlayFeedback} />
    </div>
    <footer className="idle-controls">
      <div className="idle-now">
        <strong>{c.current?.title || "等待频道就绪"}</strong>
        {/* 副标题一行装两件事：左边影片元信息（可截断），右边播放状态（不截断）。
            元信息整体弱化成 12px 次要文字，做成纯文本不做按钮，不新增行高。 */}
        <span className="idle-meta-row">
          {filmMeta ? (
            <span className="idle-meta" title={describeIdleFilmMeta(filmMeta)}>
              {filmMeta.rating ? <span className="idle-meta-item is-rating"><Star size={12} fill="currentColor" />{filmMeta.rating}</span> : null}
              {filmMeta.actors.length ? (
                <span className="idle-meta-item"><UserRound size={12} />{filmMeta.actors.join("、")}{filmMeta.hiddenActorCount ? ` +${filmMeta.hiddenActorCount}` : ""}</span>
              ) : null}
              {filmMeta.tags.length ? (
                <span className="idle-meta-item is-tags"><Tag size={12} />{filmMeta.tags.join(" · ")}{filmMeta.hiddenTagCount ? ` +${filmMeta.hiddenTagCount}` : ""}</span>
              ) : null}
            </span>
          ) : null}
          <span className="idle-meta-status" title={[c.session?.continuousReason, enhancementStatus].filter(Boolean).join(" · ") || undefined}>{source}{c.session ? ` · DLNA 投屏${c.session.idle?.continuous ? "（单流连播）" : ""}${c.session.enhance?.active ? ` · ${enhancementStatus}` : ""}` : ""}{repeats ? ` · 片段会重复出现${c.hasRepeats ? "（同日可用片段已看过）" : ""}` : ""}</span>
        </span>
      </div>
      <div className="idle-actions">
        <button type="button" className="secondary-button" disabled={c.castBusy || (!preparing && !c.current)} onClick={c.togglePause}>{c.paused || c.phase === "preparePaused" ? <Play size={18} /> : <Pause size={18} />}{preparing ? c.phase === "preparePaused" ? "继续准备" : "暂停准备" : c.paused ? "继续挂机" : "暂停挂机"}</button>
        <button type="button" className="secondary-button" disabled={!c.current || c.castBusy} onClick={c.skip}><SkipForward size={18} />跳过</button>
        {/* 回到当前片段所属影片：退出频道（投屏时同时收掉电视会话）再在播放器里续看，替代了原先的音量图标。 */}
        <button type="button" className="secondary-button" title="退出挂机，在播放器里打开这部影片并定位到当前片段" disabled={!c.current || c.castBusy} onClick={onOpenVideo}><Film size={18} />回到影片</button>
        {c.session ? <button type="button" className="secondary-button" disabled={c.castBusy} onClick={() => void c.stopCast()}><Cast size={18} />停止投屏</button> : (
          <div className="idle-cast-entry" ref={castEntryRef}>
            <button type="button" className="secondary-button" title={c.castDisabledReason} aria-haspopup="dialog" aria-expanded={isCastMenuOpen} disabled={!!c.castDisabledReason || c.castBusy} onClick={toggleCastMenu}><Cast size={18} />{c.discovering ? "搜索电视中…" : "投屏到电视"}</button>
            {isCastMenuOpen ? (
              <div className="cast-popover" role="dialog" aria-label="挂机投屏设备">
                <div className="cast-popover-header">
                  <div><strong>投屏到电视</strong><small>同一局域网内的 DLNA 设备</small></div>
                  <button type="button" className="icon-button" onClick={() => void c.discover()} disabled={c.discovering} title="重新搜索设备" aria-label="重新搜索投屏设备">
                    <RefreshCw className={c.discovering ? "cast-spinner" : ""} size={17} />
                  </button>
                </div>
                <div className="cast-device-list">
                  {c.devices.map((device) => (
                    <button key={device.id} type="button" disabled={c.castBusy} onClick={() => { setIsCastMenuOpen(false); void c.startCast(device.id); }}>
                      <Tv size={20} aria-hidden="true" />
                      <span><strong>{device.name}</strong><small>{device.modelName || device.address}</small></span>
                      {c.castBusy ? <LoaderCircle className="cast-spinner" size={17} /> : <Cast size={17} />}
                    </button>
                  ))}
                  {c.discovering ? <p className="cast-status"><LoaderCircle className="cast-spinner" size={16} />正在搜索设备…</p> : null}
                  {!c.discovering && !c.devices.length ? <p className="cast-status">暂无可用 DLNA 设备</p> : null}
                </div>
                {/* 投屏前的增强设置与首次提示：挂机与播放器投屏共用同一份偏好与同一份能力探测。 */}
                <CastEnhancementSettings
                  capabilities={c.enhancementCapabilities}
                  mode={c.enhancementMode}
                  resumeMode={c.enhancementResumeMode}
                  disabled={!!c.enhancementDisabledReason || c.castBusy}
                  disabledReason={c.enhancementDisabledReason}
                  idle
                  showPrompt={Boolean(c.enhancementCapabilities?.available) && !c.enhancementPrompted && !c.queue.some((item) => !item.mediaRootId)}
                  onPromptAccept={() => void c.setEnhancementMode("auto")}
                  onPromptDismiss={c.dismissEnhancementPrompt}
                  onChange={(mode) => void c.setEnhancementMode(mode)}
                />
              </div>
            ) : null}
          </div>
        )}
        {/* 投屏中设备浮层会自动收起，切档必须另有入口：同一份设置，只多一个按钮。 */}
        {c.session ? (
          <div className="idle-enhance-entry" ref={enhanceEntryRef}>
            <button
              type="button"
              className="secondary-button"
              title={c.enhancementDisabledReason || enhancementStatus || "投屏画质增强"}
              aria-haspopup="dialog"
              aria-expanded={isEnhanceMenuOpen}
              disabled={!!c.enhancementDisabledReason || c.castBusy}
              onClick={() => setIsEnhanceMenuOpen((value) => !value)}
            >
              <Sparkles size={18} />画质增强
            </button>
            {isEnhanceMenuOpen ? (
              <div className="cast-popover" role="dialog" aria-label="挂机投屏画质增强">
                <CastEnhancementSettings
                  capabilities={c.enhancementCapabilities}
                  mode={c.enhancementMode}
                  resumeMode={c.enhancementResumeMode}
                  disabled={!!c.enhancementDisabledReason || c.castBusy}
                  disabledReason={c.enhancementDisabledReason}
                  isChanging={c.isEnhancementChanging}
                  session={c.session}
                  idle
                  onPromptAccept={() => void c.setEnhancementMode("auto")}
                  onPromptDismiss={c.dismissEnhancementPrompt}
                  onChange={(mode) => void c.setEnhancementMode(mode)}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="secondary-button" disabled={c.castBusy} onClick={onUpgrade}><Clapperboard size={18} />退出并前往片段升级</button>
        {!preparing && <button type="button" className="secondary-button" disabled={c.castBusy} onClick={c.retry}><RotateCcw size={14} />重试</button>}
      </div>
      {c.message && <p className="idle-message" role="status">{c.message}</p>}
      {c.failureCount > 0 && <details className="idle-failures"><summary>播放异常 {c.failureCount} 次（保留最近 50 条，可重试当前片段）</summary><ul>{c.failures.map((failure, i) => <li key={`${failure.at}:${i}`}><strong>{failure.title}</strong>：{failure.reason}</li>)}</ul></details>}
    </footer>
  </section>;
}
