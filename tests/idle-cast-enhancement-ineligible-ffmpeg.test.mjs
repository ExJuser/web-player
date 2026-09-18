import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastService } from "../server/casting/castService.mjs";
import { waitForCastSession } from "./helpers/waitForCastSession.mjs";

/**
 * 整条队列都不可增强（10-bit / HDR）时的端到端回归。
 *
 * 真实连续流登记会把每一段都标成 failed，所以"增强不可用"之后**必须按无增强口径重新登记**，
 * 否则 `run()` 连首段都起不来，createSession 会抛 502——挂机投屏直接报错，
 * 而同一份片源在无增强路径下（10-bit 会转码成 H.264）本来是能播的。
 *
 * 这里不需要 GPU：能力探测注入成"可用"，被拒绝的原因必须来自片源本身的色彩管线。
 */

const runFfmpeg = (args, keep = 2000) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-keep); });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, detail }));
});

/** 10-bit H.264 素材：色彩管线不安全，增强必须拒绝，但无增强转码路径能正常出画。 */
const tenBitSourceArgs = (output) => [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=6",
  "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
  "-c:v", "libx264", "-profile:v", "high10", "-pix_fmt", "yuv420p10le", "-g", "20",
  "-c:a", "aac", "-shortest", output,
];

test("整条队列都不可增强时，挂机投屏仍然按无增强连续流起得来", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-ineligible-"));
  const source = path.join(directory, "tenbit.mp4");
  const made = await runFfmpeg(tenBitSourceArgs(source), 4000);
  if (made.code !== 0) {
    await rm(directory, { recursive: true, force: true });
    t.skip(`本机 ffmpeg 生成不了 10-bit 素材：${made.detail.trim()}`);
    return;
  }
  const calls = { media: [], contentType: null };
  const position = { current: 0, status: "STOPPED" };
  const enhancementActivity = [];
  const transport = {
    async setMedia(media) { calls.media.push(media.url); calls.contentType = media.contentType; },
    async play() { position.status = "PLAYING"; },
    async pause() { position.status = "PAUSED_PLAYBACK"; },
    async stop() { position.status = "STOPPED"; },
    async seek() {},
    async getStatus() { return position.status; },
    async getPosition() { return { currentTime: position.current, duration: 0 }; },
    async getVolume() { return null; },
    async setVolume() {},
  };
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 40,
    segmentCacheRoot: path.join(directory, "segments"),
    castWorkingRoot: path.join(directory, "work"),
    hasFfmpeg: async () => true,
    // 能力可用：被拒绝的原因必须来自片源，而不是"本机没有 GPU"。
    loadEnhancementCapabilities: async () => ({
      available: true,
      vulkan: true,
      encoders: { hevc: true, h264: true },
      profiles: { general: { available: true, shader: true }, anime: { available: true, shader: true } },
      reason: null,
    }),
    prepareEnhancementShaderPaths: async () => ({ general: path.join(directory, "general.hook"), anime: path.join(directory, "anime.hook") }),
    onEnhancementActivityChange: (active) => enhancementActivity.push(active),
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 300_000, renderingControl: {} }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => transport,
  });
  try {
    await service.discover();
    const initial = await service.createSession({
      deviceId: "tv",
      idleQueue: [
        { videoId: "root:tenbit.mp4", rootId: "root", relativePath: "tenbit.mp4", title: "10-bit 片段", duration: 6, startTime: 0, endTime: 2 },
        { videoId: "root:tenbit.mp4", rootId: "root", relativePath: "tenbit.mp4", title: "10-bit 片段 2", duration: 6, startTime: 3, endTime: 5 },
      ],
      mediaMode: "general",
      enhance: { mode: "auto" },
    });
    const session = await waitForCastSession(service, initial, 120_000);
    assert.equal(session.idle.continuous, true, "挂机仍要走连续流");
    assert.equal(session.enhance.active, false, "10-bit 片源不能进增强流");
    assert.equal(session.enhance.degradedReason, "hdrUnsupported");
    assert.equal(session.errorCode, "enhanceDegraded", "降级原因要如实给客户端");
    assert.deepEqual(enhancementActivity, [], "没有真的增强就不能占显卡租约");
    // 关键：重新登记之后这条流必须真的起得来（以前这里会抛 502，把挂机投屏整个变成报错）。
    assert.equal(calls.contentType, "video/mp4");
    const response = await fetch(calls.media.at(-1));
    const body = Buffer.from(await response.arrayBuffer());
    assert.ok(body.length > 1000, `应产出可播放的分批文件，实际 ${body.length} 字节`);
    assert.equal(body.toString("ascii", 4, 8), "ftyp");
    const filePath = path.join(directory, "batch.mp4");
    await writeFile(filePath, body);
    const decoded = await runFfmpeg(["-v", "error", "-i", filePath, "-f", "null", "-"], 4000);
    assert.equal(decoded.code, 0, decoded.detail);
    assert.equal(decoded.detail.trim(), "", `无增强回退路径拼出来的流不该有解码错误：${decoded.detail}`);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
