import { fetchLocalJson } from "./localApiClient";

/**
 * 影片文件级操作（重命名 / 删除）。
 *
 * 审计文档 F-3：App 原先自己 `fetchJson` 拼这两个接口的 body（`rootId` + `relativePath`），
 * 于是"接口长什么样"散在视图层，改一次接口要在几百行组件里找调用点。
 */

export type MediaVideoRef = {
  rootId?: string;
  relativePath: string;
};

export function renameMediaVideo(input: MediaVideoRef & { newName: string }) {
  return fetchLocalJson<{ relativePath?: string }>("/api/media/video/rename", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type MediaVideoDeleteResult = {
  deleted: boolean;
  missing?: boolean;
  /** 随视频一起删掉的 NFO / 海报 / 剧照 / 字幕。 */
  deletedSidecars?: string[];
  /** 随视频一起删掉的附属目录（目前是 `extrafanart/` 剧照目录）。 */
  deletedSidecarDirectories?: string[];
  /** 附属文件被占用等原因没删掉的条目；视频本身已经删了。 */
  failedSidecars?: Array<{ name: string; reason: string }>;
  directoryRemoved?: boolean;
  directoryRetainedReason?: "root-directory" | "not-empty" | "in-use" | "rmdir-failed";
};

export function deleteMediaVideo(input: MediaVideoRef) {
  return fetchLocalJson<MediaVideoDeleteResult>("/api/media/video", {
    method: "DELETE",
    body: JSON.stringify(input),
  });
}
