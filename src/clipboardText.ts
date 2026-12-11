/**
 * 读取浏览器剪贴板。
 *
 * 剪贴板属于**点击按钮的客户端**，不是服务端：服务端读 `Get-Clipboard` 会让局域网里
 * 另一台设备也能读到跑服务这台机器的剪贴板。这里只做平台调用与统一的失败文案，
 * 具体是磁力链接还是番号由调用方决定。
 */
export async function readClipboardText(manualHint: string): Promise<string> {
  const clipboard = typeof navigator === "undefined" ? null : navigator.clipboard;
  if (!clipboard?.readText) {
    throw new Error(`这个浏览器不支持读取剪贴板。${manualHint}`);
  }
  try {
    return await clipboard.readText();
  } catch {
    throw new Error(`浏览器不允许读取剪贴板。${manualHint}`);
  }
}

/**
 * 写入剪贴板，返回是否成功（失败由调用方就地提示，不抛异常）。
 *
 * 局域网里用 `http://192.168.x.x` 打开页面时不是安全上下文，`navigator.clipboard`
 * 整个不可用或直接拒绝；这时退回临时 textarea + execCommand 这条老路，
 * 它是这类地址下唯一还能复制成功的方式。
 */
export async function writeClipboardText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === "undefined" ? null : navigator.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // 非安全上下文/没给权限：继续走下面的兜底。
    }
  }
  return writeClipboardTextBySelection(text);
}

function writeClipboardTextBySelection(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
