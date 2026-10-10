/**
 * 「让系统文件管理器定位这个文件」的客户端入口。
 *
 * 路径只有服务端拼得出来（browser 源媒体库的本机路径在服务端配置里），所以定位动作一律走后端：
 * 服务端按平台拉起 explorer / open / xdg-open（见 server/fileManagerReveal.mjs），
 * 网页这边只负责把 `rootId + relativePath` 递过去、把实际打开的目录拿回来。
 *
 * 播放器侧边播放列表的「打开所在文件夹」与库外文件清理页共用这一份：接口路径与请求形状
 * 只在这里出现一次，换个接口不用满仓库找调用点。
 */
import { fetchLocalJson } from "./localApiClient";

export type RevealedMediaPath = {
  /** 文件本身的完整磁盘路径（服务端解析出来的，页面只用于回执/排查）。 */
  absolutePath: string;
  /** 文件管理器**实际打开**的目录：Windows 打开的是所在文件夹，不能拿文件路径冒充它。 */
  directory: string;
};

export async function requestRevealMediaPath(rootId: string, relativePath: string): Promise<RevealedMediaPath> {
  const payload = await fetchLocalJson<{ absolutePath?: string; directory?: string }>("/api/media-roots/cleanup/reveal", {
    method: "POST",
    body: JSON.stringify({ rootId, relativePath }),
  });
  return {
    absolutePath: payload?.absolutePath ?? "",
    directory: payload?.directory ?? "",
  };
}
