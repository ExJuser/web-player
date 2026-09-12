import { ArrowLeft, Cast, Pause, Play, Radio, RotateCcw, SkipForward, Star, Tag, UserRound, Volume2, VolumeX } from "lucide-react";
import type { IdleChannelController } from "./useIdleChannelController";
import { idleQueueTarget } from "./idleChannelQueue";
import { describeIdleFilmMeta, type IdleFilmMeta } from "./idleFilmMeta";
import { formatClock } from "./playerFormatUtils";
import { PlayerFeedbackOverlays } from "./PlayerFeedbackOverlays";
import "./idleChannel.css";

export function IdleChannelSection({ controller: c, filmMeta, modeLabel, onUpgrade }: { controller: IdleChannelController; filmMeta: IdleFilmMeta | null; modeLabel: string; onUpgrade: () => void }) {
  const preparing = c.phase === "preparing" || c.phase === "preparePaused";
  const source = c.current ? { manual: "人工高能 / 剪辑", signals: "信号分析", behavior: "回看行为", fallback: "预览" }[c.current.source] : "";
  const repeats = c.round > 1 || c.hasRepeats;
  const analysisText = c.analysis ? `待分析 ${c.analysis.outdated} 部 · 目录不可读 ${c.analysis.unavailable} 部 · 分析失败 ${c.analysis.failed} 部。挂机期间全库分析让路。` : "";
  const volumeTitle = !c.canSetVolume ? "电视不支持音量控制" : `当前音量 ${Math.round(c.volume * 100)}%（点击静音 / 取消静音，滚轮或 ↑ ↓ 调节）`;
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
        {(c.session || c.castBusy) && <div className="idle-empty"><Cast size={44} /><h2>{c.castBusy ? "正在连接 / 控制电视…" : `正在投屏到 ${c.session?.deviceName}`}</h2><p>{c.current.title}</p><p>电视会自动切换片段。保持电脑与服务运行即可。</p></div>}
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
          <span className="idle-meta-status">{source}{c.session ? " · DLNA 投屏" : ""}{repeats ? ` · 片段会重复出现${c.hasRepeats ? "（同日可用片段已看过）" : ""}` : ""}</span>
        </span>
      </div>
      <div className="idle-actions">
        <button type="button" className="secondary-button" disabled={c.castBusy || (!preparing && !c.current)} onClick={c.togglePause}>{c.paused || c.phase === "preparePaused" ? <Play size={18} /> : <Pause size={18} />}{preparing ? c.phase === "preparePaused" ? "继续准备" : "暂停准备" : c.paused ? "继续挂机" : "暂停挂机"}</button>
        <button type="button" className="secondary-button" disabled={!c.current || c.castBusy} onClick={c.skip}><SkipForward size={18} />跳过</button>
        <button type="button" className="secondary-button" title={volumeTitle} disabled={!c.canSetVolume || c.castBusy || !c.current} onClick={() => c.changeVolume(c.volume ? 0 : 0.7)} aria-label={c.volume ? `静音（当前音量 ${Math.round(c.volume * 100)}%）` : "取消静音"}>{c.volume ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
        {c.session ? <button type="button" className="secondary-button" disabled={c.castBusy} onClick={() => void c.stopCast()}><Cast size={18} />停止投屏</button> : <button type="button" className="secondary-button" title={c.castDisabledReason} disabled={!!c.castDisabledReason || c.discovering || c.castBusy} onClick={() => void c.discover()}><Cast size={18} />{c.discovering ? "搜索电视中…" : "投屏到电视"}</button>}
        <button type="button" className="secondary-button" disabled={c.castBusy} onClick={onUpgrade}>退出并前往片段升级</button>
        {!preparing && <button type="button" className="secondary-button" disabled={c.castBusy} onClick={c.retry}><RotateCcw size={14} />重试</button>}
      </div>
      {c.devices.length > 0 && <div className="idle-devices" aria-label="可用电视">{c.devices.map((device) => <button type="button" className="secondary-button" disabled={c.castBusy} key={device.id} onClick={() => void c.startCast(device.id)}><Cast size={16} />{device.name}</button>)}</div>}
      {c.message && <p className="idle-message" role="status">{c.message}</p>}
      {c.failureCount > 0 && <details className="idle-failures"><summary>播放异常 {c.failureCount} 次（保留最近 50 条，可重试当前片段）</summary><ul>{c.failures.map((failure, i) => <li key={`${failure.at}:${i}`}><strong>{failure.title}</strong>：{failure.reason}</li>)}</ul></details>}
    </footer>
  </section>;
}
