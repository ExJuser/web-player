import { spawn } from "node:child_process";
import { terminateChildProcess } from "../processRunner.mjs";

export function createAtempoFilter(playbackRate) {
  const factors = [];
  let remaining = playbackRate;
  while (remaining < 0.5) {
    factors.push(0.5);
    remaining /= 0.5;
  }
  while (remaining > 2) {
    factors.push(2);
    remaining /= 2;
  }
  factors.push(remaining);
  return factors.map((factor) => `atempo=${Number(factor.toFixed(6))}`).join(",");
}

export function createCastTranscodeArgs({ filePath, startTime, playbackRate }) {
  return [
    "-hide_banner",
    "-loglevel", "error",
    "-ss", String(Math.max(0, startTime)),
    "-i", filePath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", `setpts=(PTS-STARTPTS)/${playbackRate}`,
    "-af", createAtempoFilter(playbackRate),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-tune", "zerolatency",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-ac", "2",
    "-ar", "48000",
    "-muxdelay", "0",
    "-muxpreload", "0",
    "-f", "mpegts",
    "pipe:1",
  ];
}

export function createCastPlaybackTranscodeStream(input, options = {}) {
  const child = (options.spawnImpl ?? spawn)(
    options.ffmpegPath ?? "ffmpeg",
    createCastTranscodeArgs(input),
    { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stderr?.resume();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    void terminateChildProcess(child, { killTree: true });
  };
  child.once("error", (error) => child.stdout?.destroy(error));
  child.once("close", (code) => {
    if (code && !closed) child.stdout?.destroy(new Error(`ffmpeg exited with ${code}.`));
    closed = true;
  });
  return { stream: child.stdout, close };
}
