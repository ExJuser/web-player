/**
 * ffmpeg `-progress pipe:1` 输出的解析（审计文档 D-B9）。
 *
 * 同一段解析以前在 `server/mediaCompatibility.mjs`（remux/转码）与
 * `server/highlightMontage.mjs`（剪辑）里各写一份，只有文案不同；两处都要处理
 * `out_time_us/out_time_ms/out_time`、百分比取整与去抖，任一处单独改动就会出现
 * "有的任务进度条会跳、有的不会"。
 *
 * 这里只负责**解析与去抖**；文案由调用方通过 `messages` 提供，避免为了统一口径而改用户可见文字。
 */

export function createFfmpegProgressState() {
  return { buffer: "", lastPercent: 0, lastProcessedBytes: -1 };
}

/** 解析 ffmpeg 的 `HH:MM:SS(.ms)` 时间戳；不是这个形状返回 `null`。 */
export function parseFfmpegTimestamp(value) {
  const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(String(value));
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/**
 * 消费一段 ffmpeg stdout。
 *
 * @param chunk 新到的输出片段
 * @param state `createFfmpegProgressState()` 建的状态（跨片段保留缓冲与去抖值）
 * @param durationSeconds 媒体总时长；`<= 0` 时只报字节进度
 * @param onProgress 收到进度时回调
 * @param messages `{ percent, bytes?, end? }` 三个文案生成器；不传 `bytes`/`end` 就忽略对应事件
 */
export function parseFfmpegProgressChunk(chunk, state, durationSeconds, onProgress, messages = {}) {
  state.buffer += chunk.toString("utf8");
  const lines = state.buffer.split(/\r?\n/);
  state.buffer = lines.pop() ?? "";

  for (const line of lines) {
    const index = line.indexOf("=");
    if (index <= 0) continue;
    const key = line.slice(0, index);
    const value = line.slice(index + 1);
    let currentSeconds = null;
    if (key === "out_time_us" || key === "out_time_ms") {
      currentSeconds = Number(value) / 1_000_000;
    } else if (key === "out_time") {
      currentSeconds = parseFfmpegTimestamp(value);
    } else if (key === "total_size" && !(durationSeconds > 0) && messages.bytes) {
      const processedBytes = Number(value);
      if (Number.isFinite(processedBytes) && processedBytes >= 0 && processedBytes !== state.lastProcessedBytes) {
        state.lastProcessedBytes = processedBytes;
        onProgress?.({ processedBytes, message: messages.bytes(processedBytes) });
      }
    } else if (key === "progress" && value === "end" && messages.end) {
      onProgress?.({ percent: 100, message: messages.end });
    }

    if (currentSeconds !== null && Number.isFinite(currentSeconds) && durationSeconds > 0) {
      const percent = Math.max(1, Math.min(99, Math.round((currentSeconds / durationSeconds) * 100)));
      if (percent !== state.lastPercent) {
        state.lastPercent = percent;
        onProgress?.({ percent, message: messages.percent ? messages.percent(percent) : undefined });
      }
    }
  }
}
