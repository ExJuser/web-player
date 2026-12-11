import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { saveVideoSubtitle } from "../server/mediaRoots.mjs";
import {
  computeXunleiCid,
  decodeSubtitleBytes,
  downloadOnlineSubtitleContent,
  isAllowedSubtitleDownloadUrl,
  isValidSubtitleContent,
  searchOnlineSubtitles,
} from "../server/onlineSubtitleService.mjs";

test("isAllowedSubtitleDownloadUrl 仅放行已接入字幕源域名并拦截内网地址", () => {
  assert.equal(isAllowedSubtitleDownloadUrl("https://subtitle.v.geilijiasu.com/27/1E/abc.srt"), true);
  assert.equal(isAllowedSubtitleDownloadUrl("https://www.subtitlecat.com/subs/123/SONE-100-zh-CN.srt"), true);
  assert.equal(isAllowedSubtitleDownloadUrl("http://127.0.0.1:3001/api/local-config"), false);
  assert.equal(isAllowedSubtitleDownloadUrl("https://example.com/sub.srt"), false);
  assert.equal(isAllowedSubtitleDownloadUrl("file:///C:/secret.txt"), false);
});

test("searchOnlineSubtitles 并发聚合多源、按语言与时长差排序，且单源失败不阻断结果", async () => {
  const mockFetch = async (url) => {
    if (String(url).includes("api-shoulei-ssl.xunlei.com")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 0,
          data: [
            {
              cid: "far",
              url: "https://subtitle.v.geilijiasu.com/a/far.srt",
              ext: "srt",
              name: "SONE-100_cut.srt",
              duration: 3600_000,
              languages: ["简体"],
            },
            {
              cid: "close",
              url: "https://subtitle.v.geilijiasu.com/a/close.srt",
              ext: "srt",
              name: "SONE-100.srt",
              duration: 7205_000,
              languages: ["简体"],
            },
          ],
        }),
      };
    }
    const err = new Error("fetch failed");
    err.cause = { code: "ECONNRESET" };
    throw err;
  };

  const result = await searchOnlineSubtitles({
    query: "SONE-100",
    videoDurationSeconds: 7200,
    fetchImpl: mockFetch,
  });

  assert.equal(result.query, "SONE-100");
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].id, "xunlei:close");
  assert.equal(result.results[0].durationDiffSeconds, 5);
  assert.equal(result.providerStatuses.find((s) => s.provider === "xunlei")?.ok, true);
  assert.equal(result.providerStatuses.find((s) => s.provider === "subtitlecat")?.ok, false);
  assert.equal(result.fallbackLinks.length, 1);
});

test("decodeSubtitleBytes 支持 UTF-8 BOM 与 UTF-16LE，isValidSubtitleContent 拒绝 HTML 页面", () => {
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n你好\n", "utf8")]);
  assert.equal(decodeSubtitleBytes(utf8Bom).startsWith("1\n"), true);

  const utf16Le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n测试\n", "utf16le")]);
  assert.match(decodeSubtitleBytes(utf16Le), /测试/);

  assert.equal(isValidSubtitleContent("1\n00:00:01,000 --> 00:00:02,000\n你好"), true);
  assert.equal(isValidSubtitleContent("[Script Info]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,你好"), true);
  assert.equal(isValidSubtitleContent("<!DOCTYPE html><html><body>Just a moment...</body></html>"), false);
});

test("downloadOnlineSubtitleContent 下载有效字幕并支持可选繁转简", async () => {
  const srt = "1\r\n00:00:01,000 --> 00:00:03,000\r\n這是一段繁體字幕測試\r\n";
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => String(Buffer.byteLength(srt, "utf8")) },
    arrayBuffer: async () => Buffer.from(srt, "utf8"),
  });

  const result = await downloadOnlineSubtitleContent({
    downloadUrl: "https://subtitle.v.geilijiasu.com/27/1E/test.srt",
    format: "srt",
    convertToSimplified: true,
    fetchImpl: mockFetch,
  });

  assert.equal(result.format, "srt");
  assert.match(result.content, /这是一段繁体字幕测试/);
});

test("saveVideoSubtitle 保存为同主干字幕、拒绝静默覆盖并支持显式覆盖", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "lwp-online-sub-"));
  try {
    const videoFile = path.join(tempRoot, "SONE-100.mp4");
    await writeFile(videoFile, "video-bytes");
    const config = {
      media: {
        roots: [{ id: "root-1", label: "Test", path: tempRoot, source: "local" }],
      },
    };

    const first = await saveVideoSubtitle(config, {
      rootId: "root-1",
      relativePath: "SONE-100.mp4",
      format: "srt",
      content: "1\n00:00:01,000 --> 00:00:02,000\n第一版\n",
      overwrite: false,
    });
    assert.equal(first.status, "saved");
    assert.equal(first.subtitle.name, "SONE-100.srt");
    assert.equal(first.subtitle.relativePath, "SONE-100.srt");
    assert.equal(await readFile(path.join(tempRoot, "SONE-100.srt"), "utf8"), "1\n00:00:01,000 --> 00:00:02,000\n第一版\n");

    const conflict = await saveVideoSubtitle(config, {
      rootId: "root-1",
      relativePath: "SONE-100.mp4",
      format: "srt",
      content: "1\n00:00:01,000 --> 00:00:02,000\n第二版\n",
      overwrite: false,
    });
    assert.equal(conflict.status, "exists");
    assert.equal(conflict.existingFileName, "SONE-100.srt");
    assert.match(await readFile(path.join(tempRoot, "SONE-100.srt"), "utf8"), /第一版/);

    const overwritten = await saveVideoSubtitle(config, {
      rootId: "root-1",
      relativePath: "SONE-100.mp4",
      format: "srt",
      content: "1\n00:00:01,000 --> 00:00:02,000\n第二版\n",
      overwrite: true,
    });
    assert.equal(overwritten.status, "saved");
    assert.match(await readFile(path.join(tempRoot, "SONE-100.srt"), "utf8"), /第二版/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("computeXunleiCid 对小文件和大文件均产出 40 位大写 SHA-1 特征码", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "lwp-cid-"));
  try {
    const smallFile = path.join(tempRoot, "small.mp4");
    await writeFile(smallFile, Buffer.from("hello-xunlei-cid"));
    const smallCid = await computeXunleiCid(smallFile);
    assert.match(smallCid, /^[0-9A-F]{40}$/u);

    const largeFile = path.join(tempRoot, "large.mp4");
    const largeBuffer = Buffer.alloc(100_000, 0x41);
    largeBuffer.write("MID", 33_333);
    largeBuffer.write("END", 99_990);
    await writeFile(largeFile, largeBuffer);
    const largeCid = await computeXunleiCid(largeFile);
    assert.match(largeCid, /^[0-9A-F]{40}$/u);
    assert.notEqual(largeCid, smallCid);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("searchOnlineSubtitles 传入 cid 时并发检索并将指纹精准匹配置顶", async () => {
  const requestedUrls = [];
  const mockFetch = async (url) => {
    const str = String(url);
    requestedUrls.push(str);
    if (str.includes("cid=ABCD1234")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 0,
          data: [
            {
              cid: "ABCD1234",
              url: "https://subtitle.v.geilijiasu.com/a/exact.srt",
              ext: "srt",
              name: "SONE-100-exact.srt",
              duration: 7200_000,
              languages: ["繁体"],
            },
          ],
        }),
      };
    }
    if (str.includes("api-shoulei-ssl.xunlei.com")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 0,
          data: [
            {
              cid: "OTHER999",
              url: "https://subtitle.v.geilijiasu.com/a/name-only.srt",
              ext: "srt",
              name: "SONE-100.srt",
              duration: 7200_000,
              languages: ["简体"],
            },
          ],
        }),
      };
    }
    return { ok: true, status: 200, text: async () => "<html></html>" };
  };

  const result = await searchOnlineSubtitles({
    query: "SONE-100",
    videoDurationSeconds: 7200,
    cid: "abcd1234",
    fetchImpl: mockFetch,
  });

  assert.equal(result.usedCid, true);
  assert.ok(requestedUrls.some((u) => u.includes("cid=ABCD1234")));
  assert.equal(result.results[0].id, "xunlei:ABCD1234");
  assert.equal(result.results[0].exactHashMatch, true);
  assert.equal(result.results[1].exactHashMatch, false);
});
