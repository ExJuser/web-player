import type { FileSystemDirectoryHandle } from "./playerTypes";
import { readVideoMediaRootDirectories, writeVideoMediaRootDirectories } from "./playerStorage";

/**
 * 影片媒体库的目录身份。
 *
 * 目录名不是身份：`F:\学习资料` 和 `G:\学习资料` 在配置里都叫“学习资料”，
 * 浏览器又拿不到盘符（File System Access API 只给目录句柄和目录名）。
 * 唯一能证明“就是同一个目录”的证据是句柄的 `isSameEntry`，所以句柄按 rootId
 * 落在 IndexedDB（`handles` 库），新增目录时先做一次证明：
 *
 * - 证明成立 → 才敢说“该媒体库已添加”，走重新扫描；
 * - 证明不了但存在同名库 → 交给用户裁决，绝不按名字替用户认定；
 * - 没有任何同名库 → 正常新增。
 *
 * 旧配置里的浏览器媒体库没有句柄，第一次被重新选中时会走一次用户裁决，
 * 之后也不会因为那句裁决就拥有身份（裁决只对本次生效），直到它被重新授权/重新添加。
 */
let directoryHandlesPromise: Promise<Map<string, FileSystemDirectoryHandle>> | null = null;

function loadDirectoryHandles() {
  if (!directoryHandlesPromise) {
    directoryHandlesPromise = readVideoMediaRootDirectories()
      .then((entries) => new Map(entries.map((entry) => [entry.rootId, entry.directory])))
      .catch(() => new Map<string, FileSystemDirectoryHandle>());
  }
  return directoryHandlesPromise;
}

async function persistDirectoryHandles(handles: Map<string, FileSystemDirectoryHandle>) {
  await writeVideoMediaRootDirectories(Array.from(handles, ([rootId, directory]) => ({ rootId, directory })));
}

export async function isSameDirectoryHandle(
  left: FileSystemDirectoryHandle | null | undefined,
  right: FileSystemDirectoryHandle | null | undefined,
) {
  if (!left || !right) return false;
  if (left === right) return true;
  if (typeof left.isSameEntry !== "function") return false;
  try {
    return await left.isSameEntry(right);
  } catch {
    // 句柄失效（站点数据被清、目录被删）时不能抛给上层：证明不了就是证明不了。
    return false;
  }
}

/** 用句柄证据找出“这个目录已经属于哪个媒体库”；证明不了返回 null，不猜。 */
export async function findMediaRootIdByDirectory(
  directory: FileSystemDirectoryHandle,
  rootIds?: readonly string[],
) {
  const handles = await loadDirectoryHandles();
  if (!handles.size) return null;
  const allowed = rootIds ? new Set(rootIds) : null;
  for (const [rootId, handle] of handles) {
    if (allowed && !allowed.has(rootId)) continue;
    if (await isSameDirectoryHandle(handle, directory)) return rootId;
  }
  return null;
}

/**
 * 记住“这个媒体库的目录就是这个句柄”。
 *
 * 只在两种情况调用：新建这个库时用户刚选过它的目录，或句柄 `isSameEntry` 已经证明
 * 就是这个库。用户在“已有同名媒体库”弹窗里手动指定的归属**不写进来**——那句判断
 * 不是句柄证据，写进去以后同一个目录再被选中就会被判成“已添加”，反而又加不进去。
 */
export async function rememberMediaRootDirectory(rootId: string, directory: FileSystemDirectoryHandle) {
  if (!rootId) return;
  const handles = await loadDirectoryHandles();
  handles.set(rootId, directory);
  await persistDirectoryHandles(handles);
}

/** 媒体库被移除时一并丢掉它的句柄，避免旧句柄把新库的身份判定带偏。 */
export async function forgetMediaRootDirectory(rootId: string) {
  if (!rootId) return;
  const handles = await loadDirectoryHandles();
  if (!handles.delete(rootId)) return;
  await persistDirectoryHandles(handles);
}
