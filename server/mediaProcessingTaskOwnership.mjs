/**
 * 同一进程里的「影片处理任务队列所有者」交接。
 *
 * dev server 热重启（vite 配置或 `server/*.mjs` 变化）会在**同一个进程**里重建插件实例：
 * 旧实例的任务队列、定时器和 ffmpeg/lada-cli 子进程都还活着，而新实例的恢复逻辑会读到数据库里
 * "未完成"的任务、把它们标成"服务重启，上次任务已中断"——界面上于是同时出现"已中断"和
 * "其实还在写盘"（实测：马赛克修复显示已中断、进度 0%，而两路 lada-cli 正在把 output.tmp.mp4
 * 写到 7.9GB）。残留产物也因为 pid 还是活的，被清扫逻辑当成"别人的文件"永远留着。
 *
 * 模块级变量挡不住这件事：vite 重启会重新打包配置模块图，`server/*.mjs` 在新实例里是**另一份
 * 模块实例**，旧实例的状态新实例根本看不见。所以登记表挂在 `globalThis` 上——同一进程共享，
 * 新实例认领前先把上一个所有者收掉（杀子进程、停掉回写），数据库留在"上次没跑完"，
 * 交给恢复逻辑按 `interrupted` + 残留清扫收尾。
 */

/** 挂 `globalThis` 的键：用 Symbol.for 保证同一进程里跨模块实例拿到同一份登记。 */
export const mediaProcessingTaskOwnershipKey = Symbol.for("local-web-player.mediaProcessingTaskOwner");

/**
 * 认领任务队列所有权。
 *
 * `dispose` 必须是"收掉这个实例"的同步动作（返回 Promise 表示收尾还没完成，例如等子进程退出）；
 * 返回的 `previousSettled` 就是上一个所有者的收尾 Promise，调用方在清扫残留产物之前要 `await` 它，
 * 否则刚被 kill 的子进程还占着临时文件，清扫会把它们当成"仍在使用"跳过。
 */
export function claimMediaProcessingTaskOwnership({
  dispose,
  registry = globalThis,
  key = mediaProcessingTaskOwnershipKey,
} = {}) {
  const owner = typeof dispose === "function" ? dispose : () => undefined;
  const previous = registry?.[key];
  let previousSettled = Promise.resolve();
  if (typeof previous === "function" && previous !== owner) {
    previousSettled = Promise.resolve()
      .then(() => previous())
      .catch(() => undefined);
  }
  if (registry) registry[key] = owner;
  return {
    previousSettled,
    /** 只释放自己这一份：被新实例顶掉之后不该再清掉别人的登记。 */
    release() {
      if (registry?.[key] === owner) delete registry[key];
    },
  };
}
