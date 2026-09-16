// 服务端计时保证网页进入后台后，电视仍能跨影片连播。
export function validateIdleQueue(payload) {
  if (payload === undefined) return null;
  if (!Array.isArray(payload) || !payload.length || payload.length > 120) throw new Error("挂机队列须包含 1–120 个片段。");
  return payload.map((item) => {
    if (!item || !item.videoId || !item.rootId || !item.relativePath
      || !Number.isFinite(item.startTime) || !Number.isFinite(item.endTime)
      || item.startTime < 0 || item.endTime <= item.startTime
      || !Number.isFinite(item.duration) || item.duration < 0) throw new Error("挂机片段信息无效。");
    return { videoId: String(item.videoId), rootId: String(item.rootId), relativePath: String(item.relativePath),
      title: String(item.title || item.relativePath), sourceChoice: item.sourceChoice === "compatible" ? "compatible" : "original",
      startTime: item.startTime, endTime: item.endTime, duration: item.duration };
  });
}

export function idleSegmentKey(item) {
  return JSON.stringify([item.videoId, item.startTime, item.endTime]);
}

/** 片段在连续流里的时长：片源实际时长可能短于分析出来的窗口。 */
export function idleSegmentLength(item) {
  const sourceDuration = Number(item.duration);
  const end = Number.isFinite(sourceDuration) && sourceDuration > 0 ? Math.min(item.endTime, sourceDuration) : item.endTime;
  return Math.max(0, end - item.startTime);
}

/**
 * 连续流模式下的"时间轴 → 队列位置"换算。
 *
 * 单流连播时电视只报"这一条流里的秒数"，服务端据此反推当前是哪一段、
 * 这一段已经播了多少秒（判定片尾、失败重试、跳过都要用）。起点段的下标由
 * `from`/`baseSeconds` 给出：跳过之后流会从新的一段重新开一条，位置随之归零。
 */
export function createIdleTimeline(items, { from = 0, baseSeconds = 0, entries = null } = {}) {
  const start = Math.max(0, from);
  // 连续流只覆盖"已经切好"的那一段前缀，还会跳过切不出来的段，所以每一段的时长和队列下标
  // 都得由调用方显式给出（`entries`）；没给时退回按整个队列的请求窗口铺开。
  const rows = Array.isArray(entries)
    ? entries
    : items.slice(start).map((item, offset) => ({ index: start + offset, item, length: idleSegmentLength(item) }));
  const boundaries = [];
  let cursor = baseSeconds;
  for (const row of rows) {
    // 切片实际时长：copy 会回退到关键帧（比请求窗口长）、转码是精确时长，缺席时退回请求窗口。
    const length = Number(row.length);
    boundaries.push({ index: row.index, start: cursor, end: cursor + (Number.isFinite(length) && length > 0 ? length : 0), length });
    cursor = boundaries.at(-1).end;
  }
  return {
    from: start,
    totalSeconds: cursor,
    boundaries,
    locate(seconds) {
      const position = Number(seconds);
      if (!Number.isFinite(position) || !boundaries.length) return null;
      let found = boundaries[0];
      for (const boundary of boundaries) {
        if (position + timeEpsilon >= boundary.start) found = boundary;
        else break;
      }
      const item = items[found.index];
      return {
        index: found.index,
        item,
        played: Math.max(0, Math.min(position, found.end) - found.start),
        length: Number.isFinite(found.length) && found.length > 0 ? found.length : idleSegmentLength(item),
        streamOffset: found.start,
      };
    },
  };
}

/**
 * 时间比较容差。DLNA 的 RelTime 只报到整秒，加上浮点累加的尾差，
 * "已经播满这一段"必须允许几毫秒的误差，否则偶尔会差 1e-14 秒不换段。
 */
const timeEpsilon = 0.01;

/**
 * 服务端挂机队列。
 *
 * 位置口径：`elapsed` 只累加"本片段已经播过的秒数"，不直接拿设备回报的绝对位置做比较。
 * 原因是换段有两种起点方式，而电视回报位置的方式也跟着变：
 * - 起点写进 URL（网关直接从该字节出流）时，多数设备把这一段当作独立媒体，RelTime 从 0 开始；
 * - 退回到"播起来再 Seek"时，设备报的是文件内绝对时间。
 * 因此这里对大幅回退做一次基线校准：把设备口径换算成"本片段已播秒数"，两种设备都能正确判定片尾。
 */
export function createIdleCastQueue({ items, index = 0, now = Date.now, load, pause, heartbeat = () => {} }) {
  const state = { index, round: 1, elapsed: 0, failures: [], failureCount: 0, consecutiveFailures: 0, completedKeys: [], paused: false };
  let lastPosition = items[index].startTime;
  let relativeMode = false;
  const createdAt = now();
  let lastMovementAt = createdAt;
  // 必须用注入的时钟初始化：若取真实时间，第一次心跳的 delta 会被算成 0，
  // 之后"本片段已播秒数"就会整体偏小。
  let lastTickAt = createdAt;
  let startedAt = createdAt;
  /**
   * 重置本段计时。起点必须由调用方显式给出：换段时 `state.index` 可能已经前进过，
   * 用 `items[state.index]` 兜底会拿到上一段的起点，把新段当成"大幅回退"。
   * `carryElapsed` 用于中途恢复（暂停后继续）：那种场景已经播过的秒数不能清零。
   */
  const resetClock = (startPosition, carryElapsed = false) => {
    const baseline = Number.isFinite(startPosition) ? startPosition : items[state.index].startTime;
    lastMovementAt = now();
    lastTickAt = lastMovementAt;
    startedAt = lastMovementAt;
    lastPosition = baseline;
    relativeMode = false;
    state.elapsed = carryElapsed ? Math.max(0, baseline - items[state.index].startTime) : 0;
  };
  const remember = () => {
    state.completedKeys = [...new Set([...state.completedKeys, idleSegmentKey(items[state.index])])].slice(-120);
  };
  const advance = async (retry = false, completed = true) => {
    if (!retry) {
      if (completed) remember();
      state.index += 1;
      if (state.index >= items.length) { state.index = 0; state.round += 1; }
    }
    const target = items[state.index];
    resetClock(target.startTime);
    const loaded = await load(target, !state.paused);
    // 起点写进 URL 时，设备的进度是从这一段开头算的，队列以片段起点为基线才能正确判定片尾。
    if (loaded && Number.isFinite(loaded.startPosition)) resetClock(loaded.startPosition);
  };
  const fail = async (reason) => {
    state.failureCount += 1;
    state.consecutiveFailures += 1;
    state.failures = [...state.failures, { title: items[state.index].title, reason, at: now() }].slice(-50);
    if (state.consecutiveFailures >= 3) {
      state.paused = true;
      await pause().catch(() => undefined);
      return;
    }
    try { await advance(false, false); } catch (error) { await fail(error.message || "电视无法播放片段"); }
  };
  return {
    state,
    async tick(remote) {
      // 心跳只在"电视真的在播"时续期：暂停、断开、正在准备下一段都不算，
      // 否则刷片全库升级会一直以为用户在看片（界面停在"正在播放，全库升级自动让路"）而不恢复。
      heartbeat(remote.state === "casting" && !state.paused);
      const time = now();
      const delta = Math.max(0, (time - lastTickAt) / 1000);
      lastTickAt = time;
      if (state.paused) { lastMovementAt = time; return; }
      if (remote.state === "paused") { state.paused = true; return; }
      const item = items[state.index];
      // 大幅回退不是播放抖动，而是设备用了另一套位置口径（URL 起点时从 0 开始）：
      // 换算一次，随后就用"本片段已播秒数"判定片尾。
      if (!relativeMode && lastPosition - remote.currentTime > 5) {
        relativeMode = true;
        state.elapsed = Math.max(0, lastPosition - item.startTime);
      }
      const position = relativeMode ? item.startTime + remote.currentTime : remote.currentTime;
      const end = remote.duration > 0 ? Math.min(remote.duration, item.endTime) : item.endTime;
      if (position > lastPosition + 0.05) {
        lastMovementAt = time;
        if (remote.state === "casting") state.elapsed += Math.min(delta, position - lastPosition);
        if (position > item.startTime + 2) state.consecutiveFailures = 0;
      }
      const previousPosition = lastPosition;
      lastPosition = position;
      const played = state.elapsed;
      if (end <= item.startTime) { await fail("片源时长已改变，片段超出范围"); return; }
      const segmentLength = end - item.startTime;
      // 两套判定都要有：位置越过片段末尾（设备端进度已经到片尾），或累计已播秒数播满片长
      // （设备报的是绝对时间，位置与"已播秒数"不同源）。
      const atSegmentEnd = position >= end - 0.08 - timeEpsilon;
      if (atSegmentEnd
        || played >= segmentLength - 0.08 - timeEpsilon
        || (remote.state === "disconnected" && played >= segmentLength - 2 - timeEpsilon && played > timeEpsilon)) {
        try { await advance(); } catch (error) { await fail(error.message); }
      } else if ((remote.state === "disconnected" || remote.state === "error") && time - startedAt >= 15000) {
        await fail("投屏断开或电视无法读取影片");
      } else if (time - lastMovementAt >= 20000) {
        await fail("电视播放位置超过 20 秒未前进");
      }
    },
    fail,
    async command(command) {
      if (command === "idleSkip" || command === "idleRetry") {
        state.paused = false;
        state.consecutiveFailures = 0;
        try { await advance(command === "idleRetry"); } catch (error) { await fail(error.message); }
      } else if (command === "pause" || command === "play") {
        state.paused = command === "pause";
        if (command === "play") state.consecutiveFailures = 0;
        // 暂停/继续不换段：保留已经播过的秒数，否则每次暂停都会把这一段重新算一遍。
        resetClock(items[state.index].startTime, true);
      }
    },
  };
}
