import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createContinuousCastStream } from "../server/casting/castContinuousStream.mjs";

const runFfmpeg = (args) => new Promise((resolve, reject) => {
  const child = spawn("ffmpeg", args, { windowsHide: true, shell: false, stdio: ["ignore", "ignore", "pipe"] });
  let detail = "";
  child.stderr?.on("data", (chunk) => { detail = `${detail}${chunk}`.slice(-400); });
  child.once("error", reject);
  child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(detail || `ffmpeg exited with ${code}`))));
});

const cut = (filePath, startTime, endTime) => ({ videoId: `root:${path.basename(filePath)}`, filePath, startTime, endTime });

/** 两个 6 秒素材各取 0–3 秒：拼起来应该是一条 6 秒、单次供给的 MPEG-TS。 */
test("continuous idle stream feeds one MPEG-TS covering every segment", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "cast-cont-"));
  const first = path.join(directory, "one.mp4");
  const second = path.join(directory, "two.mp4");
  try {
    const source = (output, frequency) => [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10:duration=6",
      "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=6`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "20",
      "-c:a", "aac", "-shortest", output,
    ];
    await runFfmpeg(source(first, 440));
    await runFfmpeg(source(second, 660));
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
