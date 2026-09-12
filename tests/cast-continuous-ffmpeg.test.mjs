import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createContinuousCastStream } from "../server/casting/castContinuousStream.mjs";
import { createCastMediaGateway } from "../server/casting/castMediaGateway.mjs";

const runFfmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-400); });
  child.once("error", reject);
  child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(detail || `ffmpeg exited with ${code}`))));
});

test("idle cast prepares an indexed MP4 with a real duration and byte-range access", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-indexed-"));
  const gateway = createCastMediaGateway({ host: "127.0.0.1", port: 0 });
  const stream = createContinuousCastStream({ segmentCacheRoot: path.join(directory, "segments"), readyTimeoutMs: 30000 });
  try {
    const source = path.join(directory, "source.mp4");
    await runFfmpeg(sourceArgs(source, 440, "h264"));
    await stream.plan([cut(source, 0, 3), cut(source, 3, 6)]);
    for (const index of [0, 1]) assert.equal((await stream.waitForSegment(index)).ok, true);
    const prepared = await stream.prepareMedia({ index: 0 });
    assert.equal(prepared.failed, undefined, prepared.reason);
    assert.deepEqual(prepared.indices, [0, 1]);
    const bytes = await readFile(prepared.filePath);
    assert.equal(bytes.toString("ascii", 4, 8), "ftyp");
    assert.ok(bytes.indexOf("moov") > 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"), "时长和索引必须位于文件头");
    assert.ok(prepared.durationSeconds >= 5.5 && prepared.durationSeconds < 8);
    const decoded = await captureFfmpeg(["-v", "error", "-i", prepared.filePath, "-f", "null", "-"]);
    assert.equal(decoded.code, 0, decoded.detail);
    assert.equal(decoded.detail.trim(), "");
    await gateway.start();
    const token = gateway.register(prepared);
    const url = gateway.getUrl(token, "127.0.0.1");
    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(Number(head.headers.get("content-length")), bytes.length);
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    for (const range of [`bytes=0-63`, `bytes=${bytes.length - 64}-`]) {
      const response = await fetch(url, { headers: { Range: range } });
      assert.equal(response.status, 206);
      assert.equal((await response.arrayBuffer()).byteLength, 64);
    }
    gateway.revoke(token.id);
    await prepared.stop();
    await assert.rejects(stat(prepared.filePath), { code: "ENOENT" });
  } finally {
    await gateway.close();
    await stream.close();
    await rm(directory, { recursive: true, force: true });
  }
});

/** 保留 ffmpeg 的完整错误输出：解码检查要靠它判断码流有没有坏。 */
const captureFfmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-4000); });
  child.once("error", reject);
  child.once("close", (code) => resolve({ code, detail }));
});

const probeJson = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffprobe", args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  child.stdout?.on("data", (chunk) => { stdout = `${stdout}${chunk}`; });
  child.once("error", reject);
  child.once("close", (code) => (code === 0 ? resolve(JSON.parse(stdout || "{}")) : reject(new Error(`ffprobe exited with ${code}`))));
});

const cut = (filePath, startTime, endTime) => ({ videoId: `root:${path.basename(filePath)}`, filePath, startTime, endTime });

const sourceArgs = (output, frequency, codec) => [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=6",
  "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=6`,
  ...(codec === "mpeg4" ? ["-c:v", "mpeg4", "-q:v", "5"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "20"]),
  "-c:a", "aac", "-shortest", output,
];

/** 两个 6 秒素材各取 0–3 秒：拼起来应该是一条 6 秒、单次供给的 MPEG-TS。 */
test("continuous idle stream feeds one MPEG-TS covering every segment", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-cont-"));
  const first = path.join(directory, "one.mp4");
  const second = path.join(directory, "two.mp4");
  try {
    await runFfmpeg(sourceArgs(first, 440, "h264"));
    await runFfmpeg(sourceArgs(second, 660, "h264"));
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    t.skip(`本机 ffmpeg 无法生成测试素材：${error.message}`);
    return;
  }
  const stream = createContinuousCastStream({ segmentCacheRoot: path.join(directory, "segments"), readyTimeoutMs: 30000 });
  try {
    await stream.plan([cut(first, 0, 3), cut(second, 0, 3)]);
    assert.equal((await stream.waitForSegment(0)).ok, true, "第一段要能切出来");
    assert.equal((await stream.waitForSegment(1)).ok, true, "第二段要能切出来");
    const started = await stream.run({ index: 0 });
    assert.ok(started.stream, "应起一条连续流");
    const chunks = [];
    for await (const chunk of started.stream) chunks.push(chunk);
    const output = Buffer.concat(chunks);
    assert.ok(output.length > 5000, `应产出可播放的码流，实际 ${output.length} 字节`);
    assert.equal(output[0], 0x47, "MPEG-TS 应以同步字节开头");
    const syncCount = output.reduce((count, byte) => count + (byte === 0x47 ? 1 : 0), 0);
    assert.ok(syncCount > 20, `应当有 TS 包结构，实际同步字节 ${syncCount}`);
    await started.stop();
  } finally {
    await stream.close();
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * 队列里混进电视解不了的编码（HEVC / mpeg4 / 非 AAC 音轨）时，绝不能靠 `-c copy`
 * 硬塞进同一条 TS：concat 解复用器会按第一段的 H.264 解释它，整条流都会坏掉
 * （实测表现为 missing picture in access unit，电视端位置直接停住）。
 * 切段时要先把不兼容段转成 H.264 + AAC，拼出来的流必须能干净解码。
 */
test("transcodes a segment the TV cannot decode so one TS never mixes codecs", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-codec-"));
  const plain = path.join(directory, "plain.mp4");
  const legacy = path.join(directory, "legacy.mp4");
  try {
    await runFfmpeg(sourceArgs(plain, 440, "h264"));
    await runFfmpeg(sourceArgs(legacy, 660, "mpeg4"));
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    t.skip(`本机 ffmpeg 无法生成测试素材：${error.message}`);
    return;
  }
  const stream = createContinuousCastStream({ segmentCacheRoot: path.join(directory, "segments"), readyTimeoutMs: 60000 });
  try {
    await stream.plan([cut(plain, 0, 3), cut(legacy, 0, 3), cut(plain, 3, 6)]);
    for (const index of [0, 1, 2]) assert.equal((await stream.waitForSegment(index)).ok, true, `第 ${index + 1} 段要能切出来`);
    assert.equal(stream.status()[0].mode, "copy", "H.264 段保持直接切片");
    assert.equal(stream.status()[1].mode, "transcode", "mpeg4 段必须转码");
    assert.match(stream.status()[1].detail, /已转码/);

    const started = await stream.run({ index: 0 });
    const chunks = [];
    for await (const chunk of started.stream) chunks.push(chunk);
    await started.stop();
    const outputPath = path.join(directory, "mixed.ts");
    await writeFile(outputPath, Buffer.concat(chunks));

    const probe = await probeJson(["-v", "error", "-print_format", "json", "-show_streams", outputPath]);
    const video = probe.streams.find((item) => item.codec_type === "video");
    assert.equal(video.codec_name, "h264", "一条流里只能出现一种视频编码");
    const decoded = await captureFfmpeg(["-v", "error", "-i", outputPath, "-f", "null", "-"]);
    assert.equal(decoded.code, 0);
    assert.equal(decoded.detail.trim(), "", `拼出来的流不该有解码错误：${decoded.detail}`);
  } finally {
    await stream.close();
    await rm(directory, { recursive: true, force: true });
  }
});
