import assert from "node:assert/strict";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const { describePictureInPictureTaskRow, pictureInPictureTaskId } = await importTsModule(
  new URL("../src/backgroundPictureInPictureTask.ts", import.meta.url),
);
const { countBackgroundTasks, hasBackgroundTasksCardContent } = await importTsModule(
  new URL("../src/backgroundTasksSummary.ts", import.meta.url),
);

const formatTime = (seconds) => `${Math.round(seconds)}s`;

test("picture-in-picture row reports playing, paused and finished states separately", () => {
  const playing = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: true,
    currentTime: 60,
    duration: 120,
    formatTime,
  });
  assert.equal(playing.id, pictureInPictureTaskId);
  assert.equal(playing.title, "第 03 集");
  assert.equal(playing.kindLabel, "画中画");
  assert.equal(playing.statusText, "正在画中画播放");
  assert.equal(playing.percent, 50);
  assert.match(playing.meta, /画中画 · 浏览器小窗/);
  assert.match(playing.meta, /60s \/ 120s/);

  const paused = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: false,
    currentTime: 60,
    duration: 120,
    formatTime,
  });
  assert.equal(paused.statusText, "画中画已暂停");
  assert.equal(paused.percent, 50, "暂停不是没进度");

  // 小窗停在片尾不能还报"正在播放"或"已暂停"。
  const ended = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: false,
    currentTime: 120,
    duration: 120,
    formatTime,
  });
  assert.equal(ended.statusText, "画中画已播放结束");
  assert.equal(ended.percent, 100);
  assert.match(ended.meta, /画面停在片尾/);

  // 最小化藏的是画面，不是播放状态：还在出声时不能报"已暂停"。
  const minimizedPlaying = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: true,
    isMinimized: true,
    currentTime: 60,
    duration: 120,
    formatTime,
    mode: "document",
  });
  assert.equal(minimizedPlaying.statusText, "画中画已最小化，音频继续");
  assert.match(minimizedPlaying.meta, /小窗已最小化/);
  assert.match(minimizedPlaying.meta, /60s \/ 120s/);

  const minimizedPaused = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: false,
    isMinimized: true,
    currentTime: 60,
    duration: 120,
    formatTime,
    mode: "document",
  });
  assert.equal(minimizedPaused.statusText, "画中画已最小化，已暂停");
  // 播完仍以"已播放结束"为准：不能因为窗口最小化就把结束状态盖掉。
  const minimizedEnded = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: false,
    isMinimized: true,
    currentTime: 120,
    duration: 120,
    formatTime,
    mode: "document",
  });
  assert.equal(minimizedEnded.statusText, "画中画已播放结束");
  assert.match(minimizedEnded.meta, /小窗已最小化/);
});

test("picture-in-picture row avoids fake numbers when duration is unknown", () => {
  const unknown = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: true,
    currentTime: 42,
    duration: 0,
    formatTime,
  });
  assert.equal(unknown.percent, null, "时长未知时不给假进度");
  assert.doesNotMatch(unknown.meta, /42s/, "时长未知时不报时间");

  const broken = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: true,
    currentTime: Number.NaN,
    duration: Number.NaN,
    formatTime,
  });
  assert.equal(broken.percent, null);
  assert.equal(broken.statusText, "正在画中画播放");

  const outOfRange = describePictureInPictureTaskRow({
    videoName: "第 03 集",
    isPlaying: true,
    currentTime: 300,
    duration: 120,
    formatTime,
  });
  assert.equal(outOfRange.percent, 100, "进度上限不越界");
});

test("picture-in-picture row falls back to a generic title", () => {
  const row = describePictureInPictureTaskRow({
    videoName: "   ",
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    formatTime,
  });
  assert.equal(row.title, "当前影片");
});

function presence(overrides = {}) {
  return {
    castSession: null,
    detachedCastSessions: [],
    castSessionsNotice: "",
    tasks: [],
    compatibleMediaTask: null,
    mediaScan: null,
    duplicateDetection: null,
    recommendationAnalysis: null,
    pictureInPicture: null,
    downloads: [],
    downloadMonitorStatus: "ready",
    ...overrides,
  };
}

test("background task count is the same number the three consumers show", () => {
  assert.equal(countBackgroundTasks(presence()), 0);
  // 只有画中画在跑时入口必须显示（1），否则会出现"入口 0、点开一行"。
  assert.equal(countBackgroundTasks(presence({ pictureInPicture: { videoName: "第 03 集" } })), 1);
  assert.equal(countBackgroundTasks(presence({
    pictureInPicture: { videoName: "第 03 集" },
    castSession: { id: "cast-a" },
    detachedCastSessions: [{ id: "cast-b" }, { id: "cast-c" }],
    downloads: [{ id: "download-a" }],
    mediaScan: { percent: 10 },
    duplicateDetection: { progress: 1 },
    recommendationAnalysis: { analyzing: true },
    compatibleMediaTask: { videoName: "兼容版" },
  })), 9);
  // 队列里每一行都算一行：在跑的一个 + 排队的两个 = 3，入口数字必须与卡片行数一致。
  assert.equal(countBackgroundTasks(presence({
    tasks: [{ id: "task-running" }, { id: "task-queued-a" }, { id: "task-queued-b" }],
  })), 3);
});

test("background task card shows itself for picture-in-picture and for download errors", () => {
  assert.equal(hasBackgroundTasksCardContent(presence()), false);
  assert.equal(hasBackgroundTasksCardContent(presence({ pictureInPicture: { videoName: "第 03 集" } })), true);
  assert.equal(hasBackgroundTasksCardContent(presence({ castSessionsNotice: "投屏清单读取失败" })), true);
  assert.equal(hasBackgroundTasksCardContent(presence({ downloadMonitorStatus: "error" })), true);
  assert.equal(hasBackgroundTasksCardContent(presence({ downloadMonitorStatus: "unavailable" })), true);
  assert.equal(hasBackgroundTasksCardContent(presence({ downloadMonitorStatus: "idle" })), false);
});
