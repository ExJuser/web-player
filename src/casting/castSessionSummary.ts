import { formatCastEnhancementStatus } from "./castEnhancementUi";
import type { CastSession, CastSessionState } from "./castTypes";

/**
 * 投屏会话在"后台任务"里的呈现口径。
 *
 * 这段逻辑必须能被单测覆盖：投屏由服务端推进，网页失去掌控后（刷新、异常中断、
 * 服务重启）只有这张卡片还能把它显示出来并断开，所以标题、状态、进度不能各写一份。
 */
export function castSessionStateText(state: CastSessionState) {
  if (state === "connecting") return "正在连接";
  if (state === "paused") return "投屏已暂停";
  if (state === "stopping") return "正在停止";
  if (state === "disconnected") return "电视已断开";
  if (state === "error") return "投屏异常";
  return "正在投屏";
}

export type CastSessionRow = {
  id: string;
  title: string;
  kindLabel: string;
  statusText: string;
  meta: string;
  percent: number | null;
};

/** 命令面板里的"断开某条投屏"标题：同名影片可能同时在两台电视上，必须带设备名。 */
export function detachedCastCommandLabel(session: CastSession) {
  const title = castSessionTitle(session);
  return session.deviceName ? `${title}（${session.deviceName}）` : title;
}

function castSessionTitle(session: CastSession) {
  return (session.title ?? "").trim() || "投屏影片";
}

function clampPercent(currentTime: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const ratio = (Number.isFinite(currentTime) ? currentTime : 0) / duration;
  return Math.min(100, Math.max(0, Math.round(ratio * 100)));
}

/**
 * 后台任务里的独立投屏会话行（界面已不掌控的那条）。
 * 画质增强也要带上：网页异常中断后这里就是唯一的入口，
 * "到底在不在增强、为什么降级"不能只留在已经丢掉的那个界面里。
 */
export function describeCastSessionRow(session: CastSession, formatTime: (seconds: number) => string): CastSessionRow {
  const title = castSessionTitle(session);
  const kindLabel = "影片投屏";
  const metaParts = [
    `投屏 · ${session.deviceName || "未知设备"}`,
    session.duration > 0 ? `${formatTime(session.currentTime)} / ${formatTime(session.duration)}` : "",
    // 没请求过增强的会话不写"增强已关闭"：那是每个投屏行都会出现的噪音。
    session.enhance && session.enhance.requestedMode !== "off" ? formatCastEnhancementStatus(session.enhance) : "",
  ];
  return {
    id: session.id,
    title,
    kindLabel,
    statusText: castSessionStateText(session.state),
    meta: metaParts.filter(Boolean).join(" · "),
    percent: clampPercent(session.currentTime, session.duration),
  };
}
