// 启动服务器前的端口自检（dev server 与打包后的独立 exe 共用）。
//
// 背景：Windows 上别的程序只绑了 `127.0.0.1:<port>` 时，vite 仍能"成功"绑 `0.0.0.0:<port>`，
// 于是它打印的 Local 链接（127.0.0.1）会被那个程序接走。表现是"打开首页显示别的程序的报错"，
// 例如某个程序占着 3001 时首页显示 `426 Upgrade Required`，而 vite 控制台一切正常。
//
// 探测方式必须是**先 connect 再判断**，不能用"试绑一次端口"：Windows 上 SO_REUSEADDR 的语义
// 让第二个 bind 常常也能成功（这也是 0.0.0.0 与 127.0.0.1 能同时监听同一端口的原因），
// 试绑会得出"端口空闲"的错误结论（本地实测：另一个实例已监听 3001 时仍能绑上 127.0.0.1:3001）。
// 连接被接受就说明有人在听；连不上（ECONNREFUSED）才是空闲。
//
// 确认有占用者后再补一次 HTTP 探测：能识别出"就是本项目"（避免把重复启动说成别人占用），
// 也能把占用者的状态码写进报错里，省得下次又对着一个看不懂的页面猜。
import http from "node:http";
import net from "node:net";

function probeTcp(port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(state);
    };
    socket.setTimeout(timeoutMs, () => finish("unknown"));
    socket.once("connect", () => finish("in-use"));
    socket.once("error", (error) => finish(error?.code === "ECONNREFUSED" ? "free" : "unknown"));
  });
}

function probeHttpIdentity(port, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = http.get(
      {
        host: "127.0.0.1",
        port,
        path: "/",
        timeout: timeoutMs,
        headers: { host: `127.0.0.1:${port}` },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          if (body.length < 8192) body += chunk;
        });
        response.on("end", () => {
          finish({
            httpStatus: response.statusCode ?? 0,
            isThisProject: /<title>\s*Web Player\s*<\/title>/i.test(body),
          });
        });
        response.on("error", () => finish({ httpStatus: response.statusCode ?? 0, isThisProject: false }));
      },
    );
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", () => finish({ httpStatus: 0, isThisProject: false }));
  });
}

/**
 * 检查 `127.0.0.1:<port>` 能否由本项目监听。
 * 返回 `{ status: "free" }` 或
 * `{ status: "in-use", httpStatus, isThisProject }`（httpStatus 为 0 表示占用者没按 HTTP 应答）。
 */
export async function probeLoopbackPort(port, { timeoutMs = 1500 } = {}) {
  const state = await probeTcp(port, timeoutMs);
  if (state !== "in-use") return { status: "free" };

  const identity = await probeHttpIdentity(port, timeoutMs);
  return { status: "in-use", httpStatus: identity.httpStatus, isThisProject: identity.isThisProject };
}

export function formatPortConflictMessage({ port, httpStatus = 0, isThisProject = false } = {}) {
  const url = `http://127.0.0.1:${port}`;
  const lines = [];

  if (isThisProject) {
    lines.push(`[端口冲突] ${url} 上已经有一个本项目实例在运行。`);
    lines.push("          先关掉那个实例（或它所在的终端窗口）再启动，否则本机链接会连到旧实例。");
    return lines.join("\n");
  }

  const detail = httpStatus > 0 ? `，占用者返回 HTTP ${httpStatus}` : "";
  lines.push(`[端口冲突] ${url} 已被其他程序占用${detail}。`);
  lines.push("          浏览器打开这个地址会显示那个程序的内容，而不是本项目（例如显示 “Upgrade Required”）。");
  lines.push("          处理方式：关掉占用该端口的程序后重试；或改 config/app.json 的 server.port（例如 3010）后重试。");
  return lines.join("\n");
}
