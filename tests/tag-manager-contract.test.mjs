import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * 标签删除（软删除）与重命名的接线契约。
 * 这些点靠类型检查看不出来，但一旦被人改回去就会静默失效：
 * 过滤只挂在一个地方（effectiveVideoTags），删掉一行就会让已删除标签重新出现在全站。
 */
const readSource = async (relativePath) =>
  (await readFile(new URL(`../${relativePath}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

const appSource = await readSource("src/App.tsx");
const managerSource = await readSource("src/useVideoTagManager.ts");
const styles = await readSource("src/styles.css");

test("影片标签统一按隐藏清单过滤后再合并系统标签", () => {
  assert.match(appSource, /const visibleVideoTags = useMemo\(\s*\n\s*\(\) => filterHiddenVideoTags\(videoTags, hiddenVideoTagKeys\),/);
  assert.match(appSource, /mergeVideoTagStores\(visibleVideoTags, systemVideoTags\)/);
  assert.doesNotMatch(appSource, /mergeVideoTagStores\(videoTags, systemVideoTags\)/, "展示口径不能再直接合并原始标签");
});

test("所有标签展示入口都收到隐藏清单", () => {
  assert.match(appSource, /hiddenTagKeys=\{hiddenVideoTagKeys\}/);
  // TagDialog 与刷片页各一处
  assert.equal(appSource.match(/hiddenTagKeys=\{hiddenVideoTagKeys\}/g)?.length, 2);
  assert.match(
    appSource,
    /useIdleChannelController\(isIdleVisible && !castController\.isActive, homeMediaMode, showHomeView, shortcuts, hiddenVideoTagKeys\)/,
  );
});

test("删除标签只写隐藏清单，不碰影片标签数据", () => {
  const persistStart = managerSource.indexOf("const persistHiddenTags = useCallback(");
  const persistEnd = managerSource.indexOf("const renameTag = useCallback(", persistStart);
  assert.ok(persistStart >= 0 && persistEnd > persistStart, "应能定位 persistHiddenTags 实现");
  const persistBody = managerSource.slice(persistStart, persistEnd);
  assert.match(persistBody, /saveCurrentPlayerDataStore\(\{ preferences: nextPreferences \}\)/);
  assert.doesNotMatch(persistBody, /videoTags/, "隐藏标签不能写 videoTags：删除是软删除");
});

test("重命名同时写回影片标签与偏好（最近使用标签跟着改名）", () => {
  assert.match(managerSource, /saveCurrentPlayerDataStore\(\{ videoTags: renamed\.videoTags, preferences: nextPreferences \}\)/);
  assert.match(managerSource, /renameRecentVideoTags\(playerPreferencesRef\.current\.recentVideoTags, entry\.key, renamed\.nextLabel\)/);
});

test("标签管理弹窗有深浅色都能用的样式", () => {
  for (const selector of [".tag-manager-dialog", ".tag-manager-confirm", ".home-tag-stats-manage", ".tag-editor-chip.is-hidden-tag"]) {
    assert.ok(styles.includes(`${selector} {`), `缺少样式规则：${selector}`);
  }
  // 颜色走语义 token（tokens.css 里同时定义深色与浅色），不写死颜色。
  const dialogRule = styles.match(/\.tag-manager-dialog \{(?<body>[^}]+)\}/);
  assert.ok(dialogRule?.groups?.body, "缺少样式规则：.tag-manager-dialog");
  assert.match(dialogRule.groups.body, /background: var\(--color-overlay\);/);
  assert.doesNotMatch(dialogRule.groups.body, /#[0-9a-fA-F]{3,8}\b/);
});
