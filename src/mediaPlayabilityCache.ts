import type { VideoPlayability } from "./playerTypes";

/**
 * 缓存里的 `playability` 是不是"当前口径"的结果。
 *
 * 服务端给"画面区要不要说明此文件播不了"新增了 `containerUndemuxable`，后来又新增
 * `canTranscode`（口径见
 * `server/playerDataApiPlugin.mjs` 的 `isUsableMediaProbeCache`）。客户端会把探测结果连同
 * 媒体库扫描缓存一起落库，旧记录没有这个字段，会同时踩两个坑：
 *
 * - `useMediaProbeController` 认为"已经探测过"而不再重探；
 * - `describeUnplayableMediaNotice` 拿不到字段，永远给不出画面区提示或转码入口。
 *
 * 表现就是用户看到的"文件放不了，但一声不吭"。这里用和服务端一致的口径把旧记录判成无效，
 * 让它退回"未探测"再走一次 ffprobe；写库的一方（客户端探测失败占位、服务端
 * `needsLocalPath`）也必须带这个字段，否则会被一直当成旧记录无限重探。
 */
export function isUsableCachedPlayability(playability?: VideoPlayability | null): boolean {
  return Boolean(
    playability
      && typeof playability.containerUndemuxable === "boolean"
      && typeof playability.nonMonotonicPts === "boolean"
      && typeof playability.canTranscode === "boolean",
  );
}
