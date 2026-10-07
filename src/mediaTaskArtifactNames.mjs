// 影片处理任务（马赛克修复 / 剪辑拼接）在源片目录里留下的临时产物**命名规则**。
//
// 纯逻辑、不依赖 node: 内置模块：服务端要用它决定"这条文件是不是影片"，客户端清理页也要用
// 同一份口径判断"这算不算媒体库影片"。带 pid 是为了让服务重启后的清扫能区分
// 「死进程留下的残留」和「另一个实例（dev server / preview）正在写的文件」。
//
// 这些名字必须由这里产生、也必须由这里识别：一旦两边各写一份，清扫就会删错文件，
// 或者残留半成品被当成正式影片入库（`output.mp4` 这种情况尤其隐蔽）。

const montageArtifactPattern = /^\.(?<stem>.+)-edit-(?<pid>\d+)-(?<timestamp>\d+)\.tmp/u;
const ladaArtifactPattern = /^\.(?<stem>.+)-lada-(?:(?<pid>\d+)-)?/u;

/** 剪辑临时文件的主体名（不含扩展名）：`.片名-edit-<pid>-<时间戳>.tmp`。 */
export function montageTemporaryBaseName(stem, { pid = 0, timestamp = 0 } = {}) {
  return `.${String(stem ?? "")}-edit-${pid}-${timestamp}.tmp`;
}

/** 马赛克修复的临时工作目录名前缀（后面由 `mkdtemp` 补随机后缀）。 */
export function ladaTemporaryDirectoryNamePrefix(stem, { pid = 0 } = {}) {
  return `.${String(stem ?? "")}-lada-${pid}-`;
}

/** 识别产物名；不是产物返回 null，是产物则给出类型、来源片名与生成进程 pid。 */
export function parseMediaTaskArtifactName(fileName) {
  const name = typeof fileName === "string" ? fileName : "";
  const montage = montageArtifactPattern.exec(name);
  if (montage?.groups) {
    return {
      type: "montage",
      stem: montage.groups.stem,
      pid: Number(montage.groups.pid),
      timestamp: Number(montage.groups.timestamp),
    };
  }
  const lada = ladaArtifactPattern.exec(name);
  if (lada?.groups) {
    return {
      type: "lada",
      stem: lada.groups.stem,
      pid: lada.groups.pid ? Number(lada.groups.pid) : null,
      timestamp: null,
    };
  }
  return null;
}

/** 入库判定用：本模块命名的产物不该被当成影片。 */
export function isMediaTaskArtifactName(fileName) {
  return Boolean(parseMediaTaskArtifactName(fileName));
}

/** 扫描递归判定用：马赛克修复的临时工作目录里全是中间产物。 */
export function isMediaTaskArtifactDirectoryName(directoryName) {
  return parseMediaTaskArtifactName(directoryName)?.type === "lada";
}
