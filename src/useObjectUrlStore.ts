import { useCallback, useMemo, useRef, useState } from "react";

/**
 * 一张"对象 URL 表"的唯一真相（审计文档 E-4）。
 *
 * 以前 App 同时维护 `photoObjectUrlsRef`（给回调读最新值）与 `photoObjectUrls` state（给渲染用），
 * 每个写入点都得记得"两个都写"：`ref.current = next; setState(next);`。
 * 漏掉一半就会出现"界面还在用已释放的 URL"或"释放了却还挂在表里"这类难查的问题。
 *
 * 现在只需要一个 `apply()`：ref 与 state 一起更新，读的时候按场景选 `read()`（回调/effect 用，
 * 永远最新）或 `urls`（渲染用，当前提交的值）。
 */
export function useObjectUrlStore() {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const urlsRef = useRef<Record<string, string>>({});

  const apply = useCallback((next: Record<string, string>) => {
    urlsRef.current = next;
    setUrls(next);
  }, []);

  // read 必须是**稳定**引用：它会进 effect 的依赖数组，每次写入都换身份的话，
  // 依赖它的清理函数会在每次 URL 表变化时重跑（"卸载时释放全部 URL"那种 effect
  // 就会变成"每次变化都释放全部"，画面直接崩）。
  const read = useCallback(() => urlsRef.current, []);

  return useMemo(() => ({
    /** 渲染用：当前提交的值。 */
    urls,
    /** 回调 / effect 用：永远是最新写入的值（渲染期不要读它）。 */
    read,
    /** 唯一写入口。 */
    apply,
  }), [apply, read, urls]);
}

export type ObjectUrlStore = ReturnType<typeof useObjectUrlStore>;
