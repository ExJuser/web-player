import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 后台任务行里"动作行不会把卡片撑破"的接线契约。
 *
 * 侧边栏的这张卡片只有两三百像素宽，而 .secondary-button 是 min-width: 92px + white-space: nowrap。
 * 排队中的马赛克修复行有三个常驻按钮（查看详情 / 置顶 / 取消任务），一旦动作行不换行，
 * 它就是 3×92px + 间距的 min-content 宽度——把整行（连标题行的「排队中」徽标）顶到卡片边界外面。
 * 这类回归靠类型检查和逻辑测试都看不出来，只能锁住源码接线。
 */
const readSource = async (relativePath) =>
  (await readFile(new URL(`../${relativePath}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

const cardSource = await readSource("src/BackgroundTasksCard.tsx");
const styles = await readSource("src/styles.css");

test("任务行的每个动作行都带能换行的 media-download-actions", () => {
  const actionGroups = cardSource.match(/<div className="dialog-actions[^"]*"/g) ?? [];
  assert.ok(actionGroups.length >= 4, "应能定位后台任务卡片里的动作行");
  for (const group of actionGroups) {
    assert.match(group, /media-download-actions/, `动作行缺少换行类，窄卡片下会横向溢出：${group}`);
  }
});

test("任务行子项不许把行宽顶出卡片", () => {
  assert.match(styles, /\.media-download-row > \* \{[^}]*min-width: 0;/);
  assert.match(styles, /\.media-download-actions \{[^}]*flex-wrap: wrap;/);
});
