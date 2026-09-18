import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";
import { createCastEnhancementCapabilitiesLoader } from "../server/casting/castEnhancementCapabilities.mjs";
import { prepareCastEnhancementShaders } from "../server/casting/castEnhancementShaders.mjs";
import { createCastService } from "../server/casting/castService.mjs";
import { runProcess } from "../server/processRunner.mjs";
import { waitForCastSession } from "./helpers/waitForCastSession.mjs";

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runFfmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-400); });
  child.once("error", reject);
  child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(detail || `ffmpeg exited with ${code}`))));
});

const captureFfmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-4000); });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, detail }));
});

const sourceArgs = (output, frequency) => [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=9",
  "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=9`,
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "20",
  "-c:a", "aac", "-shortest", output,
];

/**
 * 挂机增强的端到端验收（真实 ffmpeg + libplacebo + NVENC + concat 单流）：
 * 起流 → 切档关闭 → 再开增强，全链路走 `createCastService`，只有电视用替身。
 * 本机没有 Vulkan/libplacebo/NVENC 时跳过。
 */
test("挂机增强连续流可以真实起流、切档、再开增强", async (t) => {
  const probeVulkan = await captureFfmpeg([
    "-hide_banner", "-loglevel", "error",
    "-init_hw_device", "vulkan=vk:0",
    "-f", "lavfi", "-i", "color=size=64x64:rate=1:duration=0.1",
    "-vf", "format=yuv420p,hwupload,libplacebo=w=64:h=64,hwdownload,format=yuv420p",
    "-frames:v", "1", "-f", "null", "-",
  ]).catch((error) => ({ code: -1, detail: error.message }));
  if (probeVulkan.code !== 0) {
    t.skip(`本机没有可用的 Vulkan/libplacebo 增强链路：${probeVulkan.detail.trim()}`);
    return;
  }
  const directory = await mkdtemp(path.join(tmpdir(), "cast-idle-enh-ff-"));
  const first = path.join(directory, "one.mp4");
  const second = path.join(directory, "two.mp4");
  try {
    await runFfmpeg(sourceArgs(first, 440));
    await runFfmpeg(sourceArgs(second, 660));
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    t.skip(`本机 ffmpeg 无法生成测试素材：${error.message}`);
    return;
  }
  const calls = { media: [], play: 0, pause: 0, stop: 0 };
  const position = { current: 0, status: "STOPPED" };
  const enhancementActivity = [];
  const transport = {
    async setMedia(media) { calls.media.push(media.url); calls.contentType = media.contentType; },
    async play() { calls.play += 1; position.status = "PLAYING"; },
    async pause() { calls.pause += 1; position.status = "PAUSED_PLAYBACK"; },
    async stop() { calls.stop += 1; position.status = "STOPPED"; },
    async seek() {},
    async getStatus() { return position.status; },
    async getPosition() { return { currentTime: position.current, duration: 0 }; },
    async getVolume() { return null; },
    async setVolume() {},
  };
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  // 真实能力探测与着色器准备（着色器编译缓存落到本次测试的隔离目录里，不污染项目数据目录）。
  const prepareShaderPaths = () => prepareCastEnhancementShaders({ projectRoot: process.cwd(), cacheRoot: directory });
  const loadEnhancementCapabilities = createCastEnhancementCapabilitiesLoader({
    runProcess,
    prepareShaderPaths,
  });
  const service = createCastService({
    compatibleMediaRoot: directory,
    gateway,
    idlePollMs: 40,
    segmentCacheRoot: path.join(directory, "segments"),
    castWorkingRoot: path.join(directory, "work"),
    hasFfmpeg: async () => true,
    loadEnhancementCapabilities,
    prepareEnhancementShaderPaths: prepareShaderPaths,
    onEnhancementActivityChange: (active) => enhancementActivity.push(active),
    loadConfig: async () => ({ media: { roots: [{ id: "root", path: directory, source: "local" }] } }),
    discoverDevices: async () => [{ id: "tv", name: "TV", address: "192.168.1.20", expiresAt: Date.now() + 300_000, renderingControl: {} }],
    selectLocalAddress: () => "127.0.0.1",
    createTransport: () => transport,
  });
  const items = [
    { videoId: "root:one.mp4", rootId: "root", relativePath: "one.mp4", title: "第一段", duration: 9, startTime: 0, endTime: 3 },
    { videoId: "root:two.mp4", rootId: "root", relativePath: "two.mp4", title: "第二段", duration: 9, startTime: 3, endTime: 6 },
  ];
  try {
    await service.discover();
    const initial = await service.createSession({
      deviceId: "tv",
      idleQueue: items,
      mediaMode: "general",
      enhance: { mode: "auto" },
    });
    const session = await waitForCastSession(service, initial, 120_000);
    assert.equal(session.idle.continuous, true, "挂机应走连续流");
    assert.equal(session.enhance.active, true, "应真的登记成增强流");
    assert.equal(session.enhance.encoder, "hevc");
    assert.equal(session.enhance.targetHeight, 2160, "10fps 源按 2160p 档定档");
    assert.ok(session.enhance.preparedSegments >= 1, `起播前至少要切好首段，实际 ${session.enhance.preparedSegments}`);
    assert.equal(session.enhance.plannedSegments, 2);
    assert.deepEqual(enhancementActivity, [true], "增强挂机会话要占住租约");
    // 默认走"分批连播"：已就绪的增强片段被封装成带时长索引的 MP4 交给电视。
    assert.equal(calls.contentType, "video/mp4");

    // 电视来拉流：网关懒起流，真跑 ffmpeg 拼接。
    const response = await fetch(calls.media.at(-1));
    const body = Buffer.from(await response.arrayBuffer());
    assert.ok(body.length > 5000, `应产出可播放的码流，实际 ${body.length} 字节`);
    assert.equal(body.toString("ascii", 4, 8), "ftyp", "分批连播要交给电视带索引的 MP4");

    // 心跳跑几轮之后，增强指标必须是切段进程报出来的真实数字。
    position.current = 1;
    await settle(300);
    const progressing = await service.getSession(session.id);
    assert.equal(progressing.enhance.active, true);
    assert.ok(Number.isFinite(progressing.enhance.segmentSeconds) && progressing.enhance.segmentSeconds > 0,
      `应报告本段增强耗时，实际 ${progressing.enhance.segmentSeconds}`);
    assert.ok(progressing.enhance.preparedSegments >= 1);

    // 关掉增强：仍然是一条无增强连续流，租约必须释放。
    const off = await service.command(session.id, { command: "setEnhancement", mode: "off" });
    assert.equal(off.enhance.active, false);
    assert.equal(off.enhance.requestedMode, "off");
    assert.equal(enhancementActivity.at(-1), false, "关闭增强要释放租约");
    assert.equal(off.idle.continuous, true, "挂机仍然是连续流");
    const plainResponse = await fetch(calls.media.at(-1));
    const plainBody = Buffer.from(await plainResponse.arrayBuffer());
    assert.equal(plainBody.toString("ascii", 4, 8), "ftyp");
    assert.ok(plainBody.length > 1000);

    // 再开增强：切档要从当前位置重开一条流，而不是回到队列头。
    position.current = 2;
    await settle(200);
    const on = await service.command(session.id, { command: "setEnhancement", mode: "auto" });
    assert.equal(on.enhance.active, true);
    assert.equal(on.enhance.targetHeight, 2160);
    assert.equal(enhancementActivity.at(-1), true, "重新开启要重新占租约");
    const enhancedResponse = await fetch(calls.media.at(-1));
    const enhancedBody = Buffer.from(await enhancedResponse.arrayBuffer());
    assert.equal(enhancedBody.toString("ascii", 4, 8), "ftyp");

    await service.stopSession(session.id);
    assert.equal(enhancementActivity.at(-1), false, "停止投屏必须释放增强租约");
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
