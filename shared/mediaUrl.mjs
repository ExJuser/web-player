/**
 * 媒体库文件 URL 的唯一口径（前后端共用）。
 *
 * 服务端扫描时用它给 `video.url` / `posterUrl` / 剧照路径拼 URL，前端打开剧照时
 * 也必须用同一个函数把「媒体库相对路径」翻成 URL —— 两份实现一旦漂移，
 * 剧照会 404 而封面正常，很难查。
 */
export function encodeMediaUrl(rootId, relativePath) {
  return `/api/media/${encodeURIComponent(rootId)}/${String(relativePath ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}
