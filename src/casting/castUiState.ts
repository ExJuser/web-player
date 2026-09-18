export function getCastDisabledReason(options: {
  castingEnabled: boolean;
  hasCurrentVideo: boolean;
  isSegmentPlaybackActive: boolean;
  hasServerMediaAccess: boolean;
}) {
  if (!options.castingEnabled) return "投屏功能已在本机配置中禁用";
  if (!options.hasCurrentVideo) return "请先选择影片";
  if (options.isSegmentPlaybackActive) return "片段连播暂不支持投屏";
  if (!options.hasServerMediaAccess) return "该媒体库需要先配置本机真实路径才能投屏";
  return "";
}

export function resolveRelativeSeekSnapshot(
  remote: { currentTime: number; duration: number } | null,
  local: { currentTime: number; duration: number },
) {
  return remote ?? local;
}

/**
 * 电视上还挂着一条界面已经失去掌控的旧投屏会话时，服务端只会回"该设备已有投屏会话"。
 * 只报这句话等于把用户锁死：必须同时指出断开入口（顶栏「后台任务」）。
 */
export function withDetachedCastHint(message: string) {
  if (!message.includes("该设备已有投屏会话")) return message;
  return `${message}可在顶栏「后台任务」里断开这条旧会话。`;
}

export type IdleCastStage = {
  /** `casting` 一切正常；`preparing` 这一批播完、正在准备下一段；`offline` 电视已经断开或失联。 */
  tone: "casting" | "preparing" | "offline";
  title: string;
  detail: string;
};

/**
 * 挂机投屏画面区的状态口径。
 *
 * 以前这里只看"会话在不在"，于是电视已经断开（STOPPED、SOAP 读不到、进程失联）时，
 * 画面还在说"正在投屏到 XX"——本地状态和服务端、和电视三者互相矛盾。
 * 会话真的被结束掉（404）时才由调用方回退本机挂机，这里只负责把服务端知道的事实说清楚。
 */
export function describeIdleCastStage(session: { state: string; deviceName?: string; idle?: { waitingForNextBatch?: boolean; paused?: boolean; preparedSegments?: number; plannedSegments?: number; preparingSegmentSeconds?: number } } | null): IdleCastStage | null {
  if (!session) return null;
  const deviceName = session.deviceName || "电视";
  if (session.state === "connecting") {
    const done = Number(session.idle?.preparedSegments) || 0;
    const total = Number(session.idle?.plannedSegments) || 0;
    const seconds = Math.floor(Number(session.idle?.preparingSegmentSeconds) || 0);
    return {
      tone: "preparing",
      title: `正在准备投屏到 ${deviceName}`,
      detail: total > 0
        ? `正在切出并封装首批片段（已完成 ${done}/${total}${seconds > 0 ? `，本段已处理 ${seconds} 秒` : ""}）；准备好后电视会自动播放。`
        : "正在切出并封装首批片段；准备好后电视会自动播放。",
    };
  }
  // "这一批播完、下一段还在准备"要先判：这种情形的会话状态也是 disconnected（电视从片尾回到 STOPPED），
  // 但电视本身没坏，说成"连接已断开"同样是撒谎。
  if (session.idle?.waitingForNextBatch) {
    return {
      tone: "preparing",
      title: `正在准备下一段（${deviceName}）`,
      detail: "这一批已经播完，服务端正在切好/封装下一段，准备好后电视会自动继续。",
    };
  }
  if (session.state === "error" || session.state === "disconnected") {
    return {
      tone: "offline",
      title: `与 ${deviceName} 的连接已断开`,
      detail: "电视可能已经退出投屏或掉线。可在顶栏「后台任务」里停止这条投屏，或停止后重新投屏。",
    };
  }
  if (session.state === "paused") {
    return { tone: "casting", title: `已在 ${deviceName} 暂停`, detail: "继续挂机会从电视当前片段接着播。" };
  }
  return {
    tone: "casting",
    title: `正在投屏到 ${deviceName}`,
    detail: "电视会自动切换片段。保持电脑与服务运行即可。",
  };
}
