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
