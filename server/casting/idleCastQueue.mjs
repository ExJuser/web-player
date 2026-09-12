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

export function createIdleCastQueue({ items, index = 0, now = Date.now, load, pause, heartbeat = () => {} }) {
  const state = { index, round: 1, elapsed: 0, failures: [], failureCount: 0, consecutiveFailures: 0, completedKeys: [], paused: false };
  let lastPosition = items[index].startTime;
  let lastMovementAt = now();
  let lastTickAt = now();
  let startedAt = now();
  const resetClock = () => { lastMovementAt = now(); lastTickAt = now(); startedAt = now(); lastPosition = items[state.index].startTime; };
  const remember = () => {
    state.completedKeys = [...new Set([...state.completedKeys, idleSegmentKey(items[state.index])])].slice(-120);
  };
  const advance = async (retry = false, completed = true) => {
    if (!retry) {
      if (completed) remember();
      state.index += 1;
      if (state.index >= items.length) { state.index = 0; state.round += 1; }
    }
    resetClock();
    await load(items[state.index], !state.paused);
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
      heartbeat();
      const time = now();
      const delta = Math.max(0, (time - lastTickAt) / 1000);
      lastTickAt = time;
      if (state.paused) { lastMovementAt = time; return; }
      if (remote.state === "paused") { state.paused = true; return; }
      const item = items[state.index];
      const end = remote.duration > 0 ? Math.min(remote.duration, item.endTime) : item.endTime;
      if (remote.currentTime > lastPosition + 0.05) {
        lastMovementAt = time;
        if (remote.state === "casting") state.elapsed += Math.min(delta, remote.currentTime - lastPosition);
        if (remote.currentTime > item.startTime + 2) state.consecutiveFailures = 0;
      }
      const previousPosition = lastPosition;
      lastPosition = remote.currentTime;
      if (end <= item.startTime) { await fail("片源时长已改变，片段超出范围"); return; }
      if (remote.currentTime >= end - 0.08 || (remote.state === "disconnected" && previousPosition >= end - 2 && previousPosition > item.startTime)) {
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
        resetClock();
      }
    },
  };
}
