import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const dialogSource = fs.readFileSync(new URL("../src/RenameVideoDialog.tsx", import.meta.url), "utf8");

test("重命名影片支持回车快速确认", () => {
  // 对话框本身就是表单，输入框里的回车会走隐式提交；提交按钮必须是 submit。
  assert.match(dialogSource, /<ModalDialog[\s\S]*?as="form"/);
  assert.match(
    dialogSource,
    /onSubmit: \(event\) => \{\s*event\.preventDefault\(\);\s*if \(isComposingRef\.current \|\| isPending\) return;\s*onConfirm\(\);\s*\}/,
  );
  assert.match(dialogSource, /className="primary-button" type="submit"/);
});

test("输入法组词中的回车不提交，提交中也不重复触发", () => {
  assert.match(dialogSource, /onCompositionStart=\{\(\) => \{ isComposingRef\.current = true; \}\}/);
  assert.match(dialogSource, /onCompositionEnd=\{\(\) => \{ isComposingRef\.current = false; \}\}/);
  // 取消与关闭不能是 submit，否则回车/点击会绕过各自的意图。
  assert.match(dialogSource, /className="secondary-button" type="button"/);
  assert.match(dialogSource, /className="dialog-close" type="button"/);
});
