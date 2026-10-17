import { readClipboardText } from "./clipboardText";
import { fetchLocalJson } from "./localApiClient";

export type ThunderMagnetLaunchedItem = {
  displayName: string;
  infoHash: string;
};

export type ThunderMagnetFailedItem = ThunderMagnetLaunchedItem & {
  code: string;
  error: string;
};

export type ThunderMagnetLaunchSummary = {
  launched: ThunderMagnetLaunchedItem[];
  failed: ThunderMagnetFailedItem[];
  thunderDetected: boolean;
};

/**
 * 读剪贴板放在浏览器侧：剪贴板属于**点击这个按钮的客户端**，不是服务端。
 * 服务端读 `Get-Clipboard` 会让局域网里另一台设备也能读到跑服务这台机器的剪贴板。
 * 浏览器拒绝/不支持时抛错，由控制器打开手动粘贴弹窗，给用户一条可走的路。
 */
export async function readClipboardTextForMagnet(): Promise<string> {
  return readClipboardText("请把磁力链接粘贴到下面的输入框。");
}

export async function requestLaunchThunderMagnets(links: string[]): Promise<ThunderMagnetLaunchSummary> {
  return fetchLocalJson<ThunderMagnetLaunchSummary>("/api/thunder/magnet/open", {
    method: "POST",
    body: JSON.stringify({ links }),
  });
}
