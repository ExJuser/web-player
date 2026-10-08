/**
 * 服务重启后的任务队列认领。
 *
 * 长任务的状态存在 sqlite 里（见 `media_processing_tasks`），这里负责把它变回"用户看得懂的一行"：
 * - 上次还停在 queued/running/cancelling：标成 `interrupted`（不是 failed，也不是 completed），
 *   并顺带清扫源片目录里属于这些任务的残留临时产物；
 * - 上次刚刚结束（几分钟内）：只把终态恢复进内存，让还没取走结果的页面仍然能取到，
 *   否则"服务正好在交付结果前重启"会让用户的等待白费。太久以前的完成记录不再恢复，
 *   否则每次开机都会弹一次早就看过的结果。
 *
 * 整条队列一起认领：只认领"当前那条"的话，排队中的任务在重启后会连身份都没有。
 */
import { describeMediaTaskArtifactSweep, sweepMediaTaskArtifacts } from "./mediaTaskArtifacts.mjs";
import { isUnfinishedMediaProcessingTaskState } from "./mediaProcessingTask.mjs";

export const interruptedMediaProcessingTaskReason = "服务重启，上次任务已中断。";
/** 认领时最多一次收拾多少个源片目录：队列很长时不能把启动流程拖死。 */
export const interruptedMediaProcessingTaskSweepLimit = 12;
/**
 * 终态快照的恢复窗口。
 *
 * 给足一天：失败/中断的记录要在下次开机时还看得见（"上次为什么没成"），
 * 而"完成"的结果也不会因为窗口太长而反复弹——客户端按任务 id 去重，
 * 同一条任务的结果与提示只交付一次（见 `mediaProcessingTaskSyncPlan`）。
 */
export const terminalMediaProcessingTaskRestoreWindowMs = 24 * 60 * 60 * 1000;

/** 读出要认领的快照：优先按整条队列读，读不到再退回单条（老 store）。 */
function loadPersistedSnapshots(store) {
  const queue = store?.loadMediaProcessingTaskQueue?.();
  if (Array.isArray(queue) && queue.length) return queue;
  const single = store?.loadMediaProcessingTaskSnapshot?.() ?? null;
  return single ? [single] : [];
}

/**
 * 取所在目录。
 * 不能用 `path.dirname`：源片路径是 Windows 反斜杠写法，在 Linux/macOS 上 `dirname`
 * 会把整串当成文件名、所有影片都算同一个目录，去重之后只扫第一条，其余残留永远留在盘上。
 */
function sourceDirectoryOf(sourcePath) {
  const normalized = String(sourcePath ?? "").replace(/[\\/]+$/, "");
  const separatorIndex = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
  return separatorIndex <= 0 ? normalized : normalized.slice(0, separatorIndex);
}

/**
 * 清扫未完成任务留在源片目录里的半成品。
 *
 * **按目录去重，不是按影片去重**：一个目录里可能排着好几部影片的修复任务，
 * 但残留产物是按目录扫的（`sweepMediaTaskArtifacts` 扫的是源片所在目录），所以同一目录只扫一次。
 */
async function sweepInterruptedArtifacts(unfinished, { sweep, sweepLimit }) {
  let removed = 0;
  const failed = [];
  const kept = [];
  const sweptDirectories = new Set();
  let sweptCount = 0;
  for (const snapshot of unfinished) {
    if (sweptCount >= sweepLimit) break;
    const sourcePath = typeof snapshot.sourcePath === "string" ? snapshot.sourcePath : "";
    if (!sourcePath) continue;
    const directory = sourceDirectoryOf(sourcePath);
    if (!directory || sweptDirectories.has(directory)) continue;
    sweptDirectories.add(directory);
    sweptCount += 1;
    const result = await sweep(sourcePath).catch((error) => ({
      removed: [],
      failed: [{ path: sourcePath, message: error instanceof Error ? error.message : "清理残留临时产物失败。" }],
      kept: [],
    }));
    removed += Array.isArray(result?.removed) ? result.removed.length : 0;
    if (Array.isArray(result?.failed)) failed.push(...result.failed);
    if (Array.isArray(result?.kept)) kept.push(...result.kept);
  }
  // 这里只需要条数，具体路径没必要堆在任务状态里。
  return describeMediaTaskArtifactSweep({
    removed: new Array(removed).fill(""),
    failed,
    kept,
  });
}

export async function recoverMediaProcessingTask({
  store,
  manager,
  sweep = sweepMediaTaskArtifacts,
  now = Date.now,
  terminalRestoreWindowMs = terminalMediaProcessingTaskRestoreWindowMs,
  sweepLimit = interruptedMediaProcessingTaskSweepLimit,
} = {}) {
  const persisted = loadPersistedSnapshots(store);
  if (!persisted.length) return null;

  const unfinished = persisted.filter((snapshot) => isUnfinishedMediaProcessingTaskState(snapshot?.state));
  const recentTerminal = persisted.filter((snapshot) => {
    if (!snapshot?.id || isUnfinishedMediaProcessingTaskState(snapshot.state)) return false;
    const finishedAt = Number(snapshot.finishedAt) || 0;
    return Boolean(finishedAt) && now() - finishedAt <= terminalRestoreWindowMs;
  });

  // 认领时可能已经被新任务抢占（用户重启后立刻又发起了一次）：`restoreQueue` 不抢，
  // 下面的 interrupt 也只按 id 动"上次那条"，绝不把新任务标成"上次中断"。
  if (manager.restoreQueue) manager.restoreQueue([...recentTerminal, ...unfinished]);
  else manager.restore(persisted[0]);

  if (!unfinished.length) return null;

  const sweepText = await sweepInterruptedArtifacts(unfinished, { sweep, sweepLimit });
  const reason = sweepText ? `${interruptedMediaProcessingTaskReason}${sweepText}。` : interruptedMediaProcessingTaskReason;
  // 只收尾"上次那批"（按 id）：用户重启后可能已经立刻发起了新任务，
  // 按"所有未完成任务"收尾会把新任务也标成"上次中断"。
  manager.interrupt({ ids: unfinished.map((snapshot) => snapshot.id), reason });
  // 返回"上次最主要的那条"（最早的未完成任务），页面与恢复提示都按它说话。
  const primary = unfinished[0];
  return manager.get(primary.id) ?? manager.get();
}
