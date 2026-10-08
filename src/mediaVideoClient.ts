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

export function deleteMediaVideo(input: MediaVideoRef) {
  return fetchLocalJson<{ deleted: boolean }>("/api/media/video", {
    method: "DELETE",
    body: JSON.stringify(input),
  });
}
