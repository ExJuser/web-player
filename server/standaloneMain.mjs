// 独立 exe 的入口。不要在这里使用顶层 await：SEA 的入口会被 esbuild 打成 CJS，
// CJS 不支持 top-level await。
import { runStandalone } from "./standaloneServer.mjs";

// 双击 exe 时控制台窗口由系统创建，进程一退出窗口就消失；启动失败（端口被占、
// 配置损坏）必须让用户看到原因，所以在交互式终端里等一次回车。
function pauseBeforeExit() {
  if (!process.stdin.isTTY) return Promise.resolve();
  return new Promise((resolve) => {
    process.stdout.write("\n按回车键关闭窗口…");
    process.stdin.resume();
    process.stdin.once("data", () => {
      process.stdin.pause();
      resolve();
    });
  });
}

runStandalone()
  .then(async (result) => {
    if (typeof result !== "number") return;
    if (result !== 0) await pauseBeforeExit();
    process.exitCode = result;
  })
  .catch(async (error) => {
    console.error("[standalone] 未处理的启动错误：", error);
    await pauseBeforeExit();
    process.exitCode = 1;
  });
