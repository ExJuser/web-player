// 早期版本「马赛克修复 / 剪辑拼接」在源片目录里留下的临时产物**命名规则**。
//
// 这两个生成功能已经移除，但历史残留仍在用户的媒体库目录里：扫描入库与库外清理必须继续
// 认得这些名字，否则 `.片名-lada-*/output.mp4` 会被当成正式影片，`.片名-edit-*.tmp.mp4`
// 也会变成幽灵条目。纯逻辑、不依赖 node: 内置模块，客户端清理页与服务端扫描共用同一份口径。
//
// 只保留识别，不再提供生成函数：没有功能会再产生这类文件。

const montageArtifactPattern = /^\.(?<stem>.+)-edit-(?<pid>\d+)-(?<timestamp>\d+)\.tmp/u;
const ladaArtifactPattern = /^\.(?<stem>.+)-lada-(?:(?<pid>\d+)-)?/u;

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

/** 扫描递归判定用：早期马赛克修复的临时工作目录里全是中间产物。 */
export function isMediaTaskArtifactDirectoryName(directoryName) {
  return parseMediaTaskArtifactName(directoryName)?.type === "lada";
}
