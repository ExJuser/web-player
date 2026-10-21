import { readClipboardText } from "./clipboardText";
import { createLocalApiHeaders } from "./localApiClient";
import type { MediaDownloadLibraryMatch } from "./mediaDownloadTypes";
import type { ThunderLinkKind } from "./thunderLinkCore.mjs";

export type ThunderLinkLaunchedItem = {
  displayName: string;
  /** info hash（磁力）或文件哈希（ed2k），与服务端去重口径一致。 */
  id: string;
  kind: ThunderLinkKind;
};

export type ThunderLinkFailedItem = ThunderLinkLaunchedItem & {
  code: string;
  error: string;
};

export type ThunderLinkLaunchSummary = {
  launched: ThunderLinkLaunchedItem[];
  failed: ThunderLinkFailedItem[];
  thunderDetected: boolean;
};

/**
 * 「这条链接要下的影片，媒体库里疑似已经有了」。
 *
 * 服务端在拉起迅雷**之前**用展示名查库，命中时返回这条记录；`libraryMatch` 与下载监测
 * 用到的是同一份结构（`server/downloadLibraryMatch.mjs`），所以展示也能复用同一套文案。
 * `sizeBytes` 只有 ed2k 有（链接自带体积），磁力为 null；`avid` 只在对上番号时非空。
 */
export type ThunderLinkDuplicate = {
  kind: ThunderLinkKind;
  id: string;
  displayName: string;
  sizeBytes: number | null;
  avid: string;
  libraryMatch: MediaDownloadLibraryMatch;
};

/**
 * 拉起结果分两种：真正交给迅雷的那一种，以及"被查重拦下、等用户确认"的那一种。
 *
 * 查重命中不是错误——它是用户点完按钮后必须做的一次选择，用异常表达会让控制器
 * 把"库里已有"和"迅雷没装/启动失败"混在同一个 catch 里。
 */
export type ThunderLinkLaunchResult =
  | { kind: "launched"; summary: ThunderLinkLaunchSummary }
  | { kind: "duplicates"; duplicates: ThunderLinkDuplicate[]; message: string };

/**
 * 读剪贴板放在浏览器侧：剪贴板属于**点击这个按钮的客户端**，不是服务端。
 * 服务端读 `Get-Clipboard` 会让局域网里另一台设备也能读到跑服务这台机器的剪贴板。
 * 浏览器拒绝/不支持时抛错，由控制器打开手动粘贴弹窗，给用户一条可走的路。
 */
export async function readClipboardTextForDownload(): Promise<string> {
  return readClipboardText("请把磁力或 ed2k 链接粘贴到下面的输入框。");
}

/**
 * 拉起迅雷。`allowDuplicates` 只能在用户看过查重提示后再传 true：
 * 服务端在它为 false（默认）时会先查库，命中就回 409 `LIBRARY_DUPLICATE`。
 */
export async function requestLaunchThunderLinks(
  links: string[],
  { allowDuplicates = false }: { allowDuplicates?: boolean } = {},
): Promise<ThunderLinkLaunchResult> {
  const body = JSON.stringify({ links, allowDuplicates });
  const response = await fetch("/api/thunder/links/open", {
    method: "POST",
    headers: createLocalApiHeaders("application/json", { body }),
    body,
  });
  if (response.status === 409) {
    const payload = await response.json().catch(() => null) as {
      error?: string;
      code?: string;
      duplicates?: ThunderLinkDuplicate[];
    } | null;
    if (payload?.code === "LIBRARY_DUPLICATE" && Array.isArray(payload.duplicates)) {
      return {
        kind: "duplicates",
        duplicates: payload.duplicates,
        message: payload.error || "媒体库里疑似已有这部影片。",
      };
    }
    throw new Error(payload?.error || response.statusText || "拉起迅雷失败。");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(payload?.error || response.statusText || "拉起迅雷失败。");
  }
  return { kind: "launched", summary: await response.json() as ThunderLinkLaunchSummary };
}
