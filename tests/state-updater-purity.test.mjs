import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * AGENTS「React 与异步状态」：**React state updater 必须保持纯函数**，不要在 updater 内
 * 修改 ref 或其他外部状态。
 *
 * 这条规则踩过真实的坑：updater 里顺手 `videosRef.current = nextVideos` 看起来"顺便同步了"，
 * 但 StrictMode 会把 updater 跑两遍，revokeObjectUrl 这类不可逆动作次数不受控；而 ref 的写入
 * 也可能发生在一个最终被丢弃的渲染里。审计文档 E-3 就是按这条规则整改的。
 *
 * 这个守卫按花括号配对切出每个函数式 updater 的函数体，再检查体里有没有外部副作用。
 * 只认这一小撮明确的动作（改 ref / 释放 objectURL），不试图做通用静态分析。
 */

const inspectedFiles = [
  "../src/App.tsx",
  "../src/useEmbeddedSubtitleController.ts",
  "../src/useManualSubtitleController.ts",
  "../src/useThumbnailQueueController.ts",
];

/** 去掉字符串、模板串与注释，避免里面的花括号/括号干扰配对。 */
function stripLiteralsAndComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => " ".repeat(match.length))
    .replace(/\/\/[^\n]*/g, (match) => " ".repeat(match.length))
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, (match) => " ".repeat(match.length))
    .replace(/"(?:\\[\s\S]|[^"\\])*"/g, (match) => " ".repeat(match.length))
    .replace(/'(?:\\[\s\S]|[^'\\])*'/g, (match) => " ".repeat(match.length));
}

/** 从 `setX(` 的 `(` 开始配对，返回这个调用的实参文本（即整个 updater 表达式）。 */
function findUpdaterArgument(source, openParenIndex) {
  let depth = 0;
  for (let index = openParenIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(openParenIndex + 1, index);
    }
  }
  return source.slice(openParenIndex + 1);
}

/**
 * 函数式 state updater 的形状：`(current) => ...` 或 `current => ...`。
 *
 * 必须有参数——`setTimeout(() => {...})` 也长成 `setXxx((` 的样子，靠这个参数判断把它排除掉
 * （drift check 时正是它把一堆 setTimeout 回调报成了"updater 里有副作用"）。
 */
const functionalUpdaterPattern = /^\s*(?:\(\s*\w+\s*\)|\w+)\s*=>/;

const sideEffectPatterns = [
  { pattern: /\.current\s*=/, label: "在 updater 里写 ref" },
  { pattern: /revokeObjectUrl\(/, label: "在 updater 里释放 objectURL" },
];

for (const relativePath of inspectedFiles) {
  test(`${relativePath} 的函数式 setState updater 里没有外部副作用`, async () => {
    const source = stripLiteralsAndComments(await readFile(new URL(relativePath, import.meta.url), "utf8"));
    const offenders = [];
    const updaterPattern = /(set[A-Z]\w*)\s*\(\s*\(/g;
    let match = updaterPattern.exec(source);
    while (match) {
      // 左括号要从函数名之后开始数：match[1] 是 setter 名，
      // 从 `((` 里第二个括号开始配对的话只会拿到参数表 `(current)`，整个守卫会静默失效。
      const openParenIndex = match.index + match[1].length;
      const argument = findUpdaterArgument(source, openParenIndex);
      if (functionalUpdaterPattern.test(argument)) {
        for (const { pattern, label } of sideEffectPatterns) {
          if (pattern.test(argument)) {
            offenders.push(`${label}：${argument.trim().slice(0, 90)}`);
          }
        }
      }
      match = updaterPattern.exec(source);
    }
    assert.deepEqual(offenders, [], `${relativePath} 的 updater 必须是纯函数`);
  });
}
