import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const stylesSource = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

/**
 * 待归档卡的 `article` 里有两个并列的 `button`：32px 的选择热区和整卡宽的主按钮。
 * `.actor-video-card > button`（0,1,1）比 `.actor-unresolved-select`（0,1,0）更具体，
 * 会把选择热区撑成整卡宽、32px 高的透明条；它身上的 backdrop-filter: blur(6px)
 * 于是把标题和封面顶部糊成一条"马赛克"（而且整条热区都成了选择按钮）。
 * 所有作用于卡片主按钮的规则都必须排除选择热区。
 */
test("卡片主按钮的通用规则不能命中 32px 选择热区", () => {
  for (const selector of [
    ".actor-video-card > button:not(.actor-unresolved-select)",
    ".actor-archive .actor-video-card > button:not(.actor-unresolved-select)",
    ".actor-archive .actor-unresolved-card > button:not(.actor-unresolved-select)",
  ]) {
    assert.ok(stylesSource.includes(selector), `styles.css 缺少 ${selector}`);
  }

  assert.doesNotMatch(stylesSource, /\.actor-video-card > button\s*\{/, "主按钮规则漏掉了 :not(.actor-unresolved-select)");
  assert.doesNotMatch(
    stylesSource,
    /\.actor-archive \.actor-unresolved-card > button\s*\{/,
    "待归档主按钮规则漏掉了 :not(.actor-unresolved-select)",
  );
});

test("选择热区自己保持 32px 绝对定位方块", () => {
  const rule = stylesSource.match(/\.actor-unresolved-select\s*\{([^}]*)\}/s)?.[1] ?? "";
  assert.match(rule, /position:\s*absolute;/, "选择热区必须脱离主按钮的网格流");
  assert.match(rule, /width:\s*32px;/, "热区宽度不能被主按钮的 width: 100% 覆盖");
  assert.match(rule, /height:\s*32px;/);
});
