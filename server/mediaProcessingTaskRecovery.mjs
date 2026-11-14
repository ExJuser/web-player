/**
 * 服务重启后的任务队列认领。
 *
 * 长任务的状态存在 sqlite 里（见 `media_processing_tasks`），这里负责把它变回"用户看得懂的一行"：
 * - 上次还停在 queued/running/cancelling：标成 `interrupted`（不是 failed，也不是 completed），
 *   并顺带清扫源片目录里属于这些任务的残留临时产物；
 * - 上次刚刚结束（几分钟内）：只把终态恢复进内存，让还没取走结果的页面仍然能取到，
 *   否则"服务正好在交付结果前重启"会让用户的等待白费。太久以前的完成记录不再恢复，
 *   否则每次开机都会弹一次早就看过的结果。
 * - 残留产物还被活着的进程占着的任务**不认领**：那是另一个进程正在跑它，标成"已中断"就是
 *   假失败（详见 `sweepInterruptedArtifacts`）。它按"外部任务"恢复：进度从数据库刷新，
 *   界面照样看得见它在动，只是不归本进程收尾。
 *
 * 整条队列一起认领：只认领"当前那条"的话，排队中的任务在重启后会连身份都没有。
 */
import { describeMediaTaskArtifactSweep, sweepMediaTaskArtifacts } from "./mediaTaskArtifacts.mjs";
import { isUnfinishedMediaProcessingTaskState } from "./mediaProcessingTask.mjs";

export const interruptedMediaProcessingTaskReason = "服务重启，上次任务已中断。";
/** 认领时最多一次收拾多少条任务的残留产物：队列很长时不能把启动流程拖死。 */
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
 * 清扫未完成任务留在源片目录里的半成品，并判断哪些任务其实"还有人正在跑"。
 *
 * **逐条任务扫，不按目录去重**：`sweepMediaTaskArtifacts` 只认与源片同名的产物
 * （历史版本留下的 `.片名-lada-*` / `.片名-edit-*`），同一目录里另一部影片的残留按目录去重会被整条跳过，
 * 那些半成品就永远留在盘上。
 *
 * 清扫结果里的 `kept` 是"文件还被活着的进程占着"的直接证据：这条任务不是死进程留下的，
 * 而是有人正在写它，**绝不能标成"上次中断"**——那正是用户看到的假失败（界面显示已中断
 * 0%，ffmpeg 却还在把临时文件写到 7.9GB）。这种任务交回给正在跑它的那个进程收尾。
 */
async function sweepInterruptedArtifacts(unfinished, { sweep, sweepLimit }) {
  const perTask = new Map();
  let sweptCount = 0;
  for (const snapshot of unfinished) {
    if (sweptCount >= sweepLimit) break;
    const sourcePath = typeof snapshot.sourcePath === "string" ? snapshot.sourcePath : "";
    if (!sourcePath) continue;
    sweptCount += 1;
    const result = await sweep(sourcePath).catch((error) => ({
      removed: [],
      failed: [{ path: sourcePath, message: error instanceof Error ? error.message : "清理残留临时产物失败。" }],
      kept: [],
    }));
    perTask.set(snapshot.id, {
      removed: Array.isArray(result?.removed) ? result.removed : [],
      failed: Array.isArray(result?.failed) ? result.failed : [],
      kept: Array.isArray(result?.kept) ? result.kept : [],
    });
  }
  return perTask;
}

export async function recoverMediaProcessingTask({
  store,
  manager,
  sweep = sweepMediaTaskArtifacts,
  now = Date.now,
  terminalRestoreWindowMs = terminalMediaProcessingTaskRestoreWindowMs,
  sweepLimit = interruptedMediaProcessingTaskSweepLimit,
} = {}) {
  // 只恢复当前仍存在的任务类型：早期版本的马赛克修复 / 剪辑拼接任务已经随功能移除，
  // 不能再用旧 kind 恢复成一行（客户端会把它当高能识别显示，结果也对不上）。
  const persisted = loadPersistedSnapshots(store).filter((snapshot) => snapshot?.kind === "highlight-analysis");
  if (!persisted.length) return null;

  const unfinished = persisted.filter((snapshot) => isUnfinishedMediaProcessingTaskState(snapshot?.state));
  const recentTerminal = persisted.filter((snapshot) => {
    if (!snapshot?.id || isUnfinishedMediaProcessingTaskState(snapshot.state)) return false;
    const finishedAt = Number(snapshot.finishedAt) || 0;
    return Boolean(finishedAt) && now() - finishedAt <= terminalRestoreWindowMs;
  });

  const sweepByTask = await sweepInterruptedArtifacts(unfinished, { sweep, sweepLimit });
  // 文件还被活着的进程占着的任务不认领：它归正在跑它的那个进程收尾，标成"已中断"就是撒谎。
  const claimed = unfinished.filter((snapshot) => !(sweepByTask.get(snapshot.id)?.kept.length));
  const claimedIds = new Set(claimed.map((snapshot) => snapshot.id));
  const stillRunning = unfinished.filter((snapshot) => !claimedIds.has(snapshot.id));

  // 认领时可能已经被新任务抢占（用户重启后立刻又发起了一次）：`restoreQueue` 不抢，
  // 下面的 interrupt 也只按 id 动"上次那条"，绝不把新任务标成"上次中断"。
  // 还在跑的按"外部任务"恢复：进度从数据库读，界面看得见它在动，但不归本进程收尾。
  const restorePayload = [...recentTerminal, ...claimed, ...stillRunning];
  if (manager.restoreQueue) {
    manager.restoreQueue(restorePayload, { externallyOwnedIds: new Set(stillRunning.map((snapshot) => snapshot.id)) });
  } else {
    manager.restore(persisted[0]);
  }

  if (!claimed.length) return null;

  const removedCount = claimed.reduce((total, snapshot) => total + (sweepByTask.get(snapshot.id)?.removed.length ?? 0), 0);
  const failed = claimed.flatMap((snapshot) => sweepByTask.get(snapshot.id)?.failed ?? []);
  // 这里只需要条数，具体路径没必要堆在任务状态里。
  const sweepText = describeMediaTaskArtifactSweep({ removed: new Array(removedCount).fill(""), failed, kept: [] });
  // 不认领的那几条要说出来：否则用户只看到"已中断"，不知道还有任务在别的进程里跑。
  const stillRunningText = stillRunning.length ? `${stillRunning.length} 个任务仍在被其他进程执行，未按中断收尾。` : "";
  const reason = `${interruptedMediaProcessingTaskReason}${sweepText}${sweepText ? "。" : ""}${stillRunningText}`;
  // 只收尾"上次那批"（按 id）：用户重启后可能已经立刻发起了新任务，
  // 按"所有未完成任务"收尾会把新任务也标成"上次中断"。
  manager.interrupt({ ids: claimed.map((snapshot) => snapshot.id), reason });
  // 返回"上次最主要的那条"（最早的未完成任务），页面与恢复提示都按它说话。
  const primary = claimed[0];
  return manager.get(primary.id) ?? manager.get();
}
