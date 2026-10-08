/**
 * 媒体库目录身份判定（纯逻辑）。
 *
 * 目录名不是身份。浏览器媒体库只有目录句柄和目录名（File System Access API 不提供盘符），
 * 服务端把 `path` 存成目录名、`basename` 由它派生，于是 `F:\学习资料` 与 `G:\学习资料`
 * 在配置里长得一模一样。只用目录名匹配的后果有两个：
 *
 * 1. 新增 `G:\学习资料` 时被按名字判定成"该媒体库已添加"，用户既看不到新库，
 *    也没法把它加进来；
 * 2. 顺着那条提示点"重新扫描"，会拿已有库的 rootId 去装另一个目录扫出来的文件。
 *
 * 所以能不能证明"就是同一个目录"只能由浏览器句柄 `isSameEntry` 说了算
 * （见 src/mediaRootDirectoryIdentity.ts）。本模块只负责名字这一层：
 * 除了句柄证据之外，还有哪些同名库需要用户自己裁决——**不允许**根据名字替用户
 * 认定"已经添加"。
 */

export function normalizeMediaRootDirectoryName(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed ? trimmed.normalize("NFKC").toLowerCase() : "";
}

function lastPathSegment(value) {
  const segments = value.split(/[\\/]+/u).filter(Boolean);
  return segments.length ? segments[segments.length - 1] : "";
}

/**
 * 取一个媒体根的目录名用于比较。
 *
 * browser 根的 `basename` 就是浏览器目录名；local 根的 `path` 是绝对路径，
 * 但归一化时已经派生出 `basename`，这里补 `path` 兜底只是为了兼容
 * 还没经过 `normalizeMediaRoots()` 的裸配置对象。
 */
export function mediaRootDirectoryName(root) {
  const basename = normalizeMediaRootDirectoryName(root?.basename);
  if (basename) return basename;
  const rootPath = typeof root?.path === "string" ? root.path.trim() : "";
  if (!rootPath) return "";
  return normalizeMediaRootDirectoryName(lastPathSegment(rootPath));
}

export function findMediaRootsByDirectoryName(roots, directoryName) {
  const target = normalizeMediaRootDirectoryName(directoryName);
  if (!target) return [];
  return (Array.isArray(roots) ? roots : []).filter((root) => mediaRootDirectoryName(root) === target);
}

/**
 * 新增目录时的判定：
 *
 * - `existing`：句柄 `isSameEntry` 已经证明这个目录就是某个已有库，可以走"重新扫描"；
 * - `ambiguous`：存在同名库，但没有任何句柄证据。以前这里直接返回"已添加"，
 *   现在必须交给用户选（重新扫描已有库 / 添加为新库）；
 * - `new`：没有任何同名库，正常命名后新增。
 *
 * `handleMatchedRootId` 指向的库已经被移除时按 `new` 处理：句柄证据没有落点，
 * 不能凭一个不存在的 id 判定"已添加"。
 */
export function resolveMediaRootAddDecision(input = {}) {
  const roots = Array.isArray(input.roots) ? input.roots : [];
  const matchedId = typeof input.handleMatchedRootId === "string" ? input.handleMatchedRootId.trim() : "";
  if (matchedId) {
    const root = roots.find((item) => item?.id === matchedId);
    if (root) return { kind: "existing", root };
  }

  const candidates = findMediaRootsByDirectoryName(roots, input.directoryName);
  if (!candidates.length) return { kind: "new" };
  return { kind: "ambiguous", candidates };
}

/**
 * 同名库在弹窗里的说明文字：必须带本机路径，用户只能靠它区分同名的两个目录。
 */
export function formatMediaRootDirectoryClaim(root) {
  const label = typeof root?.label === "string" && root.label.trim() ? root.label.trim() : "未命名媒体库";
  const localPath = typeof root?.localPath === "string" ? root.localPath.trim() : "";
  const rootPath = typeof root?.path === "string" ? root.path.trim() : "";
  if (root?.source === "browser") {
    return `「${label}」浏览器目录：${rootPath || "未记录"} · 本机路径：${localPath || "未配置"}`;
  }
  return `「${label}」本机路径：${rootPath || localPath || "未记录"}`;
}
