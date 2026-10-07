/**
 * 服务重启后的任务认领。
 *
 * 长任务的状态存在 sqlite 里（见 `media_processing_tasks`），这里负责把它变回"用户看得懂的一行"：
 * - 上次还停在 running/cancelling：标成 `interrupted`（不是 failed，也不是 completed），
 *   并顺带清扫源片目录里属于这条任务的残留临时产物；
 * - 上次刚刚结束（几分钟内）：只把终态恢复进内存，让还没取走结果的页面仍然能取到，
 *   否则"服务正好在交付结果前重启"会让用户的等待白费。太久以前的完成记录不再恢复，
 *   否则每次开机都会弹一次早就看过的结果。
 */
import { describeMediaTaskArtifactSweep, sweepMediaTaskArtifacts } from "./mediaTaskArtifacts.mjs";
import { isUnfinishedMediaProcessingTaskState } from "./mediaProcessingTask.mjs";

export const interruptedMediaProcessingTaskReason = "服务重启，上次任务已中断。";
/**
 * 终态快照的恢复窗口。
 *
 * 给足一天：失败/中断的记录要在下次开机时还看得到（"上次为什么没成"），
 * 而"完成"的结果也不会因为窗口太长而反复弹——客户端按任务 id 去重，
 * 同一条任务的结果与提示只交付一次（见 `mediaProcessingTaskSyncPlan`）。
 */
export const terminalMediaProcessingTaskRestoreWindowMs = 24 * 60 * 60 * 1000;

export async function recoverMediaProcessingTask({
  store,
  manager,
  sweep = sweepMediaTaskArtifacts,
  now = Date.now,
  terminalRestoreWindowMs = terminalMediaProcessingTaskRestoreWindowMs,
} = {}) {
  const persisted = store?.loadMediaProcessingTaskSnapshot?.() ?? null;
  if (!persisted?.id) return null;

  if (!isUnfinishedMediaProcessingTaskState(persisted.state)) {
    const finishedAt = Number(persisted.finishedAt) || 0;
    if (finishedAt && now() - finishedAt <= terminalRestoreWindowMs) manager.restore(persisted);
    return null;
  }

  const sweepResult = persisted.sourcePath
    ? await sweep(persisted.sourcePath).catch((error) => ({
      removed: [],
      failed: [{ path: persisted.sourcePath, message: error instanceof Error ? error.message : "清理残留临时产物失败。" }],
      kept: [],
    }))
    : { removed: [], failed: [], kept: [] };

  const restored = manager.restore(persisted);
  // 恢复和中断之间可能已经被新任务抢占（用户重启后立刻又发起了一次），
  // 这时绝不能把新任务标成"上次中断"。
  if (!restored || restored.id !== persisted.id) return restored;

  const sweepText = describeMediaTaskArtifactSweep(sweepResult);
  manager.interrupt({
    id: persisted.id,
    reason: sweepText ? `${interruptedMediaProcessingTaskReason}${sweepText}。` : interruptedMediaProcessingTaskReason,
  });
  return manager.get();
}
