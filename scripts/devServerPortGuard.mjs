// dev server 的端口自检实现已移到 `server/portGuard.mjs`，独立 exe 复用同一份口径。
// 这里保留再导出，避免 dev 脚本与既有测试的 import 路径变化。
export { formatPortConflictMessage, probeLoopbackPort } from "../server/portGuard.mjs";
