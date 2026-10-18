import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { importTsModule } from "./importTsModule.mjs";

const insights = await importTsModule(new URL("../src/watchActivityInsights.ts", import.meta.url));
const calendarSource = await readFile(new URL("../src/WatchActivityCalendar.tsx", import.meta.url), "utf8");

function createDays(startDate, count) {
  const start = new Date(`${startDate}T00:00:00`);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() + index);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return {
      date: key,
      watchedSeconds: index % 3 === 0 ? 0 : 60,
      playCount: index % 2,
      completedCount: 0,
      emissionCount: 0,
      videoIds: index % 3 === 0 ? [] : [`video-${index}`],
    };
  });
}

test("folds a 365-day range into Monday-first weeks with padded ends", () => {
  const heatmap = insights.buildWatchActivityHeatmap(createDays("2026-01-01", 365));

  assert.equal(heatmap.weeks.length, 53);
  assert.deepEqual(heatmap.weeks[0].days.slice(0, 3), [null, null, null]);
  assert.equal(heatmap.weeks[0].days[3].date, "2026-01-01");
  assert.equal(heatmap.weeks[0].days.length, 7);
  assert.equal(heatmap.weeks.at(-1).days.length, 7);
  assert.equal(heatmap.weeks.at(-1).days[3].date, "2026-12-31");
  assert.equal(heatmap.weeks.at(-1).days[4], null);
});

test("places month labels on the week where each month starts", () => {
  const heatmap = insights.buildWatchActivityHeatmap(createDays("2026-01-01", 365));

  assert.equal(heatmap.monthLabels[0].label, "1月");
  assert.equal(heatmap.monthLabels[0].weekIndex, 0);
  assert.equal(heatmap.monthLabels.at(-1).label, "12月");
  assert.equal(new Set(heatmap.monthLabels.map((label) => label.label)).size, heatmap.monthLabels.length);

  const columns = heatmap.monthLabels.map((label) => label.weekIndex);
  assert.deepEqual(columns, [...columns].sort((a, b) => a - b));
});

test("drops a too-narrow leading month label instead of overlapping the next one", () => {
  const heatmap = insights.buildWatchActivityHeatmap(createDays("2025-10-19", 365));
  const columns = heatmap.monthLabels.map((label) => label.weekIndex);

  assert.ok(columns.length > 0);
  columns.forEach((column, index) => {
    if (index > 0) assert.ok(column - columns[index - 1] >= 3);
  });
});

test("returns an empty heatmap for no days", () => {
  assert.deepEqual(insights.buildWatchActivityHeatmap([]), { weeks: [], monthLabels: [] });
});

test("keeps one grid column per week so the year stays a 53 × 7 grid", () => {
  assert.match(calendarSource, /gridTemplateColumns:\s*`repeat\(\$\{heatmap\.weeks\.length\}/);
  assert.match(calendarSource, /aspectRatio:\s*`\$\{heatmap\.weeks\.length\} \/ 7`/);
});
